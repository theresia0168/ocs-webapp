// Case Blue + GBII 4.7 Moscow: The Big Plum — 독일이 모스크바 대도시 헥스 7개 가운데 4개를 가지면 소련이 받는 불이익.
// 숫자 효과(4.7a: 보급표 2 고정, 보충·철도 수송량 절반)는 각 표 모듈이 control.ts의 moscowFallen을 읽어 적용하고,
// 이 기능은 점유를 갱신하고 켜짐·꺼짐을 알린다.
// 4.7c: 함락 중에는 AR 4 소련 증원이 도착하지 않고(없어짐 — '이미 받은 불이익은 되돌리지 않는다'), 죽은 AR 4 유닛을 재건할 수 없다.
// 4.7d: 함락 중에는 소련 트럭 증원이 도착하지 않는다. (근위 전환 금지와 보충표의 트럭은 아직 직접)

import type { GameRules, GameState } from '../../engine/game';
import type { Side } from '../../engine/units';
import { logp } from '../../engine/game';
import { moscowAxisHexes, moscowFallen, moscowInPlay, updateControl } from './control';
import { cbMarkers } from './state';
import type { CbFeature } from './feature';

function check(s: GameState): string[] {
  if (!moscowInPlay(s)) return [];
  updateControl(s);
  const cb = cbMarkers(s);
  const now = moscowFallen(s), was = !!cb.moscowFallen;
  if (now === was) return [];
  cb.moscowFallen = now;
  const n = moscowAxisHexes(s);
  if (now) {
    cb.partisanBan = true; // 4.7b: 되찾아도 풀리지 않는다
    logp(s, `4.7 모스크바: 독일이 대도시 헥스 ${n}/7개를 가짐 — 함락 효과 시작`);
    // 한 줄에 한 가지 — 모두 앱이 자동으로 적용한다
    return [
      `모스크바 함락 효과 시작 (4.7): 독일이 대도시 헥스 ${n}/7개를 가짐`,
      '· 4.7a 소련 보급표는 늘 2 · 소련 보충과 철도 수송량은 절반',
      '· 4.7b 파르티잔 공격 금지 — 소련이 되찾아도 계속',
      '· 4.7c AR 4 소련 증원은 도착하지 않음 · 죽은 AR 4 유닛은 재건 불가 · AR 4로의 근위 전환 금지',
      '· 4.7d 소련 트럭 증원 없음 (보충표 포함)',
      '※ 위 효과는 모두 자동으로 적용됨',
    ];
  }
  logp(s, `4.7 모스크바: 독일이 가진 대도시 헥스 ${n}/7개 — 함락 효과 끝`);
  return [`모스크바 함락 효과 끝 (4.7): 독일이 가진 대도시 헥스 ${n}/7개. 4.7b 파르티잔 공격 금지는 계속`];
}

/** 4.7c·d: 함락 중인 소련 증원 페이즈에, 이번 턴까지 올 AR 4 유닛과 트럭을 도착 전에 뺀다 (상태를 고친다). 반환 = 알림 줄 */
export function withholdArrivals(s: GameState, side: Side): string[] {
  if (side !== 'allied' || !moscowInPlay(s) || !moscowFallen(s)) return [];
  const ar4: string[] = [], trucks: string[] = [];
  for (const u of s.units) {
    if (u.side !== 'allied' || u.arrivesTurn === undefined || u.arrivesTurn > s.pos.turn) continue;
    const truck = u.kind === 'transport' && u.faces.move.ma > 10; // 엔진과 같은 기준: 수레·노새가 아닌 트럭
    if (!truck && u.ar !== 4) continue;
    u.arrivesTurn = undefined; u.dead = true; u.hex = null; u.noRebuild = true;
    (truck ? trucks : ar4).push(u.name);
  }
  const out: string[] = [];
  if (ar4.length) { logp(s, `4.7c 모스크바 함락: AR 4 소련 증원 ${ar4.length}개가 도착하지 않음 — ${ar4.join(', ')}`); out.push(`4.7c 모스크바 함락: AR 4 소련 증원이 도착하지 않음 — ${ar4.join(', ')}`); }
  if (trucks.length) { logp(s, `4.7d 모스크바 함락: 소련 트럭 증원 ${trucks.length}개가 도착하지 않음`); out.push(`4.7d 모스크바 함락: 소련 트럭 증원 ${trucks.length}개가 도착하지 않음`); }
  return out;
}

/** 4.7c: 함락 중에는 죽은 AR 4 소련 유닛을 재건할 수 없다 */
export const moscowRebuildBlocked: NonNullable<GameRules['rebuildBlocked']> = (s, u) =>
  u.side === 'allied' && u.ar === 4 && moscowInPlay(s) && moscowFallen(s) ? `${u.name}: 모스크바 함락 중에는 AR 4 소련 유닛을 재건할 수 없음 (4.7c)` : null;

// 목록에서 보급표·보충표보다 앞에 두어, 같은 증원 페이즈의 굴림이 새 점유를 본다
export const moscowFeature: CbFeature = { name: '4.7 모스크바', afterWeather: (s) => check(s), beforeArrivals: (s, side) => [...check(s), ...withholdArrivals(s, side)] };
