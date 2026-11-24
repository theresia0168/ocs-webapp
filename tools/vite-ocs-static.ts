// 빌드(dist/)를 그 폴더만으로 플레이할 수 있게 만드는 Vite 플러그인.
// - index.html을 더블클릭(file://)해도 열리게: 스크립트를 모듈이 아닌 일반 스크립트(iife, defer)로, 상대 경로(base ./)로.
// - data/·assets/를 dist/로 복사. JSON은 같은 이름 + '.js'로 바꿔 넣음 (src/loadData.ts가 <script>로 읽음).
// - OCS_DATA_DIRS='sicily2,cbgb2' 처럼 주면 그 타이틀 폴더만 넣음 (없으면 전부).
// 개발 서버(npm run dev)에는 쓰이지 않는다.

import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

const COPY = ['data', 'assets/maps', 'assets/counters', 'assets/charts'];

function wanted(rel: string, dirs: string[] | null): boolean {
  if (!dirs) return true;
  const [top, sub, name] = rel.split('/');
  if (top === 'data') return dirs.includes(sub!);
  if (top === 'assets' && (sub === 'counters' || sub === 'maps')) return dirs.some((d) => name === d || name!.startsWith(d + '_'));
  return true; // 차트(규칙 공통)
}

function copyTree(root: string, out: string, rel: string, dirs: string[] | null, stat: { files: number; bytes: number }): void {
  const src = path.join(root, rel);
  if (!fs.existsSync(src)) return;
  if (fs.statSync(src).isDirectory()) {
    for (const f of fs.readdirSync(src)) copyTree(root, out, `${rel}/${f}`, dirs, stat);
    return;
  }
  if (!wanted(rel, dirs)) return;
  const dst = path.join(out, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (rel.endsWith('.json')) {
    // 검증 겸 한 번 읽어 다시 씀 — JSON.parse('…')가 큰 객체 리터럴보다 빨리 읽힌다
    const json = JSON.stringify(JSON.parse(fs.readFileSync(src, 'utf8')));
    // ASCII만으로 (한글 → \uXXXX): <script>로 읽으므로 페이지의 문자 인코딩과 상관없이 같게 읽히도록
    const js = `__ocsData(${JSON.stringify(rel)},JSON.parse(${JSON.stringify(json)}));\n`
      .replace(/[\u0080-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    fs.writeFileSync(dst + '.js', js);
    stat.bytes += js.length;
  } else {
    fs.copyFileSync(src, dst);
    stat.bytes += fs.statSync(dst).size;
  }
  stat.files++;
}

export function ocsStatic(): Plugin {
  let root = '';
  let outDir = '';
  return {
    name: 'ocs-static',
    apply: 'build',
    config: () => ({
      base: './',
      build: {
        modulePreload: false,
        rollupOptions: { output: { format: 'iife', inlineDynamicImports: true } },
      },
    }),
    configResolved(c) { root = c.root; outDir = path.resolve(c.root, c.build.outDir); },
    transformIndexHtml: {
      order: 'post',
      handler: (html) => html
        // file://에서는 모듈 스크립트·crossorigin 요청이 막힌다
        .replace(/<script type="module" crossorigin src=/g, '<script defer src=')
        .replace(/<script type="module" src=/g, '<script defer src=')
        .replace(/(<link rel="stylesheet")\s+crossorigin/g, '$1'),
    },
    closeBundle() {
      const dirs = process.env.OCS_DATA_DIRS?.split(',').map((x) => x.trim()).filter(Boolean) ?? null;
      const stat = { files: 0, bytes: 0 };
      for (const rel of COPY) copyTree(root, outDir, rel, dirs?.length ? dirs : null, stat);
      console.log(`ocs-static: 데이터·그림 ${stat.files}개 (${(stat.bytes / 1e6).toFixed(1)} MB) → ${path.relative(root, outDir)}/`);
    },
  };
}
