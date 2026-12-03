// Case Blue + GBII 선택 규칙 6.3d Soviets Don't Waste Flight Instructors.
//   시작 때의 소련 항공기에서 10기를 무작위로 뺀다 (일반·MMD를 함께 세어 뽑는다). 그 대신 1942년 3월 1일부터 소련 항공기의
//   공중전 등급이 모두 1 오른다.
// 넣은 것: 게임의 첫 단계에 10기 제거(이름을 기록), 1942년 3월 1일이 되는 단계에 모든 소련 항공기(나중에 올 것 포함)의 공중전 등급 +1.
//   1942년 3월 뒤에 시작하는 판은 첫 단계에 둘 다 한다.
// 가정: '시작 때의 소련 항공기' = 시작 턴까지 도착해 있는(죽지 않은) 소련 항공기 — 배치 대기 중인 것 포함. 괄호(방어 전용) 등급도 1 오른다.

import type { GameState } from '../../engine/game';
import { logp } from '../../engine/game';
import { dieIndex } from '../../engine/rng';
import { cbDate } from './calendar';
import { cbMarkers, cbOptionOn } from './state';
import type { CbFeature } from './feature';

export const INSTRUCTORS_OPTION = '6.3d';
export const INSTRUCTORS_REMOVED = 10;
const BOOST_DAY = 19420301;

/** 0..n-1 하나를 고르게 (주사위로 — dieIndex는 36까지라 36개씩 묶어 두 번 뽑는다) */
function pick(s: GameState, n: number): number {
  if (n <= 36) return dieIndex(s.rng, n);
  for (;;) {
    const v = dieIndex(s.rng, Math.ceil(n / 36)) * 36 + dieIndex(s.rng, 36);
    if (v < n) return v;
  }
}

function onStepEnter(s: GameState): void {
  if (!cbOptionOn(s, INSTRUCTORS_OPTION)) return;
  const cb = cbMarkers(s);
  const st = (cb.instructors ??= {});
  if (!st.removed) {
    const start = s.scenario?.startTurn ?? s.pos.turn;
    const pool = s.aircraft.filter((a) => a.side === 'allied' && !a.dead && (a.arrivesTurn === undefined || a.arrivesTurn <= start));
    const out: typeof pool = [];
    for (let i = 0; i < INSTRUCTORS_REMOVED && pool.length; i++) out.push(pool.splice(pick(s, pool.length), 1)[0]!);
    const gone = new Set(out);
    s.aircraft = s.aircraft.filter((a) => !gone.has(a));
    st.removed = out.map((a) => a.name);
    logp(s, `선택 규칙 6.3d: 시작 때의 소련 항공기 ${out.length}기를 무작위로 제거 — ${st.removed.join(', ')}`);
  }
  if (!st.boosted) {
    const d = cbDate(s.pos.turn);
    if (d && d[0] * 10000 + d[1] * 100 + d[2] >= BOOST_DAY) {
      for (const a of s.aircraft) if (a.side === 'allied') { a.full = { ...a.full, airCombat: a.full.airCombat + 1 }; a.reduced = { ...a.reduced, airCombat: a.reduced.airCombat + 1 }; } // 면 객체는 같은 기종끼리 나눠 쓸 수 있어 복사해서 고친다
      st.boosted = true;
      logp(s, '선택 규칙 6.3d: 1942년 3월 1일 — 소련 항공기의 공중전 등급이 모두 1 오름');
    }
  }
}

export const instructorsFeature: CbFeature = { name: '선택 6.3d 소련 비행 교관', onStepEnter };
