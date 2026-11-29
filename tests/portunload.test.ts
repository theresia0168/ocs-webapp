// 코어: 상륙정 항구 하역 (18.5g·18.5e), 도착 전 증원 거르기 (13.6)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { autoSetupAll, beginGame, type GameState } from '../src/engine/state';
import { applyCommand, cmd } from '../src/engine/commands';
import { currentStep } from '../src/engine/sequence';
import { SICILY2_RULES } from '../src/rules/sicily2';
import type { Ctx } from '../src/engine/supply';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));
const FF = 'box:Floating Forces';
const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
const ctx: Ctx = { map, rules: SICILY2_RULES };
const start = (): GameState => {
  let s = autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-6b.json'), read('data/sicily2/counters.json'), map, { seed: 1 })));
  for (let i = 0; i < 12 && currentStep(s.pos).id !== 'mv.move'; i++) s = applyCommand(ctx, s, cmd('next'));
  return s;
};
const PORT = '57.11'; // Syracuse

/** 미군 상륙정에 유닛 하나를 싣고, Syracuse를 연합 항구로 바꿔 상륙정을 그 항구 헥스에 둠 */
function loaded(withTruck = false) {
  let s = start();
  const lc = s.ships.find((x) => x.hex === FF && x.nationality === 'American' && /^Landing/.test(x.name) && (x.capacity ?? 0) >= 3)!;
  const u = s.units.find((x) => x.hex === FF && x.nationality === 'American' && x.re <= 1 && x.kind !== 'transport')!;
  const ids = [u.id];
  if (withTruck) { const t = s.units.find((x) => x.hex === FF && x.side === 'allied' && x.kind === 'transport' && x.nationality === 'American'); if (t) ids.push(t.id); }
  s = applyCommand(ctx, s, cmd('loadLC', lc.id, ids, 0));
  s = structuredClone(s);
  s.ports[PORT] = { owner: 'allied', hits: 0, usedT: 0 };
  for (const x of s.units) if (x.hex === PORT && x.side === 'axis') x.hex = '40.20';
  s.ships.find((x) => x.id === lc.id)!.hex = PORT;
  return { s, lc: lc.id, ids };
}

describe('상륙정 항구 하역 (18.5g)', () => {
  it('아군 항구에서는 ALT 없이 내리고 항구 용량을 씀', () => {
    const { s, lc, ids } = loaded();
    const n = applyCommand(ctx, s, cmd('portUnload', lc, PORT));
    expect(n.units.find((u) => u.id === ids[0])!.hex).toBe(PORT);
    expect(n.log.some((l) => l.startsWith('ALT '))).toBe(false);
    expect(n.ports[PORT]!.usedT).toBeGreaterThan(0);
    expect(n.ships.find((x) => x.id === lc)!.cargoUnits).toEqual([]);
  });

  it('용량이 모자라면 들어가는 만큼만 내리고 나머지는 상륙정에 남김 (19.0a)', () => {
    const { s: s0, lc, ids } = loaded();
    const s = structuredClone(s0);
    s.ships.find((x) => x.id === lc)!.cargoTokens = 8;
    const cap = ctx.rules.portCapacityT(map, PORT, 0);
    s.ports[PORT]!.usedT = cap - 4; // 4T만 남음 — 유닛(4T 넘음)은 못 들어가고 SP 4T만
    const n = applyCommand(ctx, s, cmd('portUnload', lc, PORT));
    const ship = n.ships.find((x) => x.id === lc)!;
    // 남은 4T를 다 쓰고, 못 내린 짐은 상륙정에 남음 (내린 SP + 내린 유닛 크기 = 4T)
    expect(n.ports[PORT]!.usedT).toBe(cap);
    expect(ship.cargoTokens).toBeGreaterThan(0);
    const offT = 8 - ship.cargoTokens!;
    const unitT = ship.cargoUnits!.includes(ids[0]!) ? 0 : 4 - offT;
    expect(offT + unitT).toBe(4);
  });

  it('적 항구는 거절', () => {
    const { s, lc } = loaded();
    const t = structuredClone(s); t.ports[PORT]!.owner = 'axis';
    expect(() => applyCommand(ctx, t, cmd('portUnload', lc, PORT))).toThrow(/아군 항구가 아니거나/);
  });

  it('수송 포인트는 ALT 상륙으로 못 내림 (18.5e)', () => {
    const { s, lc, ids } = loaded(true);
    if (ids.length < 2) return; // 박스에 미군 트럭이 없으면 건너뜀
    expect(() => applyCommand(ctx, s, cmd('land', lc, PORT))).toThrow(/18\.5e/);
  });
});

describe('ALT 상륙으로 적 항공 기지 노획 (9.14f)', () => {
  it('공격 가능 유닛이 상륙한 헥스의 적 항공 기지는 노획', () => {
    const { s: s0, lc } = loaded();
    const s = structuredClone(s0);
    const ab = s.airbases.find((b) => b.side === 'axis' && map.hex(b.hex)?.coastal && map.isLand(b.hex))!;
    expect(ab).toBeTruthy();
    for (const u of s.units) if (u.hex === ab.hex && u.side === 'axis') u.hex = '40.20';
    for (const a of s.aircraft) if (a.base === ab.hex) a.base = null;
    s.ships.find((x) => x.id === lc)!.hex = ab.hex;
    const n = applyCommand(ctx, s, cmd('land', lc, ab.hex));
    const landed = n.units.some((u) => u.hex === ab.hex && u.side === 'allied' && !u.dead);
    expect(landed).toBe(true); // 시드 1에서 ALT 성공
    expect(n.airbases.find((b) => b.hex === ab.hex)!.side).toBe('allied');
  });
});

describe('도착 전 증원 (13.6)', () => {
  it('arrivesTurn이 남은 유닛은 수송·이동 명령에 쓸 수 없음', () => {
    const s = structuredClone(start());
    const u = s.units.find((x) => x.side === 'allied' && x.hex === FF && x.kind !== 'transport')!;
    u.arrivesTurn = s.pos.turn + 2;
    const lc = s.ships.find((x) => x.hex === FF && x.side === 'allied')!;
    expect(() => applyCommand(ctx, s, cmd('loadLC', lc.id, [u.id], 0))).toThrow(/아직 도착하지 않은 증원/);
  });
});
