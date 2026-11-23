// 무작위 자동 플레이: 이동 단계에 아무 유닛이나 갈 수 있는 곳으로, 전투 단계에 공격할 수 있는 곳을 모두 공격.
// 규칙 위반(RuleError)은 정상 거부로 보고 넘기고, 그 밖의 예외나 상태 깨짐을 찾는다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData, type HexRecord, type TerrainFile } from '../../src/engine/mapdata';
import { Actions, advanceStep, beginGame, moveUnits, reachFor, resolvePendingDrop, resolvePendingLanding, RuleError, type GameState } from '../../src/engine/state';
import { currentStep, actingSide } from '../../src/engine/sequence';
import type { Ctx } from '../../src/engine/supply';
import { SICILY2_RULES } from '../../src/rules/sicily2';
import { autoAssignSetup, autoStartActive, confirmStartActive } from '../../src/engine/setup';
import { attackTargets } from '../../src/engine/combat';
import { onMap } from '../../src/engine/units';

const read = <T,>(p: string): T => JSON.parse(readFileSync(p, 'utf-8')) as T;

function rng(seed: number) { let x = seed; return () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; }; }

function tryAct(s: GameState, f: () => GameState): GameState {
  try { return f(); } catch (e) { if (e instanceof RuleError) return s; throw e; }
}

function resolvePending(ctx: Ctx, s: GameState): GameState {
  for (let i = 0; i < 6 && s.pending; i++) {
    const p = s.pending;
    if (p.stage === 'defSupply') s = Actions.defSupply(ctx, s, true);
    else if (p.stage === 'attacker') s = Actions.attackerChoice(ctx, s, {});
    else if (p.stage === 'defender') s = Actions.defenderChoice(ctx, s, {});
    else if (p.stage === 'advance') s = Actions.advance(ctx, s, p.suppliedAttackers.slice(0, 1));
  }
  return s;
}

describe('무작위 자동 플레이', () => {
  for (const [id, seed, turns] of [['sicily2-5b', 3, 6], ['sicily2-4a', 5, 4], ['sicily2-6b', 9, 4], ['sicily2-1a', 2, 3]] as const) {
    it(`${id} (seed ${seed}, ${turns}턴)`, async () => {
      const { buildScenario } = await import('../../src/scenarios/vassal');
      const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), read<TerrainFile>('data/sicily2/terrain_types.json'), read<any>('data/sicily2/map_meta.json'));
      const ctx: Ctx = { map, rules: SICILY2_RULES };
      const r = rng(seed);
      let s: GameState = beginGame(ctx, buildScenario(read<any>(`data/sicily2/scenarios/${id}.json`), read<any>('data/sicily2/counters.json'), map, { seed }));
      const start = s.pos.turn;
      let moves = 0, attacks = 0;
      for (let k = 0; k < 3000 && !s.over && s.pos.turn < start + turns; k++) {
        if (s.aircraft.some((a) => a.setup && !a.dead)) s = autoAssignSetup(ctx, s);
        if (s.airActivation && !s.airActivation.done) s = confirmStartActive(autoStartActive(s));
        for (const p of [...(s.pendingLandings ?? [])]) s = resolvePendingLanding(ctx, s, p.hex);
        for (const p of [...(s.pendingDrops ?? [])]) s = resolvePendingDrop(ctx, s, p.hex);
        const st = currentStep(s.pos), side = actingSide(s.pos);
        if (side && st.groundMove) {
          const mine = s.units.filter((u) => u.side === side && onMap(u) && !u.moved && u.mpSpent === 0);
          for (let i = 0; i < Math.min(8, mine.length); i++) {
            const u = mine[Math.floor(r() * mine.length)]!;
            const reach = [...reachFor(ctx, s, [u.id]).keys()].filter((h) => h !== u.hex);
            if (!reach.length) continue;
            const to = reach[Math.floor(r() * reach.length)]!;
            const before = s; s = tryAct(s, () => moveUnits(ctx, s, [u.id], to)); if (s !== before) moves++;
          }
        }
        if (side && (st.id === 'cb.combat' || st.id === 'ex.combat')) {
          for (const [hex, t] of attackTargets(s, ctx, side)) {
            const before = s;
            s = tryAct(s, () => Actions.attack(ctx, s, t.eligible.map((u) => u.id), hex, { askDefender: true }));
            if (s !== before) attacks++;
            s = resolvePending(ctx, s);
            if (s.pending) throw new Error(`${id}: 전투 처리가 끝나지 않음 ${s.pending.stage}`);
          }
        }
        s = tryAct(s, () => advanceStep(ctx, s));
        for (const d of s.dumps) if (!(d.tokens >= 0)) throw new Error(`${id}: 보급 ${d.tokens}`);
        for (const u of s.units) if (!u.dead && u.hex && !u.hex.includes(':') && !map.hex(u.hex)) throw new Error(`${id}: ${u.name} 위치 ${u.hex}`);
        for (const u of s.units) if (!u.dead && (u.stepsLost < 0 || u.stepsLost >= Math.max(1, u.steps))) throw new Error(`${id}: ${u.name} 스텝 ${u.stepsLost}/${u.steps}`);
      }
      console.log(`${id}: ${s.pos.turn}턴까지, 이동 ${moves}, 공격 ${attacks}`);
      expect(moves).toBeGreaterThan(0);
    }, 180000);
  }
});
