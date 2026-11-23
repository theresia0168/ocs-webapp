// 전장의 안개 (OCS 4.9)와 스택 순서 (4.8b).
// 4.9a: 적 스택 속은 볼 수 없다. 보이는 것은 진지, 맨 위의 전투 모드 공격 가능 유닛(없으면 맨 위 전투 유닛),
//       맨 위의 활성 항공 유닛. 맨 위 유닛의 전략 이동 모드·혼란·보급 부족은 알 수 있지만 내부 비축·스텝 손실은 모름.
// 4.8b C: ZOC를 가진 유닛이 있으면 스택의 전투 유닛 중 맨 위에 둔다.

import type { Aircraft, Unit } from './units';
import { face, hasZoc, isCombatUnit } from './units';

/** 4.9a에서 상대가 볼 수 있는 맨 위 유닛 */
export function visibleTop(units: Unit[]): Unit | null {
  if (!units.length) return null;
  const combat = units.filter(isCombatUnit);
  const zocCombatMode = combat.find((u) => face(u).attackCapable && u.orientation === 'combat' && hasZoc(u));
  if (zocCombatMode) return zocCombatMode;
  const zoc = combat.find((u) => hasZoc(u));
  if (zoc) return zoc;
  return combat[0] ?? units[0]!;
}

/** 그리는 순서 (아래 → 위): 비전투(트럭 등) 아래, 전투 유닛 위, 4.9a의 보이는 유닛이 맨 위 */
export function stackOrder(units: Unit[]): Unit[] {
  const top = visibleTop(units);
  const rank = (u: Unit) => (u === top ? 2 : u.kind !== 'transport' && u.kind !== 'extender' ? 1 : 0);
  return [...units].sort((a, b) => rank(a) - rank(b));
}

/** 4.9a: 기지에서 보이는 항공기 = 맨 위 활성 항공기 (없으면 맨 위) */
export function visibleTopAir(planes: Aircraft[]): Aircraft | null {
  return planes.find((a) => a.active) ?? planes[0] ?? null;
}
