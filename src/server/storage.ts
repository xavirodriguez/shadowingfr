import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DailyQueueState, Run, Session } from '../shared/types.ts';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{6,80}$/;
const SAFE_HASH_RE = /^[a-f0-9]{64}$/;
const SAFE_STORAGE_KEY_RE = /^[a-zA-Z0-9_-]{6,120}\.mp3$/;

export function isValidId(id: string): boolean {
  return SAFE_ID_RE.test(id);
}

export function isValidHash(hash: string): boolean {
  return SAFE_HASH_RE.test(hash);
}

export function isValidStorageKey(storageKey: string): boolean {
  return SAFE_STORAGE_KEY_RE.test(storageKey);
}

export function computeSegmentContentHash(params: {
  normalizedText: string;
  voiceId: string;
  profile: string;
  modelId: string;
}): string {
  const payload = JSON.stringify([
    params.normalizedText,
    params.voiceId,
    params.profile,
    params.modelId,
  ]);
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

export class FileStorage {
  private readonly baseDir: string;
  private readonly sessionsDir: string;
  private readonly runsDir: string;
  private readonly cacheDir: string;
  private readonly audioDir: string;

  constructor(dataDir: string) {
    this.baseDir = path.resolve(dataDir);
    this.sessionsDir = path.join(this.baseDir, 'sessions');
    this.runsDir = path.join(this.baseDir, 'runs');
    this.cacheDir = path.join(this.baseDir, 'cache');
    this.audioDir = path.join(this.baseDir, 'audio');
  }

  async ensureDirs(): Promise<void> {
    await Promise.all([
      fs.mkdir(this.sessionsDir, { recursive: true }),
      fs.mkdir(this.runsDir, { recursive: true }),
      fs.mkdir(this.cacheDir, { recursive: true }),
      fs.mkdir(this.audioDir, { recursive: true }),
    ]);
  }

  private resolveInside(dir: string, filename: string): string {
    const resolvedDir = path.resolve(dir);
    const target = path.resolve(resolvedDir, filename);
    if (!target.startsWith(resolvedDir + path.sep)) {
      throw new Error('Invalid storage path traversal attempt');
    }
    return target;
  }

  private async writeAtomicBuffer(targetPath: string, data: Buffer): Promise<void> {
    const dir = path.dirname(targetPath);
    await fs.mkdir(dir, { recursive: true });
    const tmpPath = `${targetPath}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(tmpPath, data);
    await fs.rename(tmpPath, targetPath);
  }

  private async writeAtomicJson(targetPath: string, value: unknown): Promise<void> {
    const buf = Buffer.from(JSON.stringify(value, null, 2), 'utf8');
    await this.writeAtomicBuffer(targetPath, buf);
  }

  async saveSession(session: Session): Promise<void> {
    if (!isValidId(session.id)) {
      throw new Error('Invalid session id');
    }
    await this.ensureDirs();
    const filePath = this.resolveInside(this.sessionsDir, `${session.id}.json`);
    await this.writeAtomicJson(filePath, session);
  }

  async getSession(id: string): Promise<Session | null> {
    if (!isValidId(id)) return null;
    try {
      const filePath = this.resolveInside(this.sessionsDir, `${id}.json`);
      const raw = await fs.readFile(filePath, 'utf8');
      return JSON.parse(raw) as Session;
    } catch {
      return null;
    }
  }

  async listSessions(): Promise<Session[]> {
    await this.ensureDirs();
    const entries = await fs.readdir(this.sessionsDir);
    const sessions: Session[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json')) continue;
      try {
        const filePath = this.resolveInside(this.sessionsDir, entry);
        const raw = await fs.readFile(filePath, 'utf8');
        sessions.push(JSON.parse(raw) as Session);
      } catch {
        // Skip unreadable/corrupt file
      }
    }
    sessions.sort((a, b) => b.createdAt - a.createdAt);
    return sessions;
  }

  async saveRun(run: Run): Promise<void> {
    if (!isValidId(run.id) || !isValidId(run.sessionId)) {
      throw new Error('Invalid run or session id');
    }
    await this.ensureDirs();
    const filePath = this.resolveInside(this.runsDir, `${run.id}.json`);
    await this.writeAtomicJson(filePath, run);
  }

  async getRun(runId: string): Promise<Run | null> {
    if (!isValidId(runId)) return null;
    try {
      const filePath = this.resolveInside(this.runsDir, `${runId}.json`);
      const raw = await fs.readFile(filePath, 'utf8');
      return JSON.parse(raw) as Run;
    } catch {
      return null;
    }
  }

  async listRunsForSession(sessionId: string): Promise<Run[]> {
    if (!isValidId(sessionId)) return [];
    await this.ensureDirs();
    const entries = await fs.readdir(this.runsDir);
    const runs: Run[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json')) continue;
      try {
        const filePath = this.resolveInside(this.runsDir, entry);
        const raw = await fs.readFile(filePath, 'utf8');
        const parsed = JSON.parse(raw) as Run;
        if (parsed.sessionId === sessionId) {
          runs.push(parsed);
        }
      } catch {
        // Ignore unreadable run
      }
    }
    runs.sort((a, b) => b.startedAt - a.startedAt);
    return runs;
  }

  async hasCachedSegment(contentHash: string): Promise<boolean> {
    if (!isValidHash(contentHash)) return false;
    try {
      const filePath = this.resolveInside(this.cacheDir, `${contentHash}.wav`);
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }

  async getCachedSegment(contentHash: string): Promise<Buffer | null> {
    if (!isValidHash(contentHash)) return null;
    try {
      const filePath = this.resolveInside(this.cacheDir, `${contentHash}.wav`);
      return await fs.readFile(filePath);
    } catch {
      return null;
    }
  }

  async putCachedSegment(contentHash: string, wavBuffer: Buffer): Promise<void> {
    if (!isValidHash(contentHash)) {
      throw new Error('Invalid content hash');
    }
    await this.ensureDirs();
    const filePath = this.resolveInside(this.cacheDir, `${contentHash}.wav`);
    await this.writeAtomicBuffer(filePath, wavBuffer);
  }

  async saveAudioFile(storageKey: string, mp3Buffer: Buffer): Promise<void> {
    if (!isValidStorageKey(storageKey)) {
      throw new Error('Invalid storageKey');
    }
    await this.ensureDirs();
    const filePath = this.resolveInside(this.audioDir, storageKey);
    await this.writeAtomicBuffer(filePath, mp3Buffer);
  }

  getAudioFilePath(storageKey: string): string | null {
    if (!isValidStorageKey(storageKey)) return null;
    try {
      return this.resolveInside(this.audioDir, storageKey);
    } catch {
      return null;
    }
  }

  async deleteSessionCascade(sessionId: string): Promise<boolean> {
    const target = await this.getSession(sessionId);
    if (!target) return false;

    // Delete session JSON
    const sessionPath = this.resolveInside(this.sessionsDir, `${sessionId}.json`);
    await fs.rm(sessionPath, { force: true });

    // Delete associated runs
    const runs = await this.listRunsForSession(sessionId);
    for (const run of runs) {
      const runPath = this.resolveInside(this.runsDir, `${run.id}.json`);
      await fs.rm(runPath, { force: true });
    }

    // Check remaining sessions to preserve shared audio & cached segments
    const remaining = await this.listSessions();

    if (target.audio?.storageKey) {
      const stillUsed = remaining.some(
        (s) => s.audio?.storageKey === target.audio?.storageKey,
      );
      if (!stillUsed && isValidStorageKey(target.audio.storageKey)) {
        const audioPath = this.resolveInside(this.audioDir, target.audio.storageKey);
        await fs.rm(audioPath, { force: true });
      }
    }

    const usedHashes = new Set<string>();
    for (const s of remaining) {
      for (const seg of s.segments) {
        usedHashes.add(seg.contentHash);
      }
      for (const hash of s.ttsBatchHashes ?? []) {
        usedHashes.add(hash);
      }
    }

    const targetHashes = new Set<string>();
    for (const seg of target.segments) {
      targetHashes.add(seg.contentHash);
    }
    for (const hash of target.ttsBatchHashes ?? []) {
      targetHashes.add(hash);
    }

    for (const hash of targetHashes) {
      if (!usedHashes.has(hash) && isValidHash(hash)) {
        const cachePath = this.resolveInside(this.cacheDir, `${hash}.wav`);
        await fs.rm(cachePath, { force: true });
      }
    }

    return true;
  }

  async getDailyQueue(): Promise<DailyQueueState | null> {
    try {
      const filePath = this.resolveInside(this.baseDir, 'daily-queue.json');
      const raw = await fs.readFile(filePath, 'utf8');
      return JSON.parse(raw) as DailyQueueState;
    } catch {
      return null;
    }
  }

  async saveDailyQueue(queue: DailyQueueState): Promise<void> {
    await this.ensureDirs();
    const filePath = this.resolveInside(this.baseDir, 'daily-queue.json');
    await this.writeAtomicJson(filePath, queue);
  }
}
