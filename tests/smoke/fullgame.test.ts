// 모든 시나리오를 마지막 턴까지 자동으로 진행 (플레이어 행동 없이 단계만 넘김) — 뒤쪽 턴 이벤트에서 오류가 없는지
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData, type HexRecord, type TerrainFile } from '../../src/engine/mapdata';
import { advanceStep, beginGame, resolvePendingDrop, resolvePendingLanding, type GameState } from '../../src/engine/state';
import type { Ctx } from '../../src/engine/supply';
import { SICILY2_RULES } from '../../src/rules/sicily2';
import { autoAssignSetup, autoStartActive, confirmStartActive } from '../../src/engine/setup';

const read = <T,>(p: string): T => JSON.parse(readFileSync(p, 'utf-8')) as T;

function invariants(s: GameState, map: MapData): string[] {
  const out: string[] = [];
  for (const d of s.dumps) if (!(d.tokens >= 0) || !Number.isFinite(d.tokens) && !d.unlimited) out.push(`보급 ${d.id} ${d.tokens}`);
  for (const u of s.units) {
    if (u.dead) continue;
    if (u.hex && !u.hex.includes(':') && !map.hex(u.hex)) out.push(`${u.name} 위치 ${u.hex}`);
    if (u.stepsLost < 0 || u.stepsLost >= Math.max(1, u.steps)) out.push(`${u.name} 스텝 ${u.stepsLost}/${u.steps}`);
    if (!Number.isFinite(u.mpSpent) && u.mpSpent !== Infinity) out.push(`${u.name} MP ${u.mpSpent}`);
  }
  for (const k of ['allied', 'axis'] as const) {
    if (!Number.isFinite(s.seaCapUsed[k])) out.push(`해상 수송량 ${k} ${s.seaCapUsed[k]}`);
    if (s.repls?.[k]) for (const [kk, vv] of Object.entries(s.repls[k] as Record<string, number>)) if (!(vv >= 0)) out.push(`보충 ${k} ${kk} ${vv}`);
  }
  for (const a of s.aircraft) if (!a.dead && a.base && !a.base.startsWith('off:') && !map.hex(a.base)) out.push(`${a.name} 기지 ${a.base}`);
  return out;
}

describe('전체 진행 점검', () => {
  const index = read<Array<{ id: string; startTurn: number }>>('data/sicily2/scenarios/index.json');
  for (const e of index) {
    it(`${e.id}: 마지막 턴까지`, async () => {
      const { buildScenario } = await import('../../src/scenarios/vassal');
      const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), read<TerrainFile>('data/sicily2/terrain_types.json'), read<any>('data/sicily2/map_meta.json'));
      const ctx: Ctx = { map, rules: SICILY2_RULES };
      let s: GameState = beginGame(ctx, buildScenario(read<any>(`data/sicily2/scenarios/${e.id}.json`), read<any>('data/sicily2/counters.json'), map, { seed: 7 }));
      s = autoAssignSetup(ctx, s);
      if (s.airActivation) s = confirmStartActive(autoStartActive(s));
      for (const p of [...(s.pendingLandings ?? [])]) s = resolvePendingLanding(ctx, s, p.hex);
      for (const p of [...(s.pendingDrops ?? [])]) s = resolvePendingDrop(ctx, s, p.hex);
      let steps = 0;
      while (!s.over && s.pos.turn <= s.lastTurn && steps < 2000) {
        try { s = advanceStep(ctx, s); }
        catch (err) {
          const st = JSON.stringify(s.pos);
          throw new Error(`${e.id} ${st}: ${(err as Error).message}`);
        }
        // 진행 중 생기는 대기 (시작 배치·활성 항공기 등)
        if (s.aircraft.some((a) => a.setup && !a.dead)) s = autoAssignSetup(ctx, s);
        if (s.airActivation && !s.airActivation.done) s = confirmStartActive(autoStartActive(s));
        steps++;
        const bad = invariants(s, map);
        if (bad.length) throw new Error(`${e.id} ${JSON.stringify(s.pos)}: ${bad.slice(0, 5).join(' / ')}`);
      }
      const v = SICILY2_RULES.victory?.evaluate(s, ctx);
      console.log(`${e.id}: ${s.pos.turn}턴, 끝=${!!s.over}, ${v?.verdict ?? ''}`);
      expect(s.over || s.pos.turn > s.lastTurn).toBe(true);
    }, 120000);
  }
});
