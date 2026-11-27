// Case Blue + GBII 2.2 Nikolayev & "The Corner" — EatG 지도의 남서쪽 구석과 지도 F 사이의 빈 구석.
//   2.2b: 추축 지상 유닛은 Case Blue F22.35와 EatG B1.26 사이를 MP를 쓰지 않고 자유롭게 오간다.
// 쓰는 법: 추축의 이동 단계에 두 헥스 가운데 한 곳의 헥스 정보 칸에서 유닛을 골라 건넌다 (유닛마다 버튼, 또는 한꺼번에).
// 가정: 이미 그 단계의 이동을 마친 유닛은 못 건넌다. 건너도 이동은 이어 갈 수 있다 (MP를 쓰지 않으므로).
//   건너편에 소련 유닛이 있으면 못 건넌다. 두 헥스가 모두 플레이 구역 안인 판에서만.
// 아직 안 넣은 것: 2.2a 니콜라예프 오프맵 항공 기지 (레벨 3 둘, 무료 정비, 거리는 EatG B1.25·CB F25.35에서 셈).

import type { GameState } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { actingSide, currentStep } from '../../engine/sequence';
import type { Unit } from '../../engine/units';
import { cbOutsideArea } from './area';
import type { CbFeature } from './feature';

export const CORNER: readonly [HexId, HexId] = ['CB F22.35', 'EatG B1.26'];
const other = (hex: HexId): HexId | null => (hex === CORNER[0] ? CORNER[1] : hex === CORNER[1] ? CORNER[0] : null);
const MAX = 12;

/** 이 헥스에서 구석을 건널 수 있는 추축 지상 유닛 */
export function cornerMovers(s: GameState, hex: HexId): Unit[] {
  return s.units.filter((u) => u.side === 'axis' && !u.dead && u.hex === hex && !u.moved);
}

/** 지금 이 헥스에서 구석을 못 건너는 이유 (null = 가능) */
export function cornerProblem(s: GameState, hex: HexId): string | null {
  const to = other(hex);
  if (!to) return 'Case Blue F22.35와 EatG B1.26 사이에서만 (2.2b)';
  if (cbOutsideArea(CORNER[0], s) || cbOutsideArea(CORNER[1], s)) return '두 헥스가 모두 플레이 구역 안인 판에서만 (2.2b)';
  if (actingSide(s.pos) !== 'axis' || !currentStep(s.pos).groundMove) return '추축의 이동 단계에만 (2.2b)';
  if (s.units.some((u) => u.side === 'allied' && !u.dead && u.hex === to)) return '건너편 헥스에 소련 유닛이 있음';
  if (!cornerMovers(s, hex).length) return '건널 추축 유닛이 없음 (이동을 마친 유닛은 못 건넘)';
  return null;
}

function cross(s: GameState, hex: HexId, units: Unit[]): void {
  const bad = cornerProblem(s, hex);
  if (bad) throw new RuleError(bad);
  if (!units.length) throw new RuleError('건널 유닛이 없음');
  const to = other(hex)!;
  for (const u of units) u.hex = to;
  logp(s, `추축: ${units.map((u) => u.name).join(', ')} — ${hex} → ${to} (2.2b 구석, MP를 쓰지 않음)`);
}

export const cornerFeature: CbFeature = {
  name: '2.2 니콜라예프와 구석',
  hexActions(s, _map, hex) {
    if (!other(hex) || cornerProblem(s, hex)) return [];
    const us = cornerMovers(s, hex).slice(0, MAX);
    const to = other(hex)!;
    return [
      ...(us.length > 1 ? [{ id: 'corner:all', label: `구석 건너기: 모두 → ${to}`, title: 'Case Blue F22.35와 EatG B1.26 사이를 MP 없이 건넌다 (2.2b)' }] : []),
      ...us.map((u, i) => ({ id: `corner:${i}`, label: `구석 건너기: ${u.name} → ${to}`, title: 'Case Blue F22.35와 EatG B1.26 사이를 MP 없이 건넌다 (2.2b)' })),
    ];
  },
  actions: {
    'corner:all': (s, _ctx, hex) => cross(s, hex, cornerMovers(s, hex)),
    ...Object.fromEntries(Array.from({ length: MAX }, (_, i) => [`corner:${i}`, (s: GameState, _ctx: unknown, hex: HexId) => cross(s, hex, cornerMovers(s, hex).slice(i, i + 1))])),
  },
};
