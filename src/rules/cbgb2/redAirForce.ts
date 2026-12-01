// Case Blue + GBII 3.4 Red Air Force — 3.4b Lack of Responsiveness. 순수 판정 (상태는 날짜만 본다).
//   - 소련 항공기는 전투기 소탕·포격·철도 차단 임무를 기지에서 20헥스 안에서만 한다 (다른 임무는 제한 없음).
//   - 1942년 5월 1일 전에는 소련 이동 페이즈에만 움직이고 포격할 수 있다 (반응·돌파 페이즈 불가).
//   - 1942년 5월 1일부터는 이동·돌파 페이즈. 반응 페이즈는 끝까지 못 쓴다.
//   - 독일 페이즈 중의 요격 같은 평소 항공 활동에는 영향 없음. 3.4a 힙 샷 불가는 hipShootNationalities로 따로.
// 선택 규칙 6.3b VVS Restrictions A (3.4b를 더 조인다): 1942년 5월 전에는 그 거리가 10헥스, 5월 1일부터 20헥스.
//   장거리 폭격기·수송기(IL-4·TB.3·Pe.8·Li.2·G.2)는 이 거리 제한을 받지 않는다.
//   B: 1942년 5월 전에는 소련 전투기가 기지 이동 뒤 활성으로 남지 못한다 (14.11을 못 씀 — 엔진 훅 transferStaysActive).

import type { GameRules } from '../../engine/game';
import { cbDate } from './calendar';
import { cbOptionOn } from './state';

export const RED_AIR_RANGE = 20;
export const VVS_EARLY_RANGE = 10;
const VVS_LONG_RANGE = /^Sv (IL\.4|TB\.3|Pe\.8|Li\.2|G\.2)\b/;
const SHORT_RANGE_MISSIONS = new Set(['sweep', 'barrage', 'trainbusting']);

export const redAirBlocked: NonNullable<GameRules['missionBlocked']> = (s, m) => {
  if (m.side !== 'allied') return null;
  if (m.phase === 'reaction') return '소련 항공기는 반응 페이즈에 임무를 할 수 없음 (3.4b)';
  const d = cbDate(s.pos.turn);
  const reformed = !!d && (d[0] > 1942 || (d[0] === 1942 && d[1] >= 5));
  if (m.phase === 'exploitation' && !reformed) return '1942년 5월 1일 전에는 소련 항공기가 이동 페이즈에만 임무를 할 수 있음 (3.4b)';
  if (SHORT_RANGE_MISSIONS.has(m.type)) {
    const vvs = cbOptionOn(s, '6.3b');
    const lim = vvs && !reformed ? VVS_EARLY_RANGE : RED_AIR_RANGE;
    const far = m.dist.filter((x, i) => x > lim && !(vvs && VVS_LONG_RANGE.test(m.aircraft?.[i]?.name ?? '')));
    if (far.length) return `소련 항공기의 소탕·포격·철도 차단은 기지에서 ${lim}헥스 안에서만 (${lim === RED_AIR_RANGE ? '3.4b' : '선택 규칙 6.3b — 1942년 5월 전'}) — 가장 먼 기체 ${Math.max(...far)}헥스`;
  }
  return null;
};

/** 선택 규칙 6.3b B: 1942년 5월 전에는 소련 전투기가 기지 이동 뒤 활성으로 남지 못한다 (엔진 훅 transferStaysActive — false = 비활성으로 도착) */
export const redAirTransferStaysActive: NonNullable<GameRules['transferStaysActive']> = (s, a) => {
  if (a.side !== 'allied' || !cbOptionOn(s, '6.3b')) return true;
  const d = cbDate(s.pos.turn);
  return !!d && (d[0] > 1942 || (d[0] === 1942 && d[1] >= 5));
};
