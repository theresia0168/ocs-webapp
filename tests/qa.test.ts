// QA 점검 항목: 상황이 만들어지는지, 시작 때는 아직 확인 안 됨, 시범 명령(demo)을 내면 확인됨
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { autoSetupAll, beginGame } from '../src/engine/state';
import { applyCommand } from '../src/engine/commands';
import { SICILY2_RULES } from '../src/rules/sicily2';
import type { Ctx } from '../src/engine/supply';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';
import { QA_ITEMS, QA_CHAPTERS, buildQaItem } from '../src/qa/items';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));
const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
const ctx: Ctx = { map, rules: SICILY2_RULES };
const base = autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-6b.json'), read('data/sicily2/counters.json'), map, { seed: 1 })));

describe('QA 점검 항목', () => {
  it('장마다 항목이 있고 id가 겹치지 않음', () => {
    expect(new Set(QA_ITEMS.map((i) => i.id)).size).toBe(QA_ITEMS.length);
    for (let c = 1; c <= QA_CHAPTERS.length; c++) expect(QA_ITEMS.some((i) => i.ch === c)).toBe(true);
  });
  it('br-art: 관측자가 쏘는 쪽과 같은 진영이라 관측 있음, br-nospot은 관측 없음', () => {
    for (const [id, spotted] of [['br-art', true], ['br-nospot', false]] as const) {
      const item = QA_ITEMS.find((i) => i.id === id)!;
      const { s, ref } = buildQaItem(item, ctx, base);
      const t = applyCommand(ctx, s, item.demo ? item.demo(s, ref)[0]! : QA_ITEMS.find((i) => i.id === 'br-art')!.demo!(s, ref)[0]!);
      expect(t.log.slice(ref.logFrom).join(' ').includes('관측 없음')).toBe(!spotted);
    }
  });
  for (const item of QA_ITEMS) {
    it(`${item.id}: 상황 만들기${item.check ? ' · 처음엔 미확인' : ''}${item.demo ? ' · 시범 명령으로 확인됨' : ''}`, () => {
      const { s, ref } = buildQaItem(item, ctx, base);
      if (item.check) expect(item.check(s, ref)).toBe(false);
      if (item.demo) {
        let t = s;
        for (const c of item.demo(t, ref)) t = applyCommand(ctx, t, c);
        expect(item.check!(t, ref)).toBe(true);
      }
    });
  }
});
