// Sicily II 3.2b Floating Forces 박스 적재, 1.10b 7월 10일 미군·영연방 상륙정 나눔 (시나리오 6)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { autoSetupAll, beginGame } from '../src/engine/state';
import { applyCommand, cmd } from '../src/engine/commands';
import { currentStep } from '../src/engine/sequence';
import { SICILY2_RULES } from '../src/rules/sicily2';
import type { Ctx } from '../src/engine/supply';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));
const FF = 'box:Floating Forces';

describe('시나리오 6 상륙정 (3.2b, 1.10b)', () => {
  const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
  const ctx: Ctx = { map, rules: SICILY2_RULES };
  const start = () => {
    let s = autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-6b.json'), read('data/sicily2/counters.json'), map, { seed: 1 })));
    for (let i = 0; i < 12 && currentStep(s.pos).id !== 'mv.move'; i++) s = applyCommand(ctx, s, cmd('next'));
    return s;
  };

  it('상륙정·LST·DUKW 포인트가 미군·영연방 정확히 반씩', () => {
    const s = start();
    const lc = s.ships.filter((x) => x.kind === 'landingCraft' && x.side === 'allied');
    for (const re of [/LST/, /^Landing Craft/]) {
      const g = lc.filter((x) => re.test(x.name));
      const us = g.filter((x) => x.nationality === 'American').reduce((a, x) => a + (x.capacity ?? 0), 0);
      const all = g.reduce((a, x) => a + (x.capacity ?? 0), 0);
      expect(all).toBeGreaterThan(0); expect(us * 2).toBe(all);
    }
    const dk = s.units.filter((u) => /DUKW/.test(u.name));
    expect(dk.filter((u) => u.nationality === 'American').length * 2).toBe(dk.length);
  });

  it('Floating Forces 박스에서 같은 몫의 유닛은 실리고, 다른 몫은 7월 10일에 거부·합치기도 거부', () => {
    const s = start();
    expect(currentStep(s.pos).id).toBe('mv.move');
    const usLC = s.ships.find((x) => x.hex === FF && x.nationality === 'American' && !/LST/.test(x.name))!;
    const cwLC = s.ships.find((x) => x.hex === FF && x.nationality === 'Commonwealth' && !/LST/.test(x.name))!;
    const fits = (nat: RegExp) => s.units.find((u) => u.side === 'allied' && u.hex === FF && nat.test(u.nationality ?? '') && u.re <= 1 && u.kind !== 'transport')!;
    const usU = fits(/American/), cwU = fits(/Commonwealth|British|Canadian/);
    expect(() => applyCommand(ctx, s, cmd('loadLC', usLC.id, [cwU.id], 0))).toThrow(/1\.10b/);
    const g = applyCommand(ctx, s, cmd('loadLC', usLC.id, [usU.id], 0));
    expect(g.ships.find((x) => x.id === usLC.id)!.cargoUnits).toContain(usU.id);
    expect(() => applyCommand(ctx, s, cmd('mergeLC', [usLC.id, cwLC.id]))).toThrow(/1\.10b/);
  });

  it('박스의 상륙정으로 NRP → 해안 → ALT 상륙, 박스의 DUKW도 상륙정이 되어 나감', () => {
    let s = start();
    const lc = s.ships.find((x) => x.hex === FF && x.nationality === 'American' && /^Landing/.test(x.name) && x.capacity === 3)!;
    const u = s.units.find((x) => x.hex === FF && x.nationality === 'American' && x.re <= 1 && x.kind !== 'transport')!;
    s = applyCommand(ctx, s, cmd('loadLC', lc.id, [u.id], 0));
    s = applyCommand(ctx, s, cmd('boxToMap', [], [lc.id], '37.05'));
    s = applyCommand(ctx, s, cmd('moveShip', lc.id, '37.08'));
    s = applyCommand(ctx, s, cmd('land', lc.id, '37.08'));
    expect(s.log.some((l) => l.startsWith('ALT 37.08'))).toBe(true);
    const dk = s.units.find((x) => /DUKW/.test(x.name) && x.hex === FF)!;
    s = applyCommand(ctx, s, cmd('dukwToSea', dk.id));
    const ship = s.ships.find((x) => x.dukwUnitId === dk.id)!;
    expect(ship.hex).toBe(FF);
    expect(ship.nationality).toBe(dk.nationality);
    s = applyCommand(ctx, s, cmd('boxToMap', [], [ship.id], '37.05'));
    expect(s.ships.find((x) => x.id === ship.id)!.hex).toBe('37.05');
  });

  it('3.2c B 연합 보병 사단은 3 RE로 세고, 3.2c A 박스에서는 분견대 불가·상륙 후 이동에는 가능', () => {
    let s = start();
    const div = s.units.find((x) => x.hex === FF && /^US \d+ ID$/.test(x.name))!;
    expect(div.transportRE).toBe(3);
    expect(() => applyCommand(ctx, s, cmd('breakdown', div.id))).toThrow(/3\.2c A/);
    const lc = s.ships.find((x) => x.hex === FF && x.nationality === 'American' && /^Landing/.test(x.name) && x.capacity === 3)!;
    s = applyCommand(ctx, s, cmd('loadLC', lc.id, [div.id], 0)); // 4 RE 사단이 3포인트 상륙정에 들어감
    s = applyCommand(ctx, s, cmd('boxToMap', [], [lc.id], '37.05'));
    s = applyCommand(ctx, s, cmd('moveShip', lc.id, '37.08'));
    s = applyCommand(ctx, s, cmd('land', lc.id, '37.08'));
    expect(s.log.filter((l) => l.startsWith('ALT 37.08')).length).toBe(1); // 3 RE 한 묶음 = 굴림 하나
    const d2 = s.units.find((x) => x.id === div.id)!;
    if (d2.dead || d2.mode === 'dg') return; // ALT 결과에 따라 (시드 고정이라 보통 성공)
    const g = applyCommand(ctx, s, cmd('breakdown', d2.id));
    const b = g.units.find((x) => x.breakdown && x.hex === '37.08')!;
    expect(b.ar).toBeLessThanOrEqual(d2.ar); // 20.0b
    expect(b.mpSpent).toBe(d2.mpSpent); // 같은 상륙 후 이동
  });
});

describe('ALT 수정자 (Sicily II ALT 표)', () => {
  const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
  const ctx: Ctx = { map, rules: SICILY2_RULES };
  const s0 = autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-6b.json'), read('data/sicily2/counters.json'), map, { seed: 1 })));
  const hex = '42.05';
  const val = (mods: Array<[string, number]>, re: RegExp) => mods.filter(([n]) => re.test(n)).reduce((a, [, v]) => a + v, 0);

  it('사거리 안 함포 25 이상이면 +1, 미만이면 0과 합계 표시', () => {
    const s = structuredClone(s0);
    const far = SICILY2_RULES.altModifiers(s, map, hex, 'allied', []);
    expect(val(far, /함포/)).toBe(0);
    expect(far.some(([n]) => /함포 0 \(25 미만\)/.test(n))).toBe(true);
    const war = s.ships.filter((x) => x.side === 'allied' && !x.dead && x.barrage > 0);
    let bp = 0;
    for (const sh of war) { if (bp >= 25) break; sh.hex = '42.04'; bp += sh.barrage; }
    expect(val(SICILY2_RULES.altModifiers(s, map, hex, 'allied', []), /함포/)).toBe(1);
  });

  it('짐이 모두 코만도(Cdo)·해병(RM)이면 +1, 다른 유닛이 섞이면 없음', () => {
    const s = structuredClone(s0);
    const cdo = s.units.filter((u) => u.side === 'allied' && /\bCdo\b|\bRM\b/.test(u.name));
    expect(cdo.length).toBeGreaterThan(0);
    expect(val(SICILY2_RULES.altModifiers(s, map, hex, 'allied', cdo), /코만도/)).toBe(1);
    const other = s.units.find((u) => u.side === 'allied' && / ID$/.test(u.name))!; // 보병 사단 (레인저·SAS도 이제 코만도, DUKW는 판정에서 빠지므로)
    expect(val(SICILY2_RULES.altModifiers(s, map, hex, 'allied', [...cdo, other]), /코만도/)).toBe(0);
  });
});
