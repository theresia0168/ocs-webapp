// 게임 상태 전체와 게임별 규칙(GameRules) 인터페이스, 공용 조회 함수.

import type { HexId } from './hexgrid';
import { hexDistance } from './hexgrid';
import type { MapData } from './mapdata';
import type { RngState } from './rng';
import type { TurnPos } from './sequence';
import type { OptionalRule } from './options';
import {
  currentRE, isCombatUnit, isFighter, onMap, otherSide,
  type AirBase, type Aircraft, type Dump, type Hedgehog, type PortState, type Ship, type Side, type Trainbusting, type Unit,
} from './units';

export class RuleError extends Error {}

/** 타이틀 명령의 인자: 값 그대로, 또는 화면이 플레이어에게 고르게 할 것 (고른 값이 그 자리에 들어간다) */
export type TitleArg = string | number
  | { pick: 'choice'; title: string; choices: Array<[label: string, value: string]> }
  | { pick: 'hex'; title: string; hexes: string[]; empty?: string };
/** 할 일 패널의 타이틀 항목 */
export interface TitleTodoButton { label: string; title?: string; cmd: string; args: TitleArg[]; /** 이 버튼이 굴리는 대상 헥스 (굴리기 전에 화면이 거기로 옮겨 강조) */ hexes?: HexId[]; /** 이 버튼이 고르는 항공기 — 화면이 글자 대신 카운터 카드로 그림 (예: 요격기 고르기) */ aircraft?: string }
export interface TitleTodo {
  text: string; note?: string; /** 이 진영만 버튼을 누를 수 있음 (온라인에서 상대에겐 '결정 대기'만) */ side?: Side; buttons: TitleTodoButton[]; /** 접어 둔 버튼 묶음 */ more?: { label: string; buttons: TitleTodoButton[] };
  /** 요격 고르기 (14.5): 화면이 지도에 목표와 후보 요격기의 경계 영공(14.4c)·출격 기지를 강조 */
  intercept?: { target: HexId; candidates: string[] };
  /** 순서 안내 (예: Sicily II 시나리오 5 시작 순서): 할 일 패널 맨 위에 번호 목록으로. done = 마침, now = 지금, opt = 선택 단계 */
  steps?: Array<{ text: string; state: 'done' | 'now' | 'todo'; opt?: boolean }>;
}

/** 게임별 규칙 (Sicily II 등). 공용 규칙 엔진이 여기서 수치를 가져온다. */
export interface GameRules {
  /** 이 타이틀 규칙 번호의 짧은 이름 (툴팁). label = 규칙서 앞에 붙는 이름('Sicily II'), short = 괄호 안 표시('시칠리아') */
  ruleNames?: { label: string; short?: string; names: Record<string, string> };
  /** 12.6f 일반 보급에서 같은 HQ·보급원으로 묶을 다단위 편제 (기본 u.formation). 편제 마커는 없지만 다단위 편제인 유닛 등 — undefined = 묶지 않음 */
  traceFormationOf?(s: GameState, u: Unit): string | undefined;
  id: string;
  name: string;
  /** 게임 전용 헥스 행동 (예: Case Blue의 Tree Bark Soup·Sausage 마커 놓기). 헥스 정보 칸에 버튼으로 나온다. disabled = 못 하는 이유 */
  hexActions?(s: GameState, map: MapData, hex: HexId): Array<{ id: string; label: string; title?: string; disabled?: string }>;
  /** hexActions의 행동 실행 → 새 상태 (규칙 위반이면 RuleError) */
  doHexAction?(prev: GameState, ctx: { map: MapData; rules: GameRules }, id: string, hex: HexId): GameState;
  /** 이번 턴의 첫 플레이어가 규칙으로 정해져 있으면 그 진영 (예: Case Blue 대규모 공세 다음 턴은 소련). 없으면 평소대로 굴린다 */
  fixedFirstPlayer?(s: GameState): { side: Side; why: string } | null;
  /** 지금 단계를 건너뛰는가 (예: 대규모 공세를 선언한 턴의 반응 페이즈). 문자열 = 기록에 남길 이유 */
  skipStep?(s: GameState): string | null;
  /** 턴 번호를 화면에 보일 이름 (날짜로 턴을 세는 게임). 없으면 'N턴' */
  turnName?(turn: number): string;
  /** 지상 보급원 헥스 (12.6a 1번: 증원 진입 철도 헥스 + 게임 규칙의 보급원) */
  supplySources(s: GameState, map: MapData, side: Side): HexId[];
  /** 게임 특별 규칙상 언제나 일반 보급을 받는 유닛 (예: Sicily II 1.2d 이탈리아 끝(The Toe)) */
  alwaysSupplied?(s: GameState, map: MapData, u: Unit): boolean;
  /** 무제한 보급이 있는 오프맵 박스 → 소유 진영 (화면의 '박스 보급' 줄·보급 들여오기 안내) */
  supplyBoxes?: Record<string, Side>;
  /** 날씨 단계 안내 문구 (없으면 '날씨는 자동 굴림') */
  weatherHint?: string;
  /** 보급 패널에 붙일 규칙 번호: 진영별 보급원 규칙, 철도 수송이 없는 규칙 */
  supplyPanelRefs?: { side?: Record<Side, string>; noRail?: string };
  /** 무제한 보급이 있는 오프맵 박스 (Sicily II 1.4) */
  unlimitedSupplyBox?(s: GameState, place: string, side: Side): boolean;
  /** 이 진영이 쓸 수 있는 항구인가 (Sicily II 1.2c). 없으면 모두 가능 */
  portUsable?(hex: HexId, side: Side): boolean;
  /** 게임 규칙이 이 해상 수송 경로를 막는 이유 (없으면 null). 예: Case Blue — 흑해와 카스피해는 이어져 있지 않고, 아조프해는 케르치 해협을 가진 쪽만 */
  seaRouteBlocked?(s: GameState, side: Side, from: string, to: string, loadT?: number): string | null;
  /** 이 헥스의 진지를 이 레벨 아래로 낮출 수 없다 (없으면 0). 예: Case Blue 4.3 지도에 인쇄된 소련 방어선은 파괴 불가 */
  hedgehogFloor?(s: GameState, hex: HexId): number;
  /** 방어 전투 보급이 공짜인 타이틀 전용 경우 (공짜면 기록에 남길 글, 아니면 null). 예: Case Blue 2.4 요새 안의 추축 방어 */
  freeDefenseSupply?(s: GameState, ctx: { map: MapData; rules: GameRules }, defenders: Unit[]): string | null;
  /** 항공 정비(15.1)가 공짜인 타이틀 전용 경우 (공짜면 글, 아니면 null). 예: Case Blue 2.4 요새 — 기지마다 전투기 하나 */
  freeRefit?(s: GameState, ctx: { map: MapData; rules: GameRules }, side: Side, base: string, planes: Aircraft[]): string | null;
  /** 이 진영의 철도 수송을 항공 저지처럼 두 배로 만드는 타이틀 전용 헥스 (13.3a의 ×2와 겹치지 않음). 예: Case Blue 4.4 파르티잔의 철도 차단 */
  railInterdicted?(s: GameState, side: Side): HexId[];
  /** 해상 수송이 끝난 뒤 (s는 복사본). 타이틀이 바다별 수송량·박스 항구 용량을 따로 셀 때 쓴다 (예: Case Blue 흑해·카스피해) */
  afterSeaShip?(s: GameState, side: Side, from: string, to: string, loadT: number): void;
  /** 오프맵 항공 기지 ↔ 같은 곳의 지상 유닛 박스 (Sicily II 1.4a: 항공 수송은 같은 박스의 화물을 실을 수 있음) */
  airBaseBox?: Record<string, string>;
  /** 전략 이동 모드를 못 쓰는 진영 (Sicily II 2.5 추축) */
  noStratMode?: Side[];
  /** 증원 페이즈에 도착 처리 직전 (예: Sicily II 4.1 29 PG 방출 굴림). 반환 = 알림 */
  beforeArrivals?(s: GameState, side: Side): { title: string; lines: string[]; steps?: NoticeStep[] } | null;
  /** 도착표 보급(13.6)을 놓을 수 있는 헥스. 둘 이상이면 받은 SP는 '놓을 보급'으로 기다리고 플레이어가 고름 (없으면 도착표의 헥스) */
  supplyEntryHexes?(s: GameState, ctx: { map: MapData; rules: GameRules }, side: Side): HexId[] | null;
  /** 받은 보급(13.6)을 이 헥스에 이만큼 놓지 못하는 타이틀 이유 (예: 진입점의 턴당 한도). 없으면 null */
  supplyPlaceProblem?(s: GameState, ctx: { map: MapData; rules: GameRules }, side: Side, hex: HexId, tokens: number): string | null;
  /** 받은 보급을 놓은 뒤 (타이틀이 한도 등을 적어 둔다 — s는 복사본) */
  onSupplyPlaced?(s: GameState, ctx: { map: MapData; rules: GameRules }, side: Side, hex: HexId, tokens: number): void;
  /** 승리 판정 (게임별) */
  victory?: {
    /** winner = 판정 색 (없으면 판정 글에서 '추축 승'·'연합 승'을 찾는다). scale = 점수 눈금 (게임마다 다름 — 없으면 눈금을 그리지 않는다): pos는 0–100 */
    evaluate(s: GameState, ctx: { map: MapData; rules: GameRules }): { lines: string[]; verdict: string; vp?: number; winner?: Side | 'draw'; scale?: { title: string; zones: Array<{ label: string; cls: 'allied' | 'draw' | 'axis' }>; pos: number } };
    atTurnEnd?(s: GameState, ctx: { map: MapData; rules: GameRules }, ended: number): string[];
    earlyEnd?(s: GameState, ctx: { map: MapData; rules: GameRules }): string | null;
  };
  /** 게임 턴이 끝났을 때 일어나는 도착표 이벤트 (Sicily II 15쪽). 반환 = 알림 줄 */
  turnEndEvents?(s: GameState, endedTurn: number): string[];
  /** 증원이 도착할 때의 특별 처리 (예: Do.217K 도착 상태 굴림) */
  onAircraftArrival?(s: GameState, a: import('./units').Aircraft): string | null;
  /** 제거된 함선이 다시 돌아오는가 (Sicily II 3.2c C: LST는 1–6턴 뒤 Floating Forces) */
  shipReturns?(sh: import('./units').Ship): { box: string } | null;
  /** 공수 강하 특별 규칙 (Sicily II 2.3b, 3.3) */
  airDrop?: {
    /** 14.10b 계획 제한 무시 (3.3b) */
    noPlanning?: Side[];
    /** 전투 유닛 강하 불가, SP만 (2.3b 추축, 3.3c 연합 14일 턴 뒤) */
    spOnly?(s: GameState, side: Side): boolean;
    /** 산개 (3.3e) */
    scatter?: Side[];
    /** 이 헥스로 유닛 공수 강하를 계획·실행할 수 없는 이유 (없으면 null). 예: Case Blue 3.4f 소련 공수는 보급 중인 HQ에서 10헥스 안 */
    targetBlocked?(s: GameState, side: Side, hex: HexId): string | null;
    /** 공수 성공 굴림 수정치 (3.3e가 말하는 '표의 연합 −1') */
    drm?: Partial<Record<Side, number>>;
  };
  /** 수송 포인트 노획 제한 (Sicily II 1.6b·c) */
  transportCapture?: { capturable(u: Unit): boolean; roundUnit?(group: Unit[]): number };
  /** 이 진영 지상 유닛이 들어갈 수 없는 헥스 (Sicily II 1.2d: 연합 → 토) */
  forbiddenHex?(side: Side, hex: HexId, s?: GameState): boolean;
  /** 이 유닛이 지상 이동으로 들어갈 수 없는 헥스 (유닛마다 다른 제한 — 예: 한 도시를 떠날 수 없는 부대). forbiddenHex에 더해 본다 */
  unitForbiddenHex?(s: GameState, u: Unit, hex: HexId): boolean;
  /** 시나리오가 지도 일부만 쓸 때 그 구역의 헥스 (null = 지도 전체). 없으면 화면은 양쪽 모두 forbiddenHex인 헥스를 구역 밖으로 본다 */
  playArea?(s: GameState, map: MapData): ReadonlySet<HexId> | null;
  /** 페리 (Sicily II 2.2b): 쓸 수 있는 진영, 노선당 용량(토큰) */
  ferry?: { side: Side; capT: number };
  /** 게임 턴이 시작될 때 (날씨 단계에 들어서며, 턴 끝 이벤트 다음). 예: Sicily II 3.3d 공수 사단 철수 확인 */
  onTurnStart?(s: GameState, ctx: { map: MapData; rules: GameRules }): void;
  /** 공수 유닛 하나의 강하 판정이 끝났을 때 (성공·실패·산개 제거 모두). 예: Sicily II 3.3d 강하 수 세기 */
  onAirDrop?(s: GameState, u: Unit): void;
  /** 타이틀 전용 명령 (명령 'titleCmd'). s는 이미 복사본이라 그대로 고친다. 규칙 위반이면 RuleError. args는 JSON 값만 */
  titleCommand?(s: GameState, ctx: { map: MapData; rules: GameRules }, id: string, args: unknown[]): void;
  /** 지도 아래 대기 칸에 보일 타이틀 전용 묶음 (예: Sicily II 시나리오 5 상륙·공수 대기). viewer = 보는 진영(없으면 모두) */
  /** 분견대(20.0)를 만들 수 없는 타이틀 이유 (예: Sicily II 3.2c A 보병 사단은 시칠리아에 닿기 전엔 불가) */
  breakdownBlock?(s: GameState, u: Unit): string | null;
  /** 이 분견대 카운터를 더 쓸 수 없는 이유 (카운터 장수 제한 등). 엔진은 이유가 있는 형판을 빼고 부모 AR 이하에서 가장 높은 것을 고른다 */
  breakdownLimit?(s: GameState, tpl: { name: string }): string | null;
  /** 확장기지 카운터가 없는 타이틀 (예: Sicily II): 12.7 확장기지 전환 버튼을 숨기고 명령도 막는다 */
  noExtenders?: boolean;
  /** 게임 전 배치에서 그 진영의 배치를 마치기 전에 할 타이틀 고유 결정 (예: Sicily II 4.4 추축 비밀 배치 헥스). 이유 문자열이면 마칠 수 없음 */
  setupBlock?(s: GameState, side: Side): string | null;
  /** 항공기 자동 배치: 오프맵 기지가 후보에 있어도 지도 위 기지를 먼저 채우고, 다 차면 오프맵 기지로 (기본은 오프맵 기지가 있으면 모두 거기 — Sicily II) */
  autoSetupMapFirst?: boolean;
  /** 자동 배치(autoSetupAll)에서 setupBlock이 요구하는 결정을 기본값으로 채움 */
  autoSetupTitle?(s: GameState, side: Side): void;
  /** 상륙정이 항구가 아니어도 적재할 수 있는 오프맵 박스 (예: Sicily II 3.2b Floating Forces) */
  lcLoadBoxes?: string[];
  /** 상륙정 적재·합치기의 타이틀 제한 (예: Sicily II 3.2b 박스 적재는 이동 단계에만, 1.10b 7월 10일 미군·영연방 상륙정 나눔). 이유 문자열이면 거부 */
  lcCheck?(s: GameState, op: 'load' | 'merge', lcs: Ship[], units: Unit[]): string | null;
  /** 타이틀 고유 상태를 지도 카운터 칩으로 (예: Sicily II 3.3f '빈헥스공격'). k: 'act' = 이번 턴·페이즈에 할 수 있는 것/한 것, 'warn' = 경고. 안개로 가린 상대 유닛에는 그리지 않음 */
  unitChips?(s: GameState, u: Unit): Array<{ t: string; k: 'act' | 'warn' }>;
  titleTrays?(s: GameState, viewer: Side | null): Array<{ place: string; title: string; side: Side; unitIds: string[];
    /** 게임 전 배치 창에서 이 묶음 옆에 뜨는 '자동으로 놓기' 버튼 — 누르면 titleCmd(cmd, ...args) */
    auto?: { label: string; title?: string; cmd: string; args: Array<string | number> } }>;
  /** 오프맵 박스와 지도 사이를 수송 없이 오가는 타이틀 규칙 (예: Sicily II 1.2d 이탈리아 끝 박스, 1.5b Floating Forces, 2.1b 섬 도착).
   *  없으면 박스와 지도 사이는 수송으로만 */
  boxes?: {
    /** 고른 박스 유닛·함선이 갈 수 있는 지도 헥스 (화면 하이라이트). 없으면 null */
    exitTargets(s: GameState, ctx: { map: MapData; rules: GameRules }, unitIds: string[], shipIds: string[]): HexId[] | null;
    /** 박스 → 지도 (s는 복사본, 규칙 위반이면 RuleError) */
    exit(s: GameState, ctx: { map: MapData; rules: GameRules }, unitIds: string[], shipIds: string[], hex: HexId): void;
    /** 지도에서 직접 들어갈 수 있는 박스 */
    entryBoxes: string[];
    /** 지도 → 박스 (s는 복사본) */
    enter(s: GameState, ctx: { map: MapData; rules: GameRules }, unitIds: string[], shipIds: string[], box: string): void;
  };
  /** 타이틀 규칙이 시작한 공중전(air.startTitleIntercept)이 끝났을 때 (s는 복사본). survivors = 살아남아 계속하는 임무기, aborted = 이탈한 기체 id */
  afterTitleAirCombat?(s: GameState, ctx: { map: MapData; rules: GameRules }, title: string, data: unknown, survivors: Aircraft[], aborted: string[]): void;
  /** 이 헥스의 지도 대공 (14.4). 없으면 지도 표시값 그대로. 예: Sicily II 2.2c 추축 고유 대공 — 연합 임무에만, 연합이 들어가면 영구 제거 */
  mapFlak?(s: GameState, map: MapData, hex: HexId, missionSide: Side): number;
  /** 이 함선을 이 헥스로 옮길 수 없는 타이틀 전용 이유 (예: Sicily II 시나리오 6 — 7월 10일 전투 함선은 NRP 두 곳만). 없으면 null */
  shipMoveLimit?(s: GameState, ship: Ship, to: HexId, map: MapData): string | null;
  /** 함선이 들어갈 수 없는 헥스 (예: Sicily II 3.4a 기뢰 구역) */
  shipForbiddenHex?(hex: HexId, map: MapData): boolean;
  /** 공사 제한 (예: Sicily II 1.3): 지을 수 없으면 그 이유. kind = 진지·새 항공 기지·기존 기지 개량·비행장 */
  buildLimit?(s: GameState, side: Side, kind: 'hedgehog' | 'newAirbase' | 'improveAirbase' | 'strip', hex: HexId, /** 그 공사를 하는 유닛 (공병이면 그 하나, 아니면 그 헥스의 작업 유닛들) */ units?: Unit[]): string | null;
  /** 해상 수송(19.0)으로 오갈 수 없는 박스 (예: Sicily II 3.2d Floating Forces — 상륙정만) */
  noSeaTransportBoxes?: string[];
  /** 시작 배치 묶음의 타이틀 전용 배치 범위(SetupGroup.where) → 갈 수 있는 기지. 모르는 where면 null (엔진 기본: offmap·carrier·그 밖 = 오프맵 + 아군 기지) */
  setupBases?(s: GameState, ctx: { map: MapData; rules: GameRules }, where: string, own: HexId[], off: string[]): string[] | null;
  /**
   * 게임 전 배치 'N헥스 안에 펼치기': 배치표가 '중심 헥스에서 N헥스 안'으로 정한 지상 유닛은 배치 중 그 범위 안 아무 헥스로 옮길 수 있다.
   * 값을 주면 그 유닛을 끌기·클릭으로 옮길 수 있고 (육지·적 없음·forbiddenHex 아님), 배치 완료 때 그 유닛이 있는 헥스의 쌓기 한도(4.8a)를 본다. null = 못 옮김
   */
  setupMove?(s: GameState, u: Unit): { center: HexId; radius: number } | null;
  /** 화면에 보일 박스 이름·설명 (없으면 'box:' 뒤 이름) */
  placeNames?: Record<string, string>;
  placeHelp?: Record<string, string>;
  /**
   * 진영마다 지도 밖 증원 박스 (예: Case Blue + GBII 'box:추축 증원'). 주면 화면은 지도 옆의 큰 박스를 그리지 않고,
   * 증원 페이즈에 그 박스에서 기다리는 증원을 아래쪽 '증원 배치' 창에 늘어놓는다 (끌어다 놓기·고르고 누르기는 박스 훅 그대로)
   */
  arrivalBoxes?: Partial<Record<Side, string>>;
  /** 화면이 창(게임 전 배치 창 등)으로만 보여 주는 박스 — 지도 옆에 그리지 않음 (예: Case Blue + GBII 자유 배치 박스. 배치 창의 titleTrays가 유닛을 늘어놓음) */
  windowBoxes?: string[];
  /** 그 진영의 증원 박스에 남은 증원을 규칙대로 자동으로 놓기 (s는 복사본 — 고쳐도 됨). 주면 '증원 배치' 창에 버튼, 명령 'autoArrivals' */
  autoArrivals?(s: GameState, ctx: { map: MapData; rules: GameRules }, side: Side): void;
  /** 증원표(13.6): 지도 밖 증원 박스로 오는 증원이 실제로 들어올 곳 설명 (예: '1.8 진입 헥스: 서쪽 가장자리·열린 진입 도시'). 없으면 박스 이름만 */
  arrivalWhere?(s: GameState, box: string, side: Side): string | undefined;
  /** 다음 단계로 못 넘어가는 타이틀 전용 이유 (예: 시나리오 5 판정 전). 없으면 null */
  blockAdvance?(s: GameState, ctx?: { map: MapData; rules: GameRules }): string | null;
  /** 할 일 패널에 보일 타이틀 전용 항목 (버튼을 누르면 고르기 단계를 거쳐 titleCmd를 낸다) */
  titleTodos?(s: GameState, ctx: { map: MapData; rules: GameRules }): TitleTodo[];
  /** 전투 선언 직후, 보급·기습 전에 끼어드는 게임 규칙 (예: Sicily II 2.6b 충성도 검사). 유닛을 없앨 수 있다.
   *  반환 = 없어진 이유와 규칙 번호 (기록 문구). 그 뒤 엔진은 남은 유닛으로: 공격 유닛이 다 없으면 공격 취소,
   *  방어 유닛이 다 없으면 전투 없이 공격 가능 유닛이 보급 없이 전진 (오버런이면 3 MP는 그대로). 아무것도 안 했으면 null */
  onCombatDeclared?(s: GameState, info: { hex: HexId; overrun: boolean; attackers: Unit[]; defenders: Unit[] }): { why: string; rule: string } | null;
  /** 시설 포격/폭격만 할 수 있는 항공기 이름 (Sicily II 1.9c 전략 폭격기) */
  facilityOnlyAircraft?: RegExp;
  /** 국적 → 진영(faction). 같은 공격·포격·항공 임무에는 한 진영만 (Sicily II 1.8a·b) */
  factionOf?(nationality: string | undefined): string;
  /** 이 HQ가 이 유닛을 보급·재건할 수 있는가 (Sicily II 1.8c: 연합 HQ는 자기 진영만) */
  hqServes?(hq: import('./units').Unit, u: import('./units').Unit, /** 판의 상태 (그때그때 달라지는 예외용 — 예: Case Blue 2.6a의 Sausage) */ s?: GameState): boolean;
  /** hqServes 때문에 맡을 HQ가 없을 때 오류 문구에 붙일 설명 (없으면 Sicily II 1.8c 문구) */
  hqServesNote?: string;
  /** 턴당 철도 수송량 (13.3b) */
  railCap(s: GameState, side: Side): number;
  /** 게임 규칙이 이 철도 수송을 막는 이유 (없으면 null). 예: Case Blue 4.2 스탈린의 후퇴 금지. s는 고쳐도 된다 (한 번 풀리면 끝인 제한의 기록 등) */
  railBlocked?(s: GameState, m: { map: MapData; side: Side; units: Unit[]; from: HexId; to: HexId }): string | null;
  /** 이 철도 헥스를 그 진영이 쓸 수 있는가 (없으면 모두 씀). 철도 수송 경로(railRoute)·짐 하차망·일반 보급의 철도 하차망(railNetwork)의 중간·출발·도착 헥스 모두에 적용.
   *  예: Case Blue·GBII 1.12b·코어 13.3f — 자기 궤간의 철도만 */
  railHexUsable?(s: GameState, side: Side, hex: HexId, /** trace = 일반 보급선 추적(12.6, railNetwork negate), cargo = 철도 수송량·짐 하차망(13.3) */ use?: 'trace' | 'cargo'): boolean;
  /** 지상 이동·철도 수송이 끝난 뒤 (s는 고쳐도 됨). path = 지나간 헥스(출발 포함, 도착까지). 돌려준 줄은 기록에 남김.
   *  예: 13.3f B 철도 공병이 들어간 철도 헥스의 궤간 전환 */
  afterMove?(s: GameState, ctx: { map: MapData; rules: GameRules }, m: { side: Side; unitIds: string[]; path: HexId[]; kind: 'ground' | 'rail'; phase: 'movement' | 'reaction' | 'exploitation' | null }): string[] | void;
  /** 게임 전 배치가 끝나고 게임이 시작되는 순간 한 번 (배치 단계가 없으면 beginGame에서). s는 고쳐도 됨. 예: 시작 전선으로 궤간 고정 */
  onGameStart?(s: GameState, ctx: { map: MapData; rules: GameRules }): string[] | void;
  /** 보기 메뉴로 켰을 때 하이라이트할 철도 표시 (화면을 그릴 때마다 부름 — 가볍게). hexes = 하이라이트할 헥스(종점), edges = [앞쪽, 뒤쪽] 헥스변 — 앞쪽 헥스도 하이라이트, label = 범례 한 줄.
   *  표시 자체(예: 철도 종점 카운터)는 지도 위 마커 GameState.mapMarkers로 놓는다 — 이 훅은 하이라이트만. 예: Case Blue·GBII 1.12b 궤간 경계 */
  railMarks?(s: GameState, ctx: { map: MapData; rules: GameRules }): { edges?: Array<[HexId, HexId]>; hexes?: HexId[]; label?: string } | null;
  /** 게임 규칙이 이 포병 포격을 막는 이유 (없으면 null). 예: Case Blue 3.5e 소련 포병은 같은 헥스에 쌓인 유닛끼리만 합침 */
  barrageBlocked?(s: GameState, m: { side: Side; firers: Unit[]; hex: HexId }): string | null;
  /** 턴당 해상 수송량 (19.0f) */
  seaCap(s: GameState, side: Side): number;
  /** 공사 비용(13.8: 진지·항공 기지·항구 수리)을 보급 대신 개념상 보급으로 (예: Sicily II 1.2d The Toe). 이유를 돌려주면 SP를 내지 않음 */
  freeConstruction?(s: GameState, side: Side, hex: HexId, what: string): string | null;
  /** 포병 포격 보급(10.1b)을 내지 않음 (예: Sicily II 1.2d The Toe). noSpotter = 늘 '올바른 관측자 없음' 열 이동 */
  freeBarrage?(s: GameState, side: Side, firers: Unit[], hex: HexId): { why: string; noSpotter?: boolean } | null;
  /** 포격 칸 고정 (예: Case Blue 1.12h 도라): 값을 주면 그 포격력으로 시작 칸·보급 비용을 정하고, noShifts면 모든 칸 이동을 건너뜀(기록엔 why 한 줄).
   *  포격력 0인 유닛도 이 훅이 값을 주면 쏠 수 있음 */
  barrageColumn?(s: GameState, m: { side: Side; firers: Unit[]; hex: HexId; target: 'units' }): { strength: number; noShifts?: boolean; why?: string } | null;
  /** 유닛 포격 결과가 정해진 직후 (예: 도라가 진지 레벨을 깎음). result = 표의 결과, steps = 숫자 결과면 그 수. 돌려준 줄은 기록·결과 창에 덧붙임 */
  afterBarrage?(s: GameState, ctx: { map: MapData; rules: GameRules }, m: { side: Side; firers: Unit[]; hex: HexId; target: 'units'; result: string; steps: number }): string[] | void;
  /** 유닛을 전투·이동면으로 뒤집지 못하게 (예: 도라는 타이틀 버튼으로만 전투 모드) — 이유 또는 null */
  orientBlocked?(s: GameState, u: Unit, to: 'combat' | 'move'): string | null;
  /** 기지 이동(14.11) 뒤 정상 거리 전투기가 활성으로 남을 수 있는지 — false면 비활성으로 도착 (예: CB 6.3b B). 없으면 늘 허용 */
  transferStaysActive?(s: GameState, a: Aircraft, target: HexId): boolean;
  /** 이 항공기를 항공 보충으로 재건·스텝 회복(13.5f)하지 못하게 — 이유 또는 null (예: CB 3.4e 근위 항공기) */
  airRebuildBlocked?(s: GameState, a: Aircraft): string | null;
  /** 재건(13.5a)에서 전투 모드 HQ처럼 치는 헥스 (2헥스 안이면 됨) — 예: CB 4.5 스탈린. 이름은 기록에 씀 */
  rebuildHqHexes?(s: GameState, side: Side, u: Unit): { hex: HexId; name: string }[];
  /** 전투 후퇴(9.12)가 끝난 바로 뒤 — 후퇴한 유닛(살아남은 것)과 출발·도착 헥스. 예: CB 3.5g 도시를 떠난 부대 제거 */
  afterRetreat?(s: GameState, ctx: { map: MapData; rules: GameRules }, m: { units: Unit[]; from: HexId; to: HexId }): void;
  /** 4.8a 스택 초과를 단계 끝에 막음 (소유자가 제거할 유닛을 고를 때까지 '다음 단계' 불가). 없으면 경고만 — 카운터 RE 판독을 믿을 수 있는 타이틀만 켬 */
  stackingEnforced?: boolean;
  /** 21.10 Supply Caches 수 (변경 노트: 시작 때 가진 수 = 증원 페이즈마다 받는 굴림 한계). 없으면 1 */
  supplyCaches?(s: GameState): number;
  /** 21.10 보급 캐시 도착을 굴림 대신 정함 (예: Sicily II 에라타 R10 고정 도착) — 숫자면 그만큼 더함(0이면 기록 없음), null이면 보통 굴림 */
  supplyCacheArrivals?(s: GameState, side: Side): number | null;
  /** 힙 샷 가능 국적 (14.7d B) */
  hipShootNationalities: string[];
  /** 날씨 결정 (17.0). 없으면 날씨 없음 */
  rollWeather?(s: GameState, roll: number): string;
  /** 날씨가 비행을 막는지 */
  flightAllowed?(weather: string, phase: 'movement' | 'reaction' | 'exploitation'): boolean;
  /** 게임 규칙이 이 항공 임무를 막는 이유 (없으면 null). 예: Case Blue 3.4b 소련 공군의 페이즈·거리 제한. dist = 기체마다 기지에서 목표까지 헥스 수 */
  missionBlocked?(s: GameState, m: { side: Side; phase: 'movement' | 'reaction' | 'exploitation'; type: string; dist: number[]; /** 임무기와 목표 (목표를 아직 안 골랐으면 null) */ aircraft?: Aircraft[]; target?: string | null }): string | null;
  /** 18.2a: 이 항모가 이 항공기를 실을 수 있는가 (예: 항모 이름이 적힌 기체만). 없으면 용량(Ship.capacity)만 봄 */
  carrierAllows?(ship: import('./units').Ship, a: import('./units').Aircraft): boolean;
  /** 18.2b: 이 항모가 정비 페이즈에 정비할 수 있는 기체 수 (기본: 전부, 손상이면 2) */
  carrierRefitLimit?(ship: import('./units').Ship): number;
  /** 상륙표 (18.5f): 지형별 [실패 최대, 혼합 최대] */
  alt: Record<string, [number, number]>;
  altModifiers(s: GameState, map: MapData, hex: HexId, side: Side, cargo: Unit[]): Array<[string, number]>;
  /** 보충표 (13.5): 국적 그룹별로 주사위 → 결과 */
  replGroups: Record<Side, string[]>;
  rollRepl(side: Side, group: string, roll: number): { air: number; paxOrEq: number; pax: number };
  /** 소모 판정(12.8c)에서 이 유닛이 내는 AR (없으면 카운터 AR). 예: Case Blue 3.5i NKVD 국경 연대는 0 */
  attritionAr?(u: Unit): number;
  /** 게임 규칙이 방어측 AR 유닛과 AR 값을 정한다 (없으면 null — 방어측이 고른 유닛·최고 AR). 예: Case Blue 3.5i NKVD 국경 연대.
   *  lossLast = 그 유닛은 헥스에서 마지막으로 손실을 받는다, optionsAsLosses = 방어측 옵션을 모두 스텝 손실로 (공격측이 물러나도 무시 못 함) */
  defenderAr?(s: GameState, defenders: Unit[]): { unitId: string; ar: number; rule: string; lossLast?: boolean; optionsAsLosses?: boolean } | null;
  /** 게임 규칙이 이 유닛의 재건을 막는 이유 (없으면 null). 예: Case Blue 4.7c 모스크바 함락 중 AR 4 소련 유닛 */
  rebuildBlocked?(s: GameState, u: Unit): string | null;
  /** 재건 비용 (Rebuild Table) */
  rebuildCost(u: Unit): { eq: number; pax: number };
  /** 보충을 국적 그룹별로 따로 받고 그 그룹 유닛만 재건 (예: Sicily II 1.7a — 미군·영연방, 독일·이탈리아). 반환 = replGroups의 그룹 이름 */
  replGroupOf?(nationality: string | undefined): string;
  /**
   * 보충을 지도 위 카운터로 (13.5): 받은 Pax·Eq는 증원 페이즈에 카운터로 놓고, 재건은 그 헥스의 카운터를 씀. 기본 true.
   * false면 예전처럼 숫자 풀에서 바로 씀 (타이틀이 아직 카운터 방식으로 옮기지 않았을 때)
   */
  replCounters?: boolean;
  /** 보충 카운터가 들어오는 헥스 = 그 타이틀의 증원 진입점 (13.5: 보충은 그 턴 증원에 더해짐). 없으면 놓을 곳 없음 */
  replEntryHexes?(s: GameState, ctx: { map: MapData; rules: GameRules }, side: Side, group?: string): HexId[] | null;
  /** 선택 규칙 21.7 (Revised Rebuilds)을 쓰는 타이틀: 보충이 일반 보급을 받는 아군 사령부 헥스에도 들어올 수 있음. 기본 false */
  revisedRebuilds?: boolean;
  /** 보충 카운터의 모양 (이름·그림·국적·수치). 없으면 기본: 전투력 0(공격 가능)·도보 MA 5·1/4 RE */
  replTemplate?(side: Side, kind: 'pax' | 'eq', group?: string): Partial<import('./units').UnitDef>;
  /** 보충은 저장 불가 (Sicily II) */
  replsExpireEndOfPhase: boolean;
  /** 오프맵 항공 기지 → 진입점(AEP) 거리 조회 */
  offMapBaseRange?(map: MapData, base: string, target: HexId): number;
  offMapBases?: Record<Side, string[]>;
  /** 오프맵 기지별 페이즈당 항공 유닛 정비 한도 (Sicily II 1.4b, 지도 'Refit is N'). 없으면 무제한 */
  offMapRefitLimit?: Record<string, number>;
  /** 지도 위 기지의 레벨당 정비 수 (15.1B 기본 2, Sicily II 1.9b 연합 1) */
  refitPerLevel?(side: Side): number;
  /** 지상 지원 폭격 횟수 제한을 쓰는지 (Sicily II 1.9a, 선택 규칙) */
  gsLimit?: boolean;
  /** 게임 시작 때 고르는 선택 규칙 (OCS 21장 공용·타이틀). feature가 있는 것은 위 플래그·훅을 그 판에서 켜고 끔 (engine/options.ts) */
  optionalRules?: OptionalRule[];
  /** 날씨 페이즈 GS 횟수 굴림 (주사위 1개). 없으면 지도 트랙에서 직접 정함 */
  rollGs?(side: Side, roll: number): number;
  /** 공중 보급·확장기지 등 기타 */
  airStripsAllowed: boolean;
  /** 전용 피해 트랙이 있는 항구의 피해별 용량(토큰) */
  portCapacityT(map: MapData, hex: HexId, hits: number): number;
  /** 증원 진입: 지도 가장자리 대체 헥스 (13.6b) */
}

/** 소유자가 고르는 이탈 위치 (9.14c 수송 포인트, 9.14d 확장기지, 9.14f 항공기) */
export interface PendingDisplace {
  kind?: 'transport' | 'extender' | 'aircraft';
  from: HexId; side: Side;
  unitIds: string[];
  aircraftIds?: string[];
  /** 갈 수 있는 곳 (가까운 순 — 첫째가 예전 자동 선택) */
  targets: string[];
  why: string;
}

/** 소유자가 고르는 스텝 손실 (전투 9.11c 분배가 적용되지 않는 손실): 포격 10.0a, 보급 부족 12.8b, 후퇴 중 적 ZOC 9.12e */
export interface PendingLoss {
  hex: HexId; side: Side; n: number; why: string;
  /** 고를 수 있는 유닛 (없으면 그 헥스의 그 진영 전투 유닛 모두) */
  unitIds?: string[];
  kind?: 'barrage' | 'attrition' | 'retreat';
}

export interface PendingCombat {
  kind: 'combat';
  id: number;
  overrun: boolean;
  attackerSide: Side;
  defenderHex: HexId;
  attackerIds: string[];
  defenderIds: string[];
  /** 전투 시작 때 적(공격측) 전투 유닛이 있던 헥스 — 후퇴 불가 (9.12f) */
  enemyHexesAtStart: HexId[];
  attackHexes: HexId[];
  arAttacker: string;
  arDefender: string;
  /** 게임 규칙이 방어측 AR 유닛을 정했을 때 (GameRules.defenderAr): 그 유닛은 마지막에 손실, 방어측 옵션은 모두 손실로 */
  defenderRule?: { rule: string; lossLast?: boolean; optionsAsLosses?: boolean };
  result: { attacker: { loss: number; option: number; exploit?: number }; defender: { loss: number; option: number; dg?: boolean }; text: string };
  /** 진행 단계 */
  stage: 'defSupply' | 'surprise' | 'combatRoll' | 'attacker' | 'defender' | 'advance' | 'done';
  /** 결과 적용 단계 (한 단계씩 — 화면): 손실(L) → 옵션 중 손실로 낼 수 → 남은 옵션만큼 후퇴. stage가 바뀌면 새로 */
  rs?: { stage: 'attacker' | 'defender'; phase: 'loss' | 'option' | 'retreat' | 'done'; took: Record<string, number>; asLoss?: number; ret?: number };
  /** defSupply 단계: 방어측 결정 뒤 이어서 쓸 값 */
  pre?: { arAttacker?: string; arDefender?: string; defCost: number; defAvailT: number; defInternal: string[] };
  attackerRetreated: boolean;
  /** 전투 보급을 낸 공격 유닛 (전진 가능, 9.12g A) */
  suppliedAttackers: string[];
  exploitEligible: boolean;
  summary: string[];
  /** 해안 강습 (18.6): 공격 유닛을 실은 상륙정 */
  beach?: { lcId: string };
  /** 판정 내역 (화면의 전투 창이 계산 과정과 주사위를 보여 주는 데만 씀) */
  calc?: CombatCalc;
  /** 결과를 적용하며 생긴 일 (손실·후퇴·전진 기록) */
  effects?: string[];
}

/** 전투 판정 내역 (9.6~9.9) */
export interface CombatCalc {
  att: number; def: number; odds: string; cat: string; terrain: string; supplied: boolean;
  arA: { id: string; ar: number }; arD: { id: string; ar: number }; drm: number; hog: number;
  /** 기습 굴림 (9.8) */
  sDice: number[]; sMod: number; surprise: 'atk' | 'def' | null; shift: number;
  /** 전투 굴림 (9.9) */
  colLabel: string; cDice: number[]; cMod: number;
  /** 지금 열 (기습 전에는 전투비 열, 뒤에는 기습으로 옮긴 열) */
  col?: number;
}

export type Pending = PendingCombat;

/** 요격 결정 대기 (14.5: 요격은 방어측 선택). 임무측 공중전(14.2f C)까지 끝난 항공 임무가 방어측의 고르기를 기다린다 */
export interface PendingIntercept {
  /** 'base' = 목표 기지의 방어측이 공중전 전에 뺄 항공기를 고름 (14.3d A), 'abort' = 임무측이 공중전 전·후에 뺄 임무기를 고름 (14.3d A·C), 없으면 요격 결정 (14.5) */
  stage?: 'base' | 'intercept' | 'abort';
  /** stage 'abort': 공중전 전(A)인지 끝난 뒤(C)인지, 어느 공중전인지, 이어서 쓸 요격기·방어기·참여기 */
  abort?: { when: 'before' | 'after'; kind: 'base' | 'intercept'; icptId?: string; enemyIds?: string[]; extrasIds?: string[] };
  /** 임무를 낸 진영 (방어측 = 반대편) */
  side: Side;
  opts: import('./air').MissionOpts;
  target: HexId;
  /** 아직 임무 중인 기체 */
  missionIds: string[];
  /** 요격할 수 있는 방어측 활성 전투기 (경계 영공이 목표에 닿음) */
  candidates: string[];
  /** 목표 헥스에 적 활성기가 있었는가 (전투기 소탕 기록용) */
  hadEnemy: boolean;
}

export interface GameState {
  scenarioId: string;
  rulesId: string;
  /** 게임 시작 때 켠 선택 규칙 id (OCS 21장 공용·타이틀). 없으면(옛 저장) 각 규칙의 기본값 */
  optionals?: string[];
  pos: TurnPos;
  lastTurn: number;
  rng: RngState;
  units: Unit[];
  dumps: Dump[];
  aircraft: Aircraft[];
  ships: Ship[];
  airbases: AirBase[];
  /** 21.5 Re-Basing Limits: 이번 턴 기지마다 활성으로 들어온 수 (기지 이동 전투기·활성 증원) */
  rebaseUsed?: { turn: number; by: Record<string, number> };
  /** 21.10 Supply Caches: 진영마다 가진 마커 수 (선택 규칙을 켠 판만) */
  caches?: Record<Side, number>;
  hedgehogs: Hedgehog[];
  ports: Record<HexId, PortState>;
  trainbusting: Trainbusting[];
  /** 철도 통제 (13.3h). 없는 헥스는 아무도 통제하지 않음 */
  control: Record<HexId, Side>;
  weather: string;
  /** 연료를 낸 편제 (12.5c A) */
  fueledFormations: Record<Side, string[]>;
  /** 받은 보급을 놓을 곳을 고르는 중 (증원 페이즈, 소유자) — queueSupply로 넣고 placeArrivedSupply로 놓음 */
  supplyToPlace?: Array<{ id: string; side: Side; tokens: number; why: string; hexes: HexId[] }>;
  /** 12.5c A 편제 연료의 공통 보급원 (`side|편제` → 던진 HQ 또는 직접 보급한 저장소). 여기 닿지 않는 편제 유닛은 단일 유닛 방식 */
  formationFuelSrc?: Record<string, { hq?: string; dump?: string; hex?: HexId }>;
  /** 12.5e 연료를 낸 HQ가 이번 페이즈에 연료를 던지는 자리 (처음 쓴 순간의 HQ 헥스 — 움직인 HQ는 출발 또는 도착 한 곳만) */
  hqFuelFrom?: Record<string, HexId>;
  railCapUsed: Record<Side, number>;
  seaCapUsed: Record<Side, number>;
  /** 이번 페이즈 일반 포격을 받은 헥스 (10.0e A) */
  barragedHexes: HexId[];
  /** 이번 페이즈에 포격으로 적 전투 유닛이 모두 없어진 헥스 (18.6a H: 해안 강습을 ALT로) */
  barrageClearedHexes?: HexId[];
  /** 이번 전투 단계에 공격받은 헥스 (9.1c) */
  attackedHexes: HexId[];
  /** 보충 풀 (13.5) */
  /** 받은 보충. airStep = 이번 페이즈에 Air 하나를 헐어 쓰고 남은 항공기 스텝 (13.5f: Air 1 = 2스텝) */
  repls: Record<Side, { pax: number; eq: number; air: number; choice: number; airStep?: number }>;
  /** 보충을 국적 그룹별로 따로 받는 타이틀(GameRules.replGroupOf, 예: Sicily II 1.7a 진영별)의 그룹 풀. 그 그룹 유닛만 재건에 쓴다 */
  replsGroup?: Record<string, { pax: number; eq: number; air: number; choice: number; airStep?: number }>;
  /** 포격 손실 고르기 대기 (10.0a: 목표 쪽 플레이어가 어느 유닛이 스텝을 잃을지 고름 — 9.11c 분배는 적용 안 됨) */
  pendingLoss?: PendingLoss | null;
  /** 다음에 고를 손실 (예: 보급 페이즈에 여러 헥스가 손실 판정 — 12.8b 소유자가 고름) */
  pendingLossNext?: PendingLoss[];
  /** 9.14c 수송 포인트 이탈: 소유자가 옮길 헥스를 고름 (아군 전투 유닛이 있는 헥스, 트럭 10·마차 5헥스 안) */
  pendingDisplace?: PendingDisplace | null;
  /** 다음에 고를 이탈 (한 헥스에서 수송 포인트·확장기지·항공기가 함께 이탈할 때) */
  pendingDisplaceNext?: PendingDisplace[];
  /** 공수 강하 계획 (14.10b) */
  dropPlans: Array<{ unitId: string; hex: HexId; turn: number }>;
  /** 진지·기지 공사 기록: 헥스 → 턴 */
  pending: Pending | null;
  /** 항공 임무의 방어측 요격 결정 대기 (14.5) */
  pendingIntercept?: PendingIntercept | null;
  /** 진행 중인 공중전 (14.3e): 라운드마다 양쪽이 기체를 고른다 */
  airCombat?: import('./air').AirCombatState | null;
  /** 귀환 기지 고르기 대기 (14.1c): 임무를 마치거나 이탈한 항공기를 항속 안의 아군 기지 아무 곳으로 */
  pendingReturn?: { side: Side; from: HexId; ids: string[]; /** 기체별 귀환 최대 거리 (14.9e C: 절반 거리 수송은 항속의 1/2). 없으면 항속 */ maxRange?: Record<string, number> } | null;
  /** 이번 임무에서 항속보다 짧게 돌아가야 하는 기체의 최대 거리 (임무 하나 동안만) */
  returnRange?: Record<string, number>;
  /** 이번 임무에서 기지로 돌아간 항공기 (임무 하나 동안만) */
  returnLog?: string[];
  /** 방금 끝난 지상 전투 (화면이 결과를 보여 주는 데만 씀) */
  lastCombat?: PendingCombat | null;
  /** 방금 끝난 공중전 (화면이 결과를 보여 주는 데만 씀) */
  lastAirCombat?: import('./air').AirCombatState | null;
  /** 지금(또는 방금) 진행한 항공 임무 하나 — 화면이 요격부터 귀환까지 한 창에서 보여 주고, 끝나면 요약 (화면 전용).
   *  logFrom = 임무를 선언한 때의 기록 줄 위치(임무 식별), done = 요격·공중전·중단·귀환 결정이 모두 끝남, lines = 끝났을 때의 기록 */
  /** 마지막 명령에서 굴린 주사위 눈 (화면 전용: 굴린 뒤 확인할 때까지 보여 줌) */
  lastRolls?: number[] | null;
  /** 방금 한 포격 판정 (화면 전용: 포격 창이 과정을 단계별로 보여 줌). id = 판정 때 기록 줄 위치 */
  /** 이동 페이즈의 상륙 대기 (18.5f: 상륙정 이동이 모두 끝난 뒤 헥스마다 ALT) */
  altQueue?: Array<{ hex: string; lcId: string; side: Side }>;
  /** 지금 굴리는 헥스의 ALT 묶음 (묶음마다 하나씩 굴림) */
  altRun?: { hex: string; side: Side; groups: string[][]; rolls: import('./logistics').AltRoll[] } | null;
  /** ALT 굴림을 시작한 플레이어 턴 ('턴.플레이어턴') — 그 뒤 상륙정 이동·상륙 대기 끝 */
  altLock?: string;
  /** 보급 페이즈를 돌린 플레이어 턴 ('턴.플레이어턴') — 손실 고르기 뒤 다시 돌리지 않게 (12.8b) */
  supplyRan?: string;
  /** 단계별 항공 임무 (점검 목록 A2·A3·A4): 요격·공중전 뒤 대공 → 포격(또는 공수 짐 하나씩)을 따로 굴림 */
  airStrike?: { side: Side; opts: import('./air').MissionOpts; ids: string[]; target: string; hadEnemy: boolean; stage: 'flak' | 'strike' | 'drop';
    dropItems?: string[]; dropIdx?: number; dropOkT?: number; dropResults?: Array<{ name: string; ok: boolean; hex?: string; dice?: number[]; need?: number; line?: string }> } | null;
  /** 끝난 단계별 공수의 결과 (화면 요약) */
  lastStrikeDrop?: { target: string; results: Array<{ name: string; ok: boolean; hex?: string; dice?: number[]; need?: number; line?: string }>; logFrom: number } | null;
  /** 4.5b: 이번 페이즈에 적 ZOC 무효화에 쓴 헥스 ('턴.플레이어턴.페이즈') */
  negUsed?: { key: string; hexes: string[] };
  /** 끝난 헥스의 ALT 요약 (화면용) */
  lastAlt?: { id: number; hex: string; side: Side; groups: string[][]; rolls: import('./logistics').AltRoll[]; lcs: Array<{ name: string; dead: boolean; capacity?: number }> } | null;
  lastBarrage?: { id: number; hex: string; side: Side; fire: 'artillery' | 'naval' | 'air'; target: 'units' | 'port' | 'airbase' | 'trainbusting' | 'ship'; firers: string[]; strength: number; startCol: string; shifts: string[]; col: string; dice: number[]; result: string; effect: string; spotted?: boolean; /** 관측자가 없는 이유 */ spotWhy?: string; /** 낸 보급 (어디서 몇 T) */ supply?: string; /** 단계별 항공 포격의 결과 (포격 창이 굴림 칸부터 보여 줌) */ stepwise?: boolean } | null;
  lastMission?: { side: Side; type: string; target: string; aircraftIds: string[]; logFrom: number; done: boolean; lines?: string[];
    /** 대공 사격 (14.4) — 화면이 굴림을 한 단계씩 보여 주게. need = 명중에 필요한 합, loss = 명중 때 손실표 굴림과 맞은 기체 */
    flak?: { dice: number[]; mod: number; notes: string[]; need: number; loss?: { die: number; victim: string; result: string } } } | null;
  /** 타이틀 규칙이 한 진영의 결정을 기다리는 중 (예: Sicily II 시나리오 5 공수 강하의 방어측 요격 선택). 그동안 그 진영의 titleCmd만 받는다 */
  titleWait?: { side: Side; text: string } | null;
  /** 지금 움직이는 유닛·스택 (6.1g: 다른 유닛을 움직이면 이 유닛들의 이동은 끝난다) */
  activeIds: string[];
  /** 지금 움직이는 함선 (6.1g: 다른 유닛·함선이 움직이면 이 함선의 이동은 끝) */
  activeShipId?: string;
  /** 함께 움직이는 중인 함선 묶음 (6.1f·g — 한 헥스의 함선을 골라 같이 옮김). activeShipId는 그 첫 함선 (옛 저장 호환) */
  activeShipIds?: string[];
  /** 예정된 보급 도착 (시나리오) */
  supplyArrivals: Array<{ turn: number; side: Side; hex: HexId; tokens: number }>;
  /** 국적별 분견대 형판 (20.0g) */
  /** 국적 → 분견대 형판 (20.0). 여럿이면 AR이 부모 이하인 것 중 가장 높은 것 (20.0b) */
  breakdownTemplates: Record<string, Omit<import('./units').UnitDef, 'id' | 'side'> | Array<Omit<import('./units').UnitDef, 'id' | 'side'>>>;
  /** 이번 항공 유닛 정비 페이즈에 오프맵 기지별로 정비한 항공기 수 */
  offMapRefitUsed?: Record<string, number>;
  /** 18.2b: 이번 정비 페이즈에 항모(id)별로 정비한 기체 수 */
  carrierRefitUsed?: Record<string, number>;
  /** 이번 턴 남은 지상 지원(GS) 폭격 횟수 (Sicily II 1.9a). 없는 진영은 제한 없음(미설정) */
  gsAvail?: Partial<Record<Side, number>>;
  /** 게임 종료 */
  over?: boolean;
  /** 시나리오 이름·승리 헥스·주의 사항 (VASSAL 시나리오에서 읽음) */
  scenarioTitle?: string;
  victoryHexes?: HexId[];
  /** 게임 규칙이 지도에 그려 달라고 올린 마커 (예: Case Blue의 Tree Bark Soup·Sausage). turn·playerTurn이 있으면 그 플레이어 턴 동안만 보인다 */
  mapMarkers?: Array<{ hex: HexId; image: string; side: Side; label: string; turn?: number; playerTurn?: number; /** image 위에 같은 크기로 차례대로 겹쳐 그릴 그림 (예: 철도 종점의 방향별 Line·Head) */ overlays?: string[] }>;
  scenarioNotes?: string[];
  /** 시나리오 규칙 (Sicily II 규칙서 6.0) */
  scenario?: ScenarioRules;
  /** 이번 이동 페이즈에 페리 노선별로 쓴 양 (토큰, 노선 번호 → T) */
  ferryUsed?: Record<number, number>;
  /** 게임 전 배치 (시나리오의 배치 순서대로 한 진영씩, 그다음 활성 항공 굴림) */
  setupPhase?: { order: Array<'allied' | 'axis'>; idx: number };
  /** GameRules.onGameStart를 불렀는가 (게임 전 배치가 끝나 게임이 시작됨) */
  started?: boolean;
  /** 다음 증원 페이즈에 더해 줄 보충 (도착표 이벤트) */
  bonusRepls?: Partial<Record<Side, { pax: number; eq: number; air: number; choice: number }>>;
  /** 승리 판정 기록: 상황 점수(턴별), 시나리오 표시 */
  vpSituational?: Array<{ turn: number; pts: number }>;
  vpMarks?: Record<string, boolean>;
  /** 예비 마커 (5.7, 5.4a). reservePool이면 가진 마커 전체 — 쓰는 중인 것은 예비 유닛이 있는 헥스 수로 셈.
   *  옛 저장(reservePool 없음)은 남은 수였음 — 처음 모드를 바꿀 때 전체로 바꿈. 없으면 제한 없음 */
  reserveMarkers?: Partial<Record<Side, number>>;
  reservePool?: boolean;
  /** 이 판에서는 '다음 단계'가 할 것이 없는 돌파 페이즈(11.0)를 넘김 — 새 판에만 켬 (옛 기록 리플레이는 예전처럼 한 단계씩) */
  skipIdleExploit?: boolean;
  /** 이 판에서는 '다음 단계'가 할 것이 없는 단계도 넘김 — 새 판에만 (옛 기록 리플레이가 바뀌지 않게 단계를 늘릴 때마다 수준을 올림).
   *  true(=1): 탈출 단계(12.8e)·항공/함선 포격 단계·포병 포격 단계, 2: 항공 유닛 정비 페이즈도 */
  skipIdleSteps?: boolean | number;
  /** 플레이어가 고른 '먼저 낼' 보급 저장소 헥스 (보급 지출은 소유자가 고름) */
  supplyPrefer?: HexId[];
  /** 보급 페이즈 계획: SP를 쓸 수 있는 후보와 플레이어가 뺀 유닛 (단계를 나갈 때 처리) */
  supplyPlan?: { side: Side; refill: Array<{ id: string; cost: string }>; feed: Array<{ id: string; cost: string }>; skip: string[]; /** 21.10b Forage 후보 사령부 · 고른 것 */ forageCand?: string[]; forage?: string[]; /** 유닛 id → 먼저 쓸 저장소 id (12.0: 어디서 낼지는 소유자가 고름) */ src?: Record<string, string> };
  /** 아직 확인하지 않은 알림 (UI가 꺼내 간다) */
  notices?: Notice[];
  /** 시나리오 시작 굴림을 했는지 (1.10a 항구 피해 등) */
  startRollsDone?: boolean;
  /** 시나리오 4~6: 활성 추축 항공 유닛 수 굴림 결과와 선택 진행 */
  airActivation?: { rolls: Record<string, number>; done: boolean };
  /** 시작 전 배치 대기 중인 항공기 묶음 (시나리오 배치표의 'Based Off-Map' 등) */
  setupGroups?: Record<string, SetupGroup>;
  log: string[];
  /** 전장의 안개 (4.9): 기록 줄(절대 번호) → 그 줄을 쓴 비공개 행동의 진영. 상대 화면에서는 요약 한 줄로 (배치·이동·모드·수송·보급 처리 등) */
  logPriv?: Record<number, Side>;
  nextId: number;
  /** 첫 플레이어 결정 결과 대기 */
  firstPlayerRolls?: Record<Side, number>;
}

export interface ScenarioRules {
  name: string;
  /** 배치 순서 (규칙서 각 시나리오의 Set-Up Order) */
  setupOrder?: Array<'allied' | 'axis'>;
  startTurn: number;
  /** 첫 턴의 첫 플레이어 (6.0 a — 이후는 매 턴 결정) */
  firstPlayer: Side;
  /** 시나리오가 정한 보급원 헥스, 항구를 보급원으로 쓰는지 (진영별) */
  supplySources?: Partial<Record<Side, HexId[]>>;
  portsAreSources?: Partial<Record<Side, boolean>>;
  noRepl?: boolean;
  /** 이 진영은 이 턴들에 보충 굴림을 하지 않음 (예: Sicily II 시나리오 6 — 7월 10일 연합) */
  noReplTurns?: Partial<Record<Side, number[]>>;
  /** 마지막 턴은 첫 플레이어의 플레이어 턴만 (예: Sicily II 시나리오 2 — 1/2턴) */
  halfTurn?: boolean;
  noReinforcements?: boolean;
  /** 1.9a GS 횟수: 숫자 = 시나리오 지정 (첫 턴만, gsEveryTurn이면 매 턴), 'roll' 또는 없음 = 주사위 */
  gs?: Partial<Record<Side, number | 'roll'>>;
  gsEveryTurn?: boolean;
  /** 1.10a 항구 피해 굴림: 'roll' = 그대로, 'byControl' = 추축 항구 +1·연합 항구 −1 (시나리오 4) */
  portDamage?: 'roll' | 'byControl';
  /** 배치 뒤 주사위로 활성 독일·이탈리아 항공 유닛 수를 정함 (시나리오 4~6) */
  axisAirActivation?: boolean;
  /** 이 단계에서 시작 (시나리오 5: 연합 이동 페이즈 도중) */
  startStep?: string;
  /** 시나리오 시작 예비 마커 수 (Reserve Markers Available) */
  reserveMarkers?: Partial<Record<Side, number>>;
  /** 이 거리 안에 적(연합) 유닛이 있는 해안 방어 유닛은 충성도 검사 통과로 시작 (시나리오 4) */
  cdPassedNear?: number;
  victory: string[];
  special: string[];
}

export interface SetupGroup {
  side: Side;
  /** 엔진: offmap | carrier | any. 그 밖의 값은 타이틀 규칙(GameRules.setupBases)이 정함 (예: Sicily II sicily·sicilyOrToe·toeOrOffmap) */
  where: string;
  label: string;
}

// ---------------- 조회 ----------------

export function unitById(s: GameState, id: string): Unit {
  const u = s.units.find((x) => x.id === id);
  if (!u) throw new RuleError(`유닛 없음: ${id}`);
  return u;
}

export function unitsAt(s: GameState, hex: HexId): Unit[] {
  return s.units.filter((u) => u.hex === hex && onMap(u));
}

export function combatUnitsAt(s: GameState, hex: HexId, side?: Side): Unit[] {
  return unitsAt(s, hex).filter((u) => isCombatUnit(u) && (!side || u.side === side));
}

/** 한 헥스에 DG가 일어남 (5.10a): 그 진영의 전투 유닛은 모두 DG(다른 모드 마커는 없어짐), 수송 포인트는 DG가 되지 않지만
 *  예비 모드 편제 트럭은 예비 마커를 잃음 (5.10c). 새로 DG가 된 유닛 수 */
export function dgHex(s: GameState, hex: HexId, side: Side): number {
  let n = 0;
  for (const u of unitsAt(s, hex)) {
    if (u.side !== side) continue;
    if (isCombatUnit(u)) { if (u.mode !== 'dg') n++; u.mode = 'dg'; }
    else if (u.kind === 'transport' && u.mode === 'reserve') u.mode = null;
  }
  return n;
}

export function hexOwnerSide(s: GameState, hex: HexId): Side | null {
  const u = unitsAt(s, hex).find((x) => isCombatUnit(x));
  return u ? u.side : null;
}

export function stackRE(s: GameState, hex: HexId, side: Side): number {
  return combatUnitsAt(s, hex, side).reduce((a, u) => a + currentRE(u), 0);
}

export function hedgehogAt(s: GameState, hex: HexId): Hedgehog | undefined {
  return s.hedgehogs.find((h) => h.hex === hex);
}

export function airbaseAt(s: GameState, hex: HexId): AirBase | undefined {
  return s.airbases.find((b) => b.hex === hex);
}

/** 기지의 활성 항공기 한도 (14.2a·15.0b D: 4 + 레벨, 공중 활주로 4 — 15.2D). 오프맵·항공모함 등 지도 기지가 아닌 곳은 한도 없음. 비활성은 한도 없음 */
export function activeAirLimit(s: GameState, base: string): number {
  if (base.startsWith('off:')) return Infinity;
  const ab = airbaseAt(s, base);
  if (!ab) return Infinity;
  return ab.strip ? 4 : 4 + ab.level;
}

/** 21.5 Re-Basing Limits (선택 규칙): 이번 턴 이 기지에 활성으로 더 들어올 수 있는 수 — 기지 레벨마다 1 (공중 활주로 = 레벨 1). 끈 판·지도 기지가 아닌 곳은 제한 없음 */
export function rebaseLeft(s: GameState, base: string): number {
  if (!s.optionals?.includes('21.5') || base.startsWith('off:')) return Infinity;
  const ab = airbaseAt(s, base); if (!ab) return Infinity;
  const used = s.rebaseUsed?.turn === s.pos.turn ? (s.rebaseUsed.by[base] ?? 0) : 0;
  return Math.max(0, (ab.strip ? 1 : ab.level) - used);
}
/** 21.5: 이 기지에 활성으로 하나 들어옴 */
export function useRebase(s: GameState, base: string): void {
  if (rebaseLeft(s, base) === Infinity) return;
  if (s.rebaseUsed?.turn !== s.pos.turn) s.rebaseUsed = { turn: s.pos.turn, by: {} };
  s.rebaseUsed.by[base] = (s.rebaseUsed.by[base] ?? 0) + 1;
}

export function activeAirAt(s: GameState, base: string, except?: ReadonlySet<string>): number {
  return s.aircraft.filter((a) => !a.dead && a.base === base && a.active && a.arrivesTurn === undefined && !except?.has(a.id)).length;
}

/** 기지 레벨이 내려가 활성 한도를 넘으면 넘친 만큼 비활성 — 원문(15.0c·15.4)에 처리가 없어 수송기 하역 한도(14.9b)처럼 본 해석. 전투기를 마지막까지 남김 */
export function trimActiveAir(s: GameState, base: string): void {
  const lim = activeAirLimit(s, base);
  const act = s.aircraft.filter((a) => !a.dead && a.base === base && a.active && a.arrivesTurn === undefined);
  if (act.length <= lim) return;
  const order = [...act].sort((a, b) => Number(isFighter(a)) - Number(isFighter(b)));
  const off = order.slice(0, act.length - lim);
  for (const a of off) a.active = false;
  logp(s, `  ${base}: 활성 한도 ${lim}기(14.2a)로 줄어 ${off.map((a) => a.name).join(', ')} 비활성`);
}

export function dumpsAt(s: GameState, hex: HexId, side: Side): Dump[] {
  return s.dumps.filter((d) => d.side === side && (d.tokens > 0 || d.unlimited) && dumpHex(s, d) === hex);
}

export function dumpHex(s: GameState, d: Dump): HexId | null {
  if (d.onUnitId) {
    const u = s.units.find((x) => x.id === d.onUnitId);
    if (u) return u.hex;
    const sh = s.ships.find((x) => x.id === d.onUnitId);
    return sh?.hex ?? null;
  }
  return d.hex;
}

/** 헥스에 적 유닛이 있고 그것이 전투 유닛인지 */
export function enemyCombatAt(s: GameState, hex: HexId, side: Side): boolean {
  return combatUnitsAt(s, hex, otherSide(side)).length > 0;
}

/** 적 비전투 대상(보급 저장소·수송·진지·기지·항구·함선·항공기)만 있는 헥스 (4.8c, 9.14) */
export function enemyNonCombatAt(s: GameState, map: MapData, hex: HexId, side: Side): boolean {
  const en = otherSide(side);
  if (s.units.some((u) => u.hex === hex && onMap(u) && u.side === en && !isCombatUnit(u))) return true;
  if (s.dumps.some((d) => d.side === en && d.tokens > 0 && dumpHex(s, d) === hex)) return true;
  if (s.hedgehogs.some((h) => h.hex === hex && h.side === en)) return true;
  if (s.airbases.some((b) => b.hex === hex && b.side === en)) return true;
  if (s.ships.some((sh) => sh.hex === hex && sh.side === en && !sh.dead)) return true;
  const port = s.ports[hex];
  if (port && port.owner === en && (map.hex(hex)?.features.port || map.hex(hex)?.features.ports)) return true; // 항구가 여럿인 헥스(ports)도 (9.14h)
  return false;
}

export function logp(s: GameState, msg: string): void {
  s.log.push(msg);
}

/** 4.9: 한 진영만 볼 줄 (예: 전투 보급을 어디서 얼마나 냈는지, 내부 비축 사용). 요약·알림 줄 앞에 표시를 붙이고, 화면은 안개일 때 상대에게서 뺌 */
export const OWN_MARK = /^§(allied|axis)§/;
export function ownLine(side: Side, text: string): string { return `§${side}§${text}`; }
/** 표시를 떼고 그 진영 (없으면 undefined) */
export function splitOwn(l: string): { side?: Side; text: string } { const m = OWN_MARK.exec(l); return m ? { side: m[1] as Side, text: l.slice(m[0].length) } : { text: l }; }
/** 기록에 남기되 한 진영 전용 줄이면 그 진영 표시 (logPriv — 상대에게는 '비공개' 요약) */
export function logOwn(s: GameState, l: string, prefix = ''): void {
  const o = splitOwn(l);
  s.log.push(prefix + o.text);
  if (o.side) s.logPriv = { ...(s.logPriv ?? {}), [s.log.length - 1]: o.side };
}

/** 플레이어가 꼭 봐야 할 결과 (굴림·도착·보급 결과 등). 화면 위쪽 알림 창으로 하나씩 보여 준다 */
/** 알림의 한 단계: 지도에서 그 헥스로 옮겨 가며 주사위와 결과를 하나씩 보여 준다 */
export interface NoticeStep {
  hex?: HexId;
  /** 무엇에 대한 굴림인가 (예: 'Palermo (20.24)') */
  place: string;
  dice: number[];
  /** 수정치·조건 (예: '+1 추축 항구', 'AR 3, 4스텝') */
  mod?: string;
  /** 결과 (예: '피해 3') */
  result: string;
  detail?: string;
  /** 0 = 무해 … 3 = 심각 (색) */
  severity?: number;
  /** 이 굴림의 대상 유닛 (화면이 카운터 그림으로 보여 줌) */
  unitIds?: string[];
}
export interface Notice {
  title: string; lines: string[]; tone?: 'info' | 'roll' | 'warn'; steps?: NoticeStep[]; /** 시나리오 소개 (화면에서 카드로) */ intro?: boolean;
  /** 4.9a: 이 진영만 lines를 다 봄 — 안개를 켜고 상대가 보면 publicLines만 (예: 보급 페이즈의 탄약 재비축·SP 지출) */
  owner?: Side; publicLines?: string[];
  /** 앞 굴림의 결과에 따라 생긴 굴림 (예: ALT 실패 뒤 LST 복귀 3.2c C, 들어간 헥스의 노획 9.14) — 직접 굴리기의 굴리기 전 창에는 보이지 않음 (결과가 새어 나가지 않게) */
  followUp?: boolean;
}
export function notify(s: GameState, title: string, lines: string[], tone: Notice['tone'] = 'info', steps?: NoticeStep[], followUp = false): void {
  const MAX = 14;
  const shown = lines.length > MAX ? [...lines.slice(0, MAX), `… 외 ${lines.length - MAX}건 (기록 참고)`] : lines;
  (s.notices ??= []).push({ title, lines: shown, tone, ...(steps?.length ? { steps } : {}), ...(followUp ? { followUp } : {}) });
}

export function newId(s: GameState, prefix: string): string {
  s.nextId += 1;
  return `${prefix}${s.nextId}`;
}

/** 아군 HQ 중 거리 n 이내 */
export function hqsWithin(s: GameState, hex: HexId, side: Side, n: number): Unit[] {
  return s.units.filter((u) => u.side === side && u.kind === 'hq' && onMap(u) && hexDistance(u.hex!, hex) <= n);
}
