#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..');
const DEFAULT_TILES_DIR = path.join(PROJECT_ROOT, 'dist-tiles');
const DEFAULT_ACCOUNT_ID = '';
const DEFAULT_BUCKET = 'sky-beijing-tiles';
const DEFAULT_ENDPOINT = 'https://isometric-beijing.anyfile.top/__r2_batch_upload';
const CF_CONFIG_PATH = path.join(
  os.homedir(),
  'Library/Preferences/cloudflare/config/default.json'
);

function parseArgs(argv) {
  const opts = {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID || DEFAULT_ACCOUNT_ID,
    bucket: process.env.CF_R2_BUCKET || DEFAULT_BUCKET,
    endpoint: process.env.CF_TILE_UPLOAD_URL || DEFAULT_ENDPOINT,
    uploadToken: process.env.TILE_UPLOAD_TOKEN || '',
    dir: DEFAULT_TILES_DIR,
    batchFiles: 40,
    batchMaxBytes: 4 * 1024 * 1024,
    concurrency: 8,
    force: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--account-id') opts.accountId = argv[++i];
    else if (arg === '--bucket') opts.bucket = argv[++i];
    else if (arg === '--endpoint') opts.endpoint = argv[++i];
    else if (arg === '--token') opts.uploadToken = argv[++i];
    else if (arg === '--dir') opts.dir = path.resolve(argv[++i]);
    else if (arg === '--concurrency') opts.concurrency = Math.max(1, Number(argv[++i]) || 8);
    else if (arg === '--force') opts.force = true;
  }
  return opts;
}

async function getCfBearerToken() {
  if (process.env.CLOUDFLARE_API_TOKEN) return process.env.CLOUDFLARE_API_TOKEN;
  execFileSync('cf', ['auth', 'whoami'], { stdio: 'ignore' });
  const raw = JSON.parse(await fs.readFile(CF_CONFIG_PATH, 'utf8'));
  return raw.oauth_token;
}

async function walkFiles(rootDir, currentDir = rootDir, out = []) {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  for (const ent of entries) {
    if (ent.name === '.DS_Store') continue;
    const fullPath = path.join(currentDir, ent.name);
    if (ent.isDirectory()) {
      await walkFiles(rootDir, fullPath, out);
    } else if (ent.isFile()) {
      const stat = await fs.stat(fullPath);
      const key = path.relative(rootDir, fullPath).split(path.sep).join('/');
      out.push({ fullPath, key, size: stat.size });
    }
  }
  return out;
}

async function listRemoteObjects(accountId, bucket, token) {
  const existing = new Map();
  let cursor = null;
  for (;;) {
    const url = new URL(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/r2/buckets/${bucket}/objects`
    );
    url.searchParams.set('per_page', '1000');
    if (cursor) url.searchParams.set('cursor', cursor);
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(`Failed to list R2 objects: HTTP ${res.status} ${await res.text()}`);
    }
    const json = await res.json();
    const items = Array.isArray(json.result) ? json.result : [];
    for (const item of items) {
      existing.set(item.key, Number(item.size));
    }
    cursor = json.result_info?.cursor || null;
    if (!cursor || items.length === 0) break;
  }
  return existing;
}

function makeBatches(files, maxFiles, maxBytes) {
  const batches = [];
  let cur = [];
  let curBytes = 0;
  for (const f of files) {
    if (cur.length > 0 && (cur.length >= maxFiles || curBytes + f.size > maxBytes)) {
      batches.push(cur);
      cur = [];
      curBytes = 0;
    }
    cur.push(f);
    curBytes += f.size;
  }
  if (cur.length > 0) batches.push(cur);
  return batches;
}

async function packBatch(batch) {
  const parts = [];
  let total = 0;
  for (const file of batch) {
    const keyBuf = Buffer.from(file.key, 'utf8');
    const dataBuf = await fs.readFile(file.fullPath);
    const header = Buffer.allocUnsafe(2);
    header.writeUInt16BE(keyBuf.length, 0);
    const lenBuf = Buffer.allocUnsafe(4);
    lenBuf.writeUInt32BE(dataBuf.length, 0);
    parts.push(header, keyBuf, lenBuf, dataBuf);
    total += 2 + keyBuf.length + 4 + dataBuf.length;
  }
  return Buffer.concat(parts, total);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.uploadToken) {
    throw new Error('TILE_UPLOAD_TOKEN (or --token) is required.');
  }

  console.log(`[sync-r2] scanning ${opts.dir} -> ${opts.endpoint}`);
  const localFiles = await walkFiles(opts.dir);
  const remoteMap = opts.force
    ? new Map()
    : await listRemoteObjects(opts.accountId, opts.bucket, await getCfBearerToken());

  const pending = localFiles.filter((f) => remoteMap.get(f.key) !== f.size);
  console.log(
    `[sync-r2] total=${localFiles.length} alreadySynced=${localFiles.length - pending.length} toUpload=${pending.length}`
  );
  if (pending.length === 0) return;

  const batches = makeBatches(pending, opts.batchFiles, opts.batchMaxBytes);
  console.log(`[sync-r2] uploading ${pending.length} files in ${batches.length} batches (concurrency=${opts.concurrency})`);

  const startMs = Date.now();
  let nextIdx = 0;
  let uploadedFiles = 0;
  let doneBatches = 0;
  let failedBatches = 0;

  async function uploadBatch(batch) {
    const payload = await packBatch(batch);
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      try {
        const res = await fetch(opts.endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${opts.uploadToken}`,
            'Content-Type': 'application/octet-stream',
          },
          body: payload,
        });
        if (res.ok) return true;
        if ((res.status === 429 || res.status >= 500) && attempt < 5) {
          await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
          continue;
        }
        throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      } catch (err) {
        if (attempt === 5) {
          console.error(`[sync-r2] batch failed (${batch.length} files): ${err.message}`);
          return false;
        }
        await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
      }
    }
    return false;
  }

  const workers = Array.from({ length: Math.min(opts.concurrency, batches.length) }, async () => {
    for (;;) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= batches.length) break;
      const batch = batches[idx];
      const ok = await uploadBatch(batch);
      doneBatches += 1;
      if (ok) uploadedFiles += batch.length;
      else failedBatches += 1;
      if (doneBatches % 40 === 0 || doneBatches === batches.length) {
        const sec = ((Date.now() - startMs) / 1000).toFixed(1);
        const rate = (uploadedFiles / Math.max(0.1, (Date.now() - startMs) / 1000)).toFixed(0);
        console.log(
          `[sync-r2] batches=${doneBatches}/${batches.length} files=${uploadedFiles}/${pending.length} fail=${failedBatches} ${sec}s (${rate} files/s)`
        );
      }
    }
  });

  await Promise.all(workers);
  if (failedBatches > 0) {
    process.exitCode = 1;
    throw new Error(`[sync-r2] finished with ${failedBatches} failed batches`);
  }
  console.log(
    `[sync-r2] done: uploaded ${uploadedFiles} files in ${((Date.now() - startMs) / 1000).toFixed(1)}s`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
