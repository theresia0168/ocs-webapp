// Case Blue + GBII 2.6a Axis Minor HQs. 순수 판정 — 엔진의 'HQ가 이 유닛을 맡는가' 훅(hqServes)에 꽂는다.
//   - 헝가리 HQ는 헝가리·독일 유닛만, 루마니아 HQ는 루마니아·독일 유닛만, 이탈리아 HQ는 이탈리아·독일 유닛만 보급한다.
//   - 독일 HQ는 독일 유닛과, 위에 없는 추축 국적(슬로바키아·크로아티아·스페인 등)을 보급한다 — 헝가리·루마니아·이탈리아 유닛은 못 한다.
//   - 소련 HQ에는 제한이 없다.
// 엔진은 이 훅을 보급선(HQ 보급 범위)과 재건(13.5a의 2헥스 안 HQ)에 쓴다.
//   - 예외: Sausage로 일반 보급을 대신하는 동안에는 독일 HQ가 모든 추축 유닛을 보급할 수 있다 (1.11).
//     가정: 그 추축 보급 페이즈에 Sausage 마커가 하나라도 놓여 있으면 그 페이즈 동안 모든 독일 HQ에 적용한다 (어느 HQ가 Sausage에서 끌어오는지는 가리지 않는다).

import type { GameRules, GameState } from '../../engine/game';
import { currentStep } from '../../engine/sequence';
import { cbPeek } from './state';

const MINOR = new Set(['Hungarian', 'Rumanian', 'Italian']);

/** 지금 추축 보급 페이즈에 Sausage 마커가 놓여 있는가 (1.11 — 놓은 마커는 그 보급 페이즈 동안만 효과) */
const sausagesInUse = (s: GameState): boolean =>
  currentStep(s.pos).id === 'supply' && !!cbPeek(s)?.placed.some((m) => m.kind === 'sausage' && m.side === 'axis' && m.turn === s.pos.turn && m.pt === s.pos.playerTurn);

export const axisHqServes: NonNullable<GameRules['hqServes']> = (hq, u, s) => {
  if (hq.side !== 'axis' || u.side !== 'axis') return true;
  const h = hq.nationality ?? 'German', n = u.nationality ?? 'German';
  if (MINOR.has(h)) return n === h || n === 'German';
  return !MINOR.has(n) || (!!s && sausagesInUse(s));
};

export const AXIS_HQ_NOTE = ' — 헝가리·루마니아·이탈리아 HQ는 자기 나라와 독일 유닛만, 독일 HQ는 그 세 나라 유닛을 맡지 못함 (2.6a)';
