import type { ExportedHandler, R2Bucket } from '@cloudflare/workers-types';

interface Env {
  TILES: R2Bucket;
  TILE_UPLOAD_TOKEN?: string;
}

const MIME_TYPES: Record<string, string> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.dzi': 'application/xml; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

function guessContentType(key: string): string {
  const dot = key.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  return MIME_TYPES[key.slice(dot).toLowerCase()] ?? 'application/octet-stream';
}

async function handleBatchUpload(request: Request, env: Env): Promise<Response> {
  const secret = env.TILE_UPLOAD_TOKEN;
  if (!secret || request.method !== 'POST') {
    return new Response('Not Found', { status: 404 });
  }
  const auth = request.headers.get('Authorization');
  if (auth !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 });
  }

  // Binary batch format: repeated [u16be keyLen][key utf8][u32be dataLen][data bytes]
  const buf = new Uint8Array(await request.arrayBuffer());
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const decoder = new TextDecoder();
  const puts: Promise<unknown>[] = [];
  let offset = 0;

  while (offset < buf.byteLength) {
    if (offset + 2 > buf.byteLength) return new Response('Malformed batch', { status: 400 });
    const keyLen = view.getUint16(offset);
    offset += 2;
    if (offset + keyLen + 4 > buf.byteLength) return new Response('Malformed batch', { status: 400 });
    const key = decoder.decode(buf.subarray(offset, offset + keyLen));
    offset += keyLen;
    const dataLen = view.getUint32(offset);
    offset += 4;
    if (offset + dataLen > buf.byteLength) return new Response('Malformed batch', { status: 400 });
    const data = buf.slice(offset, offset + dataLen);
    offset += dataLen;

    puts.push(
      env.TILES.put(key, data, {
        httpMetadata: { contentType: guessContentType(key) },
      })
    );
  }

  await Promise.all(puts);
  return Response.json({ uploaded: puts.length });
}

async function handleSceneRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const url = new URL(request.url);
  let key: string;
  try {
    key = decodeURIComponent(url.pathname.slice('/scenes/'.length));
  } catch {
    return new Response('Bad Request', { status: 400 });
  }
  if (!key || key.includes('..') || key.startsWith('/')) {
    return new Response('Forbidden', { status: 403 });
  }

  const cache = caches.default;
  const cacheKey = new Request(url.toString(), { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) {
    if (request.method === 'HEAD') {
      return new Response(null, { status: cached.status, headers: cached.headers });
    }
    return cached;
  }

  const object =
    request.method === 'HEAD' ? await env.TILES.head(key) : await env.TILES.get(key);
  if (!object) {
    return new Response('Not Found', { status: 404 });
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', guessContentType(key));
  }
  headers.set('ETag', object.httpEtag);
  const isManifest = key.endsWith('.json');
  headers.set(
    'Cache-Control',
    isManifest ? 'public, max-age=300' : 'public, max-age=31536000, immutable'
  );

  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }

  const response = new Response((object as R2ObjectBody).body, { status: 200, headers });
  ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === '/__r2_batch_upload') {
      return handleBatchUpload(request, env);
    }
    if (pathname.startsWith('/scenes/')) {
      return handleSceneRequest(request, env, ctx);
    }
    return new Response('Not Found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
