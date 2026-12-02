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

describe('ALT 묶음마다 (18.5f)', () => {
  it('수정치는 묶음마다 따로 받고, 실패·혼합 묶음 몫만큼 상륙정이 줄어듦', async () => {
    const { amphibiousLanding } = await import('../src/engine/logistics');
    const s = structuredClone(start());
    const lc = s.ships.find((x) => x.hex === FF && x.side === 'allied' && /^Landing/.test(x.name))!;
    const { cargoRE } = await import('../src/engine/units');
    // 3 RE 묶음이 둘 이상 되게 (18.5f B) — 박스의 연합 전투 유닛을 3 RE가 넘을 때까지
    const pool = s.units.filter((u) => u.side === 'allied' && u.hex === FF && u.kind !== 'transport' && cargoRE(u) > 0 && cargoRE(u) <= 3);
    const cargo: typeof pool = []; let re = 0;
    for (const u of pool) { if (re > 3) break; cargo.push(u); re += cargoRE(u); }
    expect(re).toBeGreaterThan(3);
    lc.capacity = 6; lc.cargoUnits = cargo.map((u) => u.id); lc.cargoTokens = 0;
    for (const u of cargo) { u.hex = null; (u as { onShip?: string }).onShip = lc.id; }
    const hex = '37.08'; lc.hex = hex;
    const seen: string[][] = [];
    // 첫 묶음은 무조건 성공(+20), 둘째 묶음은 무조건 실패(-20)
    const rules = { ...SICILY2_RULES, altModifiers: (_s: GameState, _m: unknown, _h: string, _sd: string, g: { id: string }[]) => { seen.push(g.map((u) => u.id)); return seen.length === 1 ? [['첫 묶음', 20]] as Array<[string, number]> : [['둘째 묶음', -20]] as Array<[string, number]>; } };
    const r = amphibiousLanding(s, { map, rules } as Ctx, lc.id, hex);
    expect(r.loads).toBeGreaterThanOrEqual(2);
    expect(seen.length).toBe(r.loads); // 묶음마다 한 번씩
    expect(r.rolls[0]!.res).toBe('ok'); expect(r.rolls[1]!.res).toBe('fail');
    expect(lc.dead).toBeFalsy();
    expect(lc.capacity).toBe(6 - Math.round(6 / r.loads)); // 실패 묶음 몫만 파괴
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

describe('함선 피해 (18.3d)', () => {
  type Sh = GameState['ships'][number];
  const ship = (dg: boolean, damaged = false): Sh => ({ id: 'X', name: '시험함', side: 'allied', kind: 'warship', hex: '10.10', dead: false, damaged, dg, protection: 1, barrage: 10 } as unknown as Sh);
  const fire = async (seed: number, t: Sh, strength = 12, others: Sh[] = []) => { const { antiShip } = await import('../src/engine/barrage'); const s = { rng: { seed }, log: [], ships: [t, ...others] } as unknown as GameState; antiShip(s, t, strength, 0); return s.log.join(' '); };
  const lc = (id: string, cap: number, dg: boolean, side = 'allied'): Sh => ({ id, name: id, side, kind: 'landingCraft', hex: '10.10', dead: false, damaged: false, dg, capacity: cap, protection: 1 } as unknown as Sh);
  it('상륙정을 쏘면 목표는 그 헥스 상륙정 중 무작위, 피격으로 용량을 넘는 짐은 무작위로 잃음 (18.3d)', async () => {
    const { antiShip } = await import('../src/engine/barrage');
    const { transportEquivalent } = await import('../src/engine/units');
    const picked = new Set<string>();
    let lostSeen = false;
    const s0 = start();
    for (let seed = 1; seed < 400 && !(lostSeen && picked.size === 2); seed++) {
      const s = structuredClone(s0);
      const u = s.units.find((x) => x.side === 'allied' && x.kind === 'combat' && !x.dead && transportEquivalent(x) === 1)!;
      u.hex = null; u.onShip = 'A';
      const A = lc('A', 2, false), B = lc('B', 2, false);
      A.cargoUnits = [u.id]; A.cargoTokens = 4; // 1 RE + 1 SP = 2
      s.ships = [A, B]; s.rng = { seed };
      antiShip(s, A, 12, 0);
      const hitA = A.capacity !== 2, hitB = B.capacity !== 2;
      if (hitA) picked.add('A'); if (hitB) picked.add('B');
      if (hitA && A.capacity === 1) {
        // 짐 2 → 용량 1: 유닛 또는 보급 1 SP 중 하나만 잃음
        const unitLost = s.units.find((x) => x.id === u.id)!.dead;
        expect(unitLost !== ((A.cargoTokens ?? 0) === 0)).toBe(true);
        expect(s.log.join(' ')).toMatch(/실린 짐 상실 \(무작위, 18\.3d\)/);
        lostSeen = true;
      }
      if (hitA && A.dead) expect(s.units.find((x) => x.id === u.id)!.dead).toBe(true); // 상륙정이 가라앉으면 짐도 모두
    }
    expect([...picked].sort()).toEqual(['A', 'B']); // 쏜 것은 A지만 B가 맞기도 함
    expect(lostSeen).toBe(true);
  });
  it('상륙정 피격: 1포인트를 잃고 그 헥스의 상륙정 모두 DG — 이미 DG인 상륙정은 피격 (18.3d B)', async () => {
    let seen = false;
    for (let seed = 1; seed < 3000 && !seen; seed++) {
      const t = lc('T', 3, false), calm = lc('C', 2, false), shaken = lc('S', 2, true), foe = lc('F', 2, false, 'axis');
      const war = ship(false);
      const log = await fire(seed, t, 12, [calm, shaken, foe, war]);
      if (!(t.capacity === 2 && calm.capacity === 2 && /1 피격/.test(log))) continue; // 무작위 목표가 T이고 피격 하나인 굴림만
      expect(t.dg).toBe(true);
      expect(calm.capacity).toBe(2); expect(calm.dg).toBe(true); // DG만
      expect(shaken.capacity).toBe(1); // 이미 DG → 피격 1 (그 피격의 DG가 다시 퍼짐)
      expect(foe.dg).toBe(false); expect(war.dg).toBe(false); // 다른 진영·상륙정 아닌 함선은 그대로
      expect(log).toMatch(/상륙정 모두 DG \(18\.3d B\).*S/);
      seen = true;
    }
    expect(seen).toBe(true);
  });
  it('DG 상태에서 피격 = 피격 + (DG+DG → 피격): 멀쩡한 함선도 한 번에 격침', async () => {
    let seen = false;
    for (let seed = 1; seed < 3000 && !seen; seed++) {
      const a = ship(false); await fire(seed, a);
      if (!(a.damaged && !a.dead)) continue; // DG 없을 때 피격 하나만 나온 굴림
      const b = ship(true); const log = await fire(seed, b);
      expect(b.dead).toBe(true);
      expect(log).toMatch(/DG 상태라/);
      seen = true;
    }
    expect(seen).toBe(true);
  });
  it('DG 상태에서 DG 결과(1/2의 실패 포함) = 피격 하나, 그 피격의 DG가 다시 붙음', async () => {
    let seen = false;
    for (let seed = 1; seed < 3000 && !seen; seed++) {
      const a = ship(false); await fire(seed, a, 4);
      if (!(a.dg && !a.damaged)) continue; // DG 없을 때 DG만 나온 굴림
      const b = ship(true); await fire(seed, b, 4);
      expect(b.damaged).toBe(true); expect(b.dead).toBe(false); expect(b.dg).toBe(true);
      const c = ship(true, true); await fire(seed, c, 4);
      expect(c.dead).toBe(true);
      seen = true;
    }
    expect(seen).toBe(true);
  });
});

describe('항공 보충 (13.5f)', () => {
  it('Air 1개 = 2스텝 — 1스텝 손실기 둘을 고치고, 남은 스텝은 같은 페이즈에', async () => {
    const { rebuildAircraft } = await import('../src/engine/reinforce');
    const s = structuredClone(start());
    // 연합 증원 페이즈로 (위치만), 같은 진영 묶음의 항공기 둘을 1스텝 손실로
    const PT = (await import('../src/engine/sequence')).PLAYER_TURN;
    s.pos = { ...s.pos, playerTurn: s.pos.firstPlayer === 'allied' ? 1 : 2, stepIndex: PT.findIndex((x) => x.id === 'reinforcement') };
    const planes = s.aircraft.filter((a) => a.side === 'allied' && !a.dead && a.base && a.nationality === s.aircraft.find((b) => b.side === 'allied' && !b.dead && b.base)!.nationality).slice(0, 2);
    expect(planes.length).toBe(2);
    for (const a of planes) a.stepsLost = 1;
    const ctx2 = ctx;
    const g = ctx2.rules.replGroupOf ? ctx2.rules.replGroupOf(planes[0]!.nationality) : null;
    if (g) { s.replsGroup = { ...(s.replsGroup ?? {}), [g]: { pax: 0, eq: 0, air: 1, choice: 0 } }; } else s.repls.allied = { pax: 0, eq: 0, air: 1, choice: 0 };
    rebuildAircraft(s, planes[0]!.id, planes[0]!.base!, ctx2);
    rebuildAircraft(s, planes[1]!.id, planes[1]!.base!, ctx2);
    expect(planes.every((a) => s.aircraft.find((x) => x.id === a.id)!.stepsLost === 0)).toBe(true);
    expect(() => rebuildAircraft(s, planes[0]!.id, planes[0]!.base!, ctx2)).toThrow();
  });
  it('훅 airRebuildBlocked: 타이틀이 막은 항공기는 보충이 있어도 재건 안 됨, 다른 항공기는 그대로 (예: CB 3.4e 근위)', async () => {
    const { rebuildAircraft } = await import('../src/engine/reinforce');
    const s = structuredClone(start());
    const PT = (await import('../src/engine/sequence')).PLAYER_TURN;
    s.pos = { ...s.pos, playerTurn: s.pos.firstPlayer === 'allied' ? 1 : 2, stepIndex: PT.findIndex((x) => x.id === 'reinforcement') };
    const planes = s.aircraft.filter((a) => a.side === 'allied' && !a.dead && a.base && a.nationality === s.aircraft.find((b) => b.side === 'allied' && !b.dead && b.base)!.nationality).slice(0, 2);
    for (const a of planes) a.stepsLost = 1;
    const g = ctx.rules.replGroupOf ? ctx.rules.replGroupOf(planes[0]!.nationality) : null;
    if (g) { s.replsGroup = { ...(s.replsGroup ?? {}), [g]: { pax: 0, eq: 0, air: 1, choice: 0 } }; } else s.repls.allied = { pax: 0, eq: 0, air: 1, choice: 0 };
    const bar = planes[0]!.id;
    const c2 = { ...ctx, rules: { ...ctx.rules, airRebuildBlocked: (_s: GameState, a: { id: string }) => (a.id === bar ? '근위 항공기는 보충으로 못 고침' : null) } };
    expect(() => rebuildAircraft(s, bar, planes[0]!.base!, c2)).toThrow(/근위 항공기/);
    rebuildAircraft(s, planes[1]!.id, planes[1]!.base!, c2);
    expect(s.aircraft.find((x) => x.id === planes[1]!.id)!.stepsLost).toBe(0);
    expect(s.aircraft.find((x) => x.id === bar)!.stepsLost).toBe(1);
  });
  it('훅 rebuildHqHexes: 2헥스 안에 HQ가 없어도 타이틀이 HQ처럼 치는 곳이 있으면 재건 (예: CB 4.5 스탈린)', async () => {
    const { rebuildUnit } = await import('../src/engine/reinforce');
    const s = structuredClone(start());
    const PT = (await import('../src/engine/sequence')).PLAYER_TURN;
    s.pos = { ...s.pos, playerTurn: s.pos.firstPlayer === 'allied' ? 1 : 2, stepIndex: PT.findIndex((x) => x.id === 'reinforcement') };
    for (const h of s.units) if (h.side === 'allied' && h.kind === 'hq') h.orientation = 'move'; // 쓸 수 있는 HQ 없음
    const { enemyZoc } = await import('../src/engine/movement');
    const zoc = enemyZoc(s, ctx.map, 'allied');
    const u = s.units.find((x) => x.side === 'allied' && x.kind === 'combat' && !x.dead && !x.noRebuild)!;
    const hex = [...ctx.map.hexes.keys()].find((h) => ctx.map.isLand(h) && !zoc.has(h) && !s.units.some((e) => e.side === 'axis' && e.hex === h))!;
    u.dead = true; u.hex = null;
    expect(() => rebuildUnit(s, ctx, u.id, hex)).toThrow(/전투 모드 HQ 필요/);
    const c2 = { ...ctx, rules: { ...ctx.rules, rebuildHqHexes: () => [{ hex, name: '스탈린' }] } };
    let err = '';
    try { rebuildUnit(s, c2, u.id, hex); } catch (e) { err = String(e); }
    expect(err).not.toMatch(/HQ 필요/); // HQ 검사는 지나감 (보충이 모자라면 그 이유로 막힐 수는 있음)
    if (!err) expect(s.log.join('\n')).toMatch(/재건 HQ 대신: 스탈린/);
  });
});

describe('방어 지형 표시 (9.4)', () => {
  it('어느 지형이든 같은 열·방어력이면 더 막힌 지형(도시)으로 표시', async () => {
    const { previewAttack } = await import('../src/engine/combat'); const { canAttack } = await import('../src/engine/units');
    const s = structuredClone(start());
    const def = s.units.find((u) => u.side === 'axis' && u.hex && !u.dead && u.kind !== 'transport')!;
    for (const u of s.units) if (u.hex === '34.07' || u.hex === '33.07') u.hex = '40.20';
    def.hex = '34.07';
    const att = s.units.filter((u) => u.side === 'allied' && !u.dead && u.kind !== 'transport' && u.hex === FF);
    for (const u of att) { u.hex = '33.07'; delete u.arrivesTurn; }
    expect(att.filter(canAttack).length).toBeGreaterThan(0);
    att.splice(0, att.length, ...att.filter(canAttack));
    const p = previewAttack(s, ctx, att.map((u) => u.id), '34.07');
    expect(p.defTerrain.cat).not.toBe('open');
  });
});

describe('전투 보급 기록 (12.4)', () => {
  it('낸 곳과 남은 양을 적고, 내부 비축이면 닿는 보급과 필요량을 적음', async () => {
    const { payAttackSupply } = await import('../src/engine/supply');
    const s = structuredClone(start());
    const u = s.units.find((x) => x.side === 'allied' && x.hex === FF && x.kind !== 'transport' && x.steps >= 1)!;
    for (const x of s.units) if (x.hex === '33.07') x.hex = '40.20';
    u.hex = '33.07'; delete u.arrivesTurn;
    s.dumps = s.dumps.filter((d) => d.hex !== '33.07');
    s.dumps.push({ id: 'dtest', side: 'allied', hex: '33.07', tokens: 7 });
    const n1 = payAttackSupply(s, ctx, [u]);
    expect(n1[0]).toMatch(/← 33\.07 .+ \(남은 /);
    s.dumps.find((d) => d.id === 'dtest')!.tokens = 0;
    const n2 = payAttackSupply(s, ctx, [u]);
    expect(n2[0]).toMatch(/내부 비축 사용 .+ — 닿는 보급/);
  });
});

describe('사령부와 함께 도착 (any HQ)', () => {
  it('같은 국적 사령부에 먼저, 둘이면 한 곳에 몰지 않음', async () => {
    const { placeArrivals } = await import('../src/engine/reinforce');
    const s = structuredClone(start());
    const hqs = s.units.filter((u) => u.side === 'allied' && u.kind === 'hq');
    const cw = hqs.filter((h) => h.nationality !== 'American'), us = hqs.filter((h) => h.nationality === 'American');
    expect(cw.length && us.length).toBeTruthy();
    cw.forEach((h, i) => { h.hex = ['40.10', '41.10'][i] ?? '42.10'; delete h.arrivesTurn; });
    us.forEach((h, i) => { h.hex = ['30.08', '31.08'][i] ?? '32.08'; delete h.arrivesTurn; });
    const ms = s.units.filter((u) => u.side === 'allied' && u.kind === 'transport').slice(0, 2);
    ms[0]!.nationality = cw[0]!.nationality; ms[1]!.nationality = cw[0]!.nationality;
    for (const m of ms) { m.hex = null; m.arriveWithHq = true; m.arrivesTurn = s.pos.turn; }
    placeArrivals(s, ctx, 'allied', []);
    const at = ms.map((m) => s.units.find((x) => x.id === m.id)!.hex);
    expect(at.every((h) => cw.some((c) => c.hex === h))).toBe(true);
    if (cw.length > 1) expect(at[0]).not.toBe(at[1]);
  });
});

describe('관측자 없는 이유 (10.0b, Sicily II 1.8a)', () => {
  it('인접 아군이 다른 진영뿐이면 1.8a로, 아무도 없으면 10.0b로 알림', async () => {
    const { noSpotterReason, spotterFaction } = await import('../src/engine/barrage');
    const s = structuredClone(start());
    const T = '40.07';
    const nb = map.neighbors(T);
    for (const u of s.units) if (u.hex && (u.hex === T || nb.includes(u.hex))) u.hex = '20.20';
    const en = s.units.find((u) => u.side === 'axis' && u.kind !== 'transport' && !u.dead)!; en.hex = T;
    const rn = spotterFaction(ctx, 'British');
    expect(noSpotterReason(s, map, T, 'allied', rn)).toMatch(/10\.0b/);
    const us = s.units.find((u) => u.side === 'allied' && u.nationality === 'American' && u.kind !== 'transport' && u.kind !== 'hq' && !u.dead)!;
    us.hex = nb.find((h) => map.isLand(h))!; delete us.arrivesTurn;
    expect(noSpotterReason(s, map, T, 'allied', rn)).toMatch(/미군 진영뿐 .*영연방.*1\.8a/);
    expect(noSpotterReason(s, map, T, 'allied', spotterFaction(ctx, 'American'))).toBeNull();
  });
});

describe('글라이더 착륙 (14.10a·e)', () => {
  it('글라이더를 끄는 수송기(+Gldr)가 없으면 글라이더 착륙 거절, 있으면 그 이유로는 거절하지 않음', async () => {
    const { towsGlider } = await import('../src/engine/air');
    const s = structuredClone(start());
    const tpts = s.aircraft.filter((a) => a.side === 'allied' && !a.dead && a.base && a.arrivesTurn === undefined && a.airType === 'T');
    const plain = tpts.find((a) => !towsGlider(a));
    const tow = s.aircraft.find((a) => a.side === 'allied' && towsGlider(a));
    expect(plain && tow).toBeTruthy();
    for (const a of [plain!, tow!]) { a.active = true; a.flown = false; a.base = plain!.base; a.dead = false; a.stepsLost = 0; delete a.arrivesTurn; }
    const target = '40.10';
    expect(() => applyCommand(ctx, s, cmd('mission', { type: 'drop', aircraftIds: [plain!.id], target, glider: true, cargoUnitIds: [] }))).toThrow(/14\.10e/);
    let err = '';
    try { applyCommand(ctx, s, cmd('mission', { type: 'drop', aircraftIds: [tow!.id], target, glider: true, cargoUnitIds: [] })); } catch (e) { err = String(e); }
    expect(err).not.toMatch(/14\.10e/);
  });
});

describe('선택 규칙 (게임 시작 때 고름)', () => {
  it('옛 저장은 규칙서 기본값, 고른 판은 고른 대로 — Sicily II 1.9c 전략 폭격기·CB 21.7', async () => {
    const { optionOn, featureOn } = await import('../src/engine/options');
    const { CBGB2_RULES } = await import('../src/rules/cbgb2');
    expect(featureOn({}, SICILY2_RULES, 'facilityOnlyAircraft')).toBe(true);
    expect(featureOn({ optionals: [] }, SICILY2_RULES, 'facilityOnlyAircraft')).toBe(false);
    expect(optionOn({ optionals: ['1.9c'] }, SICILY2_RULES, '1.9c')).toBe(true);
    expect(featureOn({}, CBGB2_RULES, 'revisedRebuilds')).toBe(false);
    expect(featureOn({ optionals: ['21.7'] }, CBGB2_RULES, 'revisedRebuilds')).toBe(true);
    // 1.9c를 끈 판: 전략 폭격기도 유닛 포격 임무 선언이 그 이유로는 거절되지 않음
    const s = structuredClone(start());
    const b17 = s.aircraft.find((a) => a.side === 'allied' && /B-17/.test(a.name))!;
    b17.active = true; b17.flown = false; b17.dead = false; delete b17.arrivesTurn; b17.base = b17.base ?? 'off:Tunisia';
    const tgt = s.airbases.find((b) => b.side === 'allied')?.hex ?? '57.09';
    const err = (st: GameState) => { try { applyCommand(ctx, st, cmd('mission', { type: 'transport', aircraftIds: [b17.id], target: tgt, cargoUnitIds: [] })); return ''; } catch (e) { return String(e); } };
    expect(err(s)).toMatch(/1\.9c/);
    s.optionals = [];
    expect(err(s)).not.toMatch(/1\.9c/);
  });
});

describe('21.2 Proportional Loss (선택 규칙)', () => {
  it('스텝을 잃은 여러 스텝 유닛: 9.11d 반감 대신 전투력 × 남은/원래 스텝 (반올림)', async () => {
    const { previewAttack, propStrength } = await import('../src/engine/combat');
    const { canAttack } = await import('../src/engine/units');
    const s = structuredClone(start());
    const ms = s.units.find((u) => u.side === 'allied' && u.steps >= 2 && u.faces.combat && (u.faces.combat.strength ?? 0) >= 6 && !u.dead)!;
    expect(ms).toBeTruthy();
    for (const u of s.units) if (u.hex === '34.07' || u.hex === '33.07') u.hex = '40.20';
    const d = s.units.find((u) => u.side === 'axis' && u.hex && !u.dead && u.kind !== 'transport')!; d.hex = '34.07';
    ms.hex = '33.07'; delete ms.arrivesTurn; ms.orientation = 'combat'; ms.stepsLost = 1; ms.mode = null;
    expect(canAttack(ms)).toBe(true);
    const base = ms.faces.combat!.strength;
    const keep = (ms.steps - 1) / ms.steps;
    expect(propStrength(ms)).toBe(Math.floor(base * keep + 0.5));
    const off = previewAttack(s, ctx, [ms.id], '34.07');
    s.optionals = ['21.2'];
    const on = previewAttack(s, ctx, [ms.id], '34.07');
    // 지형 배수는 같으니 비율로 비교: 9.11d는 1/2, 21.2는 2/3(반올림)
    expect(on.att / off.att).toBeCloseTo(Math.floor(base * keep + 0.5) / (base / 2), 5);
  });
});

describe('21.4 Long Range Air (선택 규칙)', () => {
  it('항속 1/2보다 멀리 나는 기체: 표시·공중전 등급 −1, 포격 열 왼쪽 1', async () => {
    const { acRating, towsGlider } = await import('../src/engine/air');
    const { resolveUnitBarrage } = await import('../src/engine/barrage');
    const s0 = structuredClone(start());
    // 시나리오 6 시작에는 섬에 연합 기지가 없음 — 시험용 기지 둘
    for (const h of ['40.10', '46.10']) { s0.airbases = s0.airbases.filter((b) => b.hex !== h); s0.airbases.push({ hex: h, side: 'allied', level: 2 } as (typeof s0.airbases)[number]); for (const u of s0.units) if (u.hex === h) u.hex = '20.20'; }
    const bases = ['40.10', '46.10'];
    const tp = s0.aircraft.find((a) => a.side === 'allied' && a.airType === 'T' && !towsGlider(a) && !a.dead)!;
    const { airDistance } = await import('../src/engine/air');
    tp.active = true; tp.flown = false; tp.stepsLost = 0; delete tp.arrivesTurn;
    tp.base = bases[0]!;
    const far = bases.find((b) => airDistance(ctx, tp.base!, b) > 0)!;
    expect(far).toBeTruthy();
    tp.range = airDistance(ctx, tp.base!, far) + 1; // 항속 안이지만 1/2보다 멂
    const run = (opts?: string[]) => { const s = structuredClone(s0); if (opts) s.optionals = opts; return applyCommand(ctx, s, cmd('mission', { type: 'transport', aircraftIds: [tp.id], target: far, cargoUnitIds: [] })); };
    expect(run().aircraft.find((a) => a.id === tp.id)!.longRange).toBeFalsy();
    const on = run(['21.4']).aircraft.find((a) => a.id === tp.id)!;
    expect(on.longRange).toBe(true);
    expect(acRating(on)).toBe(acRating({ ...on, longRange: false }) - 1);
    const s = structuredClone(s0);
    const tgt = s.units.find((u) => u.side === 'axis' && u.hex && !u.hex.includes(':') && !u.dead && u.kind !== 'transport')!.hex!;
    resolveUnitBarrage(s, map, tgt, 'axis', 10, { fireType: 'air', spotted: true, longRange: true });
    expect(s.lastBarrage!.shifts).toContain('장거리 L1 (21.4)');
  });
});

describe('21.8 Attacking Empties (선택 규칙)', () => {
  it('켠 판에서 전투 단계에 적 없는 인접 헥스로 보급을 내고 굴림 없이 전진, 끈 판은 거절', async () => {
    const { canAttack } = await import('../src/engine/units');
    const { PLAYER_TURN } = await import('../src/engine/sequence');
    const s0 = structuredClone(start());
    const side = 'allied' as const;
    s0.pos = { ...s0.pos, playerTurn: s0.pos.firstPlayer === 'allied' ? 1 : 2, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'cb.combat') };
    const u = s0.units.find((x) => x.side === side && x.hex === FF && !x.dead && x.kind === 'combat' && (x.faces.combat?.strength ?? 0) > 0 && x.faces.combat?.attackCapable)!;
    expect(u).toBeTruthy();
    const H = '40.10';
    for (const x of s0.units) if (x.hex && (x.hex === H || map.neighbors(H).includes(x.hex))) x.hex = '20.20';
    u.hex = H; u.orientation = 'combat'; u.mode = null; u.attacked = false; delete u.arrivesTurn;
    expect(canAttack(u)).toBe(true);
    const empty = map.neighbors(u.hex!).find((h) => map.isLand(h) && !s0.units.some((x) => x.hex === h && x.side !== side && !x.dead))!;
    expect(empty).toBeTruthy();
    expect(() => applyCommand(ctx, s0, cmd('attackEmpty', [u.id], empty))).toThrow(/21\.8/);
    const s = structuredClone(s0); s.optionals = ['21.8'];
    let n: GameState;
    n = applyCommand(ctx, s, cmd('attackEmpty', [u.id], empty));
    const m = n.units.find((x) => x.id === u.id)!;
    expect(m.hex).toBe(empty);
    expect(m.attacked).toBe(true);
    expect(n.log.some((l) => l.includes('빈 헥스 공격 (21.8)'))).toBe(true);
    expect(() => applyCommand(ctx, n, cmd('attackEmpty', [m.id], map.neighbors(empty)[0]!))).toThrow();
  });
});

describe('21.11 Construction (선택 규칙)', () => {
  it('a: 일반 부대는 진지 레벨 1까지, b: 작은 항구 수리비 = 지금 용량, c: 노획한 진지 한 레벨 낮아짐', async () => {
    const { buildHedgehog, repairPort } = await import('../src/engine/logistics');
    const { specializedCombat } = await import('../src/engine/combat');
    const s0 = structuredClone(start()); // 이동 페이즈
    const side = s0.pos.firstPlayer === 'allied' && s0.pos.playerTurn === 1 ? 'allied' : (await import('../src/engine/sequence')).phasingSide(s0.pos)!;
    const H = '40.10';
    for (const x of s0.units) if (x.hex === H) x.hex = '20.20';
    const inf = s0.units.find((u) => u.side === side && u.kind === 'combat' && u.re >= 1 && !(u as { engineer?: boolean }).engineer && u.faces.combat)!;
    inf.hex = H; inf.orientation = 'combat'; inf.mode = null; inf.mpSpent = 0; inf.moved = false; inf.constructed = false; delete inf.arrivesTurn;
    s0.hedgehogs = [{ hex: H, side, level: 1 }];
    s0.dumps.push({ id: 'dh', side, hex: H, tokens: 40 });
    // a
    const ctxH = { map, rules: { ...SICILY2_RULES, buildLimit: undefined } } as Ctx; // Sicily II 1.3은 진지 금지 — 코어 규칙만 보려고 뺌
    const sa = structuredClone(s0); buildHedgehog(sa, ctxH, H, [inf.id]);
    expect(sa.hedgehogs.find((h) => h.hex === H)!.level).toBe(2);
    const sb = structuredClone(s0); sb.optionals = ['21.11'];
    expect(() => buildHedgehog(sb, ctxH, H, [inf.id])).toThrow(/21\.11a/);
    // c
    const sc = structuredClone(s0); sc.optionals = ['21.11']; sc.hedgehogs = [{ hex: H, side: side === 'allied' ? 'axis' : 'allied', level: 2 }];
    specializedCombat(sc, ctx, H, side, true);
    expect(sc.hedgehogs.find((h) => h.hex === H)).toEqual(expect.objectContaining({ side, level: 1 }));
    // b
    const port = Object.keys(s0.ports).find((h) => ctx.rules.portCapacityT(map, h, 0) > 0)!;
    let hits = 0; while (hits < 4 && ctx.rules.portCapacityT(map, port, hits) >= 4) hits++;
    expect(ctx.rules.portCapacityT(map, port, hits)).toBeGreaterThan(0); expect(ctx.rules.portCapacityT(map, port, hits)).toBeLessThan(4);
    const sd = structuredClone(s0); sd.optionals = ['21.11'];
    for (const x of sd.units) if (x.hex === port) x.hex = '20.20';
    sd.ports[port] = { owner: side, hits, usedT: 0 };
    const eng = sd.units.find((u) => u.side === side && u.kind === 'hq')!; eng.hex = port; eng.orientation = 'combat'; eng.mode = null; eng.mpSpent = 0; eng.moved = false; eng.constructed = false; delete eng.arrivesTurn;
    sd.dumps.push({ id: 'dp', side, hex: port, tokens: 10 });
    repairPort(sd, ctx, port, [eng.id]);
    expect(sd.dumps.find((d) => d.id === 'dp')!.tokens).toBe(10 - ctx.rules.portCapacityT(map, port, hits));
  });
});

describe('함선 여러 척을 함께 이동 (6.1f)', () => {
  it('같은 헥스의 함선을 한 명령으로 옮기고, 다른 것이 움직이면 묶음 전체가 이동 끝', async () => {
    const { shipReach } = await import('../src/engine/logistics');
    const s0 = structuredClone(start());
    const sea = [...map.hexes.keys()].find((h) => !map.isLand(h) && map.neighbors(h).length === 6 && map.neighbors(h).every((n) => !map.isLand(n)))!;
    const two = s0.ships.filter((x) => x.side === 'allied' && !x.dead && x.kind !== 'landingCraft' && x.hex && !x.cargoUnits?.length).slice(0, 2);
    expect(two.length).toBe(2);
    for (const x of two) { x.hex = sea; x.mpSpent = 0; x.moveDone = false; delete x.arrivesTurn; }
    const to = [...shipReach(s0, ctx, two[0]!).keys()].find((h) => h !== sea && two.every((x) => shipReach(s0, ctx, x).has(h)))!;
    expect(to).toBeTruthy();
    const n = applyCommand(ctx, s0, cmd('moveShips', two.map((x) => x.id), to));
    expect(two.every((x) => n.ships.find((y) => y.id === x.id)!.hex === to)).toBe(true);
    expect(n.log.at(-1)).toMatch(/함선 2척/);
    // 다른 헥스의 함선과 섞으면 거절
    const s2 = structuredClone(s0); s2.ships.find((x) => x.id === two[1]!.id)!.hex = to;
    expect(() => applyCommand(ctx, s2, cmd('moveShips', two.map((x) => x.id), sea))).toThrow(/같은 헥스/);
    // 묶음 중 한 척만 이어서 움직이면 나머지는 이동 끝 (6.1g)
    const back = [...shipReach(n, ctx, n.ships.find((x) => x.id === two[0]!.id)!).keys()].find((h) => h !== to);
    if (back) {
      const m = applyCommand(ctx, n, cmd('moveShip', two[0]!.id, back));
      expect(m.ships.find((x) => x.id === two[1]!.id)!.moveDone).toBe(true);
    }
  });
});

describe('21.12 Transport (선택 규칙 c·d·e)', () => {
  it('c: 한 헥스 전략 이동 모드 3 RE 넘으면 이동 단계를 못 끝냄 · e: 아주 막힌 지형 공수 −1', async () => {
    const { dropUnitsAt } = await import('../src/engine/air');
    const s0 = structuredClone(start()); // 연합 이동 단계
    const H = '40.10';
    for (const x of s0.units) if (x.hex === H) x.hex = '20.20';
    const us = s0.units.filter((u) => u.side === 'allied' && u.kind === 'combat' && u.re >= 1 && u.steps === 1 && !u.dead).slice(0, 4);
    let re = 0; const picked: typeof us = [];
    for (const u of us) { if (re > 3) break; picked.push(u); re += u.re; }
    expect(re).toBeGreaterThan(3);
    picked.forEach((u, i) => { u.hex = H; u.mode = 'strat'; u.orientation = 'move'; u.formation = `f${i}`; delete u.arrivesTurn; });
    const tryNext = (st: GameState) => { try { applyCommand(ctx, st, cmd('next')); return ''; } catch (e) { return String(e); } };
    expect(tryNext(structuredClone(s0))).not.toMatch(/21\.12c/);
    const sc = structuredClone(s0); sc.optionals = ['21.12c'];
    expect(tryNext(sc)).toMatch(/21\.12c/);
    // e
    const mtn = [...map.hexes.keys()].find((h) => map.hex(h)!.terrains.includes('mountain') && map.isLand(h))!;
    const para = s0.units.find((u) => u.side === 'allied' && u.para && !u.dead)!;
    const se = structuredClone(s0); se.optionals = ['21.12e']; se.notices = [];
    const p = se.units.find((u) => u.id === para.id)!; p.hex = null;
    for (const x of se.units) if (x.hex === mtn) x.hex = '20.20';
    dropUnitsAt(se, { map, rules: { ...SICILY2_RULES, airDrop: { ...SICILY2_RULES.airDrop, scatter: [] } } } as Ctx, 'allied', mtn, [p], () => false);
    expect(JSON.stringify(se.notices.at(-1))).toMatch(/지형 -1 \(21\.12e\)/);
  });
});

describe('21.9 Reactive Artillery (선택 규칙)', () => {
  it('반응 페이즈 포격: 끈 판은 해제된 예비만, 켠 판은 전투·이동 모드 포병도', async () => {
    const { artilleryIssue } = await import('../src/engine/barrage');
    const { PLAYER_TURN } = await import('../src/engine/sequence');
    const s = structuredClone(start());
    // 반응 페이즈 = 비페이즈 진영(추축)이 쏨
    s.pos = { ...s.pos, playerTurn: s.pos.firstPlayer === 'allied' ? 1 : 2, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 're.barrage') };
    const art = s.units.find((u) => u.side === 'axis' && (u.faces.combat?.barrage ?? 0) > 0 && !u.dead)!;
    expect(art).toBeTruthy();
    art.hex = '40.10'; art.orientation = 'combat'; art.mode = null; art.released = false; art.fired = false; delete art.arrivesTurn;
    const tgt = map.neighbors('40.10')[0]!;
    expect(artilleryIssue(s, art, tgt)).toMatch(/7\.0a/);
    s.optionals = ['21.9'];
    expect(artilleryIssue(s, art, tgt) ?? '').not.toMatch(/7\.0a/);
  });
});

describe('21.12b Cloak of Night (선택 규칙)', () => {
  it('적 ZOC 항구: 끈 판은 해상 수송 불가, 켠 판은 지금 용량까지 — 해상 수송량 4배', async () => {
    const { seaShip } = await import('../src/engine/logistics');
    const { enemyZoc } = await import('../src/engine/movement');
    const s0 = structuredClone(start());
    const side = 'allied' as const;
    const ports = [...map.hexes.keys()].filter((h) => map.hex(h)!.features.port && (!SICILY2_RULES.portUsable || SICILY2_RULES.portUsable(h, side)) && SICILY2_RULES.portCapacityT(map, h, 0) >= 4);
    const [A, B] = [ports[0]!, ports.find((h) => h !== ports[0])!];
    for (const x of s0.units) if (x.hex === A || x.hex === B || map.neighbors(B).includes(x.hex ?? '')) x.hex = '20.20';
    for (const h of [A, B]) s0.ports[h] = { owner: side, hits: 0, usedT: 0 };
    const u = s0.units.find((x) => x.side === side && x.kind === 'combat' && x.re <= 1 && !x.dead && x.hex === FF) ?? s0.units.find((x) => x.side === side && x.kind === 'combat' && x.re <= 1 && !x.dead)!;
    Object.assign(u, { hex: A, orientation: 'move', mode: null, mpSpent: 0, moved: false }); delete u.arrivesTurn;
    // B 옆에 적 전투 유닛 (ZOC)
    const nb = map.neighbors(B).find((h) => map.isLand(h))!;
    const foe = s0.units.find((x) => x.side === 'axis' && x.kind === 'combat' && !x.dead && x.hex && !x.hex.includes(':'))!;
    foe.hex = nb; foe.orientation = 'combat'; foe.mode = null;
    expect(enemyZoc(s0, map, side).has(B)).toBe(true);
    s0.seaCapUsed[side] = 0;
    const off = structuredClone(s0);
    expect(() => seaShip(off, ctx, [u.id], 0, A, B)).toThrow(/용량/);
    const on = structuredClone(s0); on.optionals = ['21.12b'];
    seaShip(on, ctx, [u.id], 0, A, B);
    expect(on.units.find((x) => x.id === u.id)!.hex).toBe(B);
    const load = on.ports[A]!.usedT; // 항구 용량은 평소대로
    expect(on.seaCapUsed[side] * 4).toBe(load * 4);
    expect(on.log.at(-1)).toMatch(/21\.12b/);
  });
});

describe('21.3 Independents (선택 규칙)', () => {
  it('독립 유닛만의 공격: 켠 판은 스텝당 2T·내부 비축 불가, 사단 유닛이 끼면 평소대로', async () => {
    const { attackSupplyNeed } = await import('../src/engine/combat');
    const { isDivisional, payAttackSupply } = await import('../src/engine/supply');
    const s0 = structuredClone(start());
    const live = s0.units.filter((u) => u.side === 'allied' && u.kind === 'combat' && !u.dead);
    const ind = live.find((u) => !isDivisional(u))!;
    const div = live.find((u) => isDivisional(u) && u.steps === 1) ?? live.find((u) => isDivisional(u))!;
    expect(ind && div).toBeTruthy();
    const on = structuredClone(s0); on.optionals = ['21.3'];
    const U = (st: GameState, id: string) => st.units.find((u) => u.id === id)!;
    expect(attackSupplyNeed(s0, ctx, [U(s0, ind.id)]).tokens).toBe(1);
    expect(attackSupplyNeed(on, ctx, [U(on, ind.id)]).tokens).toBe(2);
    expect(attackSupplyNeed(on, ctx, [U(on, ind.id), U(on, div.id)]).tokens).toBe(1 + Math.max(1, div.steps - (div.stepsLost ?? 0)));
    // 보급이 닿지 않는 곳: 끈 판은 내부 비축, 켠 판은 공격 불가
    for (const st of [s0, on]) { st.dumps = []; Object.assign(U(st, ind.id), { hex: '20.20', internal: 'ok' }); }
    expect(payAttackSupply(s0, ctx, [U(s0, ind.id)]).join(' ')).toMatch(/내부 비축/);
    expect(() => payAttackSupply(on, ctx, [U(on, ind.id)])).toThrow(/21\.3/);
  });
});

describe('항공 정비 보급원 (15.1B)', () => {
  it('고른 저장소에서 1T를 냄, 닿지 않는 저장소는 거절', async () => {
    const PT = (await import('../src/engine/sequence')).PLAYER_TURN;
    const s = structuredClone(start());
    s.pos = { ...s.pos, playerTurn: s.pos.firstPlayer === 'allied' ? 1 : 2, stepIndex: PT.findIndex((x) => x.id === 'refit') };
    const base = '40.10';
    s.airbases = s.airbases.filter((b) => b.hex !== base); s.airbases.push({ hex: base, side: 'allied', level: 3 } as (typeof s.airbases)[number]);
    for (const u of s.units) if (u.hex === base && u.side === 'axis') u.hex = '20.20';
    const a = s.aircraft.find((x) => x.side === 'allied' && !x.dead && !x.carrierId)!;
    a.base = base; a.active = false; delete a.arrivesTurn;
    s.dumps.push({ id: 'Dnear', side: 'allied', hex: '40.09', tokens: 4 }, { id: 'Dfar', side: 'allied', hex: '40.08', tokens: 12 }, { id: 'Daway', side: 'allied', hex: '20.05', tokens: 8 });
    expect(() => applyCommand(ctx, structuredClone(s), cmd('refit', base, [a.id], { Daway: 1 }))).toThrow(/닿지 않음/);
    const t = applyCommand(ctx, s, cmd('refit', base, [a.id], { Dfar: 1 }));
    expect(t.dumps.find((d) => d.id === 'Dfar')!.tokens).toBe(11);
    expect(t.dumps.find((d) => d.id === 'Dnear')!.tokens).toBe(4);
    expect(t.log.at(-1)).toMatch(/40\.08 저장소/);
  });
});

describe('공사 보급원 (13.8d·15.3)', () => {
  it('고른 저장소에서 먼저 냄, 닿지 않는 저장소는 거절', async () => {
    const s = structuredClone(start()); // 연합 이동 단계
    const hex = '40.10';
    for (const u of s.units) if (u.hex && ['40.10', '40.09', '40.11', '39.10', '41.10'].includes(u.hex)) u.hex = '20.20';
    s.airbases = s.airbases.filter((b) => b.hex !== hex); s.airbases.push({ hex, side: 'allied', level: 1 } as (typeof s.airbases)[number]);
    const w = s.units.find((u) => u.side === 'allied' && !u.dead && u.kind === 'hq')!;
    w.hex = hex; w.orientation = 'combat'; w.mode = null; w.mpSpent = 0; w.moved = false; delete w.arrivesTurn;
    s.dumps.push({ id: 'Dnear', side: 'allied', hex: '40.09', tokens: 12 }, { id: 'Dfar', side: 'allied', hex: '40.10', tokens: 12 }, { id: 'Daway', side: 'allied', hex: '20.05', tokens: 12 });
    expect(() => applyCommand(ctx, structuredClone(s), cmd('buildAirbase', hex, [w.id], false, 'Daway'))).toThrow(/닿지 않음/);
    const t = applyCommand(ctx, s, cmd('buildAirbase', hex, [w.id], false, 'Dnear'));
    expect(t.dumps.find((d) => d.id === 'Dnear')!.tokens).toBe(8);
    expect(t.dumps.find((d) => d.id === 'Dfar')!.tokens).toBe(12);
    expect(t.log.join(' ')).toMatch(/보급 1SP: 40\.09/);
  });
});

describe('타이틀 훅: 수송 상한·보급 캐시 고정 도착', () => {
  it('수송 유닛도 transportRE 상한으로 셈 (Sicily II 에라타 3.2c B)', async () => {
    const { transportEquivalent } = await import('../src/engine/units');
    const s = structuredClone(start());
    const tr = s.units.find((u) => u.kind === 'transport' && (u.points ?? 1) > 1) ?? Object.assign(structuredClone(s.units.find((u) => u.kind === 'transport')!), { points: 1.5 });
    const p = tr.points ?? 1;
    expect(transportEquivalent(tr)).toBe(p);
    tr.transportRE = 1;
    expect(transportEquivalent(tr)).toBe(Math.min(p, 1));
  });
  it('supplyCacheArrivals: 숫자면 굴리지 않고 더함, 0이면 기록 없음, null이면 굴림', async () => {
    const PT = (await import('../src/engine/sequence')).PLAYER_TURN;
    const base = structuredClone(start());
    base.optionals = ['21.10']; base.caches = { axis: 0, allied: 0 };
    base.pos = { ...base.pos, playerTurn: base.pos.firstPlayer === 'allied' ? 1 : 2, stepIndex: PT.findIndex((x) => x.id === 'reinforcement') - 1 };
    const go = (fixed: number | null) => { const c2 = { ...ctx, rules: { ...ctx.rules, supplyCacheArrivals: () => fixed } }; return applyCommand(c2, structuredClone(base), cmd('next')); };
    const two = go(2);
    expect(two.caches!.allied).toBe(2);
    expect(two.log.join(' ')).toMatch(/보급 캐시 2개 도착/);
    const zero = go(0);
    expect(zero.caches!.allied).toBe(0);
    expect(zero.log.join(' ')).not.toMatch(/보급 캐시/);
    expect(go(null).log.join(' ')).toMatch(/보급 캐시 굴림/);
  });
});

describe('보급 페이즈 SP 먹기 보급원 (12.6c·12.0)', () => {
  it('유닛마다 고른 저장소에서 먼저 먹음', async () => {
    const { planSupplyPhase, runSupplyPhase } = await import('../src/engine/supply');
    const { setSupplySrc } = await import('../src/engine/state');
    const base = structuredClone(start());
    const u = base.units.find((x) => x.side === 'allied' && !x.dead && x.kind === 'combat' && x.faces.move.mobility === 'leg')!;
    let found: { s: GameState; a: string; b: string } | null = null;
    for (const h of [...ctx.map.hexes.keys()].filter((x) => ctx.map.isLand(x)).slice(0, 400)) {
      const nb = ctx.map.neighbors(h).filter((x) => ctx.map.isLand(x) && !base.units.some((v) => v.hex === x));
      if (nb.length < 2 || base.units.some((v) => v.hex === h)) continue;
      const s = structuredClone(base);
      const v = s.units.find((x) => x.id === u.id)!; v.hex = h; v.mode = null; v.outOfSupply = false;
      s.dumps.push({ id: 'Da', side: 'allied', hex: nb[0]!, tokens: 4 }, { id: 'Db', side: 'allied', hex: nb[1]!, tokens: 8 });
      const plan = planSupplyPhase(s, ctx, 'allied');
      if (plan.feed.some((f) => f.id === u.id)) { s.supplyPlan = plan; found = { s, a: 'Da', b: 'Db' }; break; }
    }
    expect(found).not.toBeNull();
    // 기본(추천): 작은 저장소(Da) / 고르면 Db
    const s1 = structuredClone(found!.s); runSupplyPhase(s1, ctx, 'allied');
    expect(s1.dumps.find((d) => d.id === 'Da')!.tokens).toBeLessThan(4);
    const s2 = setSupplySrc(found!.s, u.id, 'Db'); runSupplyPhase(s2, ctx, 'allied');
    expect(s2.dumps.find((d) => d.id === 'Db')!.tokens).toBeLessThan(8);
    expect(s2.dumps.find((d) => d.id === 'Da')!.tokens).toBe(4);
  });
});

describe('정리 페이즈 (2.3)', () => {
  it('뗀 DG가 있으면 무엇을 뗐는지 알림으로', async () => {
    const PT = (await import('../src/engine/sequence')).PLAYER_TURN;
    let s = structuredClone(start());
    const ci = PT.findIndex((x) => x.id === 'cleanup');
    s.pos = { ...s.pos, stepIndex: ci - 1 };
    const side = (await import('../src/engine/sequence')).phasingSide(s.pos)!;
    const two = s.units.filter((x) => x.side === side && !x.dead && x.kind === 'combat').slice(0, 2);
    for (const x of two) x.hex = '44.12'; // 지도 위로
    const u = two[0]!, gone = two[1]!;
    u.mode = 'dg'; gone.mode = 'dg'; gone.dead = true; s.notices = []; // 죽은 유닛은 목록에 없음 (QA s8 X4)
    s = applyCommand(ctx, s, cmd('next'));
    const n = (s.notices ?? []).find((x) => /정리 페이즈/.test(x.title));
    expect(n).toBeTruthy();
    expect(n!.lines.join(' ')).toContain(u.name);
    expect(n!.lines.join(' ')).toContain('DG 해제 1:');
    // 4.9a: 상대에게는 개수만
    expect(n!.owner).toBe(side);
    expect(n!.publicLines!.join(' ')).not.toContain(u.name);
    expect(s.units.find((x) => x.id === u.id)!.mode).toBe(null);
  });
});

describe('21.5 Re-Basing Limits (선택 규칙)', () => {
  it('기지 이동: 레벨 1 기지에는 활성 유지 전투기 턴에 1기만, 끈 판은 모두', async () => {
    const { airDistance } = await import('../src/engine/air');
    const s0 = structuredClone(start());
    for (const [h, lv] of [['40.10', 2], ['46.10', 1]] as const) { s0.airbases = s0.airbases.filter((b) => b.hex !== h); s0.airbases.push({ hex: h, side: 'allied', level: lv } as (typeof s0.airbases)[number]); for (const u of s0.units) if (u.hex === h) u.hex = '20.20'; }
    const f0 = s0.aircraft.find((a) => a.side === 'allied' && a.airType === 'F' && !a.dead)!;
    const fs = s0.aircraft.filter((a) => a.side === 'allied' && a.airType === 'F' && !a.dead && a.nationality === f0.nationality).slice(0, 2);
    expect(fs.length).toBe(2);
    for (const a of fs) { a.active = true; a.flown = false; a.stepsLost = 0; delete a.arrivesTurn; a.base = '40.10'; a.range = Math.max(a.range, airDistance(ctx, '40.10', '46.10') + 2); }
    for (const a of s0.aircraft) if (a.base === '46.10' && !fs.includes(a)) a.base = 'off:x';
    const run = (opts?: string[]) => { const s = structuredClone(s0); if (opts) s.optionals = opts; return applyCommand(ctx, s, cmd('mission', { type: 'transfer', aircraftIds: fs.map((a) => a.id), target: '46.10' })); };
    const act = (s: GameState) => s.aircraft.filter((a) => fs.some((f) => f.id === a.id) && a.active).length;
    expect(act(run())).toBe(2);
    const on = run(['21.5']);
    expect(act(on)).toBe(1);
    expect(on.log.join('\n')).toMatch(/21\.5/);
  });
  it('훅 transferStaysActive: false면 정상 거리 전투기도 비활성으로 도착 (예: CB 6.3b B)', async () => {
    const { airDistance } = await import('../src/engine/air');
    const s0 = structuredClone(start());
    s0.airbases = s0.airbases.filter((b) => b.hex !== '46.10'); s0.airbases.push({ hex: '46.10', side: 'allied', level: 3 } as (typeof s0.airbases)[number]);
    const f0 = s0.aircraft.find((a) => a.side === 'allied' && a.airType === 'F' && !a.dead)!;
    const fs = s0.aircraft.filter((a) => a.side === 'allied' && a.airType === 'F' && !a.dead && a.nationality === f0.nationality).slice(0, 2);
    for (const a of fs) { a.active = true; a.flown = false; a.stepsLost = 0; delete a.arrivesTurn; a.base = '40.10'; a.range = Math.max(a.range, airDistance(ctx, '40.10', '46.10') + 2); }
    for (const a of s0.aircraft) if (a.base === '46.10' && !fs.includes(a)) a.base = 'off:x';
    const bar = fs[0]!.id;
    const c2 = { ...ctx, rules: { ...ctx.rules, transferStaysActive: (_s: GameState, a: { id: string }) => a.id !== bar } };
    const t = applyCommand(c2, structuredClone(s0), cmd('mission', { type: 'transfer', aircraftIds: fs.map((a) => a.id), target: '46.10' }));
    expect(t.aircraft.find((a) => a.id === bar)!.active).toBe(false);
    expect(t.aircraft.find((a) => a.id === fs[1]!.id)!.active).toBe(true);
    expect(t.log.join('\n')).toMatch(/기지 이동 뒤 활성으로 남지 못함/);
  });
});

describe('21.1 Recon (선택 규칙)', () => {
  it('정찰 유닛이 MA 1/4·1T로 인접 적 헥스의 스텝·대전차를 알아냄 (끈 판은 불가)', async () => {
    const { isReconUnit } = await import('../src/engine/combat');
    const s0 = structuredClone(start()); // 연합 이동 단계
    const r = s0.units.find((u) => u.side === 'allied' && !u.dead && isReconUnit(u))!;
    expect(r).toBeTruthy();
    expect(s0.units.filter((u) => isReconUnit(u)).every((u) => u.steps === 1 && !/Div|ID/.test(u.name))).toBe(true);
    const H = '40.10', T = map.neighbors(H).find((h) => map.isLand(h))!;
    for (const x of s0.units) if (x.hex === H || x.hex === T) x.hex = '20.20';
    Object.assign(r, { hex: H, mpSpent: 0, moved: false, orientation: 'move', mode: null }); delete r.arrivesTurn;
    const foes = s0.units.filter((u) => u.side === 'axis' && !u.dead && u.kind === 'combat').slice(0, 2);
    for (const f of foes) { f.hex = T; delete f.arrivesTurn; }
    s0.dumps.push({ id: 'Drc', side: 'allied', hex: H, tokens: 4 });
    expect(() => applyCommand(ctx, structuredClone(s0), cmd('recon', r.id, T))).toThrow(/21\.1/);
    const on = structuredClone(s0); on.optionals = ['21.1'];
    const s = applyCommand(ctx, on, cmd('recon', r.id, T));
    const steps = foes.reduce((a, f) => a + f.steps - (f.stepsLost ?? 0), 0);
    expect(s.log.at(-1)).toMatch(new RegExp(`총 ${steps}스텝`));
    expect(s.units.find((u) => u.id === r.id)!.mpSpent).toBe(r.faces.move.ma / 4);
    expect(s.dumps.find((d) => d.id === 'Drc')!.tokens).toBe(3);
  });
});

describe('여러 척 함선 카운터 이름 (18.1f)', () => {
  it('DDs·CLs·CAs 이름도 여러 척으로 봄 (정규식의 글자 깨짐 고침)', async () => {
    const { isMultiShip } = await import('../src/engine/units');
    for (const n of ['US 3 DDs', 'CW CLs', 'It CAs', 'Destroyers']) expect(isMultiShip({ kind: 'ship', name: n })).toBe(true);
    expect(isMultiShip({ kind: 'ship', name: 'BB Nelson' })).toBe(false);
  });
});

describe('21.6 Convention Tempo (선택 규칙)', () => {
  it('시작 때 지도 위 SP·수송 포인트 2배, 증원 보급 1.5배, 철도 2배·해상 1.5배', async () => {
    const { railCapOf, seaCapOf } = await import('../src/engine/options');
    const init = buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-6b.json'), read('data/sicily2/counters.json'), map, { seed: 1 });
    const off = beginGame(ctx, structuredClone(init));
    const onInit = structuredClone(init); onInit.optionals = ['21.6'];
    const on = beginGame(ctx, onInit);
    const mapT = (s: GameState) => s.dumps.filter((d) => !d.onUnitId && d.hex && map.hex(d.hex) && !d.unlimited).reduce((a, d) => a + d.tokens, 0);
    expect(mapT(off)).toBeGreaterThan(0);
    expect(mapT(on)).toBe(mapT(off) * 2);
    const arr = (s: GameState) => s.supplyArrivals.reduce((a, x) => a + x.tokens, 0);
    if (arr(off)) expect(arr(on)).toBeGreaterThan(arr(off));
    expect(seaCapOf(ctx, on, 'allied')).toBe(SICILY2_RULES.seaCap(on, 'allied') * 1.5);
    expect(railCapOf(ctx, on, 'axis')).toBe(SICILY2_RULES.railCap(on, 'axis') * 2);
    expect(on.log.join('\n')).toMatch(/21\.6 Convention Tempo/);
  });
});

describe('21.10 Supply Caches (선택 규칙)', () => {
  it('켠 판은 진영마다 타이틀 수(Sicily 에라타: 0)만큼 갖고 시작, 끈 판은 없음', () => {
    const init = buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-6b.json'), read('data/sicily2/counters.json'), map, { seed: 1 });
    expect(beginGame(ctx, structuredClone(init)).caches).toBeUndefined();
    const on = structuredClone(init); on.optionals = ['21.10'];
    expect(beginGame(ctx, on).caches).toEqual({ axis: 0, allied: 0 }); // Sicily II 에라타 규칙 10: 시작 0개, 고정 도착
  });
});

describe('21.10b Forage (선택 규칙)', () => {
  it('보급이 끊긴 사령부가 캐시 하나로 던지기 범위 안 전투 유닛을 일반 보급 — 한 번만', async () => {
    const { planSupplyPhase, runSupplyPhase } = await import('../src/engine/supply');
    const s = structuredClone(start());
    s.optionals = ['21.10']; s.caches = { allied: 1, axis: 1 };
    const hq = s.units.find((u) => u.side === 'allied' && u.kind === 'hq' && !u.dead)!;
    const cu = s.units.find((u) => u.side === 'allied' && u.kind === 'combat' && !u.dead && u.steps === 1)!;
    // 섬 서쪽 끝 외딴 곳: 보급원·저장소에서 멀리
    const H = [...map.hexes.keys()].filter((h) => map.isLand(h) && Number(h.split('.')[0]) <= 8 && map.neighbors(h).filter((n) => map.isLand(n)).length >= 3).sort()[0]!;
    const N = map.neighbors(H).find((h) => map.isLand(h))!;
    for (const x of s.units) if (x.hex === H || x.hex === N) x.hex = '20.20';
    for (const [u, h] of [[hq, H], [cu, N]] as const) { u.hex = h; delete u.arrivesTurn; u.mode = null; u.outOfSupply = false; u.ateOffMap = false; }
    s.dumps = s.dumps.filter((d) => !d.hex || !map.hex(d.hex) || Number(d.hex.split('.')[0]) > 20);
    const p = planSupplyPhase(s, ctx, 'allied');
    expect(p.forageCand).toContain(hq.id);
    const off = structuredClone(s); off.supplyPlan = p; runSupplyPhase(off, ctx, 'allied');
    expect(off.units.find((u) => u.id === cu.id)!.outOfSupply).toBe(true);
    const on = structuredClone(s); on.supplyPlan = { ...p, forage: [hq.id] }; runSupplyPhase(on, ctx, 'allied');
    expect(on.units.find((u) => u.id === cu.id)!.outOfSupply).toBe(false);
    expect(on.caches!.allied).toBe(0);
    expect(on.units.find((u) => u.id === hq.id)!.foraged).toBe(true);
    on.caches!.allied = 1;
    expect(planSupplyPhase(on, ctx, 'allied').forageCand ?? []).not.toContain(hq.id); // 첫 턴만
  });
});

describe('21.12a XYZ Transport (선택 규칙)', () => {
  it('Y에 내리고 Y에서 다시 실어 Z 기지에 내린 뒤 비활성, 끈 판은 불가', async () => {
    const { towsGlider, airDistance } = await import('../src/engine/air');
    const s0 = structuredClone(start());
    const [X, Y, Z] = ['40.10', '46.10', '52.10'];
    for (const h of [X, Y, Z]) { s0.airbases = s0.airbases.filter((b) => b.hex !== h); s0.airbases.push({ hex: h, side: 'allied', level: 3 } as (typeof s0.airbases)[number]); for (const u of s0.units) if (u.hex === h) u.hex = '20.20'; }
    const tp = s0.aircraft.find((a) => a.side === 'allied' && (a.airType === 'Tpt' || a.airType === 'T/Tpt') && !towsGlider(a) && !a.dead)!;
    Object.assign(tp, { active: true, flown: false, stepsLost: 0, base: X }); delete tp.arrivesTurn;
    tp.range = Math.max(airDistance(ctx, X, Y), airDistance(ctx, Y, Z)) + 2;
    for (const a of s0.aircraft) if (a !== tp && (a.base === Y || a.base === Z)) a.base = 'off:x';
    s0.dumps.push({ id: 'Dy', side: 'allied', hex: Y, tokens: 4 });
    const o = { type: 'transport' as const, aircraftIds: [tp.id], target: Y, cargoUnitIds: [], xyz: { z: Z, cargoTokens: 1 } };
    expect(() => applyCommand(ctx, structuredClone(s0), cmd('mission', o))).toThrow(/21\.12a/);
    const on = structuredClone(s0); on.optionals = ['21.12a'];
    const s = applyCommand(ctx, on, cmd('mission', o));
    const p = s.aircraft.find((a) => a.id === tp.id)!;
    expect(p.base).toBe(Z); expect(p.active).toBe(false);
    expect(s.dumps.find((d) => d.id === 'Dy')!.tokens).toBe(3);
    expect(s.dumps.some((d) => d.hex === Z && d.tokens === 1)).toBe(true);
  });
});

describe('21.6d 보충 두 번 (선택 규칙)', () => {
  it('켠 판은 그룹마다 보충 굴림 두 번', async () => {
    const { rollRepls } = await import('../src/engine/reinforce');
    const a = structuredClone(start()), b = structuredClone(start()); b.optionals = ['21.6'];
    const n0 = a.log.length; rollRepls(a, ctx, 'allied'); const k1 = a.log.slice(n0).filter((l) => l.startsWith('보충 굴림')).length;
    const n1 = b.log.length; rollRepls(b, ctx, 'allied'); const k2 = b.log.slice(n1).filter((l) => l.startsWith('보충 굴림')).length;
    expect(k1).toBeGreaterThan(0);
    expect(k2).toBe(k1 * 2);
  });
});

describe('4.8a 스택 초과 막기 (타이틀 stackingEnforced)', () => {
  it('켠 타이틀은 단계 끝에 10 RE 넘는 헥스가 있으면 다음 단계 거절, 끈 타이틀은 경고만', () => {
    const s = structuredClone(start());
    const H = '40.10';
    for (const x of s.units) if (x.hex === H) x.hex = '20.20';
    let re = 0;
    for (const u of s.units.filter((x) => x.side === 'allied' && x.kind === 'combat' && !x.dead)) { if (re > 10) break; u.hex = H; delete u.arrivesTurn; re += u.re; }
    const strict: Ctx = { map, rules: { ...SICILY2_RULES, stackingEnforced: true } };
    expect(() => applyCommand(strict, structuredClone(s), cmd('next'))).toThrow(/스택 초과 \(10 RE, 4\.8a\)/);
    const loose: Ctx = { map, rules: { ...SICILY2_RULES, stackingEnforced: false } }; // Sicily II는 켬 — 끈 경우를 따로
    const t = applyCommand(loose, structuredClone(s), cmd('next'));
    expect(t.log.join(' ')).toMatch(/⚠ 스택 초과/);
  });
});

describe('타이틀 면제 훅 (freeConstruction·freeBarrage — 예: Sicily II 1.2d)', () => {
  it('공사 비용을 내지 않고 기록에 이유, 포병 포격도 보급 없이 늘 관측 없음', async () => {
    const { PLAYER_TURN } = await import('../src/engine/sequence');
    const s = structuredClone(start());
    const H = '40.10';
    for (const x of s.units) if (x.hex && map.hex(x.hex) && Math.abs(Number(x.hex.split('.')[0]) - 40) <= 3 && Math.abs(Number(x.hex.split('.')[1]) - 10) <= 3) x.hex = '20.20';
    s.dumps = s.dumps.filter((d) => !d.hex || !map.hex(d.hex) || Math.abs(Number(d.hex.split('.')[0]) - 40) > 6);
    const eng = s.units.find((u) => u.side === 'allied' && u.kind === 'combat' && u.re >= 1 && u.steps === 1)!;
    Object.assign(eng, { hex: H, orientation: 'combat', mode: null, mpSpent: 0, moved: false, constructed: false }); delete eng.arrivesTurn;
    const plain: Ctx = { map, rules: { ...SICILY2_RULES, buildLimit: undefined } }; // 시험: Sicily II의 진지 금지는 빼고
    const free: Ctx = { map, rules: { ...SICILY2_RULES, buildLimit: undefined, freeConstruction: () => '개념상 보급 (시험)', freeBarrage: () => ({ why: '박스 포격 (시험)', noSpotter: true }) } };
    expect(() => applyCommand(plain, structuredClone(s), cmd('buildHedgehog', H, [eng.id]))).toThrow(/보급 저장소 없음/);
    const t = applyCommand(free, structuredClone(s), cmd('buildHedgehog', H, [eng.id]));
    expect(t.hedgehogs.some((h) => h.hex === H)).toBe(true);
    expect(t.log.join(' ')).toMatch(/개념상 보급 \(시험\)/);
    // 포격
    const b = structuredClone(s);
    b.pos = { ...b.pos, playerTurn: b.pos.firstPlayer === 'allied' ? 1 : 2, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'cb.barrage') };
    const art = b.units.find((u) => u.side === 'allied' && u.kind === 'artillery' && (u.range ?? 0) >= 2 && (u.faces.combat?.barrage ?? 0) > 0)!;
    Object.assign(art, { hex: H, orientation: 'combat', mode: null, fired: false }); delete art.arrivesTurn;
    const T = map.neighbors(H).find((h) => map.isLand(h))!;
    const foe = b.units.find((u) => u.side === 'axis' && u.kind === 'combat' && !u.dead)!; foe.hex = T; delete foe.arrivesTurn;
    expect(() => applyCommand(ctx, structuredClone(b), cmd('artillery', [art.id], T))).toThrow();
    const r = applyCommand(free, structuredClone(b), cmd('artillery', [art.id], T));
    expect(r.log.join(' ')).toMatch(/보급 없이 — 박스 포격 \(시험\)/);
    expect(r.log.join(' ')).toMatch(/관측 없음/);
  });
});

describe('21.12a XYZ — Z의 요격은 방어측이 고름', () => {
  it('Z 근처 적 전투기가 있으면 Z에서 요격 결정 대기, 안 하면 Z에 내리고 비활성', async () => {
    const { towsGlider, airDistance } = await import('../src/engine/air');
    const s0 = structuredClone(start());
    const [X, Y, Z] = ['40.10', '46.10', '52.10'];
    for (const h of [X, Y, Z]) { s0.airbases = s0.airbases.filter((b) => b.hex !== h); s0.airbases.push({ hex: h, side: 'allied', level: 3 } as (typeof s0.airbases)[number]); for (const u of s0.units) if (u.hex === h) u.hex = '20.20'; }
    const tp = s0.aircraft.find((a) => a.side === 'allied' && (a.airType === 'Tpt' || a.airType === 'T/Tpt') && !towsGlider(a) && !a.dead)!;
    Object.assign(tp, { active: true, flown: false, stepsLost: 0, base: X }); delete tp.arrivesTurn;
    tp.range = Math.max(airDistance(ctx, X, Y), airDistance(ctx, Y, Z)) + 2;
    for (const a of s0.aircraft) if (a !== tp && a.active && a.side === 'axis') a.active = false; // 다른 적 전투기는 끔
    const B = map.neighbors(Z).find((h) => map.isLand(h) && !s0.airbases.some((b) => b.hex === h))!;
    s0.airbases.push({ hex: B, side: 'axis', level: 2 } as (typeof s0.airbases)[number]);
    const ftr = s0.aircraft.find((a) => a.side === 'axis' && (a.airType === 'F' || a.airType === 'F/T') && !a.dead)!;
    Object.assign(ftr, { base: B, active: true, flown: false }); delete ftr.arrivesTurn;
    s0.dumps.push({ id: 'Dy', side: 'allied', hex: Y, tokens: 4 });
    s0.optionals = ['21.12a'];
    let s = applyCommand(ctx, s0, cmd('mission', { type: 'transport', aircraftIds: [tp.id], target: Y, cargoUnitIds: [], xyz: { z: Z, cargoTokens: 1 } }));
    const targets: string[] = [];
    for (let i = 0; i < 3 && s.pendingIntercept; i++) { targets.push(s.pendingIntercept.target); s = applyCommand(ctx, s, cmd('chooseIntercept', null)); }
    expect(targets).toContain(Z); // Z에서 방어측이 고름
    const p = s.aircraft.find((a) => a.id === tp.id)!;
    expect(p.base).toBe(Z); expect(p.active).toBe(false);
    expect(s.dumps.some((d) => d.hex === Z && d.tokens === 1)).toBe(true);
  });
});

describe('ALT 상륙 대기 → 헥스마다 묶음 → 묶음별 굴림 (18.5f)', () => {
  /** 미군 상륙정 둘에 1 RE 이하 유닛을 둘씩 싣고, 적이 없는 같은 해안 헥스에 둠 */
  function twoLc() {
    let s = start();
    const lcs = s.ships.filter((x) => x.hex === FF && x.nationality === 'American' && /^Landing/.test(x.name) && (x.capacity ?? 0) >= 3).slice(0, 2);
    const us = s.units.filter((x) => x.hex === FF && x.nationality === 'American' && x.re <= 1 && x.re > 0 && x.kind !== 'transport' && x.kind !== 'extender').slice(0, 4);
    s = applyCommand(ctx, s, cmd('loadLC', lcs[0]!.id, us.slice(0, 2).map((u) => u.id), 0));
    s = applyCommand(ctx, s, cmd('loadLC', lcs[1]!.id, us.slice(2, 4).map((u) => u.id), 0));
    s = structuredClone(s);
    const hex = [...map.hexes.keys()].find((h) => map.isLand(h) && map.hex(h)!.coastal && !s.units.some((u) => u.hex === h) && !s.airbases.some((b) => b.hex === h) && !map.hex(h)!.features.port)!;
    for (const lc of lcs) s.ships.find((x) => x.id === lc.id)!.hex = hex;
    for (const u of us) s.units.find((x) => x.id === u.id)!.re = 1; // 4 RE → 최소 2묶음
    return { s, lcs: lcs.map((x) => x.id), us: us.map((u) => u.id), hex };
  }
  it('상륙 대기는 굴리지 않고, 다음 단계·상륙정 이동을 막음', () => {
    const { s: s0, lcs, hex } = twoLc();
    let s = applyCommand(ctx, s0, cmd('queueLand', lcs[0]!, hex));
    s = applyCommand(ctx, s, cmd('queueLand', lcs[1]!, hex));
    expect(s.log.some((l) => l.startsWith('ALT '))).toBe(false);
    expect(s.altQueue!.length).toBe(2);
    expect(() => applyCommand(ctx, s, cmd('next'))).toThrow(/18\.5f/);
    expect(() => applyCommand(ctx, s, cmd('queueLand', lcs[0]!, hex))).toThrow(/이미 상륙 대기/);
  });
  it('두 상륙정의 짐을 모아 묶음을 짜고, 묶음마다 한 번씩 굴림', () => {
    const { s: s0, lcs, us, hex } = twoLc();
    let s = applyCommand(ctx, s0, cmd('queueLand', lcs[0]!, hex));
    s = applyCommand(ctx, s, cmd('queueLand', lcs[1]!, hex));
    const re = us.reduce((a, id) => a + Math.max(1, s.units.find((u) => u.id === id)!.re), 0);
    // 굴림 수는 가장 적게 — 유닛마다 따로는 안 됨 (4 RE 이하면 2묶음까지)
    expect(() => applyCommand(ctx, s, cmd('startAlt', hex, us.map((id) => [id])))).toThrow(/가장 적게/);
    expect(() => applyCommand(ctx, s, cmd('startAlt', hex, [us.slice(0, 3)]))).toThrow(/모두 묶음에/);
    // 상륙정을 섞어 짬: [첫 상륙정 1 + 둘째 상륙정 1], [나머지]
    const groups = [[us[0]!, us[2]!], [us[1]!, us[3]!]];
    s = applyCommand(ctx, s, cmd('startAlt', hex, groups));
    expect(s.altRun!.groups).toEqual(groups);
    expect(s.log.filter((l) => l.startsWith('ALT ' + hex + ' (')).length).toBe(0); // 아직 굴리지 않음
    expect(() => applyCommand(ctx, s, cmd('moveShip', lcs[0]!, hex))).toThrow();
    s = applyCommand(ctx, s, cmd('rollAlt'));
    expect(s.altRun!.rolls.length).toBe(1);
    expect(s.log.filter((l) => l.startsWith(`ALT ${hex} (`)).length).toBe(1); // 첫 묶음만 굴림
    expect(() => applyCommand(ctx, s, cmd('next'))).toThrow(/18\.5f/);
    s = applyCommand(ctx, s, cmd('rollAlt'));
    expect(s.altRun).toBeNull();
    expect(s.altQueue).toEqual([]);
    expect(s.lastAlt!.rolls.length).toBe(2);
    for (const id of us) { const u = s.units.find((x) => x.id === id)!; expect(u.dead || u.hex === hex).toBe(true); }
    expect(re).toBeGreaterThan(0);
  });
  it('묶음 하나에 3 RE를 넘게 넣을 수 없음', () => {
    const { s: s0, lcs, us, hex } = twoLc();
    let s = applyCommand(ctx, s0, cmd('queueLand', lcs[0]!, hex));
    s = applyCommand(ctx, s, cmd('queueLand', lcs[1]!, hex));
    expect(() => applyCommand(ctx, s, cmd('startAlt', hex, [us, []]))).toThrow(/3 RE까지/);
  });
});

describe('상륙정에 실린 SP를 같은 헥스·인접 유닛이 씀 (18.5e, QA s8 L6)', () => {
  it('인접 유닛은 직접 쓰고(상륙정 짐이 줄어듦), 2헥스 밖이나 사령부 경유로는 못 씀', async () => {
    const { accessibleDumps, payTokens, findDump } = await import('../src/engine/supply');
    const { s: s0, lc } = loaded();
    const s = structuredClone(s0);
    const sh = s.ships.find((x) => x.id === lc)!;
    const land = map.neighbors(sh.hex!).find((h) => map.isLand(h))!;
    sh.cargoTokens = 12;
    const acc = accessibleDumps(s, ctx, 'allied', land, null).filter((a) => a.dump.id === `lc:${lc}`);
    expect(acc.length).toBe(1);
    expect(acc[0]!.via).toBeNull();
    expect(payTokens(acc, 3)).toBe(true);
    expect(sh.cargoTokens).toBe(9);
    expect(findDump(s, `lc:${lc}`)!.tokens).toBe(9);
    const far = [...map.hexes.keys()].find((h) => map.isLand(h) && Math.abs(Number(h.split('.')[0]) - Number(sh.hex!.split('.')[0])) >= 3)!;
    expect(accessibleDumps(s, ctx, 'allied', far, null).some((a) => a.dump.id === `lc:${lc}`)).toBe(false);
  });
});
