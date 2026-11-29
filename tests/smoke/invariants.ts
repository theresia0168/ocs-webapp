// 무작위 자동 플레이 점검이 매 단계 확인하는, 언제나 지켜져야 하는 상태 (모든 타이틀 공용)
import type { GameState } from '../../src/engine/state';
import type { MapData } from '../../src/engine/mapdata';
import { currentStep } from '../../src/engine/sequence';
import { isCombatUnit } from '../../src/engine/units';

/** 진행이 멈췄는지: '다음 단계'가 규칙 오류로 계속 막혀 같은 자리에 머물면 실패 (전에는 반복 횟수를 다 쓰고 조용히 끝났음) */
export function stallGuard(id: string, limit = 15): { advance: (s: GameState, f: () => GameState) => GameState } {
  let key = '', n = 0;
  return {
    advance(s, f) {
      let next = s, err = '';
      try { next = f(); } catch (e) { if (!(e instanceof Error) || e.constructor.name !== 'RuleError') throw e; err = e.message; }
      const k = `${JSON.stringify(next.pos)}|${!!next.over}`;
      if (k === key) { if (++n >= limit) throw new Error(`${id}: ${currentStep(next.pos).id}에서 진행이 멈춤 (${limit}번) — ${err || '오류 없이 같은 자리'}`); }
      else { key = k; n = 0; }
      return next;
    },
  };
}

export function checkInvariants(id: string, s: GameState, map: MapData): void {
  const where = currentStep(s.pos).id;
  for (const d of s.dumps) if (!(d.tokens >= 0)) throw new Error(`${id}: 보급 ${d.tokens} (${where})`);
  for (const u of s.units) if (!u.dead && u.hex && !u.hex.includes(':') && !map.hex(u.hex)) throw new Error(`${id}: ${u.name} 위치 ${u.hex} (${where})`);
  for (const u of s.units) if (!u.dead && (u.stepsLost < 0 || u.stepsLost >= Math.max(1, u.steps))) throw new Error(`${id}: ${u.name} 스텝 ${u.stepsLost}/${u.steps} (${where})`);
  // 양측 전투 유닛이 한 헥스에 있으면 안 됨 (9.12 후퇴·전진, 6.0 이동 모두)
  const by = new Map<string, Set<string>>();
  for (const u of s.units) if (!u.dead && u.hex && !u.hex.includes(':') && isCombatUnit(u)) (by.get(u.hex) ?? by.set(u.hex, new Set()).get(u.hex)!).add(u.side);
  for (const [h, sides] of by) if (sides.size > 1) throw new Error(`${id}: 양측 전투 유닛이 한 헥스에 ${h} (${where})`);
  // 실린 SP는 살아 있는 수송 유닛이나 함선(상륙정 짐)에 — 수송 유닛이 없어지면 짐도 0이 되어야 함 (applyStepLosses·eliminateUnit)
  for (const d of s.dumps) if (d.onUnitId && d.tokens > 0) {
    const t = s.units.find((u) => u.id === d.onUnitId) ?? s.ships.find((x) => x.id === d.onUnitId);
    if (!t || t.dead) throw new Error(`${id}: 없는 수송 유닛·함선에 실린 SP ${d.id} → ${d.onUnitId} (${where})`);
  }
  // 살아 있는 항공기는 기지가 있음 (도착 전·배치 대기 제외)
  for (const a of s.aircraft) if (!a.dead && a.arrivesTurn === undefined && !a.base && !a.setup) throw new Error(`${id}: 기지 없는 항공기 ${a.name} (${where})`);
}
