import { defineConfig } from 'vitest/config';

// 效能測試（NFR-001）單獨執行，避免和其他測試同時跑而計時失準
export default defineConfig({
  test: {
    include: ['tests/perf/**/*.test.ts'],
    environment: 'node',
    env: { VITE_SEED: 'test' },
    fileParallelism: false,
  },
});
