// Sicily II 1.3 공사 제한과 3.4a 기뢰 구역.
// 엔진 훅으로 꽂힌다: buildLimit(진지·새 항공 기지), shipForbiddenHex(함선 이동).

import type { GameRules, GameState } from '../../engine/game';
import { sicilyPeek } from './state';

/** 1.3: 연합이 새로 지을 수 있는 항공 기지 수 */
export const ALLIED_NEW_AIRBASES = 4;

/** 시나리오 시작 때 없던 연합 항공 기지 (비행장에서 올린 것 포함, 노획한 기지는 시작 때 있던 헥스라 빠짐) */
export function newAlliedAirbases(s: GameState): string[] {
  const list = sicilyPeek(s).startAirbases;
  if (!list) return []; // 옛 저장: 시작 때 기지를 모르므로 세지 않음
  const start = new Set(list);
  return s.airbases.filter((b) => b.side === 'allied' && !b.strip && !start.has(b.hex)).map((b) => b.hex);
}

/**
 * 1.3 공사 제한: 연합은 새 항공 기지를 4개까지, 추축은 하나도 못 짓는다. 기존 기지 개량은 양쪽 모두 가능.
 * 양쪽 모두 진지(hedgehog)를 지을 수 없다. 그 밖의 공병 기능(13.8)은 보통대로.
 * ⚠ 해석: 비행장(Air Strip)은 이 게임에서 불허(airStripsAllowed: false)라 따로 세지 않음
 */
export const buildLimit: NonNullable<GameRules['buildLimit']> = (s, side, kind) => {
  if (kind === 'hedgehog') return '이 게임은 양쪽 모두 진지를 지을 수 없음 (Sicily II 1.3)';
  if (kind !== 'newAirbase') return null;
  if (side === 'axis') return '추축은 새 항공 기지를 지을 수 없음 — 기존 기지 개량만 (Sicily II 1.3)';
  const n = newAlliedAirbases(s).length;
  return n >= ALLIED_NEW_AIRBASES ? `연합은 새 항공 기지를 ${ALLIED_NEW_AIRBASES}개까지 (이미 ${n}개, Sicily II 1.3)` : null;
};

/** 3.4a: 지도에 인쇄된 기뢰 구역(Sea Mine) 헥스에는 함선이 들어갈 수 없다 */
export const shipForbiddenHex: NonNullable<GameRules['shipForbiddenHex']> = (hex, map) => !!map.hex(hex)?.features.seaMines;
