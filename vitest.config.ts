import { defineConfig } from 'vitest/config';
// Many tests start real programs (Git, fake agents). Two files at a time: with three, a busy four-core PC slows them down until they time out.
export default defineConfig({ test: { env: { ATLAS_LANGUAGE: 'fr' }, unstubEnvs: true, maxWorkers: 2, testTimeout: 120_000, hookTimeout: 60_000, include: ['apps/*/test/**/*.test.ts'] } });
