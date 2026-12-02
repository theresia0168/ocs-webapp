// Case Blue + GBII 시나리오: data/cbgb2/scenarios/<id>.json (tools/cbgb2/build_scenarios.py) → GameState.
//
// 시나리오 정보 출처
//   GBII 5.x–7.x: MMP/OCS/GB II/GBII-Reprint-Scenarios.pdf (첫·마지막 턴, 배치 순서, 첫 플레이어, 승리 조건)
//   Case Blue 6.x–7.x, Crimea, 연습 시나리오: 시나리오 책이 자료 폴더에 없어 VASSAL 저장 파일의 턴 마커·라벨로 읽은 것만 —
//     마지막 턴·첫 플레이어·승리 조건은 '가정'으로 표시
// ⚠ MMP 저작물 요약 — 공개 저장소에서는 분리할 것.
//
// 턴 번호: 1 = 1941년 9월 1일, 한 달 9턴(1·5·8·12·15·19·22·26·29일, 2월은 29일 없음). 10 = 1941년 10월 1일, 187 = 1943년 5월 29일.

import type { HexId } from '../engine/hexgrid';
import { hexDistance } from '../engine/hexgrid';
import type { MapData } from '../engine/mapdata';
import type { GameState, ScenarioRules, SetupGroup } from '../engine/game';
import { newGame } from '../engine/state';
import { isCombatUnit, makeUnit, onMap, type Aircraft, type Dump, type Side, type Unit, type UnitDef } from '../engine/units';
import { aircraftFromCounter, type CounterFile, type CounterUnit } from './counters';
import type { BuildOpts, ScenarioFile } from './vassal';
import { FREE_SETUP_BOX, freeRuleFromLabel, type FreeRule, TK24_UNITS, CB_PORTS, GUARDS_AIR, KOR_BNS, RONA_BNS, TRAINS, isMmd, KHARKOV, POLTAVA, DNEPROPETROVSK, ROSTOV, GROZNY, KRASNODAR, SOUTH_EDGE_STARS_K, TUAPSE, startDatesInit, syncStalinMarker, winter41Initial, cbDate, cbMarkers, cbPlayArea, cbRebuild, bindCbMap, setCbPlayArea, type CbArea, type CbMapSet, type CbScenarioInfo } from '../rules/cbgb2';
import { railheadsFromMarks, type RailheadMark } from '../rules/cbgb2/gauge';

const DAYS = [1, 5, 8, 12, 15, 19, 22, 26, 29];
/** 날짜 → 턴 번호 */

// 도착표의 'Add to Emergency Reinforcements' 줄 (1.14): [모듈의 도착 날짜, 카운터 이름] — 이 유닛들은 그 날짜에 증원으로 오지 않고 비상 풀에 더해진다.
//   (그 뒤에 시작하는 시나리오는 모듈의 Emergency 구역에 이미 들어 있다. 날짜가 다른 변형 시나리오에는 맞지 않아 그대로 증원으로 온다)
const EMERGENCY_ADDS: Array<[string, RegExp]> = [
  ['1 Dec 1941', /^Ge (39 Pz Corps|2 SS Bde 4 Inf Rgt|KG Nehring|(532|553|559|582|590) Koruck Bn)$/],
  ['1 Mar 1942', /^Ge Dora RR Arty$/],
  ['19 May 1942', /^Ge 8\.Pz 43 PJ Bn$/],
  ['5 Jun 1942', /^Ge 18\.Mtr 18 PJ Bn$/],
  ['1 Aug 1942', /^Sv [123] Baku Militia Div$/],
  ['8 Sep 1942', /^Ge 381 Training Div$/],
  ['8 Oct 1942', /^Ge 382 Training Div$/],
  ['22 Nov 1942', /^Ge 5 Lw Fld Div$/],
  ['5 Dec 1942', /^Ge SS Cav KG Fegelein\s*$/],
  ['8 Dec 1942', /^Ge 153 Training Div$/],
  ['22 Feb 1943', /^Sv 19\.Cav (8|51) Cav Div$/],
];

export function cbTurn(y: number, m: number, d: number): number {
  let t = 0;
  for (let yy = 1941, mm = 9; yy < y || (yy === y && mm <= m); mm === 12 ? (yy++, mm = 1) : mm++) {
    for (const dd of DAYS) {
      if (mm === 2 && dd === 29) continue;
      t++;
      if (yy === y && mm === m && dd === d) return t;
    }
  }
  throw new Error(`턴 날짜가 아님: ${y}-${m}-${d}`);
}

export interface CbScenario extends ScenarioRules, Pick<CbScenarioInfo, 'placeVp' | 'areaVictory' | 'extraSources' | 'hexVictory' | 'cityVictory' | 'supplyStatus' | 'replMod' | 'replDirect' | 'noTruckAttrition' | 'noMainEffort'> {
  lastTurn: number;
  railCap?: Partial<Record<Side, number>>;
  /** 매 턴 받는 SP (작은 시나리오) */
  spPerTurn?: Partial<Record<Side, number>>;
  /** 보급표·수송량에 세는 지도 세트 (1.5: 전체 또는 줄인 세트만, 일부만 쓰면 세지 않음). 없으면 보급표를 굴리지 않음 */
  mapSets?: CbMapSet[];
  /** 보급표 SP·철도 수송량에 곱하는 값 (GBII 5.2·5.3: 절반) */
  supplyFactor?: { mult: number; round: 'up' | 'down' };
  /** 쓰는 지도 범위. 없으면 지도 전체 */
  area?: CbArea;
  /** 어느 게임의 시나리오인가 (타이틀 메뉴 구분) */
  game: 'gb2' | 'cb' | 'combined';
}

const GB_VP = ['4.6 독립 플레이 승리 점수: 독일이 가진 도시의 지도 점수([숫자]) 합 — 시나리오 칸에 자동 계산 (선택 규칙 비용·스탈린 점수는 직접 더하고 빼세요)'];
const ASSUMED = '시나리오 책이 자료에 없어 마지막 턴·첫 플레이어·승리 조건은 가정값 — 규칙서를 확인해 고칠 것';
/** Case Blue 시나리오 책(MMP/OCS/GB II/CB_Scenario_1·2.pdf)에서 확인한 값: 마지막 턴, 첫 플레이어, 배치 순서, 승리 조건 */
const BOOK = '마지막 턴·첫 플레이어·배치 순서·승리 조건은 Case Blue 시나리오 책에서 확인';
const SV = ['5.0 전략 승리로 판정 (시나리오 책: "See 5.0 Strategic Victory") — 자동 계산은 아직 없음'];
/** 시나리오 책으로 확인한 시나리오: cb()의 가정 표시를 지우고 책의 값을 넣는다 */
function book(base: CbScenario, setup: Side[], victory: string[], extra: Partial<CbScenario> = {}): CbScenario {
  return { ...base, setupOrder: setup as Array<'allied' | 'axis'>, victory, special: [BOOK, ...(base.special ?? []).filter((x) => x !== ASSUMED)], ...extra };
}
const END = cbTurn(1943, 5, 29);

/** GBII 지도 구역 전체 (규칙서 'Map Area: All') */
const GB_ALL = ['GB A', 'GB B', 'GB C', 'GB D', 'GB E', 'GB F'];
const gbMaps = (s: string) => s.split('').map((c) => `GB ${c}`);

function gb(name: string, start: [number, number, number], last: [number, number, number], first: Side, order: Side[], victory: string[], special: string[] = [], extra: Partial<CbScenario> = {}): CbScenario {
  return { game: 'gb2', area: { zones: GB_ALL }, mapSets: ['GBII'], name, startTurn: cbTurn(...start), lastTurn: cbTurn(...last), firstPlayer: first, setupOrder: order as Array<'allied' | 'axis'>, victory, special, ...extra };
}
function cb(game: CbScenario['game'], name: string, start: [number, number, number], last: [number, number, number], first: Side, special: string[] = [], boards?: string[]): CbScenario {
  return { game, ...(boards ? { area: { boards } } : {}), ...(game === 'combined' ? { mapSets: ['GBII', 'EatG', 'CB'] as CbMapSet[] } : {}), name, startTurn: cbTurn(...start), lastTurn: cbTurn(...last), firstPlayer: first, setupOrder: ['allied', 'axis'], victory: ['승리 조건: 시나리오 책 확인 필요 (자료 없음)'], special: [ASSUMED, ...special] };
}

/** 7.10·7.13의 GBII 구역 조건: 세 도시를 모두 가진 쪽이 승리 */
const GB_TRIO = { area: 'GBII', rule: 'holdAll' as const, places: [{ name: '르제프', hexes: ['GB A38.05'] }, { name: '뱌지마', hexes: ['GB B34.25'] }, { name: '벨리키예 루키', hexes: ['GB A4.11'] }] };
const KH_RO = [{ name: '하리코프', hexes: [...KHARKOV] }, { name: '로스토프', hexes: [...ROSTOV] }];
/** 6.2 Kharkov 1942의 승리 점수 가운데 게임 끝에 차지한 곳으로 세는 부분 (EatG 지도 A) */
const E = (h: string) => `EatG ${h}`;
const KHARKOV_42_VP = {
  sides: {
    allied: [
      { name: '벨고로드', hexes: [E('A34.30')], vp: 2, noTrace: 1, surround: 1 }, { name: '데르가치', hexes: [E('A28.24')], vp: 2, noTrace: 1, surround: 1 },
      { name: '하리코프', hexes: [...KHARKOV], vp: 2, noTrace: 1, surround: 1 }, { name: '추구예프', hexes: [E('A33.20')], vp: 2, noTrace: 1, surround: 1 },
      { name: '즈미예프', hexes: [E('A30.18')], vp: 2, noTrace: 1, surround: 1 }, { name: 'A27.20', hexes: [E('A27.20')], vp: 2, noTrace: 1, surround: 1 },
      { name: '발레칼레야', hexes: [E('A34.14')], vp: 2, noTrace: 1, surround: 1 }, { name: '크라스노그라드', hexes: [E('A20.14')], vp: 2, noTrace: 1, surround: 1 },
      { name: '로조바야', hexes: [E('A28.07')], vp: 2, noTrace: 1, surround: 1 }, { name: '바르벤코보', hexes: [E('A35.07')], vp: 2, noTrace: 1, surround: 1 },
    ],
    axis: [
      { name: '하리코프', hexes: [...KHARKOV], vp: 1 }, { name: '로조바야', hexes: [E('A28.07')], vp: 2 },
      { name: '바르벤코보', hexes: [E('A35.07')], vp: 2 }, { name: '이쥼', hexes: [E('A38.10')], vp: 5, noTrace: 2 },
    ],
  },
  taken: { side: 'allied' as const, name: '하리코프·폴타바·드네프로페트롭스크', hexes: [...KHARKOV, ...POLTAVA, ...DNEPROPETROVSK], vp: 1 },
  attackLoss: { side: 'axis' as const, per: 3, vp: -1 },
  autoWin: { side: 'allied' as const, name: '하리코프', hexes: [...KHARKOV] },
  manual: [
    '소련: 보급선 없이 차지한 곳의 1 VP는 "보급은 받은" 유닛일 때만 (앱은 보급선만 본다)',
    '독일: 도네츠 남쪽·A40.xx 서쪽에 보급선 있는 소련 유닛이 없으면 +10',
  ],
};
/** 2.6b: 따로 배치 묶음을 쓰는 국적 → 묶음 열쇠 */
const RIVAL: Record<string, 'hu' | 'ru'> = { Hungarian: 'hu', Rumanian: 'ru' };
/** 6.1: 지도 K의 카스피해 항구 (책: 소련 보급원, 용량이 작아도 됨) */
const CASPIAN_K = CB_PORTS.filter((p) => p.sea === 'caspian' && p.hex.startsWith('CB K')).map((p) => p.hex);
const TYPHOON = ['1941년 10월 1일은 비행 굴림 없이 항상 비행 가능', '4.1 시작 날짜 (자동, 10월 1일 턴만): 지도 C에서 시작하는 독일 유닛은 MA 133%, 지도 A·B의 독일 예비 모드 유닛은 이동 페이즈에 ¼ MA 이동 불가', '소련 예비 마커 없음'];
export const CBGB2_SCENARIOS: Record<string, CbScenario> = {
  // ---- Guderian's Blitzkrieg II
  'cbgb2-gbii-5-1': gb('GBII 5.1 Drive on Bryansk', [1941, 10, 1], [1941, 10, 8], 'axis', ['allied', 'axis'],
    ['독일이 브랸스크·오룔·므첸스크를 점령해 지키면 승리'], ['지도: C만', '증원 없음, 양측 매 턴 3 SP', ...TYPHOON, 'Tree-Bark Soup 마커 5, 대규모 공세 0'],
    { noReinforcements: true, noRepl: true, spPerTurn: { axis: 3, allied: 3 }, reserveMarkers: { allied: 0 }, area: { zones: gbMaps('C') } }),
  'cbgb2-gbii-5-2': gb("GBII 5.2 Guderian's Blitzkrieg", [1941, 10, 1], [1941, 11, 15], 'axis', ['allied', 'axis'],
    ['독일 VP 합계가 10보다 크면 독일 승리'], ['지도: C·F', '도착표의 유닛(편제)마다 주사위: 4–6이면 등장 (보충도 같음), 철도 수송량·도착 SP는 절반(내림)', ...TYPHOON, 'Tree-Bark Soup 5, 대규모 공세 0'],
    { reserveMarkers: { allied: 0 }, area: { zones: gbMaps('CF') }, supplyFactor: { mult: 0.5, round: 'down' } }),
  'cbgb2-gbii-5-3': gb('GBII 5.3 The Northern Pincers', [1941, 10, 1], [1941, 11, 15], 'axis', ['allied', 'axis'],
    ['독일 VP 합계가 23보다 크면 독일 승리'], ['지도: B·E', '도착표의 유닛(편제)마다 주사위: 4–6이면 등장, 철도 수송량·도착 SP는 절반(올림)', ...TYPHOON, 'Tree-Bark Soup 5, 대규모 공세 0'],
    { reserveMarkers: { allied: 0 }, area: { zones: gbMaps('BE') }, supplyFactor: { mult: 0.5, round: 'up' } }),
  'cbgb2-gbii-6-1': gb('GBII 6.1 Initial German Offensive', [1941, 10, 1], [1941, 12, 5], 'axis', ['allied', 'axis'], ['독일 VP 합계가 74보다 크면 독일 승리', ...GB_VP], ['7.1 배치 사용', ...TYPHOON]),
  'cbgb2-gbii-6-2': gb('GBII 6.2 Stumbling Forward', [1941, 11, 15], [1941, 12, 5], 'axis', ['allied', 'axis'], ['독일 VP 합계가 70보다 크면 독일 승리 (역사상 74)', ...GB_VP], ['7.2 배치 사용', '2.3a·b·c 적용된 상태'], { reserveMarkers: { allied: 12 } }),
  'cbgb2-gbii-6-3': gb('GBII 6.3 The Red Army Returns the Favor!', [1941, 12, 5], [1942, 1, 1], 'allied', ['allied', 'axis'], ['독일 VP 합계가 48보다 크면 독일 승리', ...GB_VP], ['7.3 배치 사용', '2.3a–d 적용된 상태'], { reserveMarkers: { allied: 12 } }),
  'cbgb2-gbii-6-4': gb('GBII 6.4 The General Offensive', [1942, 1, 8], [1942, 4, 1], 'allied', ['allied', 'axis'], ['독일 VP 합계가 43보다 크면 독일 승리', ...GB_VP], ['7.4 배치 사용', '2.3a–d 적용된 상태'], { reserveMarkers: { allied: 12 } }),
  'cbgb2-gbii-6-5': gb('GBII 6.5 Summer in AGC', [1942, 6, 5], [1942, 7, 29], 'allied', ['allied', 'axis'], ['독일 VP 합계가 35보다 크면 독일 승리', ...GB_VP], ['7.5 배치 사용', '지도: A·B·D·E'], { reserveMarkers: { allied: 12 }, area: { zones: gbMaps('ABDE') } }),
  'cbgb2-gbii-6-6': gb('GBII 6.6 Operation Kremlin (Small)', [1942, 6, 26], [1942, 10, 29], 'axis', ['allied', 'axis'], ['독일 VP 합계가 32보다 크면 독일 승리', ...GB_VP], ['7.6 배치 사용'], { reserveMarkers: { allied: 12 } }),
  'cbgb2-gbii-6-7': gb('GBII 6.7 Full-Bore Moscow (Small)', [1942, 6, 26], [1942, 10, 29], 'axis', ['allied', 'axis'], ['독일 VP 합계가 45보다 크면 독일 승리', ...GB_VP], ['7.7 배치 사용 — 독일 유동 부대의 집결지 배분은 수동'], { reserveMarkers: { allied: 12 } }),
  'cbgb2-gbii-6-8': gb('GBII 6.8 Operation Mars (Small)', [1942, 11, 26], [1942, 12, 26], 'allied', ['axis', 'allied'], ['승리 조건: 규칙서 6.8 확인'], ['지도: A·B만', '2.9a–d 적용된 상태', '보충·도착 SP·철도 수송량·증원은 전체 지도 값의 100%'], { reserveMarkers: { allied: 12 }, area: { zones: gbMaps('AB') } }),
  'cbgb2-gbii-7-1': gb('GBII 7.1 Typhoon — Campaign Start I', [1941, 10, 1], [1943, 5, 29], 'axis', ['allied', 'axis'], GB_VP, [...TYPHOON, '대규모 공세 4, Tree-Bark Soup 10']),
  'cbgb2-gbii-7-2': gb('GBII 7.2 Campaign Start II — The Final Lurch', [1941, 11, 15], [1943, 5, 29], 'axis', ['allied', 'axis'], GB_VP, ['2.3a·b·c 적용된 상태', '대규모 공세 4, Tree-Bark Soup 3, 스키 대대 16'], { reserveMarkers: { allied: 12 } }),
  'cbgb2-gbii-7-3': gb('GBII 7.3 Campaign Start III — The Russians Strike Back!', [1941, 12, 5], [1943, 5, 29], 'allied', ['allied', 'axis'], GB_VP, ['2.3a–d 적용된 상태', '대규모 공세 4, Tree-Bark Soup 3'], { reserveMarkers: { allied: 12 } }),
  'cbgb2-gbii-7-4': gb("GBII 7.4 Campaign Start IV — Stalin's General Offensive", [1942, 1, 8], [1943, 5, 29], 'allied', ['allied', 'axis'], GB_VP, ['2.3a–d 적용된 상태', '대규모 공세 3, Tree-Bark Soup 3'], { reserveMarkers: { allied: 12 } }),
  'cbgb2-gbii-7-5': gb('GBII 7.5 Campaign Start V — Summer 1942', [1942, 6, 5], [1943, 5, 29], 'allied', ['allied', 'axis'], GB_VP, ['지도: A·B·D·E', 'A25.35 단선 철도는 소련 철도망과 이어지지 않음 (철도 종점 역할만)', 'Tree-Bark Soup 7, 대규모 공세 0'], { reserveMarkers: { allied: 12 }, area: { zones: gbMaps('ABDE') } }),
  'cbgb2-gbii-7-6': gb('GBII 7.6 Campaign Start VI — Operation Kremlin', [1942, 6, 26], [1943, 5, 29], 'axis', ['allied', 'axis'], GB_VP, ['2.3a–d 적용된 상태'], { reserveMarkers: { allied: 12 } }),
  'cbgb2-gbii-7-7': gb('GBII 7.7 Campaign Start VII — Full On Moscow', [1942, 6, 26], [1943, 5, 29], 'axis', ['allied', 'axis'], GB_VP, ['배치 순서: 고정 헥스 유닛(소련→독일) → 독일 유동 부대를 세 집결지에 비밀 배분 → 소련 유동 전차군단 → 항공 → 독일 유동 부대 배치 (수동)', 'GBII 지도 밖으로의 추축 전출은 무시'], { reserveMarkers: { allied: 12 } }),
  'cbgb2-gbii-7-8': gb('GBII 7.8 Campaign Start VIII — Operation Mars', [1942, 11, 19], [1943, 3, 22], 'allied', ['axis', 'allied'], GB_VP, ['대규모 공세 진행 중: 소련 플레이어 턴부터 시작(독일 턴은 이미 끝남), 2턴 선공은 소련', '11월 19일 독일 증원(337 보병사단)은 남쪽 가장자리와 독일 궤간 철도로 이어진 하차 가능 헥스에 배치', '대규모 공세 2, Tree-Bark Soup 7'], { reserveMarkers: { allied: 12 } }),
  // ---- Case Blue (시나리오 책 없음)
  'cbgb2-cb-6-1': book(cb('cb', 'Case Blue 6.1 Edge of the World (캅카스, 지도 K)', [1942, 8, 8], [1942, 10, 29], 'axis', ['추축 증원은 따로 적지 않으면 K1.22 북쪽의 서쪽 지도 가장자리', '양쪽: 보급표는 "1 이하" 칸, 보충표는 주사위 −2 (추축은 트럭 소모 결과 무시), 철도 수송량 1 — 자동', '추축 보급원은 K1.24·K15.35뿐 (자동 — K15.35·K45.35는 지도 이음매라 데이터에서는 H15.01·H45.01)', '소련 보급원은 남쪽 가장자리의 별 표시 헥스 여섯(K11.01·K20.01·K31.01·K38.01·K50.01·K55.01)과 K45.35뿐 (자동). 카스피해 항구(마하치칼라·브랸스크·프리스트 세노크라콥스키 — 작아도 됨)도 소련 보급원 (자동)', '독일 궤간 철도 없음(수송량 1은 개궤한 뒤부터), Sausage·대규모 공세·해상 강습 없음', '선택 1: 49 산악군단과 1·4 산악사단(1스텝씩 뺌)이 8월 15일 도착, 독일은 K11.01도 차지해야 승리', '선택 2: 7 항공사단·Ju.52 4기 — 독일 공격 가능 유닛이 그로즈니 2헥스 안에서 보급선을 가지면 다음 증원 페이즈에 도착, 독일은 K38.01도 차지해야 승리', '플레이 구역: Case Blue 지도 K만']), ['axis', 'allied'],
    ['독일 승리: 게임 끝에 보급선 있는 공격 가능 유닛이 K20.05, K30.08, K31.10, K32.08, K32.09, K33.10을 모두 차지', '소련 승리: 그 헥스 가운데 하나라도 소련 공격 가능 유닛(보급 상태 무관)이 차지하고 소련이 그로즈니를 가짐', '그 밖은 무승부'],
    { area: { zones: ['CB K'], hexes: ['CB H15.01', 'CB H45.01'] }, supplySources: { axis: ['CB K1.24', 'CB H15.01'], allied: [...SOUTH_EDGE_STARS_K, 'CB H45.01', ...CASPIAN_K] }, hexVictory: { axisAll: ['CB K20.05', 'CB K30.08', 'CB K31.10', 'CB K32.08', 'CB K32.09', 'CB K33.10'], city: { name: '그로즈니', hexes: [...GROZNY] } }, reserveMarkers: { axis: 3, allied: 2 }, supplyStatus: 1, replDirect: true, replMod: { axis: -2, allied: -2 }, noTruckAttrition: ['axis'], railCap: { axis: 1, allied: 1 } }),
  'cbgb2-cb-6-2': book(cb('cb', 'Case Blue 6.2 Kharkov 1942: The Failed Offensive', [1942, 5, 12], [1942, 5, 29], 'allied', ['소련: 시작 전선 동쪽 가장자리 철도 헥스에 매 턴 4 SP, 철도 수송량 4 / 추축: 서쪽 가장자리 철도 헥스에 매 턴 3 SP', '2턴: 굴리기 전에 소련이 선공을 고를 수 있음 — 그러면 3턴 선공 굴림에 −3 (직접 적용)', '첫 턴 날씨: 비행 가능', '첫 턴 전투 페이즈의 소련 포격은 무료, 첫 턴 소련 전투 비용은 절반', '소련 24 전차군단: 독일이 도네츠 북쪽(오스콜 동쪽, A40.08)으로 가거나 A48.xx 동쪽으로 가면 연료를 채운 채 A40.xx 동쪽 아군 헥스에 배치(1 SP 실은 트럭과 함께). 또는 첫 턴 뒤 증원 페이즈에 2 VP를 내고 A52.00에 — 직접 처리', '대규모 공세 없음', '플레이 구역: EatG 지도 A만']), ['axis', 'allied'],
    ['양쪽이 승리 점수를 센다. 소련이 게임 끝에 보급선 있는 유닛으로 하리코프에서 나가는 철도를 모두 차지하거나 하리코프를 점령하면 자동 승리, 아니면 점수가 높은 쪽',
     '소련: 폴타바·드네프로페트롭스크·하리코프의 헥스를 점령할 때마다 1 VP(끝까지 지킬 필요 없음). 게임 끝에 벨고로드(A34.30)·데르가치(A28.24)·하리코프(헥스마다)·추구예프(A33.20)·즈미예프(A30.18)·(A27.20)·발레칼레야(A34.14)·크라스노그라드(A20.14)·로조바야(A28.07)·바르벤코보(A35.07)마다 보급선 있는 유닛이 차지하면 2 VP, 보급은 있으나 보급선이 없거나 보급선 있는 소련 유닛·ZOC로 둘러싸면 1 VP',
     '독일: 게임 끝에 보급선 있는 유닛이 차지한 하리코프 헥스마다 1 VP, 로조바야 2 VP, 바르벤코보 2 VP, 이쥼(A38.10) 5 VP(보급선 없으면 2 VP). 도네츠 남쪽·A40.xx 서쪽에 보급선 있는 소련 유닛이 없으면 10 VP. 공격하다 잃은 추축 3 RE마다 −1 VP'],
    { area: { zones: ['EatG A'] }, spPerTurn: { allied: 4, axis: 3 }, railCap: { allied: 4, axis: 3 }, reserveMarkers: { allied: 2, axis: 4 }, noRepl: true, placeVp: KHARKOV_42_VP }),
  'cbgb2-cb-training-chir-river-battles': cb('cb', 'Case Blue 연습: Chir River Battles', [1942, 12, 8], [1942, 12, 15], 'allied', ['턴 마커가 없어 시작 날짜도 가정 (1942년 12월 8일)', '플레이 구역: 보드 CB NE — 가정'], ['CB NE']),
  'cbgb2-cb-training-stalingrad-relief-operation': cb('cb', 'Case Blue 연습: Stalingrad Relief Operation', [1942, 12, 12], [1942, 12, 26], 'axis', ['턴 마커가 없어 시작 날짜도 가정 (1942년 12월 12일)', '플레이 구역: 보드 CB NE — 가정'], ['CB NE']),
  'cbgb2-cb-7-9': book(cb('cb', 'Case Blue 7.9 Change of Course: Drive for Oil (1942년 7월 26일)', [1942, 7, 26], [1942, 10, 19], 'axis', ['이 시나리오에는 양쪽 모두 주공(Schwerpunkt)이 없음 (보급표·철도 수송량에 자동 반영)', '추축 보급원: 평소 것에 더해 G21.35·G40.35·G45.35 (자동). 새 SP와 유닛이 여기로 올 수 있음', '추축 예비 마커 10', '북쪽 지도 가장자리에서 EatG 지도로 나가는 철도는 막힌 것으로 침 (보급원·증원 진입 불가)', '소련: 예비 마커 4, 대규모 공세 없음, 해상 강습 1', '지도 F는 대부분 빼도 됨 (케르치 해협 둘레의 기지는 포함 가능)']), ['axis', 'allied'],
    ['독일 승리: 게임 끝에 그로즈니, 크라스노다르, 투압세를 모두 가짐', '(시나리오 머리말에는 "See 5.0 Strategic Victory"도 적혀 있음)'],
    { reserveMarkers: { allied: 4, axis: 10 }, area: { zones: ['CB F', 'CB G', 'CB H', 'CB J', 'CB K'] }, mapSets: ['CB'], noMainEffort: true, extraSources: { axis: ['CB G21.35', 'CB G40.35', 'CB G45.35'] }, cityVictory: { axisAll: [{ name: '그로즈니', hexes: [...GROZNY] }, { name: '크라스노다르', hexes: [...KRASNODAR] }, { name: '투압세', hexes: [...TUAPSE] }] } }),
  'cbgb2-crimea1': cb('cb', 'Crimea 1 (1941년 9월 26일 시작)', [1941, 9, 26], [1941, 11, 15], 'axis', ['Crimea 추가 규칙(4-20)은 미구현', '오데사 보관 박스 3.6c', '플레이 구역: 보드 CB NW·SW — 가정'], ['CB NW', 'CB SW']),
  'cbgb2-crimea2': cb('cb', 'Crimea 2 (1941년 12월 26일 시작)', [1941, 12, 26], [1942, 2, 26], 'allied', ['Crimea 추가 규칙(4-20)은 미구현', '플레이 구역: 보드 CB NW·SW — 가정'], ['CB NW', 'CB SW']),
  'cbgb2-crimea3': cb('cb', 'Crimea 3 (1942년 5월 8일 시작)', [1942, 5, 8], [1942, 5, 22], 'axis', ['Crimea 추가 규칙(4-20)은 미구현', '플레이 구역: 보드 CB NW·SW — 가정'], ['CB NW', 'CB SW']),
  'cbgb2-crimea4': cb('cb', 'Crimea 4 (1942년 6월 5일 시작)', [1942, 6, 5], [1942, 7, 5], 'axis', ['Crimea 추가 규칙(4-20)은 미구현', '플레이 구역: 보드 CB NW·SW — 가정'], ['CB NW', 'CB SW']),
  // ---- 합본 (전 지도)
  'cbgb2-cb-7-1-7-2': book(cb('combined', '합본 7.1 + 7.2 Operation Typhoon (1941년 10월 1일 캠페인)', [1941, 10, 1], [1943, 5, 29], 'axis', ['1941년 10월 1일은 비행 굴림 없이 항상 비행 가능', '예비 마커: 구역별 수의 합 (7.1 소련 없음·추축 24, 7.2 소련 9·추축 24)']), ['allied', 'axis'], SV, { reserveMarkers: { allied: 9, axis: 48 } }),
  'cbgb2-cb-7-1-7-2-crimea': cb('combined', '합본 7.1 + 7.2 + Crimea (1941년 9월 26일)', [1941, 9, 26], [1943, 5, 29], 'axis', ['Crimea 추가 규칙(4-20)은 미구현', '7.1·7.2는 10월 1일에 시작 — 9월 26일 시작은 Crimea 쪽 (시나리오 책에 Crimea 시나리오가 없어 가정)']),
  'cbgb2-cb-7-3-7-4': book(cb('combined', '합본 7.3 + 7.4 The German Summer Offensive (1942년 6월 5일)', [1942, 6, 5], [1943, 5, 29], 'allied', ['예비 마커: 구역별 수의 합 (7.3 소련 7·추축 24, 7.4 소련 9·추축 24)', '7.4: EatG 철도 수송량을 GBII 구역에서도 쓸 수 있음']), ['allied', 'axis'], SV, { reserveMarkers: { allied: 16, axis: 48 } }),
  'cbgb2-cb-7-5-7-6': book(cb('combined', '합본 7.5 + 7.6 Blau I (1942년 6월 29일 — 청색 작전)', [1942, 6, 29], [1943, 5, 29], 'axis', ['시나리오 책의 7.5 머리말은 6월 5일(7.3과 같은 글)로 적혀 있으나 VASSAL 배치와 7.6은 6월 29일 — 7.6의 값(배치 독일→소련, 선공 독일)을 씀', '예비 마커: 구역별 수의 합 (7.5 소련 7·추축 24, 7.6 소련 9·추축 24)']), ['axis', 'allied'], SV, { reserveMarkers: { allied: 16, axis: 48 } }),
  'cbgb2-cb-7-7-7-8': book(cb('combined', '합본 7.7 + 7.8 The German Summer Offensive (1942년 7월 8일)', [1942, 7, 8], [1943, 5, 29], 'axis', ['예비 마커: 구역별 수의 합 (7.7 소련 7·추축 24, 7.8 소련 9·추축 24)']), ['axis', 'allied'], SV, { reserveMarkers: { allied: 16, axis: 48 } }),
  'cbgb2-cb-7-10-7-11-7-12': book(cb('combined', '합본 7.10 + 7.11 + 7.12 Uranus & Mars (1942년 11월 19일 — 천왕성 작전)', [1942, 11, 19], [1943, 3, 22], 'allied'), ['axis', 'allied'],
    ['지도 구역별 독립 승리 조건 (합본의 승패는 5.0 전략 승리 — 7.10·7.11의 도시 보유 상태는 승리 창에 지금 상태로 보임)',
     '7.10 GBII: 르제프(A38.05)·뱌지마(B34.25)·벨리키예 루키(A4.11)를 모두 가진 쪽이 승리, 아무도 셋을 다 못 가지면 무승부',
     '7.11 EatG: 소련은 게임 끝까지 하리코프와 로스토프를 모두 차지·유지하고 독일이 자기 조건에 실패해야 승리. 독일 조건: 1943년 2월 15일까지 스탈린그라드 전 헥스·굼락(D51.35)·피톰니크(D48.34) 유지 — 1942년 12월 12일 뒤 요새에 보급선을 다시 이으면 구원 성공으로 침',
     '7.12 Case Blue: 독일은 기동 기갑·차량화 편제(대대 이상)를 모두 로스토프를 거쳐 북쪽 지도 가장자리로 빼내야 승리 — 조건: J·K 지도의 기동 편제는 1943년 1월 1일까지 소련 유닛과 접촉 유지 / 마이코프(K31.30)를 1월 12일까지, 아르마비르(J43.35)를 1월 26일까지 보급선과 함께 유지 / 1월 26일까지 지도 G 진입 금지. 못 지키면 소련 승리',
     'Case Blue + EatG 합본: 독일이 시작 전에 "히틀러 지령" 또는 "히틀러 없음"을 고름 (시나리오 책 참조)'],
    { reserveMarkers: { allied: 28, axis: 54 }, areaVictory: [GB_TRIO, { area: 'EatG (7.11)', rule: 'info', places: KH_RO, note: '소련은 둘 다 가지고 독일이 자기 조건(스탈린그라드·굼락·피톰니크를 1943년 2월 15일까지, 또는 구원 성공)에 실패해야 승리 — 독일 조건은 직접 확인' }] }),
  'cbgb2-cb-7-13-7-14-7-15': book(cb('combined', '합본 7.13 + 7.14 + 7.15 The Back Hand Blow (1943년 1월 29일)', [1943, 1, 29], [1943, 5, 29], 'allied', ['7.14: 엘리스타(D48.01)·살스크(D19.03)는 보급원·증원 진입 헥스가 아님 (시나리오 책 특별 규칙 — 그 밖의 특별 규칙도 책 참조)', '7.15: 플레이는 xx.25 남쪽으로 제한']), ['axis', 'allied'],
    ['지도 구역별 독립 승리 조건 (합본의 승패는 5.0 전략 승리 — 7.13·7.14의 도시 보유 상태는 승리 창에 지금 상태로 보임)',
     '7.13 GBII: 르제프(A38.05)·뱌지마(B34.25)·벨리키예 루키(A4.11)를 모두 가진 쪽이 승리, 아니면 무승부',
     '7.14 EatG: 소련이 게임 끝에 보급선 있는 유닛으로 하리코프와 로스토프를 모두 차지·유지하면 소련 승리, 아니면 독일 승리. 도시에 붙은 대·소도시 헥스를 모두 가져야 함',
     '7.15 Case Blue: 독일이 게임 끝까지 케르치 해협 양쪽을 유지하면 승리'],
    { reserveMarkers: { allied: 28, axis: 54 }, areaVictory: [GB_TRIO, { area: 'EatG (7.14)', rule: 'sovietAll', places: KH_RO, note: '게임 끝에 보급선 있는 유닛으로 가져야 함 — 보급 여부는 직접 확인' }] }),
  'cbgb2-42-full-on-moscow-variant-20230911': cb('combined', "합본 변형: '42 Full on Moscow (1942년 6월 5일)", [1942, 6, 5], [1943, 5, 29], 'allied', ['모듈에 든 변형(FoM) 배치 — 전용 도착표·보조표는 미구현', '선공은 같은 날짜의 7.3·7.4(소련)를 따름 — 변형 자체의 값은 확인 못 함']),
};
void END;

/** 증원이 도착해 기다리는 박스 (지도 가장자리 빈 곳에 그림: data/cbgb2/offmap_boxes.json). 1.8 진입 헥스에 수동 배치 */
export const CB_ARRIVAL_BOX: Record<Side, string> = { axis: 'box:추축 증원', allied: 'box:소련 증원' };
/**
 * 모듈이 한 헥스에 쌓아 둔 배치 묶음 — 실제로는 그 근처에 펼쳐 놓는 유닛들이라 10 RE 스택 한도를 넘는다.
 * 자유 배치 박스로 옮기고 어디에 놓는지 알림으로 적는다. book = 시나리오 책에서 확인한 지시, 아니면 가정.
 */
export const FREE_STACKS: Record<string, Array<{ hex: string; side: Side; where: string; book?: boolean }>> = {
  'cbgb2-cb-7-7-7-8': [{ hex: 'GB F8.03', side: 'allied', where: "보로네시 근처 (책 7.7: 'near Voro' — 17·25 전차 군단, 전차 여단 14·201·116)", book: true }],
  'cbgb2-crimea2': [{ hex: 'CB F17.04', side: 'allied', where: '세바스토폴과 그 둘레 (가정 — 수비대 26.5 RE가 한 헥스에 쌓여 있었음)' }],
  'cbgb2-cb-7-1-7-2-crimea': [{ hex: 'CB F14.06', side: 'allied', where: 'F14.06과 그 둘레 (가정 — 해안군 13.5 RE가 한 헥스에 쌓여 있었음)' }],
  'cbgb2-cb-training-stalingrad-relief-operation': [{ hex: 'EatG E1.11', side: 'allied', where: 'EatG E1.11과 그 둘레 (가정 — 2 근위군 21 RE가 한 헥스에 쌓여 있었음)' }],
};

/** 모듈의 항공기 Set Up 라벨 → 놓을 수 있는 지도 세트 ('Air units: EatG & CB' → EatG, CB). 세트를 가리지 않는 라벨은 null */
const SET_NAME: Record<string, string> = { GBII: 'GBII', EatG: 'EatG', CB: 'Case Blue' };
export function airSetsOfLabel(label: string): string[] | null {
  const m = /^Air units: (.+)$/i.exec(label);
  if (!m) return null;
  const sets = m[1]!.split(/\s*&\s*/).map((x) => (/^GB ?II$/i.test(x) ? 'GBII' : /^EatG$/i.test(x) ? 'EatG' : /^CB$/i.test(x) ? 'CB' : ''));
  return sets.length && sets.every(Boolean) ? sets : null;
}

type Loc = { hex?: string; zone?: string; dead?: boolean; pool?: string; setup?: Side; /** 모듈의 Set Up 창에서 이 유닛이 놓인 묶음의 라벨 (놓는 조건) */ label?: string; arrives?: number; arrivesDate?: string; approx?: boolean };
type CbUnitRec = { counter: number; id: string; loc: Loc; stepsLost?: number; orientation?: 'move'; mode?: 'reserve'; points?: number; loadedT?: number; extender?: boolean };
interface CbScenarioFile extends Omit<ScenarioFile, 'units'> {
  units: CbUnitRec[];
  hedgehogs?: Array<{ hex: string; level: number }>;
  boards?: string[];
  pools?: Record<string, number>;
  railheads?: RailheadMark[];
}

function unitFromCb(c: CounterUnit, hex: HexId | null): Unit {
  const x = c as CounterUnit & { railRepair?: boolean };
  const def: Partial<UnitDef> & Pick<UnitDef, 'id' | 'side' | 'name' | 'faces'> = {
    id: c.id, side: c.side, name: c.name, nationality: c.nationality,
    type: c.type === 'unit' ? (c.combatClass === 'armor' ? 'arm' : c.combatClass === 'mech' ? 'mech' : 'inf') : c.type === 'art' ? 'art' : c.type,
    kind: c.kind, combatClass: c.combatClass, at: c.at, ar: c.ar, re: c.re, steps: c.steps, faces: c.faces, range: c.range,
    para: c.para, engineer: c.engineer, ...(/^Sv Pontoon/.test(c.name) ? { pontoon: true } : {}) /* 3.5h 소련 부교 */, breakdown: c.breakdown, railRepair: x.railRepair, formation: c.formation, points: c.points, organic: c.organic,
    images: [c.images[0].replace(/ /g, '_'), c.images[1] ? c.images[1].replace(/ /g, '_') : null],
  };
  const u = makeUnit(def, hex);
  if (cbRebuild(u).none) u.noRebuild = true; // 1.2d 재건표의 'No Rebuild'·'Return to Pool'
  return u;
}

export function buildCbgb2Scenario(file: ScenarioFile, cf: CounterFile, map: MapData, o: BuildOpts = {}): GameState {
  const sc = file as unknown as CbScenarioFile;
  const rules = CBGB2_SCENARIOS[sc.id];
  const byN = new Map(cf.units.map((c) => [c.n, c]));
  const airN = new Map(cf.aircraft.map((c) => [c.n, c]));
  const notes = [...sc.notes];
  const units: Unit[] = [];
  const emergency: Record<Side, Unit[]> = { axis: [], allied: [] }; // 1.14 비상 증원 풀의 본
  const emergencyLater: Array<{ turn: number; side: Side; unit: Unit }> = []; // 도착표가 나중에 풀에 더하는 유닛
  const breakdownPool: Record<string, number> = {}; // 20.0 분견 연대 풀의 카운터 수 (이름별)
  const dumps: Dump[] = [];
  let pooled = 0, approx = 0;
  const start = rules?.startTurn ?? sc.startTurn;
  const freeStacks = FREE_STACKS[sc.id] ?? [];
  const freeRules: Record<string, FreeRule> = {}; // 자유 배치 박스 유닛의 놓는 조건 (모듈의 Set Up 라벨)
  const skipped: Partial<Record<Side, number>> = {}; // 시작 유닛이 아니라 올리지 않은 Set Up 창 유닛 (Orphan 등)
  const freed: Record<string, number> = {};
  const paxNow: Record<Side, number> = { axis: 0, allied: 0 };
  const paxLater: Record<number, Partial<Record<Side, number>>> = {};
  setCbPlayArea(map, rules?.area, sc.id);
  bindCbMap(map); // 날씨 이동 칸을 꽂고, 보급표가 진입 헥스를 찾을 지도를 기억
  const area = rules?.area ? (h: string) => cbPlayArea()!.has(h) : () => true;
  let outside = 0;

  for (const r of sc.units) {
    const c = byN.get(r.counter);
    if (!c) continue;
    const L = r.loc;
    // 오프맵 풀(분견대·경보 부대·비상 증원)과 헥스 밖 구역의 말은 아직 게임에 올리지 않는다
    if (L.pool === 'Breakdown Regiments') { breakdownPool[c.name] = (breakdownPool[c.name] ?? 0) + 1; continue; } // 20.0 분견 연대의 남은 카운터
    if (L.pool === 'Emergency' && !rules?.noReinforcements && !rules?.noRepl) {
      // 1.14 비상 증원 풀: 본으로 갖고 있다가 보충표·도착표로 방출한다 (emergency.ts)
      const u = unitFromCb(c, null); u.id = r.id;
      emergency[u.side].push(u);
      continue;
    }
    // 도착표의 'Add to Emergency Reinforcements': 모듈에는 그 날짜의 증원으로 들어 있다 — 증원 박스가 아니라 그 턴에 비상 풀로 보낸다
    if (L.arrives !== undefined && L.arrives >= start && !rules?.noReinforcements && !rules?.noRepl && EMERGENCY_ADDS.some(([d, re]) => d === L.arrivesDate && re.test(c.name))) {
      const u = unitFromCb(c, null); u.id = r.id;
      if (L.arrives === start) emergency[u.side].push(u); else emergencyLater.push({ turn: L.arrives, side: u.side, unit: u });
      continue;
    }
    if (L.pool || (L.zone && !L.hex)) { pooled++; continue; }
    if (L.arrives !== undefined && rules?.noReinforcements) continue;
    if (L.hex && !area(L.hex)) { outside++; continue; } // 이 시나리오가 쓰지 않는 지도의 말
    // 'Replacement Pax' 카운터는 유닛이 아니라 보충이다 — 지도·배치의 것은 보충 풀로, 나중에 올 것은 그 턴에 풀로 (전에는 1 RE 전투 유닛으로 들어와 스택 초과까지 냈다)
    if (/Replacement Pax$/.test(c.name)) {
      if (L.dead) continue;
      if (L.arrives !== undefined && L.arrives > start) { const t = (paxLater[L.arrives] ??= {}); t[c.side] = (t[c.side] ?? 0) + 1; }
      else paxNow[c.side] += 1;
      continue;
    }
    const u = unitFromCb(c, L.hex ?? null);
    u.id = r.id;
    if (r.stepsLost) u.stepsLost = Math.min(r.stepsLost, u.steps - 1);
    if (r.orientation === 'move' && u.faces.combat) u.orientation = 'move';
    if (r.mode === 'reserve') u.mode = 'reserve';
    if (r.points !== undefined && u.kind === 'transport') u.points = r.points || u.points;
    if (L.dead) { u.dead = true; u.hex = null; }
    else if (L.setup) {
      // 모듈의 Set Up 창 유닛: 라벨이 '시작 유닛이 아님'(Orphan 등)이면 올리지 않고, 나머지는 자유 배치 박스로 (게임 전 배치에서 반드시 놓는다)
      const rule = L.label ? freeRuleFromLabel(L.label, u.side) : undefined;
      if (rule?.kind === 'skip') { skipped[u.side] = (skipped[u.side] ?? 0) + 1; continue; }
      u.hex = FREE_SETUP_BOX[u.side];
      if (rule) freeRules[u.id] = rule;
    }
    else if (L.hex && freeStacks.some((f) => f.hex === L.hex && f.side === u.side)) {
      const f = freeStacks.find((x) => x.hex === L.hex && x.side === u.side)!;
      u.hex = FREE_SETUP_BOX[u.side]; freed[L.hex] = (freed[L.hex] ?? 0) + 1;
      freeRules[u.id] = { label: '', kind: 'must', unchecked: true, near: f.hex, text: `놓는 곳: ${f.where} — 앱은 이 조건을 확인하지 않음` };
    }
    else if (L.arrives !== undefined) {
      if (L.arrives <= start) u.hex = CB_ARRIVAL_BOX[u.side]; // 시작 턴 증원: 박스에서 바로 배치
      else { u.arrivesTurn = L.arrives; u.hex = CB_ARRIVAL_BOX[u.side]; }
      if (L.approx) approx++;
    }
    u.phaseStartHex = u.hex;
    units.push(u);
    if (r.loadedT) dumps.push({ id: `D_${u.id}`, side: u.side, hex: null, tokens: r.loadedT < 0 ? Math.round((u.points ?? 1) * 4) : r.loadedT, onUnitId: u.id });
  }
  for (const side of ['axis', 'allied'] as const) {
    // 박스 유닛을 조건의 갈래별로: 지켜야 하는 것 / 플레이어가 지키는 것 / 놓을 곳이 확인되지 않은 것(Orphan)
    const who = side === 'axis' ? '추축' : '소련';
    const by = new Map<string, { rule: FreeRule; n: number }>();
    for (const u of units) { const r = u.hex === FREE_SETUP_BOX[side] ? freeRules[u.id] : undefined; if (r) { const k = `${r.kind}:${r.text}`; (by.get(k) ?? by.set(k, { rule: r, n: 0 }).get(k)!).n++; } }
    for (const { rule, n } of by.values()) notes.push(`${who} 자유 배치 유닛 ${n}개: 게임 전 배치 창에서 카운터를 지도의 초록 헥스로 끌어다 놓거나 '자동으로 놓기' (다 놓아야 배치를 마침) — ${rule.text}`);
    if (skipped[side]) notes.push(`${who} 유닛 ${skipped[side]}개는 올리지 않음 — 모듈의 Set Up 창에 'Orphan units' 등으로 따로 놓여 있던 것 (시작 유닛이 아님)`);
  }
  for (const f of freeStacks) if (freed[f.hex]) notes.push(`${f.side === 'axis' ? '추축' : '소련'} 유닛 ${freed[f.hex]}개는 게임 전 배치 창에서 놓음 — ${f.where}`);
  if (pooled) notes.push(`오프맵 풀·보조 구역의 유닛 ${pooled}개는 올리지 않음 (경보 부대·파르티잔·코만도 등 — 각 규칙이 따로 만든다)`);
  if (outside) notes.push(`플레이 구역 밖에 놓인 유닛 ${outside}개 제외`);
  if (approx) notes.push(`도착 날짜를 달의 첫 턴으로 둔 증원 ${approx}개 (도착표 날짜 머리글을 못 읽은 달)`);

  const setupGroups: Record<string, SetupGroup> = {};
  const aircraft: Aircraft[] = [];
  const orphanAir: Partial<Record<Side, number>> = {};
  for (const r of sc.aircraft) {
    const c = airN.get(r.counter);
    if (!c) continue;
    const L = (r.loc ?? {}) as Loc;
    if (L.pool || (L.zone && !L.hex)) continue;
    if (L.arrives !== undefined && rules?.noReinforcements) continue;
    // 모듈의 Set Up 창 라벨: 'Orphan units'(놓을 곳을 찾지 못한 것)·'Optional play continuation'은 시작 항공기가 아니다 — 올리지 않는다
    if (L.setup && L.label && /orphan|optional play/i.test(L.label)) { orphanAir[c.side as Side] = (orphanAir[c.side as Side] ?? 0) + 1; continue; }
    const a = aircraftFromCounter(c, r.base);
    a.id = r.id;
    a.stepsLost = r.reduced ? 1 : 0;
    a.active = !r.inactive;
    if (L.dead) { a.dead = true; a.base = null; }
    else if (L.arrives !== undefined && L.arrives > start) { a.arrivesTurn = L.arrives; a.base = null; a.setup = isMmd(a.name) ? 'arr-mmd' : RIVAL[a.nationality ?? ''] ? `arr-${RIVAL[a.nationality!]}` : `arr-${a.side}`; }
    else if (!a.base) {
      a.base = null;
      // 'Air units: GB II'·'Air units: EatG & CB' 같은 라벨: 그 지도 세트의 기지에 놓는 묶음 (MMD·헝가리·루마니아 묶음이 먼저)
      const sets = L.label ? airSetsOfLabel(L.label) : null;
      a.setup = isMmd(a.name) ? 'air-mmd' : RIVAL[a.nationality ?? ''] ? `air-${RIVAL[a.nationality!]}` : sets ? `air-${a.side}-${sets.join('+')}` : `air-${a.side}`;
      if (sets && !isMmd(a.name) && !RIVAL[a.nationality ?? '']) setupGroups[a.setup] = { side: a.side, where: `set:${sets.join('+')}`, label: `${sets.map((x) => SET_NAME[x]).join('·')} 지도의 아군 항공 기지 (모듈: ${L.label})` };
    }
    aircraft.push(a);
  }
  for (const side of ['axis', 'allied'] as const) if (orphanAir[side]) notes.push(`${side === 'axis' ? '추축' : '소련'} 항공기 ${orphanAir[side]}기는 올리지 않음 — 모듈이 놓을 곳을 찾지 못한 것(Orphan units)이거나 선택 진행용`);
  for (const side of ['axis', 'allied'] as const) {
    setupGroups[`air-${side}`] = { side, where: 'any', label: '아군 항공 기지 아무 곳' };
    setupGroups[`arr-${side}`] = { side, where: 'any', label: '항공 증원 — 아군 항공 기지 아무 곳' };
  }
  // 2.6b: 헝가리·루마니아 항공기는 서로의 유닛·항공기가 있는 기지에 놓지 않는다 (배치 묶음을 따로)
  for (const [k, ko] of [['hu', '헝가리'], ['ru', '루마니아']] as const) {
    const other = k === 'hu' ? '루마니아' : '헝가리';
    if (aircraft.some((a) => a.setup === `air-${k}`)) setupGroups[`air-${k}`] = { side: 'axis', where: k, label: `${ko} 항공기 — ${other} 유닛·항공기가 없는 아군 기지 (2.6b)` };
    if (aircraft.some((a) => a.setup === `arr-${k}`)) setupGroups[`arr-${k}`] = { side: 'axis', where: k, label: `${ko} 항공 증원 — ${other} 유닛·항공기가 없는 아군 기지 (2.6b)` };
  }
  // 3.4c: 모스크바 군관구(MMD) 항공기는 모스크바 대도시 헥스에서 5헥스 안의 기지에만
  if (aircraft.some((a) => a.setup === 'air-mmd')) setupGroups['air-mmd'] = { side: 'allied', where: 'mmd', label: 'MMD — 모스크바에서 5헥스 안의 기지 (3.4c)' };
  if (aircraft.some((a) => a.setup === 'arr-mmd')) setupGroups['arr-mmd'] = { side: 'allied', where: 'mmd', label: 'MMD 항공 증원 — 모스크바에서 5헥스 안의 기지 (3.4c)' };

  for (const d of sc.dumps) {
    const L = d.loc as Loc;
    if (L.hex && area(L.hex)) dumps.push({ id: `D${dumps.length}`, side: d.side, hex: L.hex, tokens: d.tokens });
  }

  // 철도 통제·항구 소유: 가장 가까운 전투 유닛의 진영 (가정). 헥스가 많아 8헥스 안에 유닛이 있는 곳만
  const control: Record<HexId, Side> = {};
  const fighters = units.filter((u) => onMap(u) && isCombatUnit(u));
  const occupied = new Map<HexId, Side>();
  for (const u of fighters) occupied.set(u.hex!, u.side);
  // 여러 출발점 너비 우선: 각 유닛 헥스에서 퍼져 나가 먼저 닿는 진영이 통제
  let frontier = [...occupied.keys()];
  for (const h of frontier) control[h] = occupied.get(h)!;
  while (frontier.length) {
    const next: HexId[] = [];
    for (const h of frontier) {
      for (const n of map.neighbors(h)) {
        if (control[n] !== undefined || !map.isLand(n) || !area(n)) continue;
        control[n] = control[h]!;
        next.push(n);
      }
    }
    frontier = next;
  }
  const ports: GameState['ports'] = {};
  for (const [id, h] of map.hexes) if ((h.features.port || h.features.ports) && area(id)) ports[id] = { owner: control[id] ?? null, hits: sc.ports[id]?.hits ?? 0, usedT: 0 };

  const nearestSide = (hex: HexId): Side => {
    let best: Side = control[hex] ?? 'axis', bd = Infinity;
    if (control[hex]) return control[hex]!;
    for (const u of fighters) { const dd = hexDistance(hex, u.hex!); if (dd < bd) { bd = dd; best = u.side; } }
    return best;
  };

  const s = newGame({
    scenarioId: sc.id, rulesId: 'cbgb2', firstPlayer: rules?.firstPlayer ?? 'axis', turn: start, lastTurn: rules?.lastTurn ?? sc.lastTurn, seed: o.seed,
    units, aircraft, dumps, control, ports,
    airbases: sc.airbases.filter((b) => map.hex(b.hex) && area(b.hex)).map((b) => ({ ...b })),
    hedgehogs: (sc.hedgehogs ?? []).filter((h) => map.hex(h.hex) && area(h.hex)).map((h) => ({ hex: h.hex, level: h.level, side: nearestSide(h.hex) })),
  });
  // 20.0 분견 연대의 형판: 카운터 목록의 Breakdown 카운터를 국적별로 (AR이 다른 것이 여럿 — 엔진이 부모 AR 이하에서 고름).
  // 크림 변형(Cr)·대체판(alt)·예거 판은 같은 값의 다른 그림이라 뺀다
  {
    const tpls: Record<string, Array<Omit<UnitDef, 'id' | 'side'>>> = {};
    for (const c of cf.units.filter((x) => x.breakdown && !/\((Cr|alt)\)|Jager/.test(x.name))) {
      const u = unitFromCb(c, null);
      (tpls[c.nationality ?? ''] ??= []).push({ name: u.name, type: u.type, kind: u.kind, nationality: u.nationality, combatClass: u.combatClass, at: u.at, ar: u.ar, re: u.re, steps: u.steps, faces: u.faces, images: u.images, breakdown: true });
    }
    s.breakdownTemplates = tpls;
  }
  if (rules) {
    s.scenario = rules;
    if (rules.reserveMarkers) s.reserveMarkers = { ...rules.reserveMarkers };
    for (const side of ['axis', 'allied'] as const) {
      const n = rules.spPerTurn?.[side];
      if (!n) continue;
      const src = dumps.find((d) => d.side === side && d.hex && !d.onUnitId)?.hex;
      if (src) for (let t = start; t <= rules.lastTurn; t++) s.supplyArrivals.push({ turn: t, side, hex: src, tokens: n * 4 });
    }
  }
  // 예비 마커: 시나리오 파일의 풀에 놓인 수 (규칙 값이 없을 때)
  s.reserveMarkers ??= {};
  for (const side of ['axis', 'allied'] as const) if (s.reserveMarkers[side] === undefined && sc.pools?.[`reserve_${side}`]) s.reserveMarkers[side] = sc.pools[`reserve_${side}`];
  // 1.10·1.11 마커 수: 시나리오 파일의 오프맵 박스에 놓인 개수
  const cb = cbMarkers(s);
  cb.soup.allied = sc.pools?.['Soviet Tree Bark Soup'] ?? 0;
  cb.soup.axis = sc.pools?.['Axis Tree Bark Soup'] ?? 0;
  cb.sausages = sc.pools?.['Axis Sausages'] ?? 0;
  // 3.1 대규모 공세: 남은 횟수 = 시나리오 파일의 마커 수. 1942년 11월 19일에 시작하는 시나리오는 대규모 공세 도중에 시작
  const d = cbDate(start);
  // 4.5 스탈린: 시나리오 파일의 스탈린 카운터 자리 (모든 시나리오에서 크렘린)
  const stalinHex = (sc as unknown as { markers?: { stalin?: string } }).markers?.stalin;
  if (stalinHex && map.hex(stalinHex)) { cb.stalin = { hex: stalinHex }; syncStalinMarker(s); }
  if (d) cb.winter41 = winter41Initial(d[0], d[1]); // 2.3: 시작 날짜까지 이미 일어난 겨울 사건
  const atStart = !!d && d[0] === 1942 && d[1] === 11 && d[2] === 19;
  cb.massive = { turns: atStart ? [start] : [], alertRolls: atStart ? 2 : 0, left: sc.pools?.['Soviet Massive Assault'] ?? 0, ...(atStart ? { atStart } : {}) };
  // 3.5f·g 노동자 경보 부대: 카운터 하나를 본으로 넣어 둔다 (규칙 모듈이 복사해 놓는다). 3.5f는 1941년에만, 3.5g는 캠페인 내내 한 번
  {
    const wc = cf.units.find((c) => c.name === 'Sv Workers Alert Bde');
    if (wc) cb.workers = { template: { ...unitFromCb(wc, null), noRebuild: true } };
  }
  // 시나리오 파일의 'Replacement Pax' 카운터: 시작 때의 것은 보충 풀로, 나중 것은 도착 턴에 (paxArrivals.ts)
  for (const side of ['axis', 'allied'] as const) s.repls[side].pax += paxNow[side];
  if (Object.keys(paxLater).length) cb.paxArrivals = paxLater;
  if (paxNow.axis + paxNow.allied) s.log.push(`보충: 시나리오 시작 때의 Pax ${[paxNow.allied && `소련 ${paxNow.allied}`, paxNow.axis && `추축 ${paxNow.axis}`].filter(Boolean).join(', ')} — 보충 풀에`);
  // 3.2 해상 강습: Case Blue 지도(흑해)를 쓰는 판만 — 게임에 네 번
  if (!rules || rules.game !== 'gb2') {
    const usesCb = rules?.mapSets ? rules.mapSets.includes('CB') : rules?.game !== 'gb2';
    if (usesCb) cb.seaborne = { used: 0, re: 0, loaded: [], tokens: {} };
  }
  // 1.13 보충표의 트럭 증원에 쓸 본: 진영의 범용 트럭 카운터를 증원 박스에 둔 꼴
  {
    const tpl: Partial<Record<Side, Unit>> = {};
    for (const [side, name] of [['axis', 'Axis Truck'], ['allied', 'Sv Truck']] as const) { const c = cf.units.find((x) => x.name === name); if (c) tpl[side] = unitFromCb(c, CB_ARRIVAL_BOX[side]); }
    if (tpl.axis || tpl.allied) cb.truckTpl = tpl;
    // 2.3a 수레 징발에 쓸 본 (1941년 겨울이 아직 남은 판만)
    const wagon = cf.units.find((x) => x.name === 'Axis Wagon');
    if (wagon && cb.winter41 && cb.winter41.panje.length < 4) cb.wagonTpl = unitFromCb(wagon, CB_ARRIVAL_BOX.axis);
  }
  // 자유 배치 박스 유닛의 놓는 조건 — freeSetup.ts가 게임 전 배치에서 지키게 한다
  if (Object.keys(freeRules).length) cb.freeSetup = freeRules;
  // 20.0 분견 연대 카운터의 한도: 풀의 수 + 시작 때 지도에 놓여 있던 수 (풀이 기록된 판만)
  if (Object.keys(breakdownPool).length) {
    const max: Record<string, number> = { ...breakdownPool };
    for (const u of units) if (u.breakdown && !u.dead && max[u.name] !== undefined) max[u.name] = max[u.name]! + 1;
    cb.breakdownMax = max;
  }
  // 1.12b 독일 철도 종점 (모듈의 종점 마커 — 아직 계산·조회만, gauge.ts)
  { const heads = railheadsFromMarks(map, (sc.railheads ?? []).filter((r) => r.side !== 'allied')); if (heads.length) cb.railheads = heads; }
  // 1.14 비상 증원 풀
  if (emergency.axis.length + emergency.allied.length + emergencyLater.length) cb.emergency = { tpl: emergency, ...(emergencyLater.length ? { later: emergencyLater } : {}) };
  // 6.2 Kharkov 1942: 24 전차 군단의 본 (조건이 되거나 승리 점수를 내고 들여온다 — tk24.ts)
  if (sc.id === 'cbgb2-cb-6-2') {
    const tpl = TK24_UNITS.map((n) => cf.units.find((x) => x.name === n)).filter((c): c is NonNullable<typeof c> => !!c).map((c) => unitFromCb(c, null));
    if (tpl.length === TK24_UNITS.length) cb.tk24 = { tpl };
  }
  // 2.6f 노획 열차의 본 (1942년 2월 1일 전에 시작하는 판만)
  if (d && d[0] * 10000 + d[1] * 100 + d[2] < 19420201) {
    const tpl: Record<string, Unit> = {};
    for (const t of TRAINS) { const c = cf.units.find((x) => x.name === t.name); if (c) tpl[t.name] = unitFromCb(c, null); }
    if (Object.keys(tpl).length) cb.trains = { tpl, made: [] };
  }
  // 2.6g RONA: 대대 넷의 본 (추축이 브랸스크를 차지한 다음 달부터 달마다 하나씩 편성)
  {
    const tpl: Record<string, Unit> = {};
    for (const name of RONA_BNS) { const c = cf.units.find((x) => x.name === name); if (c) tpl[name] = unitFromCb(c, null); }
    if (Object.keys(tpl).length) cb.rona = { tpl, formed: [] };
  }
  // 2.4 요새: Kor 대대 다섯의 본 (요새를 선언하면 독일 HQ에 준다)
  {
    const tpl: Record<string, Unit> = {};
    for (const name of KOR_BNS) { const c = cf.units.find((x) => x.name === name); if (c) tpl[name] = unitFromCb(c, null); }
    if (Object.keys(tpl).length) cb.kor = { tpl, hq: [], cut: 0, linked: 0 };
  }
  // 4.4 파르티잔: 달마다의 공격 수 (모듈의 풀 'Soviet Partisan Attack@1 Dec 1941' …)와 대대의 본. GBII 지도를 쓰는 판만
  {
    const MON: Record<string, number> = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
    const table: Record<string, number> = {};
    for (const [k, n] of Object.entries(sc.pools ?? {})) {
      const m = /^Soviet Partisan Attack@(\d+) (\w{3}) (\d{4})$/.exec(k);
      if (m && MON[m[2]!] && (m[1] === '1' || table[`${m[3]}-${MON[m[2]!]}`] === undefined)) table[`${m[3]}-${MON[m[2]!]}`] = n;
    }
    const usesGb = !rules || rules.game === 'gb2' || !!rules.mapSets?.includes('GBII');
    if (Object.keys(table).length && d && usesGb) {
      const pc = cf.units.find((c) => c.name === 'Sv Partisan Bn');
      cb.partisans = { table, month: d[0] * 12 + d[1], left: table[`${d[0]}-${d[1]}`] ?? 0, rail: [], ...(pc ? { template: { ...unitFromCb(pc, null), noRebuild: true } } : {}) };
    }
  }
  // 3.4e 근위 항공기 전환의 본 (도착표의 네 기종)
  {
    const tpl: Record<string, Aircraft> = {};
    for (const [, name] of GUARDS_AIR) { const c = cf.aircraft.find((x) => x.name === name); if (c) tpl[name] = aircraftFromCounter(c, null); }
    if (Object.keys(tpl).length) cb.guardsAir = tpl;
  }
  // 3.5j 스키 대대·여단의 본
  {
    const bn = cf.units.find((c) => c.name === 'Sv Separate Ski Bn'), bde = cf.units.find((c) => c.name === 'Sv Separate Ski Bde');
    if (bn && bde) cb.ski = { bn: { ...unitFromCb(bn, null), noRebuild: true }, bde: { ...unitFromCb(bde, null), noRebuild: true } };
  }
  // 2.6e 독일 경보 대대·Alarm KG HQ의 본
  {
    const bn = cf.units.find((c) => c.name === 'Ge Alert Bn'), kg = cf.units.find((c) => c.name === 'Ge Alarm KG');
    if (bn && kg) cb.alertTpl = { bn: { ...unitFromCb(bn, null), noRebuild: true }, kg: { ...unitFromCb(kg, null), noRebuild: true } };
  }
  startDatesInit(s); // 4.1: 10월 1일에 시작하는 판의 첫 턴 이동력
  s.setupGroups = setupGroups;
  s.trainbusting = [];
  s.scenarioTitle = `${rules?.name ?? sc.title} (${sc.turnNames[start - 1] ?? ''} 시작)`;
  s.victoryHexes = sc.victoryHexes.filter((h) => map.hex(h));
  s.scenarioNotes = notes;
  s.log.push(`시나리오: ${s.scenarioTitle} — ${sc.source}`);
  for (const n of notes) s.log.push(`  ⚠ ${n}`);
  return s;
}
