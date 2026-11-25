// Case Blue + GBII 전용 코드가 코어와 섞이지 않는지 지키는 경계 검사.
//  - 코어(엔진·화면·네트워크·저장)는 타이틀 모듈을 가져오지 않고, 타이틀 id로 갈라지지도 않는다
//  - 타이틀을 앱에 꽂는 곳은 src/titles.ts 하나
//  - 기능 모듈(repls·massive·markers·supplyTable)은 서로를 모른다 (바닥 모듈만 본다)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = `${dir}/${n}`;
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
});
const imports = (file: string): string[] => [...readFileSync(file, 'utf-8').matchAll(/(?:from|import\()\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);
const stripComments = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const TITLE = /(rules|scenarios)\/cbgb2/;
const all = walk('src');
const titleFiles = all.filter((f) => TITLE.test(f));
const core = all.filter((f) => !TITLE.test(f) && f !== 'src/titles.ts');

describe('Case Blue + GBII 모듈 경계', () => {
  it('코어는 타이틀 모듈을 가져오지 않는다 (꽂는 곳은 titles.ts뿐)', () => {
    expect(core.length).toBeGreaterThan(20);
    const bad = core.flatMap((f) => imports(f).filter((i) => /cbgb2/.test(i)).map((i) => `${f} → ${i}`));
    expect(bad).toEqual([]);
    expect(imports('src/titles.ts').some((i) => /rules\/cbgb2/.test(i))).toBe(true);
  });

  it('코어 코드는 타이틀 id로 갈라지지 않는다', () => {
    const bad = core.filter((f) => /['"](cbgb2|caseblue|gb2)['"]/.test(stripComments(readFileSync(f, 'utf-8'))));
    expect(bad).toEqual([]);
  });

  it('타이틀 규칙은 엔진과 자기 폴더만 본다 (화면·네트워크·저장을 모른다)', () => {
    const rules = titleFiles.filter((f) => f.startsWith('src/rules/cbgb2/'));
    expect(rules.length).toBeGreaterThan(8);
    const bad = rules.flatMap((f) => imports(f).filter((i) => !i.startsWith('./') && !i.startsWith('../../engine/')).map((i) => `${f} → ${i}`));
    expect(bad).toEqual([]);
  });

  it('기능 모듈은 서로를 모른다', () => {
    // 바닥 모듈: 누구나 봐도 되는 것. supplyTable의 주공 표는 보충표(세트 배정)가 함께 쓴다
    const base = new Set(['./calendar', './state', './feature', './area', './weather', './rebuild', './places', './control', './redAirForce', './noRetreat']);
    const allowed: Record<string, string[]> = { repls: ['./supplyTable'], massive: [], markers: [], supplyTable: [], winter41: [], moscow: [], victory: ['./strategic'], stalin: [], strategic: [], tankCorps: [] };
    for (const [name, extra] of Object.entries(allowed)) {
      const local = imports(`src/rules/cbgb2/${name}.ts`).filter((i) => i.startsWith('./'));
      expect(local.filter((i) => !base.has(i) && !extra.includes(i)), name).toEqual([]);
    }
    // 바닥 모듈은 기능을 모른다
    for (const b of ['calendar', 'state', 'feature', 'area', 'weather', 'rebuild', 'places', 'control', 'redAirForce', 'noRetreat']) {
      expect(imports(`src/rules/cbgb2/${b}.ts`).filter((i) => /\.\/(repls|massive|markers|supplyTable|winter41|moscow|victory|stalin|strategic|tankCorps|index)$/.test(i)), b).toEqual([]);
    }
  });
});
