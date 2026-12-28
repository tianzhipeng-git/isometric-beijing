import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './cloudflare/worker.ts' with { type: 'cf-worker' };

export default defineConfig({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
  worker: {
    name: 'sky-beijing',
    entrypoint,
    compatibilityDate: '2026-12-17',
    domains: ['isometric-beijing.anyfile.top'],
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/scenes/*', '/__r2_batch_upload'],
    },
    env: {
      TILES: bindings.r2({ name: 'sky-beijing-tiles' }),
    },
    observability: {
      enabled: true,
    },
  },
});
