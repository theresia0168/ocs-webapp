// QA: Sicily II 시나리오 3(3b)을 마지막 턴까지 무작위로 플레이 — 이동·오버런·전투·단계 진행.
// 규칙 위반(RuleError)은 정상 거부로 넘기고, 그 밖의 예외·상태 깨짐·진행 멈춤을 찾는다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData, type HexRecord, type TerrainFile } from '../../src/engine/mapdata';
import { Actions, advanceStep, beginGame, moveUnits, reachFor, RuleError, type GameState } from '../../src/engine/state';
import { currentStep, actingSide } from '../../src/engine/sequence';
import type { Ctx } from '../../src/engine/supply';
import { SICILY2_RULES } from '../../src/rules/sicily2';
import { autoSetupAll } from '../../src/engine/state';
import { attackTargets } from '../../src/engine/combat';
import { onMap, isCombatUnit } from '../../src/engine/units';
import { pendD, pendL, resolvePendingDrop, resolvePendingLanding, autoLoss } from '../sicily2-helpers';

const read = <T,>(p: string): T => JSON.parse(readFileSync(p, 'utf-8')) as T;
function rng(seed: number) { let x = seed; return () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; }; }
const errs: string[] = [];
function tryAct(s: GameState, f: () => GameState): GameState {
  try { return f(); } catch (e) { if (e instanceof RuleError) return s; errs.push(String((e as Error).stack ?? e).split('\n').slice(0, 3).join(' | ')); return s; }
}
function resolvePending(ctx: Ctx, s: GameState, r: () => number): GameState {
  for (let i = 0; i < 8 && s.pending; i++) {
    const p = s.pending;
    if (p.stage === 'defSupply') s = tryAct(s, () => Actions.defSupply(ctx, s, r() < 0.8));
    else if (p.stage === 'attacker') s = tryAct(s, () => Actions.attackerChoice(ctx, s, { optionAsLoss: r() < 0.5 ? undefined : 0 }));
    else if (p.stage === 'defender') s = tryAct(s, () => Actions.defenderChoice(ctx, s, { optionAsLoss: r() < 0.5 ? 0 : undefined }));
    else if (p.stage === 'advance') s = tryAct(s, () => Actions.advance(ctx, s, r() < 0.5 ? p.suppliedAttackers : []));
  }
  return s;
}

describe('QA 시나리오 3 끝까지', () => {
  for (const seed of [11, 23, 37]) {
    it(`sicily2-3b seed ${seed}`, async () => {
      errs.length = 0;
      const { buildSicily2Scenario } = await import('../../src/scenarios/sicily2-build');
      const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), read<TerrainFile>('data/sicily2/terrain_types.json'), read<any>('data/sicily2/map_meta.json'));
      const ctx: Ctx = { map, rules: SICILY2_RULES };
      const r = rng(seed);
      let s: GameState = beginGame(ctx, buildSicily2Scenario(read<any>('data/sicily2/scenarios/sicily2-3b.json'), read<any>('data/sicily2/counters.json'), map, { seed }));
      let moves = 0, overruns = 0, attacks = 0, stuck = 0, lastKey = '';
      const issues: string[] = [];
      for (let k = 0; k < 6000 && !s.over && s.pos.turn <= s.lastTurn; k++) {
        if (s.setupPhase) s = autoSetupAll(ctx, s);
        for (const p of [...pendL(s)]) s = resolvePendingLanding(ctx, s, p.hex);
        for (const p of [...pendD(s)]) s = resolvePendingDrop(ctx, s, p.hex);
        const st = currentStep(s.pos), side = actingSide(s.pos);
        if (side && st.groundMove) {
          const mine = s.units.filter((u) => u.side === side && onMap(u) && !u.moved && u.mpSpent === 0 && isCombatUnit(u));
          for (let i = 0; i < Math.min(10, mine.length); i++) {
            const u = mine[Math.floor(r() * mine.length)]!;
            if (u.moved || !u.hex) continue;
            // 가끔 인접 적에게 오버런
            if (r() < 0.3) {
              const adj = map.neighbors(u.hex).filter((h) => s.units.some((e) => e.side !== side && e.hex === h && isCombatUnit(e) && !e.dead));
              if (adj.length) {
                const before = s; s = tryAct(s, () => Actions.overrun(ctx, s, [u.id], adj[0]!, true));
                if (s !== before) { overruns++; s = resolvePending(ctx, s, r); if (s.pending) issues.push(`오버런 처리 안 끝남 ${s.pending.stage}`); }
                continue;
              }
            }
            const reach = [...reachFor(ctx, s, [u.id]).keys()].filter((h) => h !== u.hex);
            if (!reach.length) continue;
            const to = reach[Math.floor(r() * reach.length)]!;
            const before = s; s = tryAct(s, () => moveUnits(ctx, s, [u.id], to)); if (s !== before) moves++;
          }
        }
        if (side && (st.id === 'cb.combat' || st.id === 'ex.combat')) {
          for (const [hex, t] of attackTargets(s, ctx, side)) {
            if (r() < 0.3) continue;
            const before = s;
            s = tryAct(s, () => Actions.attack(ctx, s, t.eligible.map((u) => u.id), hex, { askDefender: true }));
            if (s !== before) attacks++;
            s = resolvePending(ctx, s, r);
            if (s.pending) issues.push(`전투 처리 안 끝남 ${s.pending.stage}`);
          }
        }
        s = tryAct(s, () => advanceStep(ctx, autoLoss(ctx, s)));
        const key = JSON.stringify(s.pos);
        if (key === lastKey) { if (++stuck > 30) { issues.push(`진행 멈춤 ${key} ${currentStep(s.pos).id}`); break; } } else { stuck = 0; lastKey = key; }
        for (const d of s.dumps) if (!(d.tokens >= 0)) issues.push(`보급 ${d.id} ${d.tokens}`);
        for (const u of s.units) {
          if (u.dead) continue;
          if (u.hex && !u.hex.includes(':') && !map.hex(u.hex)) issues.push(`${u.name} 위치 ${u.hex}`);
          if (u.stepsLost < 0 || u.stepsLost >= Math.max(1, u.steps)) issues.push(`${u.name} 스텝 ${u.stepsLost}/${u.steps}`);
        }
        // 한 헥스에 양 진영 전투 유닛이 함께 있으면 안 됨
        const occ = new Map<string, Set<string>>();
        for (const u of s.units) if (!u.dead && u.hex && !u.hex.includes(':') && isCombatUnit(u)) (occ.get(u.hex) ?? occ.set(u.hex, new Set()).get(u.hex)!).add(u.side);
        for (const [h, sd] of occ) if (sd.size > 1) issues.push(`${h}: 양 진영 전투 유닛이 함께 (${JSON.stringify(s.pos)})`);
        if (issues.length > 20) break;
      }
      const v = SICILY2_RULES.victory?.evaluate(s, ctx);
      console.log(`3b seed ${seed}: ${s.pos.turn}/${s.lastTurn}턴 over=${!!s.over} 이동 ${moves} 오버런 ${overruns} 공격 ${attacks} ${v?.verdict ?? ''}\n예외 ${errs.length}: ${[...new Set(errs)].slice(0, 8).join('\n')}\n문제 ${issues.length}: ${[...new Set(issues)].slice(0, 10).join('\n')}`);
      expect([...new Set(errs)]).toEqual([]);
      expect([...new Set(issues)]).toEqual([]);
      expect(s.over || s.pos.turn > s.lastTurn).toBe(true);
    }, 600000);
  }
});
