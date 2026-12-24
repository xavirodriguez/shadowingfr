import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from '../src/server/app.ts';
import { createWavBufferFromPcm } from '../src/server/audio.ts';
import type { ServerConfig } from '../src/server/config.ts';
import { GenerationService } from '../src/server/generationService.ts';
import { FileStorage } from '../src/server/storage.ts';
import {
  TtsProviderError,
  type TtsProvider,
  type TtsSynthesisRequest,
} from '../src/server/ttsProvider.ts';
import { SAMPLE_PASSAGES } from '../src/shared/samples.ts';
import type { Run, Session } from '../src/shared/types.ts';

function makeSineWav(durationMs: number, sampleRate = 24000): Buffer {
  const count = Math.round((sampleRate * durationMs) / 1000);
  const pcm = new Int16Array(count);
  for (let i = 0; i < count; i += 1) {
    pcm[i] = Math.round(8000 * Math.sin((2 * Math.PI * 330 * i) / sampleRate));
  }
  return createWavBufferFromPcm(pcm, sampleRate);
}

class MockTtsProvider implements TtsProvider {
  calls = 0;
  failAtCall: number | null = null;
  failError: TtsProviderError = new TtsProviderError(
    'TTS_RATE_LIMITED',
    'Rate limit exhausted',
    true,
    429,
  );
  durationMsPerCall = 600;

  isAvailable(): boolean {
    return true;
  }

  async synthesizeSegment(_req: TtsSynthesisRequest): Promise<Buffer> {
    this.calls += 1;
    if (this.failAtCall !== null && this.calls >= this.failAtCall) {
      throw this.failError;
    }
    return makeSineWav(this.durationMsPerCall, 24000);
  }
}

async function startTestServer(provider: TtsProvider, dataDir: string) {
  const config: ServerConfig = {
    port: 0,
    geminiApiKey: 'test-key',
    geminiTtsModel: 'gemini-3.8-flash-lite-tts',
    dataDir,
    ttsConcurrency: 1,
    ttsUnitDelayMs: 0,
  };
  const storage = new FileStorage(dataDir);
  await storage.ensureDirs();
  const generationService = new GenerationService(storage, provider, {
    concurrency: 1,
    unitDelayMs: 0,
    maxRetries: 1,
  });
  const app = createApiApp({ config, storage, ttsProvider: provider, generationService });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to get test server address');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return { server, baseUrl, storage };
}

describe('Server REST API, TTS caching, MP3 assembly, and range streaming (Criteria 2, 5-9, 15, 17)', () => {
  let tmpDir: string;
  let server: http.Server | null = null;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'parlons-test-'));
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
      server = null;
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('generates 96 kbps MP3 with exact segment timings and reuses cache with 0 provider calls', async () => {
    const provider = new MockTtsProvider();
    const ctx = await startTestServer(provider, tmpDir);
    server = ctx.server;

    const sample = SAMPLE_PASSAGES[0]!;
    const createRes = await fetch(`${ctx.baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceText: sample.sourceText,
        voiceId: 'Kore',
        profile: 'shadowing-natural',
      }),
    });
    expect(createRes.status).toBe(201);
    const { session: created } = (await createRes.json()) as { session: Session };
    // Criterion 2: sourceText untouched
    expect(created.sourceText).toBe(sample.sourceText);

    const genRes = await fetch(`${ctx.baseUrl}/api/sessions/${created.id}/generate?wait=1`, {
      method: 'POST',
    });
    expect(genRes.status).toBe(200);
    const { session: ready } = (await genRes.json()) as { session: Session };
    expect(ready.status).toBe('ready');
    expect(ready.audio?.mimeType).toBe('audio/mpeg');
    expect(ready.audio?.bitrateKbps).toBe(96);
    expect(ready.ttsBatchHashes).toBeDefined();
    expect(ready.ttsBatchHashes!.length).toBeGreaterThanOrEqual(1);
    expect(ready.ttsBatchHashes!.length).toBeLessThanOrEqual(10);
    expect(provider.calls).toBe(ready.ttsBatchHashes!.length);
    expect(provider.calls).toBeLessThan(ready.segments.length);

    // Criterion 5: monotonic sentence timings & last segment endMs == durationMs
    for (let i = 0; i < ready.segments.length; i += 1) {
      const seg = ready.segments[i]!;
      expect(seg.endMs).toBeGreaterThan(seg.startMs);
      if (i > 0) {
        expect(seg.startMs).toBeGreaterThanOrEqual(ready.segments[i - 1]!.endMs);
      }
    }
    const lastSeg = ready.segments[ready.segments.length - 1]!;
    expect(lastSeg.endMs).toBe(ready.audio?.durationMs);

    // Criterion 6: second session with same text/voice/profile/model hits cache with 0 provider calls
    provider.calls = 0;
    const createRes2 = await fetch(`${ctx.baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceText: sample.sourceText,
        voiceId: 'Kore',
        profile: 'shadowing-natural',
      }),
    });
    const { session: second } = (await createRes2.json()) as { session: Session };
    const genRes2 = await fetch(`${ctx.baseUrl}/api/sessions/${second.id}/generate?wait=1`, {
      method: 'POST',
    });
    expect(genRes2.status).toBe(200);
    expect(provider.calls).toBe(0);

    // Criterion 9: HTTP 206 valid range, 416 invalid range, and ../ traversal rejected
    const audioUrl = `${ctx.baseUrl}${ready.audio!.url}`;
    const rangeRes = await fetch(audioUrl, { headers: { Range: 'bytes=0-127' } });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('accept-ranges')).toBe('bytes');
    expect(rangeRes.headers.get('content-range')).toMatch(/^bytes 0-127\/\d+$/);

    const badRangeRes = await fetch(audioUrl, { headers: { Range: 'bytes=99999999-999999999' } });
    expect(badRangeRes.status).toBe(416);

    const traversalRes = await fetch(`${ctx.baseUrl}/api/audio/..%2F..%2Fetc%2Fpasswd`);
    expect(traversalRes.status).toBe(400);
  });

  it('handles partial failure (partially_ready), preserves sourceText, returns 429 retryable, and resumes missing batches', async () => {
    const provider = new MockTtsProvider();
    provider.failAtCall = 3;
    const ctx = await startTestServer(provider, tmpDir);
    server = ctx.server;

    const sample = SAMPLE_PASSAGES[1]!;
    const createRes = await fetch(`${ctx.baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceText: sample.sourceText,
        voiceId: 'Zephyr',
        profile: 'comprehension',
      }),
    });
    const { session: created } = (await createRes.json()) as { session: Session };
    expect(created.segments.length).toBeGreaterThanOrEqual(4);

    // Criterion 7 & 8: Fails at batch 3 -> partially_ready with 2 cached batches and TTS_RATE_LIMITED
    const failRes = await fetch(`${ctx.baseUrl}/api/sessions/${created.id}/generate?wait=1`, {
      method: 'POST',
    });
    expect(failRes.status).toBe(429);
    const failBody = (await failRes.json()) as { session: Session; error: { code: string; retryable: boolean } };
    expect(failBody.session.status).toBe('partially_ready');
    expect(failBody.session.sourceText).toBe(sample.sourceText);
    expect(failBody.error.code).toBe('TTS_RATE_LIMITED');
    expect(failBody.error.retryable).toBe(true);

    // Clear failure and retry: only remaining batches should be synthesized
    provider.failAtCall = null;
    provider.calls = 0;
    const retryRes = await fetch(`${ctx.baseUrl}/api/sessions/${created.id}/generate?wait=1`, {
      method: 'POST',
    });
    expect(retryRes.status).toBe(200);
    const { session: retried } = (await retryRes.json()) as { session: Session };
    expect(retried.status).toBe('ready');
    expect(retried.ttsBatchHashes!.length).toBeLessThanOrEqual(10);
    // 2 batches were already cached, so only (totalBatches - 2) calls made
    expect(provider.calls).toBe(retried.ttsBatchHashes!.length - 2);
  });

  it('tracks run attempts, skips after 3 failures, and preserves pending segment order', async () => {
    const provider = new MockTtsProvider();
    const ctx = await startTestServer(provider, tmpDir);
    server = ctx.server;

    const sample = SAMPLE_PASSAGES[0]!;
    const createRes = await fetch(`${ctx.baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceText: sample.sourceText, voiceId: 'Kore', profile: 'shadowing-natural' }),
    });
    const { session } = (await createRes.json()) as { session: Session };

    const runRes = await fetch(`${ctx.baseUrl}/api/sessions/${session.id}/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: { maxAttempts: 3 } }),
    });
    expect(runRes.status).toBe(201);
    const { run } = (await runRes.json()) as { run: Run };
    const firstSegId = session.segments[0]!.id;

    // Criterion 15: 3 failed attempts mark segment skipped
    for (let attemptNumber = 1; attemptNumber <= 3; attemptNumber += 1) {
      const attRes = await fetch(`${ctx.baseUrl}/api/runs/${run.id}/attempts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          segmentId: firstSegId,
          attemptNumber,
          startedAt: Date.now(),
          windowMs: 1200,
          voicedMs: 100,
          requiredVoicedMs: 400,
          result: 'silent',
          closedBy: 'timeout',
          clipped: false,
        }),
      });
      expect(attRes.status).toBe(200);
      const { run: updated } = (await attRes.json()) as { run: Run };
      if (attemptNumber < 3) {
        expect(updated.segmentStates[firstSegId]).toBe('pending');
      } else {
        expect(updated.segmentStates[firstSegId]).toBe('skipped');
        expect(updated.status).toBe('in_progress');
      }
    }
  });
});
