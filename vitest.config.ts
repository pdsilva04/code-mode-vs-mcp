import { cloudflareTest } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      remoteBindings: false,
      miniflare: {
        compatibilityDate: '2026-08-01',
        compatibilityFlags: ['nodejs_compat'],
        workerLoaders: { LOADER: {} },
        bindings: { COMPANIES_HOUSE_API_KEY: 'test-key-not-real' },
      },
    } as any),
  ],
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 30000,
  },
});
