// Case Blue + GBII 3.3 The South Edge Box — Case Blue 지도 남쪽 끝 밖의 소련 대기 박스.
//   - 소련 유닛은 박스와 지도의 '별' 헥스 사이를 평소 이동으로 오간다 (MA를 쓰지 않는다). 한 턴에 들어가거나 나오거나 하나만.
//   - 추축 유닛은 결코 들어갈 수 없다.
//   - 박스는 보급원이고(박스의 유닛은 늘 일반 보급), 증원·보급품이 도착할 수 있고, 재건 때 HQ 노릇을 한다.
//   - 흑해와 카스피해에 각각 3 SP 항구가 있는 것으로 친다 (해상 수송의 출발·도착지).
// 엔진의 박스 훅(GameRules.boxes)과 '아군 박스' 훅(unlimitedSupplyBox)에 꽂는다.
// 가정: 이 '평소 이동'은 소련 자기 이동 단계(이동·돌파·반응의 이동 단계)에 하고, 박스를 드나든 유닛은 그 단계의 이동을 마친 것으로 한다.
// 박스 항구의 3 SP 용량과 바다 구분은 ports.ts (seaRouteBlocked).
// 박스의 항공 기지: 지도에 레벨 3 기지 둘이 인쇄돼 있고 정비는 공짜 (3.3 'refit aircraft for free'). 엔진의 오프맵 항공 기지로 넣는다 —
//   박스까지는 거리를 쓰지 않으므로 거리는 '항공·지상' 연결 헥스(지도에 원 안의 별: J47.01·J51.01·K50.01·K55.01)에서 센다. 소련 전용.
//   가정: 정비 한도는 레벨 3 기지 둘 × 레벨당 2기 = 페이즈에 12기.
// 아직 안 넣은 것: 철도로 박스 드나들기, 박스 항공 기지의 수용 한도,
//   박스에서의 재건(HQ 노릇)·무료 항공 정비, 증원을 박스로 받기.

import { logp, RuleError, unitById, type GameRules, type GameState } from '../../engine/game';
import { hexDistance, type HexId } from '../../engine/hexgrid';
import { actingSide, currentStep } from '../../engine/sequence';
import type { Side, Unit } from '../../engine/units';
import { cbOutsideArea } from './area';
import { SOUTH_EDGE_AIR_STARS, SOUTH_EDGE_STARS } from './places';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

export const SOUTH_BOX = 'box:South Edge';
/** 박스의 오프맵 항공 기지 이름 ('off:South Edge') */
export const SOUTH_AIR = 'South Edge';
/** 항공·지상 연결 헥스 (지도에 원 안의 별) — 박스의 항공기는 여기서 거리를 센다 */
export const SOUTH_AIR_ENTRIES: readonly HexId[] = SOUTH_EDGE_AIR_STARS;
export const SOUTH_AIR_REFIT = 12;

/** 박스가 이 판에 있는가: 별 헥스가 플레이 구역 안에 하나라도 있을 때 */
export const southBoxInPlay = (s: GameState): boolean => SOUTH_EDGE_STARS.some((h) => !cbOutsideArea(h, s));

/** 지금 박스에서 나갈 수 있는 별 헥스: 구역 안이고 추축 유닛이 없는 곳 */
export function southBoxStars(s: GameState): HexId[] {
  return SOUTH_EDGE_STARS.filter((h) => !cbOutsideArea(h, s) && !s.units.some((u) => u.side === 'axis' && u.hex === h && !u.dead));
}

/** 이 유닛이 이번 턴에 박스를 드나들었는가 (들어가거나 나오거나 한 턴에 하나만) */
const usedThisTurn = (s: GameState, u: Unit): boolean => cbPeek(s)?.southBox?.[u.id] === s.pos.turn;
const mark = (s: GameState, u: Unit): void => { (cbMarkers(s).southBox ??= {})[u.id] = s.pos.turn; };

function check(s: GameState, u: Unit, side: Side | null): void {
  if (u.side !== 'allied') throw new RuleError('남쪽 끝 박스에는 소련 유닛만 — 추축 유닛은 결코 들어갈 수 없음 (3.3)');
  if (side !== 'allied') throw new RuleError('소련이 행동하는 차례에만 (3.3)');
  if (!currentStep(s.pos).groundMove) throw new RuleError('박스와 별 헥스 사이는 자기 이동 단계에 (3.3)');
  if (usedThisTurn(s, u)) throw new RuleError(`${u.name}: 이번 턴에 이미 박스를 드나들었음 — 한 턴에 들어가거나 나오거나 하나만 (3.3)`);
  if (u.moved) throw new RuleError(`${u.name}: 이번 단계의 이동을 이미 마쳤음`);
}

export const southBoxes: NonNullable<GameRules['boxes']> = {
  entryBoxes: [SOUTH_BOX],
  exitTargets(s, _ctx, unitIds) {
    if (!southBoxInPlay(s) || actingSide(s.pos) !== 'allied' || !currentStep(s.pos).groundMove) return null;
    const us = unitIds.map((id) => s.units.find((u) => u.id === id));
    return us.length && us.every((u) => u?.hex === SOUTH_BOX) ? southBoxStars(s) : null;
  },
  exit(s, _ctx, unitIds, shipIds, hex) {
    if (shipIds.length) throw new RuleError('남쪽 끝 박스에는 함선이 없음');
    const side = actingSide(s.pos);
    for (const id of unitIds) {
      const u = unitById(s, id);
      if (u.hex !== SOUTH_BOX) throw new RuleError(`${u.name}: 남쪽 끝 박스의 유닛이 아님`);
      check(s, u, side);
      if (!southBoxStars(s).includes(hex)) throw new RuleError('박스에서는 지도 남쪽 끝의 별 표시 헥스로만 — 추축 유닛이 있는 헥스 불가 (3.3)');
      u.hex = hex; u.phaseStartHex = hex; u.moved = true; mark(s, u);
      logp(s, `${u.name}: 남쪽 끝 박스 → ${hex} (3.3, MA를 쓰지 않음 — 이번 턴에는 다시 못 들어감)`);
    }
  },
  enter(s, _ctx, unitIds, shipIds, box) {
    if (shipIds.length) throw new RuleError('남쪽 끝 박스에는 함선이 들어갈 수 없음');
    if (box !== SOUTH_BOX || !southBoxInPlay(s)) throw new RuleError('이 판에는 남쪽 끝 박스가 없음');
    const side = actingSide(s.pos);
    for (const id of unitIds) {
      const u = unitById(s, id);
      if (!u.hex || u.dead || u.hex.startsWith('box:')) throw new RuleError(`${u.name}: 지도 위의 유닛이 아님`);
      check(s, u, side);
      if (!SOUTH_EDGE_STARS.includes(u.hex)) throw new RuleError(`${u.name}: 남쪽 끝의 별 표시 헥스에서만 박스로 들어갈 수 있음 (3.3)`);
      logp(s, `${u.name}: ${u.hex} → 남쪽 끝 박스 (3.3 — 이번 턴에는 다시 못 나옴)`);
      u.hex = SOUTH_BOX; u.moved = true; mark(s, u);
    }
  },
};

/** 박스는 소련의 '아군 박스': 해상 수송의 출발·도착지로 쓸 수 있고(3 SP 항구 둘), 그 안의 유닛은 늘 보급 */
export const southBoxFriendly: NonNullable<GameRules['unlimitedSupplyBox']> = (s, place, side) => place === SOUTH_BOX && side === 'allied' && southBoxInPlay(s);

/** 박스의 항공 기지 ↔ 지도 헥스의 거리: 구역 안의 항공·지상 연결 헥스에서 센다 */
export const southAirRange: NonNullable<GameRules['offMapBaseRange']> = (map, base, target) => {
  if (base !== SOUTH_AIR) return Infinity;
  let best = Infinity;
  for (const e of SOUTH_AIR_ENTRIES) if (map.hex(e) && !cbOutsideArea(e)) best = Math.min(best, hexDistance(e, target));
  return best;
};

export const SOUTH_BOX_NAMES: Record<string, string> = { [SOUTH_BOX]: '남쪽 끝 박스 (South Edge Box)', [`off:${SOUTH_AIR}`]: '남쪽 끝 박스의 항공 기지' };
export const SOUTH_BOX_HELP: Record<string, string> = {
  [`off:${SOUTH_AIR}`]: '소련 전용 오프맵 항공 기지 (3.3) — 레벨 3 기지 둘, 정비 공짜(페이즈에 12기까지). 거리는 원 안의 별 헥스(J47.01·J51.01·K50.01·K55.01)에서 셈',
  [SOUTH_BOX]: '소련 전용 (3.3). 지도 남쪽 끝의 별 표시 헥스와 평소 이동으로 오감 — MA를 쓰지 않고, 한 턴에 들어가거나 나오거나 하나만. 박스의 유닛은 늘 보급. 흑해·카스피해의 3 SP 항구로 해상 수송 가능',
};

export const southBoxFeature: CbFeature = {
  name: '3.3 남쪽 끝 박스',
  alwaysSupplied: (_s, _map, u) => u.hex === SOUTH_BOX,
};
