// Case Blue + GBII 3.4c Moscow Military District · 3.4d Hiding Aircraft (GBII만). 순수 판정.
//   - MMD 항공기(카운터에 흰 X — 이름에 'MMD')는 모스크바 방어 전용: 모스크바 대도시 헥스에서 5헥스 안의 기지에만 있을 수 있고,
//     어떤 임무든 모스크바 헥스에서 5헥스 안에서만 한다.
//   - 3.4d: MMD가 아닌 소련 항공기도 그 구역 안 기지에 있는 동안은 같은 제한을 받는다 — 구역 밖 기지로 옮겨 비활성이 되면 풀린다
//     (기지 이동 임무는 끝나면 비활성이 되므로, 이들의 구역 밖 기지 이동은 막지 않는다).
// 아직 안 넣은 것: 초계 구역·요격의 5헥스 제한, 구역 안에 기지가 없어지면 MMD 제거, 보충을 MMD에 먼저 쓰기.

import type { GameRules } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { hexDistance } from '../../engine/hexgrid';
import { MOSCOW } from './places';
import { cbOptionOn } from './state';

export const MMD_RANGE = 5;
export const isMmd = (name: string): boolean => /(^|\s)MMD(\s|$)/.test(name);
const onMapHex = (h: string | null | undefined): h is HexId => !!h && h.startsWith('GB ');
/** 모스크바 대도시 헥스에서 5헥스 안인가 (GBII 지도의 헥스만) */
export const inMmdArea = (hex: string | null | undefined): boolean => onMapHex(hex) && MOSCOW.some((m) => hexDistance(m, hex) <= MMD_RANGE);

/** 시작 배치·증원 도착 묶음 'mmd': 모스크바 구역 안의 아군 기지만. 구역 안에 기지가 없는 판(모스크바가 없는 시나리오)은 엔진 기본값 */
export const mmdSetupBases: NonNullable<GameRules['setupBases']> = (_s, _ctx, where, own) => {
  if (where !== 'mmd') return null;
  const inside = own.filter((h) => inMmdArea(h));
  return inside.length ? inside : null;
};

export const mmdBlocked: NonNullable<GameRules['missionBlocked']> = (s, m) => {
  if (cbOptionOn(s, '6.3c')) return null; // 선택 규칙 6.3c Release of the MMD: 3.4c·d의 제한 없음
  if (m.side !== 'allied' || !m.aircraft?.length || !m.target) return null; // 목표를 고르기 전에는 판정하지 않는다
  const inside = inMmdArea(m.target);
  for (const a of m.aircraft) {
    const real = isMmd(a.name);
    if (!real && !inMmdArea(a.base)) continue;
    if (inside) continue;
    if (real) return m.type === 'transfer'
      ? `${a.name}: MMD 항공기는 모스크바 헥스에서 ${MMD_RANGE}헥스 안의 기지에만 있을 수 있음 (3.4c)`
      : `${a.name}: MMD 항공기의 임무는 모스크바 헥스에서 ${MMD_RANGE}헥스 안에서만 (3.4c)`;
    if (m.type !== 'transfer') return `${a.name}: 모스크바 구역(5헥스 안) 기지에 있는 동안은 MMD 규칙을 따름 — 임무는 모스크바 헥스에서 ${MMD_RANGE}헥스 안에서만. 구역 밖 기지로 옮기면 풀림 (3.4d)`;
  }
  return null;
};
