import { defineConfig } from 'vite';

// 오래 걸리는 점검: 모든 시나리오를 끝까지 진행, 무작위 자동 플레이 (npm run test:smoke)
export default defineConfig({
  test: { include: ['tests/smoke/**/*.test.ts'] },
} as any);
