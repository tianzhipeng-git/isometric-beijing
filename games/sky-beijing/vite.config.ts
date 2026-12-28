import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCENES_DIR = path.resolve(__dirname, '../../public/scenes');
const DIST_TILES_DIR = path.resolve(__dirname, 'dist-tiles');
const platformTarget = process.env.VITE_PLATFORM === 'bilibili-toy' ? 'bilibili-toy' : 'web';
const platformImplPath = path.resolve(
  __dirname,
  platformTarget === 'bilibili-toy' ? 'src/platform/bilibiliToy.ts' : 'src/platform/web.ts'
);

const MIME_TYPES: Record<string, string> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.dzi': 'application/xml; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function resolveSafeFile(rootDir: string, relPath: string): string | null {
  const filePath = path.resolve(rootDir, relPath);
  return filePath.startsWith(rootDir + path.sep) ? filePath : null;
}

function serveFile(req: IncomingMessage, res: ServerResponse, filePath: string, stat: fs.Stats): void {
  const ext = path.extname(filePath).toLowerCase();
  const etag = `W/"${stat.size}-${Math.trunc(stat.mtimeMs)}"`;
  res.setHeader('Content-Type', MIME_TYPES[ext] ?? 'application/octet-stream');
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'no-cache');

  if (req.headers['if-none-match'] === etag) {
    res.statusCode = 304;
    res.end();
    return;
  }

  res.setHeader('Content-Length', stat.size);

  if (req.method === 'HEAD') {
    res.statusCode = 200;
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.statusCode = 500;
    res.end();
  });
  stream.pipe(res);
}

function createScenesMiddleware() {
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const rawUrl = req.url;
    if (!rawUrl) {
      next();
      return;
    }

    const prefix = rawUrl.startsWith('/scenes/')
      ? '/scenes/'
      : rawUrl.startsWith('/dist-tiles/')
        ? '/dist-tiles/'
        : null;
    if (!prefix) {
      next();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.end('Method Not Allowed');
      return;
    }

    let relPath: string;
    try {
      const cleanPath = decodeURIComponent(rawUrl.split('?')[0]);
      relPath = cleanPath.slice(prefix.length);
    } catch {
      res.statusCode = 400;
      res.end('Bad Request');
      return;
    }

    const roots = prefix === '/dist-tiles/' ? [DIST_TILES_DIR] : [DIST_TILES_DIR, SCENES_DIR];
    const candidates = roots
      .map((root) => resolveSafeFile(root, relPath))
      .filter((p): p is string => p !== null);

    if (candidates.length === 0) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    const tryNext = (index: number) => {
      if (index >= candidates.length) {
        res.statusCode = 404;
        res.end('Not Found');
        return;
      }
      const filePath = candidates[index];
      fs.stat(filePath, (err, stat) => {
        if (err || !stat.isFile()) {
          tryNext(index + 1);
          return;
        }
        serveFile(req, res, filePath, stat);
      });
    };

    tryNext(0);
  };
}

function serveRootScenesPlugin(): Plugin {
  return {
    name: 'cloud-wings-serve-root-scenes',
    configureServer(server) {
      server.middlewares.use(createScenesMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(createScenesMiddleware());
    },
  };
}

function devErrorLogPlugin(): Plugin {
  const logPath = path.resolve(__dirname, '.dev-errors.jsonl');
  return {
    name: 'cloud-wings-dev-error-log',
    configureServer(server) {
      server.middlewares.use('/__dev/error', (req, res) => {
        if (req.method === 'GET') {
          res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
          res.end(fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '');
          return;
        }
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        let body = '';
        let exceeded = false;
        req.on('data', (chunk: Buffer) => {
          body += chunk.toString('utf8');
          if (body.length > 65536) {
            exceeded = true;
            req.destroy();
          }
        });
        req.on('end', () => {
          if (exceeded || !body.trim()) {
            res.statusCode = exceeded ? 413 : 400;
            res.end();
            return;
          }
          try {
            const payload = JSON.parse(body) as { source?: string; message?: string };
            const line = JSON.stringify({ receivedAt: new Date().toISOString(), ...payload });
            fs.appendFileSync(logPath, `${line}\n`, 'utf8');
            console.error(
              `\x1b[31m[dev-error]\x1b[0m [${payload.source ?? 'runtime'}] ${payload.message ?? '(no message)'}`
            );
            res.statusCode = 204;
            res.end();
          } catch {
            res.statusCode = 400;
            res.end();
          }
        });
      });
    },
  };
}

const VENDOR_CHUNK_RE = /[\\/]node_modules[\\/](react|react-dom|scheduler|lucide-react)[\\/]/;
const GAME_DATA_RE = /[\\/]src[\\/](data|balance)[\\/]/;
const GAME_AUDIO_RE = /[\\/]src[\\/]audio[\\/]/;
const MAP_STYLES_RE =
  /[\\/]src[\\/]engine[\\/](mapPostProcessor|mapStyleShaders|mapStyleConfig|pixelTileBakery|storybookTileBakery)\./;
const GAME_ART_RE = /[\\/]src[\\/]art[\\/]/;
const MEDIA_EXPORT_RE =
  /[\\/]src[\\/]game[\\/](postcard|postcardPortrait|postcardExpedition|canvasRecorder|skywritingSvg|skywritingAutopilot)\./;

function toySdkInjectPlugin(): Plugin {
  return {
    name: 'cloud-wings-inject-toy-sdk',
    transformIndexHtml(html) {
      return html.replace(
        '</head>',
        '    <script src="//s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js"></script>\n  </head>'
      );
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  resolve: {
    alias: {
      '@platform-impl': platformImplPath,
    },
  },
  plugins: [
    react(),
    serveRootScenesPlugin(),
    devErrorLogPlugin(),
    ...(platformTarget === 'bilibili-toy' ? [toySdkInjectPlugin()] : []),
    ...(process.env.VITE_TARGET === 'cloudflare' ? [cloudflare()] : []),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (VENDOR_CHUNK_RE.test(id)) return 'vendor';
          if (GAME_DATA_RE.test(id)) return 'game-data';
          if (GAME_AUDIO_RE.test(id)) return 'game-audio';
          if (MAP_STYLES_RE.test(id)) return 'map-styles';
          if (GAME_ART_RE.test(id)) return 'game-art';
          if (MEDIA_EXPORT_RE.test(id)) return 'media-export';
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5174,
  },
  preview: {
    host: '127.0.0.1',
    port: 4174,
  },
});
