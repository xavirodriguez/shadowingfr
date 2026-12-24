import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from './src/server/app.ts';
import { loadServerConfig } from './src/server/config.ts';
import { DailyQueueService } from './src/server/dailyQueue.ts';
import { GenerationService } from './src/server/generationService.ts';
import { GeminiPassageScorer } from './src/server/passageScorer.ts';
import { FileStorage } from './src/server/storage.ts';
import { GeminiSystemDesignGenerator } from './src/server/systemDesignGenerator.ts';
import { GeminiTtsProvider } from './src/server/ttsProvider.ts';
import { WikipediaTextSource } from './src/server/wikipediaSource.ts';

function parseCliPort(defaultPort: number): number {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--port' && args[i + 1]) {
      const parsed = Number.parseInt(args[i + 1] ?? '', 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    } else if (arg?.startsWith('--port=')) {
      const parsed = Number.parseInt(arg.slice('--port='.length), 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return defaultPort;
}

async function main(): Promise<void> {
  const config = loadServerConfig();
  const listenPort = parseCliPort(config.port);
  const storage = new FileStorage(config.dataDir);
  await storage.ensureDirs();

  const ttsProvider = new GeminiTtsProvider(config.geminiApiKey);
  const generationService = new GenerationService(storage, ttsProvider, {
    concurrency: config.ttsConcurrency,
    unitDelayMs: config.ttsUnitDelayMs,
  });

  const wikipediaSource = new WikipediaTextSource();
  const passageScorer = new GeminiPassageScorer(config.geminiApiKey);
  const dailyQueueService = new DailyQueueService(storage, wikipediaSource, passageScorer);
  const systemDesignGenerator = new GeminiSystemDesignGenerator(config.geminiApiKey);

  const app = createApiApp({
    config,
    storage,
    ttsProvider,
    generationService,
    dailyQueueService,
    systemDesignGenerator,
  });

  const httpServer = http.createServer(app);
  let viteReady = process.env['NODE_ENV'] === 'production';

  if (process.env['NODE_ENV'] === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const baseName = path.basename(filePath);
          if (baseName === 'manifest.webmanifest') {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          } else if (baseName === 'sw.js') {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    // Hold non-API requests briefly until Vite middleware finishes mounting
    let viteMiddleware: express.RequestHandler | null = null;
    app.use((req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      if (viteMiddleware) {
        viteMiddleware(req, res, next);
        return;
      }
      if (!viteReady) {
        res.status(503).setHeader('Retry-After', '1').send('Starting application…');
        return;
      }
      next();
    });

    // Bind port immediately so startup probes connect right away
    await new Promise<void>((resolve) => {
      httpServer.listen(listenPort, '0.0.0.0', () => {
        console.log(`Parlons Français server listening on http://0.0.0.0:${listenPort}`);
        resolve();
      });
    });

    const disableHmr =
      process.env['DISABLE_HMR'] === 'true' ||
      (process.env['DISABLE_HMR'] !== 'false' &&
        Boolean(process.env['K_SERVICE'] || process.env['APP_URL']));

    const disableWsClientPlugin = {
      name: 'disable-hmr-ws-client',
      enforce: 'post' as const,
      transform(code: string, id: string) {
        if (id.includes('vite/dist/client/client.mjs')) {
          return code
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR WebSocket disabled */',
            )
            .replace(
              'else throw new SendBeforeConnectError("send was called before connect");',
              'else return;',
            );
        }
        if (id.includes('pwa-entry-point-loaded')) {
          return code.replace(
            "import.meta.hot.send('vite-pwa-plugin:dev-ready');",
            '/* dev-ready skipped when HMR WebSocket is disabled */',
          );
        }
        return null;
      },
    };

    const vite = await createViteServer({
      plugins: disableHmr ? [disableWsClientPlugin] : [],
      server: disableHmr
        ? {
            middlewareMode: true,
            hmr: false,
            ws: false,
            watch: null,
          }
        : {
            middlewareMode: true,
            ws: { server: httpServer },
          },
      appType: 'spa',
    });
    viteMiddleware = vite.middlewares;
    viteReady = true;
    return;
  }

  httpServer.listen(listenPort, '0.0.0.0', () => {
    console.log(`Parlons Français server listening on http://0.0.0.0:${listenPort}`);
  });
}

main().catch((err: unknown) => {
  console.error('Failed to start Parlons Français server:', err);
  process.exit(1);
});
