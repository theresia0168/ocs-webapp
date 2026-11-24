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
import { syncStalinMarker, winter41Initial, cbDate, cbMarkers, cbPlayArea, cbRebuild, bindCbMap, setCbPlayArea, type CbArea, type CbMapSet } from '../rules/cbgb2';

const DAYS = [1, 5, 8, 12, 15, 19, 22, 26, 29];
/** 날짜 → 턴 번호 */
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

export interface CbScenario extends ScenarioRules {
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

const TYPHOON = ['1941년 10월 1일은 비행 굴림 없이 항상 비행 가능', '소련 예비 마커 없음'];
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
  'cbgb2-cb-6-1': cb('cb', 'Case Blue 6.1 (CB 남동 지도 — 캅카스)', [1942, 8, 8], [1942, 10, 22], 'axis', ['추축 증원은 따로 적지 않으면 K1.22 북쪽의 서쪽 지도 가장자리', '도착 쪽지의 Option 1·2는 수동 선택', '플레이 구역: VASSAL 저장 파일의 보드(CB SE) — 가정'], ['CB SE']),
  'cbgb2-cb-6-2': { ...cb('cb', 'Case Blue 6.2 (하리코프, 1942년 5월)', [1942, 5, 12], [1942, 5, 29], 'allied', ['소련: 시작 전선 동쪽 가장자리 철도 헥스에 매 턴 4 SP / 추축: 서쪽 가장자리 철도 헥스에 매 턴 3 SP', '소련 특별 증원은 A52.00', '플레이 구역: VASSAL 저장 파일의 보드(CB NW) — 가정'], ['CB NW']), spPerTurn: { allied: 4, axis: 3 } },
  'cbgb2-cb-training-chir-river-battles': cb('cb', 'Case Blue 연습: Chir River Battles', [1942, 12, 8], [1942, 12, 15], 'allied', ['턴 마커가 없어 시작 날짜도 가정 (1942년 12월 8일)', '플레이 구역: 보드 CB NE — 가정'], ['CB NE']),
  'cbgb2-cb-training-stalingrad-relief-operation': cb('cb', 'Case Blue 연습: Stalingrad Relief Operation', [1942, 12, 12], [1942, 12, 26], 'axis', ['턴 마커가 없어 시작 날짜도 가정 (1942년 12월 12일)', '플레이 구역: 보드 CB NE — 가정'], ['CB NE']),
  'cbgb2-cb-7-9': cb('cb', 'Case Blue 7.9 (1942년 7월 26일 시작)', [1942, 7, 26], [1942, 11, 15], 'axis'),
  'cbgb2-crimea1': cb('cb', 'Crimea 1 (1941년 9월 26일 시작)', [1941, 9, 26], [1941, 11, 15], 'axis', ['Crimea 추가 규칙(4-20)은 미구현', '오데사 보관 박스 3.6c', '플레이 구역: 보드 CB NW·SW — 가정'], ['CB NW', 'CB SW']),
  'cbgb2-crimea2': cb('cb', 'Crimea 2 (1941년 12월 26일 시작)', [1941, 12, 26], [1942, 2, 26], 'allied', ['Crimea 추가 규칙(4-20)은 미구현', '플레이 구역: 보드 CB NW·SW — 가정'], ['CB NW', 'CB SW']),
  'cbgb2-crimea3': cb('cb', 'Crimea 3 (1942년 5월 8일 시작)', [1942, 5, 8], [1942, 5, 22], 'axis', ['Crimea 추가 규칙(4-20)은 미구현', '플레이 구역: 보드 CB NW·SW — 가정'], ['CB NW', 'CB SW']),
  'cbgb2-crimea4': cb('cb', 'Crimea 4 (1942년 6월 5일 시작)', [1942, 6, 5], [1942, 7, 5], 'axis', ['Crimea 추가 규칙(4-20)은 미구현', '플레이 구역: 보드 CB NW·SW — 가정'], ['CB NW', 'CB SW']),
  // ---- 합본 (전 지도)
  'cbgb2-cb-7-1-7-2': cb('combined', '합본 7.1 + 7.2 (1941년 10월 1일 캠페인)', [1941, 10, 1], [1943, 5, 29], 'axis'),
  'cbgb2-cb-7-1-7-2-crimea': cb('combined', '합본 7.1 + 7.2 + Crimea (1941년 9월 26일)', [1941, 9, 26], [1943, 5, 29], 'axis', ['Crimea 추가 규칙(4-20)은 미구현']),
  'cbgb2-cb-7-3-7-4': cb('combined', '합본 7.3 + 7.4 (1942년 6월 5일)', [1942, 6, 5], [1943, 5, 29], 'axis'),
  'cbgb2-cb-7-5-7-6': cb('combined', '합본 7.5 + 7.6 (1942년 6월 29일 — 청색 작전)', [1942, 6, 29], [1943, 5, 29], 'axis'),
  'cbgb2-cb-7-7-7-8': cb('combined', '합본 7.7 + 7.8 (1942년 7월 8일)', [1942, 7, 8], [1943, 5, 29], 'axis'),
  'cbgb2-cb-7-10-7-11-7-12': cb('combined', '합본 7.10 + 7.11 + 7.12 (1942년 11월 19일 — 천왕성 작전)', [1942, 11, 19], [1943, 5, 29], 'allied'),
  'cbgb2-cb-7-13-7-14-7-15': cb('combined', '합본 7.13 + 7.14 + 7.15 (1943년 1월 29일)', [1943, 1, 29], [1943, 5, 29], 'allied'),
  'cbgb2-42-full-on-moscow-variant-20230911': cb('combined', "합본 변형: '42 Full on Moscow (1942년 6월 5일)", [1942, 6, 5], [1943, 5, 29], 'axis', ['모듈에 든 변형(FoM) 배치 — 전용 도착표·보조표는 미구현']),
};
void END;

/** 증원이 도착해 기다리는 박스 (지도 가장자리 빈 곳에 그림: data/cbgb2/offmap_boxes.json). 1.8 진입 헥스에 수동 배치 */
export const CB_ARRIVAL_BOX: Record<Side, string> = { axis: 'box:추축 증원', allied: 'box:소련 증원' };
const FREE_SETUP_BOX: Record<Side, string> = { axis: 'box:추축 자유 배치', allied: 'box:소련 자유 배치' };

type Loc = { hex?: string; zone?: string; dead?: boolean; pool?: string; setup?: Side; arrives?: number; arrivesDate?: string; approx?: boolean };
type CbUnitRec = { counter: number; id: string; loc: Loc; stepsLost?: number; orientation?: 'move'; mode?: 'reserve'; points?: number; loadedT?: number; extender?: boolean };
interface CbScenarioFile extends Omit<ScenarioFile, 'units'> {
  units: CbUnitRec[];
  hedgehogs?: Array<{ hex: string; level: number }>;
  boards?: string[];
  pools?: Record<string, number>;
}

function unitFromCb(c: CounterUnit, hex: HexId | null): Unit {
  const x = c as CounterUnit & { railRepair?: boolean };
  const def: Partial<UnitDef> & Pick<UnitDef, 'id' | 'side' | 'name' | 'faces'> = {
    id: c.id, side: c.side, name: c.name, nationality: c.nationality,
    type: c.type === 'unit' ? (c.combatClass === 'armor' ? 'arm' : c.combatClass === 'mech' ? 'mech' : 'inf') : c.type === 'art' ? 'art' : c.type,
    kind: c.kind, combatClass: c.combatClass, at: c.at, ar: c.ar, re: c.re, steps: c.steps, faces: c.faces, range: c.range,
    para: c.para, engineer: c.engineer, breakdown: c.breakdown, railRepair: x.railRepair, formation: c.formation, points: c.points, organic: c.organic,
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
  const dumps: Dump[] = [];
  let pooled = 0, approx = 0;
  const start = rules?.startTurn ?? sc.startTurn;
  setCbPlayArea(map, rules?.area, sc.id);
  bindCbMap(map); // 날씨 이동 칸을 꽂고, 보급표가 진입 헥스를 찾을 지도를 기억
  const area = rules?.area ? (h: string) => cbPlayArea()!.has(h) : () => true;
  let outside = 0;

  for (const r of sc.units) {
    const c = byN.get(r.counter);
    if (!c) continue;
    const L = r.loc;
    // 오프맵 풀(분견대·경보 부대·비상 증원)과 헥스 밖 구역의 말은 아직 게임에 올리지 않는다
    if (L.pool || (L.zone && !L.hex)) { pooled++; continue; }
    if (L.arrives !== undefined && rules?.noReinforcements) continue;
    if (L.hex && !area(L.hex)) { outside++; continue; } // 이 시나리오가 쓰지 않는 지도의 말
    const u = unitFromCb(c, L.hex ?? null);
    u.id = r.id;
    if (r.stepsLost) u.stepsLost = Math.min(r.stepsLost, u.steps - 1);
    if (r.orientation === 'move' && u.faces.combat) u.orientation = 'move';
    if (r.mode === 'reserve') u.mode = 'reserve';
    if (r.points !== undefined && u.kind === 'transport') u.points = r.points || u.points;
    if (L.dead) { u.dead = true; u.hex = null; }
    else if (L.setup) u.hex = FREE_SETUP_BOX[u.side];
    else if (L.arrives !== undefined) {
      if (L.arrives <= start) u.hex = CB_ARRIVAL_BOX[u.side]; // 시작 턴 증원: 박스에서 바로 배치
      else { u.arrivesTurn = L.arrives; u.hex = CB_ARRIVAL_BOX[u.side]; }
      if (L.approx) approx++;
    }
    u.phaseStartHex = u.hex;
    units.push(u);
    if (r.loadedT) dumps.push({ id: `D_${u.id}`, side: u.side, hex: null, tokens: r.loadedT < 0 ? Math.round((u.points ?? 1) * 4) : r.loadedT, onUnitId: u.id });
  }
  if (pooled) notes.push(`오프맵 풀·보조 구역의 유닛 ${pooled}개는 올리지 않음 (분견대 풀, 경보 부대, 비상 증원 등 — 수동)`);
  if (outside) notes.push(`플레이 구역 밖에 놓인 유닛 ${outside}개 제외`);
  if (approx) notes.push(`도착 날짜를 달의 첫 턴으로 둔 증원 ${approx}개 (도착표 날짜 머리글을 못 읽은 달)`);

  const setupGroups: Record<string, SetupGroup> = {};
  const aircraft: Aircraft[] = [];
  for (const r of sc.aircraft) {
    const c = airN.get(r.counter);
    if (!c) continue;
    const L = (r.loc ?? {}) as Loc;
    if (L.pool || (L.zone && !L.hex)) continue;
    if (L.arrives !== undefined && rules?.noReinforcements) continue;
    const a = aircraftFromCounter(c, r.base);
    a.id = r.id;
    a.stepsLost = r.reduced ? 1 : 0;
    a.active = !r.inactive;
    if (L.dead) { a.dead = true; a.base = null; }
    else if (L.arrives !== undefined && L.arrives > start) { a.arrivesTurn = L.arrives; a.base = null; a.setup = `arr-${a.side}`; }
    else if (!a.base) { a.base = null; a.setup = `air-${a.side}`; }
    aircraft.push(a);
  }
  for (const side of ['axis', 'allied'] as const) {
    setupGroups[`air-${side}`] = { side, where: 'any', label: '아군 항공 기지 아무 곳' };
    setupGroups[`arr-${side}`] = { side, where: 'any', label: '항공 증원 — 아군 항공 기지 아무 곳' };
  }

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
  for (const [id, h] of map.hexes) if (h.features.port || h.features.ports) ports[id] = { owner: control[id] ?? null, hits: sc.ports[id]?.hits ?? 0, usedT: 0 };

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
  s.setupGroups = setupGroups;
  s.trainbusting = [];
  s.scenarioTitle = `${rules?.name ?? sc.title} (${sc.turnNames[start - 1] ?? ''} 시작)`;
  s.victoryHexes = sc.victoryHexes.filter((h) => map.hex(h));
  s.scenarioNotes = notes;
  s.log.push(`시나리오: ${s.scenarioTitle} — ${sc.source}`);
  for (const n of notes) s.log.push(`  ⚠ ${n}`);
  return s;
}
