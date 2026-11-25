// Case Blue + GBII 4.2 Stalin's No Retreat (GBII 지도).
//   캠페인 초기에 소련은 철도 수송으로 공격 가능 전투 유닛을 탄 곳보다 더 동쪽에 내릴 수 없다 (경로는 상관없음).
//   공격 불가 유닛과 SP는 어느 방향이든 자유.
//   독일 전투 유닛이 GBII 지도 A·B의 41.xx 열(포함) 동쪽에 들어가거나 1941년 11월 1일이 되면 풀린다 — 한 번 풀리면 끝.

import type { GameRules, GameState } from '../../engine/game';
import { cbDate } from './calendar';
import { cbMarkers, cbPeek } from './state';

/** 제한이 풀렸는가 (풀린 것을 처음 알면 상태에 적는다) */
export function noRetreatLifted(s: GameState): boolean {
  if (cbPeek(s)?.noRetreatLifted) return true;
  const d = cbDate(s.pos.turn);
  const byDate = !!d && (d[0] > 1941 || d[1] >= 11);
  // 독일 전투 유닛이 지도 A·B의 41열 이상에 있는가 (지도 C 남쪽은 세지 않는다)
  const tripwire = s.units.some((u) => {
    if (u.side !== 'axis' || u.dead || !u.hex || u.kind !== 'combat') return false;
    const m = /^GB ([AB])(\d+)\./.exec(u.hex);
    return !!m && Number(m[2]) >= 41;
  });
  if (byDate || tripwire) { cbMarkers(s).noRetreatLifted = true; return true; }
  return false;
}

export const noRetreatBlocks: NonNullable<GameRules['railBlocked']> = (s, m) => {
  if (m.side !== 'allied' || !m.from.startsWith('GB ')) return null;
  if (noRetreatLifted(s)) return null;
  const a = m.map.hex(m.from), b = m.map.hex(m.to);
  if (!a || !b || b.px.x <= a.px.x + 1) return null; // 같은 열이거나 서쪽이면 괜찮다
  const stuck = m.units.filter((u) => u.kind === 'combat' && (u.faces.combat ?? u.faces.move).attackCapable);
  if (!stuck.length) return null;
  return `스탈린의 후퇴 금지 (4.2): 공격 가능 전투 유닛(${stuck.map((u) => u.name).slice(0, 3).join(', ')}${stuck.length > 3 ? ' …' : ''})은 철도로 탄 곳보다 동쪽에 내릴 수 없음 — 독일 유닛이 지도 A·B의 41열 동쪽에 들어가거나 1941년 11월 1일이 되면 풀림`;
};
