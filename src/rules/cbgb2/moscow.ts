// Case Blue + GBII 4.7 Moscow: The Big Plum — 독일이 모스크바 대도시 헥스 7개 가운데 4개를 가지면 소련이 받는 불이익.
// 숫자 효과(4.7a: 보급표 2 고정, 보충·철도 수송량 절반)는 각 표 모듈이 control.ts의 moscowFallen을 읽어 적용하고,
// 이 기능은 점유를 갱신하고 켜짐·꺼짐을 알린다.

import type { GameState } from '../../engine/game';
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
    logp(s, `4.7 모스크바: 독일이 대도시 헥스 ${n}/7개를 가짐 — 함락 효과 시작`);
    return [
      `모스크바 함락 효과 시작 (4.7): 독일이 대도시 헥스 ${n}/7개를 가짐`,
      '4.7a 소련 보급표는 늘 2로 침 · 소련 보충과 철도 수송량은 절반 (자동)',
      '4.7b 파르티잔 공격 금지 (소련이 되찾아도 계속) · 4.7c AR 4 소련 증원·근위 전환·재건 금지 · 4.7d 소련 트럭 증원 없음 — 직접 지키세요',
    ];
  }
  logp(s, `4.7 모스크바: 독일이 가진 대도시 헥스 ${n}/7개 — 함락 효과 끝`);
  return [`모스크바 함락 효과 끝 (4.7): 독일이 가진 대도시 헥스 ${n}/7개. 4.7b 파르티잔 공격 금지는 계속`];
}

// 목록에서 보급표·보충표보다 앞에 두어, 같은 증원 페이즈의 굴림이 새 점유를 본다
export const moscowFeature: CbFeature = { name: '4.7 모스크바', afterWeather: (s) => check(s), beforeArrivals: (s) => check(s) };
