// 무작위 자동 플레이 (Case Blue + GBII): 이동 단계에 아무 유닛이나, 전투 단계에 공격할 수 있는 곳을 모두 공격.
// 규칙 위반(RuleError)은 정상 거부로 넘기고, 그 밖의 예외나 상태 깨짐을 찾는다 — 코어 엔진을 두 번째 타이틀로도 (randomplay.test.ts는 Sicily II)
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { setAxialCoords } from '../../src/engine/hexgrid';
import { MapData, type HexRecord, type TerrainFile } from '../../src/engine/mapdata';
import { Actions, autoSetupAll, beginGame, moveUnits, reachFor, RuleError, type GameState } from '../../src/engine/state';
import { advanceSkippingIdle } from '../../src/engine/state';
import { currentStep, actingSide } from '../../src/engine/sequence';
import type { Ctx } from '../../src/engine/supply';
import { attackTargets } from '../../src/engine/combat';
import { onMap } from '../../src/engine/units';
import { CBGB2_RULES } from '../../src/rules/cbgb2';
import { buildCbgb2Scenario } from '../../src/scenarios/cbgb2';
import { autoLoss } from '../sicily2-helpers';

const read = <T,>(p: string): T => JSON.parse(readFileSync(p, 'utf-8')) as T;
const D = 'data/cbgb2/';
afterAll(() => setAxialCoords(null));
function rng(seed: number) { let x = seed; return () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; }; }
const tryAct = (s: GameState, f: () => GameState): GameState => { try { return f(); } catch (e) { if (e instanceof RuleError) return s; throw e; } };

describe('무작위 자동 플레이 (Case Blue + GBII)', () => {
  const map = new MapData(read<HexRecord[]>(D + 'hexes.json'), read<any>(D + 'hexsides.json'), read<TerrainFile>(D + 'terrain_types.json'), read<any>(D + 'map_meta.json'));
  const counters = read<any>(D + 'counters.json');
  const ctx: Ctx = { map, rules: CBGB2_RULES };
  for (const [id, seed] of [['cbgb2-gbii-5-1', 3], ['cbgb2-gbii-5-2', 7], ['cbgb2-cb-6-2', 5]] as const) {
    it(`${id} seed ${seed}`, () => {
      const r = rng(seed);
      let s = autoSetupAll(ctx, beginGame(ctx, buildCbgb2Scenario(read<any>(`${D}scenarios/${id}.json`), counters, map, { seed })));
      const start = s.pos.turn; let moves = 0, attacks = 0, k = 0;
      const pending = (g: GameState) => {
        for (let i = 0; i < 8 && g.pending; i++) {
          const p = g.pending;
          if (p.stage === 'defSupply') g = Actions.defSupply(ctx, g, true);
          else if (p.stage === 'attacker') g = Actions.attackerChoice(ctx, g, {});
          else if (p.stage === 'defender') g = Actions.defenderChoice(ctx, g, {});
          else if (p.stage === 'advance') g = Actions.advance(ctx, g, []);
          else break;
        }
        return g;
      };
      for (; k < 600 && !s.over && s.pos.turn < start + 3; k++) {
        const st = currentStep(s.pos), side = actingSide(s.pos);
        if (side && st.groundMove === 'movement') {
          const mine = s.units.filter((u) => u.side === side && onMap(u) && !u.moved && u.mpSpent === 0);
          for (let i = 0; i < Math.min(10, mine.length); i++) {
            const u = mine[Math.floor(r() * mine.length)]!;
            const reach = [...reachFor(ctx, s, [u.id]).keys()].filter((h) => h !== u.hex);
            if (!reach.length) continue;
            const b = s; s = tryAct(s, () => moveUnits(ctx, s, [u.id], reach[Math.floor(r() * reach.length)]!)); if (s !== b) moves++;
          }
        }
        if (side && st.id === 'cb.combat') {
          for (const [hex, t] of attackTargets(s, ctx, side)) {
            const b = s; s = tryAct(s, () => Actions.attack(ctx, s, t.eligible.map((u) => u.id), hex, { askDefender: true }));
            if (s !== b) attacks++;
            s = pending(s);
          }
        }
        s = tryAct(s, () => advanceSkippingIdle(ctx, autoLoss(ctx, s)));
        for (const d of s.dumps) if (!(d.tokens >= 0)) throw new Error(`${id}: 보급 ${d.tokens}`);
        for (const u of s.units) if (!u.dead && u.hex && !u.hex.includes(':') && !map.hex(u.hex)) throw new Error(`${id}: ${u.name} 위치 ${u.hex}`);
        for (const u of s.units) if (!u.dead && (u.stepsLost < 0 || u.stepsLost >= Math.max(1, u.steps))) throw new Error(`${id}: ${u.name} 스텝 ${u.stepsLost}/${u.steps}`);
      }
      console.log(`${id}: turn ${start}→${s.pos.turn} step ${currentStep(s.pos).id} k=${k} moves ${moves} attacks ${attacks} over=${!!s.over} pending=${s.pending?.stage ?? ''} loss=${!!s.pendingLoss} disp=${!!s.pendingDisplace}`);
      expect(moves).toBeGreaterThan(0);
    }, 600000);
  }
});
