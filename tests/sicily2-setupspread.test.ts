// Sicily II 시나리오 배치표 'within N hex': 중심 헥스의 유닛마다 범위를 기록
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';
import { SETUP_SPREAD, setupMove } from '../src/rules/sicily2/setupspread';
import { sicilyPeek } from '../src/rules/sicily2/state';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));
const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
const counters = read('data/sicily2/counters.json');

describe('Sicily II: 배치표 within N hex', () => {
  for (const id of ['sicily2-1a', 'sicily2-2a', 'sicily2-3b', 'sicily2-4a', 'sicily2-5b', 'sicily2-6b']) {
    it(`${id}: 모든 within 중심 헥스에 기록된 유닛이 있음`, () => {
      const s = buildSicily2Scenario(read(`data/sicily2/scenarios/${id}.json`), counters, map, { seed: 1 });
      const rec = sicilyPeek(s).setupSpread ?? {};
      for (const [side, hex, r] of SETUP_SPREAD[id[8]!]!) {
        const us = s.units.filter((u) => u.side === side && u.hex === hex && !u.dead);
        expect(us.length, `${side} ${hex}`).toBeGreaterThan(0);
        for (const u of us) expect(rec[u.id]).toEqual([hex, r]);
      }
    });
  }
  it('게임 전 배치 중에만 범위를 돌려줌', () => {
    const s = buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-4a.json'), counters, map, { seed: 1 });
    const u = s.units.find((x) => x.hex === '50.19' && x.side === 'axis')!;
    s.setupPhase = { order: ['axis', 'allied'], idx: 0 };
    expect(setupMove(s, u)).toEqual({ center: '50.19', radius: 2 });
    s.setupPhase = undefined;
    expect(setupMove(s, u)).toBeNull();
    const other = s.units.find((x) => x.hex === '52.24')!;
    s.setupPhase = { order: ['axis', 'allied'], idx: 0 };
    expect(setupMove(s, other)).toBeNull();
  });
});

describe('Sicily II: within N hex 실제 배치', () => {
  it('시나리오 4: 50.19 넘침을 막고, 범위 안으로 옮기면 배치 완료', async () => {
    const { beginGame, finishSetupSide, autoSetupAll, setupMoveTargets, setupOverstack } = await import('../src/engine/state');
    const { applyCommand, cmd } = await import('../src/engine/commands');
    const { SICILY2_RULES } = await import('../src/rules/sicily2');
    const ctx = { map, rules: SICILY2_RULES };
    const s0 = beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-4a.json'), counters, map, { seed: 1 }));
    expect(s0.setupPhase?.order[s0.setupPhase.idx]).toBe('axis');
    expect(() => finishSetupSide(s0, ctx)).toThrow(/50\.19/);
    const u = s0.units.find((x) => x.hex === '50.19' && x.side === 'axis')!;
    const to = [...setupMoveTargets(ctx, s0, [u.id])!].find((h) => h !== '50.19')!;
    const s1 = applyCommand(ctx, s0, cmd('setupMove', [u.id], to));
    expect(s1.units.find((x) => x.id === u.id)!.hex).toBe(to);
    const s2 = autoSetupAll(ctx, s0);
    expect(s2.setupPhase).toBeUndefined();
    expect(setupOverstack(ctx, s2, 'axis')).toEqual([]);
  });
});
