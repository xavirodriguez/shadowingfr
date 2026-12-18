import path from 'node:path';

export interface ServerConfig {
  port: number;
  geminiApiKey: string;
  geminiTtsModel: string;
  dataDir: string;
  ttsConcurrency: number;
  ttsUnitDelayMs: number;
}

export function loadServerConfig(): ServerConfig {
  const portRaw = Number.parseInt(process.env['PORT'] ?? '3000', 10);
  const concurrencyRaw = Number.parseInt(process.env['TTS_CONCURRENCY'] ?? '1', 10);
  const delayRaw = Number.parseInt(process.env['TTS_UNIT_DELAY_MS'] ?? '1200', 10);

  return {
    port: Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 3000,
    geminiApiKey: (process.env['GEMINI_API_KEY'] ?? '').trim(),
    geminiTtsModel: (process.env['GEMINI_TTS_MODEL'] ?? 'gemini-3.8-flash-lite-tts').trim() || 'gemini-3.8-flash-lite-tts',
    dataDir: path.resolve(process.env['DATA_DIR'] ?? './data'),
    ttsConcurrency: Number.isFinite(concurrencyRaw) && concurrencyRaw >= 1 ? concurrencyRaw : 1,
    ttsUnitDelayMs: Number.isFinite(delayRaw) && delayRaw >= 0 ? delayRaw : 1200,
  };
}
