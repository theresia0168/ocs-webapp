// 코어: 게임 전 배치 'N헥스 안에 펼치기' (GameRules.setupMove) — 옮기기·범위·쌓기 한도·자동 풀기
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { hexDistance } from '../src/engine/hexgrid';
import { stackRE, type GameRules, type GameState } from '../src/engine/game';
import type { Ctx } from '../src/engine/supply';
import { applyCommand, cmd } from '../src/engine/commands';
import { autoSetupAll, beginGame, finishSetupSide, setupMoveTargets, setupOverstack, setupSide } from '../src/engine/state';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';
import { SICILY2_RULES } from '../src/rules/sicily2';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));
const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
const counters = read('data/sicily2/counters.json');

/** 시작 때 어떤 헥스에 있던 유닛에 '그 헥스에서 2헥스 안' 범위를 주는 규칙 */
function setup(center: string, side: 'axis' | 'allied') {
  const s0 = buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-4a.json'), counters, map, { seed: 1 });
  const ids = new Set(s0.units.filter((u) => u.hex === center && u.side === side && !u.dead).map((u) => u.id));
  const rules: GameRules = { ...SICILY2_RULES, setupMove: (s: GameState, u) => (s.setupPhase && ids.has(u.id) ? { center, radius: 2 } : null) };
  const ctx: Ctx = { map, rules };
  let s = beginGame(ctx, s0);
  // 그 진영 차례까지 (앞 진영은 배치 대기 항공기만 치우고 완료)
  for (let i = 0; i < 4 && s.setupPhase && setupSide(s) !== side; i++) {
    s = structuredClone(s); const sd = setupSide(s);
    for (const a of s.aircraft) if (a.setup && s.setupGroups?.[a.setup]?.side === sd) a.setup = undefined;
    s = finishSetupSide(s, ctx);
  }
  return { s, ctx, ids: [...ids] };
}

describe('게임 전 배치: 배치표 범위 안 옮기기 (setupMove)', () => {
  it('범위 안 육지 헥스로만 옮김 — MP·moved 그대로, phaseStartHex는 새 헥스', () => {
    const { s, ctx, ids } = setup('50.19', 'axis');
    expect(setupSide(s)).toBe('axis');
    const t = setupMoveTargets(ctx, s, [ids[0]!])!;
    expect(t).not.toBeNull();
    for (const h of t) { expect(hexDistance('50.19', h)).toBeLessThanOrEqual(2); expect(map.isLand(h)).toBe(true); }
    const to = [...t].find((h) => h !== '50.19')!;
    const n = applyCommand(ctx, s, cmd('setupMove', [ids[0]!], to));
    const u = n.units.find((x) => x.id === ids[0])!;
    expect(u.hex).toBe(to); expect(u.phaseStartHex).toBe(to); expect(u.mpSpent).toBe(0); expect(u.moved).toBe(false);
    // 범위 밖은 거절
    const far = [...map.hexes.keys()].find((h) => map.isLand(h) && hexDistance('50.19', h) === 5)!;
    expect(() => applyCommand(ctx, s, cmd('setupMove', [ids[0]!], far))).toThrow(/범위 밖/);
  });

  it('범위가 없는 유닛이 끼면 옮길 수 없음', () => {
    const { s, ctx, ids } = setup('50.19', 'axis');
    const other = s.units.find((u) => u.side === 'axis' && u.hex && u.hex !== '50.19' && !u.dead)!;
    expect(setupMoveTargets(ctx, s, [ids[0]!, other.id])).toBeNull();
  });

  it('범위 유닛 헥스가 10 RE를 넘으면 배치 완료를 막고, 자동 배치는 풀어 줌', () => {
    const { s, ctx, ids } = setup('50.19', 'axis');
    // 범위 유닛을 다른 헥스의 아군과 겹쳐 쌓아 한도를 넘김
    let n = s;
    const t = setupMoveTargets(ctx, n, ids)!;
    const to = [...t].find((h) => h !== '50.19')!;
    // 같은 진영 유닛을 그 헥스에 몰아 넣어 10 RE 초과로
    n = structuredClone(n);
    for (const u of n.units.filter((x) => x.side === 'axis' && x.hex && !x.dead && x.hex !== '50.19').slice(0, 30)) { if (stackRE(n, to, 'axis') > 10) break; u.hex = to; }
    n = applyCommand(ctx, n, cmd('setupMove', [ids[0]!], to));
    expect(setupOverstack(ctx, n, 'axis').map((o) => o.hex)).toContain(to);
    expect(() => finishSetupSide(n, ctx)).toThrow(/쌓기 한도/);
    const a = autoSetupAll(ctx, n);
    expect(a.units.find((x) => x.id === ids[0])!.hex).not.toBe(to);
  });
});
