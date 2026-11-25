// Case Blue + GBII 3.4 Red Air Force — 3.4b Lack of Responsiveness. 순수 판정 (상태는 날짜만 본다).
//   - 소련 항공기는 전투기 소탕·포격·철도 차단 임무를 기지에서 20헥스 안에서만 한다 (다른 임무는 제한 없음).
//   - 1942년 5월 1일 전에는 소련 이동 페이즈에만 움직이고 포격할 수 있다 (반응·돌파 페이즈 불가).
//   - 1942년 5월 1일부터는 이동·돌파 페이즈. 반응 페이즈는 끝까지 못 쓴다.
//   - 독일 페이즈 중의 요격 같은 평소 항공 활동에는 영향 없음. 3.4a 힙 샷 불가는 hipShootNationalities로 따로.

import type { GameRules } from '../../engine/game';
import { cbDate } from './calendar';

export const RED_AIR_RANGE = 20;
const SHORT_RANGE_MISSIONS = new Set(['sweep', 'barrage', 'trainbusting']);

export const redAirBlocked: NonNullable<GameRules['missionBlocked']> = (s, m) => {
  if (m.side !== 'allied') return null;
  if (m.phase === 'reaction') return '소련 항공기는 반응 페이즈에 임무를 할 수 없음 (3.4b)';
  const d = cbDate(s.pos.turn);
  const reformed = !!d && (d[0] > 1942 || (d[0] === 1942 && d[1] >= 5));
  if (m.phase === 'exploitation' && !reformed) return '1942년 5월 1일 전에는 소련 항공기가 이동 페이즈에만 임무를 할 수 있음 (3.4b)';
  if (SHORT_RANGE_MISSIONS.has(m.type) && m.dist.some((x) => x > RED_AIR_RANGE)) return `소련 항공기의 소탕·포격·철도 차단은 기지에서 ${RED_AIR_RANGE}헥스 안에서만 (3.4b) — 가장 먼 기체 ${Math.max(...m.dist)}헥스`;
  return null;
};
