// Sicily II 시나리오 정보 — 규칙서 v1.02 6.0 (MMP/OCS/시실리 II/SicilyII_Rulesv1.02.pdf).
// 배치(유닛 위치)는 VASSAL 저장 파일에서, 그 밖의 시나리오 규칙은 여기서 넣는다.
// ⚠ MMP 저작물 요약 — 공개 저장소에서는 분리할 것.
// 턴 번호: 1 = 7월 10일, 2 = 14일, 3 = 17일, 4 = 21일, 5 = 24일 … 16 = 8월 31일.

import type { ScenarioRules } from '../engine/game';
import type { Sicily2Area } from '../rules/sicily2/area';

export interface Sicily2Scenario extends ScenarioRules {
  lastTurn: number;
  /** 지도 구역 (6.0 Map Area). 없으면 지도 전체 */
  area?: Sicily2Area;
  /** 이 이름의 항공 유닛만 활성으로 시작, 나머지(양측)는 비활성 */
  activeAirOnly?: string;
  /** 시나리오 고유 증원: 이 카운터 이름의 유닛 하나를 그 턴 증원 페이즈에 '섬 도착'(적 ZOC 밖 사용 가능 항구, 1.2c)으로 */
  extraArrivals?: Array<{ name: string; turn: number }>;
  /** 도착표의 턴 끝 이벤트 대신 이 시나리오 고유 이벤트만 (끝난 턴 → 영구 제거할 항공 유닛 이름 정규식 문자열 — 저장 파일에 들어가므로 문자열) */
  ownTurnEnd?: Record<number, string[]>;
  /** 이 턴에 연합 전투 함선(항모·순양함·구축함)이 쓸 수 있는 NRP 수 (시나리오 6: 7월 10일 두 곳) */
  warshipNrpLimit?: { turn: number; max: number };
  /** 1.10b 상륙정 나눔: 이 턴에 미군·영연방이 상륙정·LST·DUKW 포인트를 반씩 */
  lcSplit?: { turn: number };
}

const VP_RULES = [
  '5.1a 8월 31일 뒤, 또는 섬의 모든 항구·페리가 연합에 점령되거나 ZOC로 막히는 즉시 종료',
  '5.1b 종료 시점 VP (지도 턴 기록 트랙: 8월 10일 이전 0 ~ 8월 31일 6)',
  '5.1c 이탈리아 끝에 있는 AR 3 이상 추축 전투 유닛 스텝 + 연합 함선 피해 → VP',
  '5.1d 7월 21일·8월 3일 끝 상황 점수',
  '5.2 합계 7 이상 추축 승, 6 무승부, 5 이하 연합 승',
];

export const SICILY2_SCENARIOS: Record<string, Sicily2Scenario> = {
  'sicily2-1a': {
    setupOrder: ['axis', 'allied'], area: { maxCol: 31 },
    name: '시나리오 1: Western Sicily', reserveMarkers: { axis: 1, allied: 3 }, startTurn: 3, lastTurn: 5, firstPlayer: 'allied',
    supplySources: { axis: ['31.25'], allied: ['31.12'] }, portsAreSources: { axis: false, allied: false },
    noRepl: true, noReinforcements: true,
    victory: ['연합은 31.25와 팔레르모·트라파니·마르살라 항구 헥스 중 3곳을 점령하면 승리, 아니면 추축 승리'],
    special: ['지도: 31.xx 열과 그 서쪽만', '이탈리아군은 아무도 충성도 검사를 하지 않은 상태', '보충 굴림·증원·새 SP 없음', '보급원: 추축 31.25, 연합 31.12 (항구는 보급원 아님)'],
  },
  'sicily2-2a': {
    setupOrder: ['allied', 'axis'], area: { minCol: 38, maxCol: 45 },
    name: '시나리오 2: Gela Counterattack', reserveMarkers: { axis: 3, allied: 0 }, startTurn: 1, lastTurn: 1, firstPlayer: 'axis',
    supplySources: { axis: ['38.17'] }, portsAreSources: { axis: false },
    noRepl: true, noReinforcements: true, gs: { axis: 2 }, halfTurn: true,
    victory: ['추축이 41.07, 또는 40.07과 43.05를 모두 점령하면 승리, 아니면 연합 승리'],
    special: ['7월 10일 추축 플레이어 턴만 진행 (1/2턴, 1인용)', '지도: 38.xx ~ 45.xx 열', '증원 없음', '추축 보급원 38.17', '함선은 포격을 아껴 둔 상태'],
  },
  'sicily2-3b': {
    setupOrder: ['allied', 'axis'], area: { minCol: 49, maxRow: 20 },
    name: '시나리오 3: Primosole Bridge', reserveMarkers: { axis: 4, allied: 4 }, startTurn: 2, lastTurn: 3, firstPlayer: 'allied',
    supplySources: { axis: ['52.18', '52.20', '53.20'] }, portsAreSources: { axis: false },
    noRepl: true, gs: { axis: 2, allied: 2 }, gsEveryTurn: true,
    victory: ['연합은 7월 14일 끝에 아우구스타, 시나리오 끝에 카타니아를 점령하고 있으면 승리, 아니면 추축 승리'],
    activeAirOnly: String.raw`Ju\.?88`,
    extraArrivals: [{ name: 'CW 1.Abn Gldr', turn: 3 }],
    ownTurnEnd: { 2: [String.raw`Ju\.?52\s*\+\s*Gldr`, String.raw`(Halifax|Halfx)\s*\+\s*Gldr`] },
    special: ['지도: 49.xx 열 동쪽, xx.20 행 남쪽. 모든 오프맵 박스 사용', '추축 보급원: 카타니아(1.2c), 52.20, 53.20', 'Ju.88만 활성, 나머지 항공 유닛은 (추축·연합 모두) 비활성으로 시작', '보충 굴림 없음. 새 SP는 중부 이탈리아·튀니지에서 공수',
      '7월 14일 끝: Ju.52+Gldr·Halfx+Gldr 제거, Gldr BG 1개가 적 ZOC 밖 사용 가능 항구에 도착'],
  },
  'sicily2-4a': {
    setupOrder: ['axis', 'allied'],
    name: '시나리오 4: Driving to Messina', reserveMarkers: { axis: 8, allied: 8 }, startTurn: 5, lastTurn: 16, firstPlayer: 'allied', gs: { axis: 'roll', allied: 'roll' }, portDamage: 'byControl', axisAirActivation: true, cdPassedNear: 2,
    victory: VP_RULES,
    special: ['배치 뒤 주사위로 활성 독일 항공 유닛 수, 다시 이탈리아 수를 정함 (나머지 비활성)', '연합 유닛 2헥스 안의 이탈리아 해안 방어 유닛은 충성도 검사 통과', '항구 피해(1.10a): 추축 항구 +1, 연합 항구 −1'],
  },
  'sicily2-5b': {
    setupOrder: ['axis', 'allied'],
    name: '시나리오 5: Operation Husky', startStep: 'mv.move', reserveMarkers: { axis: 0, allied: 0 }, startTurn: 1, lastTurn: 16, firstPlayer: 'allied', gs: { axis: 2, allied: 4 }, portDamage: 'roll', axisAirActivation: true,
    victory: VP_RULES,
    special: ['배치 뒤 주사위로 활성 독일 항공 유닛 수, 다시 이탈리아 수를 정함', '항구 피해(1.10a)', '연합 이동 페이즈 도중에서 시작: 상륙정 이동 완료. 전투기 소탕·다른 함선 이동을 마친 뒤 ALT 굴림과 상륙 후 이동', '공수 강하 임무가 화물과 함께 이미 놓여 있음 — 판정 전에 추축 F형 전투기를 소탕해 두라는 안내 (선택)'],
  },
  'sicily2-6b': {
    setupOrder: ['axis', 'allied'],
    name: '시나리오 6: Triumph & Folly', reserveMarkers: { axis: 0, allied: 0 }, startTurn: 1, lastTurn: 16, firstPlayer: 'allied', gs: { axis: 2, allied: 4 }, portDamage: 'roll', axisAirActivation: true, noReplTurns: { allied: [1] }, warshipNrpLimit: { turn: 1, max: 2 }, lcSplit: { turn: 1 },
    victory: VP_RULES,
    special: ['추축 배치는 시나리오 5와 같음', '배치 뒤 주사위로 활성 독일·이탈리아 항공 유닛 수를 정함', '7월 10일에 항모·순양함·구축함은 NRP 두 곳만 사용, 상륙정은 모든 NRP', '항구 피해(1.10a)와 상륙정 분할(1.10b)', '7월 10일 연합 보충 굴림 생략'],
  },
};
