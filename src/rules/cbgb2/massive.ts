// Case Blue + GBII 3.1 대규모 공세(Massive Assault)와 딸린 규칙: 2.6e 독일 경보 부대 굴림, 3.1 특별 날씨(첫 턴 비행 선택).

import type { GameState } from '../../engine/game';
import type { Side } from '../../engine/units';
import { logp, notify, RuleError } from '../../engine/game';
import { roll2d6 } from '../../engine/rng';
import { currentStep, phasingSide } from '../../engine/sequence';
import { cbDate } from './calendar';
import { cbMarkers, cbPeek, cbScenario } from './state';
import { cbWeatherParse, cbWeatherText } from './weather';
import type { CbFeature } from './feature';
import { cbRollStep } from './feature';

/** 대규모 공세를 지금 선언할 수 없는 이유 (null = 가능) */
export function massiveProblem(s: GameState): string | null {
  const ma = cbPeek(s)?.massive;
  const d = cbDate(s.pos.turn);
  if (phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'mv.move') return '소련 이동 단계에만 선언 (3.1)';
  if ((ma?.left ?? 0) <= 0) return '남은 대규모 공세가 없음 (3.1)';
  if (ma?.turns.some((t) => t === s.pos.turn || t === s.pos.turn - 1)) return '대규모 공세가 진행 중 (두 턴 동안)';
  if (d && d[0] === 1941 && d[1] < 12) return '1941년 12월 1일 전에는 선언할 수 없음 (3.1)';
  if (s.scenario && s.pos.turn === s.scenario.startTurn && s.pos.firstPlayer !== 'allied') return '시나리오 첫 턴에는 소련이 선공일 때만 (3.1)';
  return null;
}
/** 3.1 특별 날씨를 고를 수 있는 때: 대규모 공세로 시작하는 시나리오의 첫 턴, 소련 정비·증원 페이즈 */
function flightChoiceOpen(s: GameState): boolean {
  const ma = cbPeek(s)?.massive;
  const st = currentStep(s.pos).id;
  return !!ma?.atStart && s.scenario?.startTurn === s.pos.turn && phasingSide(s.pos) === 'allied' && (st === 'refit' || st === 'reinforcement') && !!cbWeatherParse(s.weather);
}
/** 이 턴에 대규모 공세가 선언됐는가 */
const massiveOn = (s: GameState, turn: number) => !!cbPeek(s)?.massive?.turns.includes(turn);
/** 이번 턴은 비행 굴림 없이 소련이 고르는가 (대규모 공세로 시작하는 시나리오의 첫 턴) */
export const massiveChoosesFlight = (s: GameState): boolean => !!cbPeek(s)?.massive?.atStart && s.scenario?.startTurn === s.pos.turn;

/** 2.6e 독일 경보 부대: 대규모 공세가 시작된 뒤 추축의 첫 두 증원 페이즈에 2d6 → 그 수까지 경보 대대 (놓기는 수동) */
function alertRoll(s: GameState, side: Side): string[] {
  const ma = cbPeek(s)?.massive;
  if (side !== 'axis' || !ma || ma.alertRolls <= 0) return [];
  const first = ma.alertRolls === 2;
  ma.alertRolls--;
  const rolled = roll2d6(s.rng);
  const r = rolled.total;
  const sets = cbScenario(s)?.mapSets ?? [];
  const cap = sets.length === 1 && sets[0] !== 'EatG' ? 7 : 20;
  cbRollStep({ place: '추축 경보 대대 굴림 (2.6e) — 이번 증원 페이즈에 만들 수 있는 수', dice: [...rolled.dice], mod: `지도 위 합계 한도 ${cap}개`, result: `최대 ${r}개` });
  ma.alert = { turn: s.pos.turn, left: r, anchors: [], placed: [], kg: first }; // 놓기는 alertUnits.ts
  logp(s, `추축 경보 대대 굴림 (2.6e): 2d6 ${r} → 최대 ${r}개 (지도 위 한도 ${cap}개)`);
  return [
    `경보 대대 (2.6e): 2d6 = ${r} → 최대 ${r}개 생성 가능 (지도 위 합계 한도 ${cap}개) — 이번 증원 페이즈에 헥스를 골라 '경보 대대 배치'`,
    '놓는 곳: 독일 HQ·추축 기지·독일이 점유한 마을/도시에서 3헥스 안, 한 곳에 하나씩 (적 헥스·금지 지형을 지나 뻗지 못함)',
    ...(first ? ["이번 대규모 공세의 첫 턴: Alarm KG HQ 하나를 새 경보 대대가 놓인 헥스에 추가 — 그 헥스에서 'Alarm KG HQ 배치'"] : []),
  ];
}

export const massiveFeature: CbFeature = {
  name: '3.1 대규모 공세',
  beforeArrivals: alertRoll,
  // 선언한 턴에는 추축 반응 페이즈가 없고, 다음 턴은 소련이 첫 플레이어
  skipStep: (s) => (currentStep(s.pos).phase === 'Reaction' && phasingSide(s.pos) === 'allied' && massiveOn(s, s.pos.turn) ? '소련 대규모 공세 (3.1)' : null),
  fixedFirstPlayer: (s) => (massiveOn(s, s.pos.turn - 1) ? { side: 'allied', why: '대규모 공세 둘째 턴 (3.1)' } : null),
  hexActions(s) {
    if (flightChoiceOpen(s)) {
      // 3.1 특별 날씨: 대규모 공세로 시작하는 시나리오의 첫 턴은 소련이 비행 날씨를 고른다
      const lim = !!cbWeatherParse(s.weather)?.limited;
      return [{ id: 'flight', label: `비행 날씨를 '${lim ? '정상' : '제한'}'으로 (지금 ${lim ? '제한' : '정상'})`, title: '대규모 공세로 시작하는 시나리오: 첫 턴은 비행 굴림 없이 소련이 고름. 소련 정비·증원 페이즈 동안 바꿀 수 있음 (3.1)' }];
    }
    if (phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'mv.move') return [];
    // 선언할 수 있을 때(또는 진행 중일 때)만 보인다. 게임 전체 효과라 어느 헥스에서나 같다
    const bad = massiveProblem(s), left = cbPeek(s)?.massive?.left ?? 0;
    if (bad && !/진행 중/.test(bad)) return [];
    return [{ id: 'massive', label: `대규모 공세 선언 (남은 ${left}회)`, title: '이번 턴 추축 반응 페이즈 없음 + 다음 턴 소련 선공. 한 번 쓰면 사라짐 (3.1)', disabled: bad ?? undefined }];
  },
  actions: {
    flight(s) {
    if (!flightChoiceOpen(s)) throw new RuleError('비행 날씨는 대규모 공세로 시작하는 시나리오의 첫 턴, 소련 정비·증원 페이즈에만 고름 (3.1)');
    const w = cbWeatherParse(s.weather)!;
    w.limited = !w.limited;
    s.weather = s.weather.replace(/북부 .+? · 남부 .+? · 비행 (제한|정상)/, cbWeatherText(w));
    logp(s, `소련: 첫 턴 비행 날씨를 '${w.limited ? '제한' : '정상'}'으로 고름 (3.1 특별 날씨)`);
    },
    massive(s) {
    const bad = massiveProblem(s);
    if (bad) throw new RuleError(bad);
    const ma = cbMarkers(s).massive!;
    ma.turns.push(s.pos.turn);
    ma.alertRolls = 2;
    ma.left--;
    logp(s, `소련: 대규모 공세 선언 (남은 ${ma.left}회, 3.1) — 이번 턴 추축 반응 페이즈 없음, 다음 턴 소련 선공`);
    notify(s, '소련 대규모 공세 선언 (3.1)', [`남은 대규모 공세 ${ma.left}회. 이번 턴 추축 반응 페이즈 없음`, '다음 턴은 굴림 없이 소련이 첫 플레이어', '추축은 다음 두 번의 증원 페이즈에 경보 대대를 굴림 (2.6e)'], 'warn');
    },
  },
};
