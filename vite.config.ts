import { defineConfig } from 'vite';

// 프로젝트 루트를 그대로 서빙한다. data/·assets/는 루트 기준 상대경로로 fetch한다.
// 개발 서버에서는 tools/hex-editor/도 같은 서버로 열 수 있다.
export default defineConfig({
  root: '.',
  publicDir: false,
  server: {
    port: 5173,
    watch: {
      // 헥스 편집기가 data/를 저장할 때마다 게임 화면이 새로고침되지 않도록 감시에서 뺀다.
      ignored: ['**/data/**', '**/assets/**', '**/docs/**'],
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    // 오래 걸리는 전체 진행·무작위 플레이 점검은 npm run test:smoke 로 따로
    exclude: ['tests/smoke/**', 'node_modules/**'],
  },
} as any);
