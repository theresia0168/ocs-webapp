import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { ocsStatic } from './tools/vite-ocs-static';

const version = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version;

// 프로젝트 루트를 그대로 서빙한다. data/·assets/는 루트 기준 상대경로로 읽는다 (src/loadData.ts).
// npm run build → dist/: 그 폴더만으로 플레이 (index.html 더블클릭도 됨, tools/vite-ocs-static.ts).
// 개발 서버에서는 tools/hex-editor/도 같은 서버로 열 수 있다.
export default defineConfig({
  root: '.',
  publicDir: false,
  plugins: [ocsStatic(), {
    // esbuild의 charset:'ascii'는 정규식 리터럴 속 한글(/^(증원|…)/ 등)은 그대로 둔다 — 마지막에 남은 비ASCII를 모두 \uXXXX로
    // (문자열·템플릿·정규식 어디서나 같은 뜻. BMP 밖 글자는 서로게이트 쌍으로)
    name: 'ascii-only-output',
    renderChunk(code: string) {
      return code.replace(/[^\x00-\x7f]/gu, (c: string) => {
        const cp = c.codePointAt(0)!;
        const u = (n: number) => '\\u' + n.toString(16).padStart(4, '0');
        if (cp <= 0xffff) return u(cp);
        const v = cp - 0x10000;
        return u(0xd800 + (v >> 10)) + u(0xdc00 + (v & 0x3ff));
      });
    },
  }],
  // 빌드한 JS를 ASCII만으로 (한글은 \uXXXX 이스케이프). index.html이 모듈이 아닌 <script defer>로 읽어서,
  // 페이지에 charset 선언이 없거나 다르면 한글이 깨져 정규식 오류로 앱 전체가 멈췄음
  esbuild: { charset: 'ascii' },
  // 온라인 대전 때 양쪽 버전 비교 (src/net/room.ts)
  define: { __APP_VERSION__: JSON.stringify(version) },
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
