import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';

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
  const envPort = Number.parseInt(process.env['PORT'] ?? '', 10);
  if (Number.isFinite(envPort) && envPort > 0) return envPort;
  return defaultPort;
}

async function main(): Promise<void> {
  const listenPort = parseCliPort(3000);
  const app = express();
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
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    let viteMiddleware: express.RequestHandler | null = null;
    app.use((req, res, next) => {
      if (viteMiddleware) {
        viteMiddleware(req, res, next);
        return;
      }
      if (!viteReady) {
        res.status(503).setHeader('Retry-After', '1').send('Démarrage de ShadowingFR…');
        return;
      }
      next();
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(listenPort, '0.0.0.0', () => {
        console.log(`ShadowingFR server listening on http://0.0.0.0:${listenPort}`);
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
    console.log(`ShadowingFR server listening on http://0.0.0.0:${listenPort}`);
  });
}

main().catch((err: unknown) => {
  console.error('Failed to start ShadowingFR server:', err);
  process.exit(1);
});
