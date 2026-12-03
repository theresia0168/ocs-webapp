// Case Blue + GBII 전용 상태. 엔진의 GameState에는 타이틀 전용 칸 하나(s.cb)만 얹고, 엔진은 그 안을 모른다.
// 시나리오 쪽 전용 값(지도 세트·보급 배수 등)도 여기서 읽는 꼴을 정한다.

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { Side } from '../../engine/units';
import { d6 } from '../../engine/rng';

export type CbMapSet = 'GBII' | 'EatG' | 'CB';

/** 시나리오가 쓰는 지도 범위 (규칙서 'Map Area'). zones = 인쇄 지도 구역('GB C' 등), boards = VASSAL 보드 */
export interface CbArea { zones?: string[]; boards?: string[]; /** 구역에 더 넣을 헥스 (지도 이음매에서 옆 지도의 번호를 받은 가장자리 헥스 등) */ hexes?: HexId[] }

/** 시나리오의 Case Blue 전용 값 (src/scenarios/cbgb2.ts의 CbScenario가 채운다) */
export interface CbScenarioInfo {
  mapSets?: CbMapSet[];
  supplyFactor?: { mult: number; round: 'up' | 'down' };
  spPerTurn?: Partial<Record<Side, number>>;
  railCap?: Partial<Record<Side, number>>;
  noRepl?: boolean;
  /** 시나리오가 정한 보급표 칸 (예: 6.1 '1 이하 칸으로 굴림'). 있으면 지도 세트 없이도 보급표를 굴린다 */
  supplyStatus?: number;
  /** 보충표 주사위 수정 (예: 6.1 양쪽 −2) */
  replMod?: Partial<Record<Side, number>>;
  /** 보충표를 지도 세트 배정 없이 그대로 받는다 (작은 시나리오) */
  replDirect?: boolean;
  /** 보충표의 트럭 소모 결과를 무시하는 진영 (예: 6.1 추축) */
  noTruckAttrition?: Side[];
  /**
   * 헥스 점유로 가리는 승리 (예: 6.1). 독일: 게임 끝에 보급선 있는 공격 가능 유닛이 axisAll을 모두 차지.
   * 소련: axisAll 가운데 하나라도 소련 공격 가능 유닛이 차지(보급 무관)하고 city의 모든 헥스를 가짐. 그 밖은 무승부
   */
  hexVictory?: { axisAll: HexId[]; city: { name: string; hexes: HexId[] } };
  /** 도시 보유로 가리는 승리 (예: 7.9): 독일이 게임 끝에 이 도시들을 모두 가지면 독일 승리, 아니면 소련 승리 */
  cityVictory?: { axisAll: Array<{ name: string; hexes: HexId[] }> };
  /**
   * 합본 시나리오의 구역별 독립 승리 조건 (예: 7.10–7.15). 승리 창에 지금 상태로 보여 주기만 한다 — 합본의 승패는 5.0 전략 승리.
   *   holdAll   = 장소를 모두 가진 쪽이 승리, 아무도 다 못 가지면 무승부
   *   sovietAll = 소련이 모두 가지면 소련 승리, 아니면 독일 승리
   *   info      = 누가 가졌는지만 보임 (나머지 조건은 note대로 직접 확인)
   */
  areaVictory?: Array<{ area: string; rule: 'holdAll' | 'sovietAll' | 'info'; places: Array<{ name: string; hexes: HexId[] }>; note?: string }>;
  /**
   * 게임 끝에 차지한 곳으로 세는 승리 점수 (예: 6.2). 헥스마다: 그 진영의 보급선 있는 유닛이 차지하면 vp, 차지했지만 보급선이 없으면 noTrace(없으면 0).
   * 자동으로 못 세는 항목은 manual에 적어 승리 창에 함께 보인다 — 그래서 합계는 '부분 합계'이고 승패는 내지 않는다
   */
  placeVp?: { sides: Record<Side, Array<{ name: string; hexes: HexId[]; vp: number; noTrace?: number; /** 차지하지 못했어도 보급선 있는 그 진영 유닛과 그 ZOC로 둘러싸면 받는 점수 */ surround?: number }>>; manual: string[]; /** 시나리오 동안 한 번이라도 점령하면 헥스마다 점수 (끝까지 지킬 필요 없음) */ taken?: { side: Side; name: string; hexes: HexId[]; vp: number }; /** 공격하다 잃은 그 진영 RE마다의 점수 (per RE마다 vp) */ attackLoss?: { side: Side; per: number; vp: number }; /** 자동 승리: 그 진영이 이 도시의 헥스를 모두 차지하거나, 도시에서 나가는 철도를 보급선 있는 유닛으로 모두 막으면 */ autoWin?: { side: Side; name: string; hexes: HexId[] } };
  /** 평소 보급원에 더하는 헥스 (시나리오 책의 'Supply Sources: Normal plus …') */
  extraSources?: Partial<Record<Side, HexId[]>>;
  /** 이 시나리오에는 주공(Schwerpunkt)이 없다 — 보급 상태 +2·철도 보너스 없음 (예: 7.9) */
  noMainEffort?: boolean;
  area?: CbArea;
}
/** 열차포 (RR Arty·RR Mortar Arty — MA 0, 철도로만 다닌다): 철도 헥스에만 놓을 수 있다. 철도 공병(RR Bn)·NKVD 철도 경비 연대는 아니다 */
/** 이 판에서 Case Blue의 선택 규칙(6.x)을 켰는가 — 게임 시작 때 고른다 (모두 기본 꺼짐이라 기록이 없으면 꺼짐) */
export const cbOptionOn = (s: { optionals?: string[] }, id: string): boolean => !!s.optionals?.includes(id);
const geMemo = new WeakMap<HexId[], Set<HexId>>();
/** 1.12b 이 헥스가 (고정된) 독일 궤간 철도인가 — 궤간을 따지지 않는 판은 false. 기능 모듈들이 함께 쓴다 (계산은 gauge.ts) */
export function cbGermanGaugeHex(s: GameState, hex: HexId): boolean {
  const list = cbPeek(s)?.gaugeGe;
  if (!list) return false;
  let set = geMemo.get(list);
  if (!set) { set = new Set(list); geMemo.set(list, set); }
  return set.has(hex);
}
export const cbRailBound = (u: { name: string }): boolean => /\bRR (Mortar )?Arty\b/.test(u.name);
/** 철도가 지나는 헥스인가 (철도 헥스변이 하나라도 닿아 있음) */
export const cbRailHex = (map: { neighbors(h: HexId): HexId[]; side(a: HexId, b: HexId): { railroad?: unknown } | null | undefined }, hex: HexId): boolean => map.neighbors(hex).some((n) => !!map.side(hex, n)?.railroad);

export const cbScenario = (s: GameState): CbScenarioInfo | undefined => s.scenario as CbScenarioInfo | undefined;

/** 타이틀 전용 상태 (GameState에 얹는다: s.cb) */
export interface CbMarkers {
  soup: Record<Side, number>; sausages: number; placed: Array<{ kind: 'soup' | 'sausage'; side: Side; hex: HexId; turn: number; pt: number; /** 1.11a 굴림을 했음 */ rolled?: boolean }>;
  /** 1.13a 싼 소련 보병: 보충표에서 Pax를 받은 턴, 이미 쓴 턴 */
  cheap?: { paxTurn: number; usedTurn: number };
  /** 1.13 보충표의 포병·카츄샤 여단 재건: 받은 턴과 남은 수 (그 증원 페이즈에만 쓸 수 있다) */
  artyRepl?: { turn: number; left: number };
  /** 1.13 보충표의 독일 트럭 소모: 아직 골라 없애지 않은 정규 트럭 포인트 (다 없앨 때까지 남는다) */
  truckLoss?: number;
  /** 1.12g 이번 턴에 철도로 움직여 RR 면이 된 열차포 (정리 페이즈에 되돌린다) — railGuns.ts */
  railGunsMoved?: string[];
  /** 1.12h 도라가 전투 모드 독일 RR 대대와 같은 헥스에 있기 시작한 턴 */
  dora?: { hex: string; since: number };
  /** 1.5a 플레이어가 정한 주공 (전체 캠페인만): set = 지금의 주공, next = 그 달(ym)부터 바뀔 주공. 없으면 도착표의 역사적 주공 */
  mainEffort?: Partial<Record<Side, { set?: CbMapSet; next?: { set: CbMapSet; ym: number } }>>;
  /** 20.0 분견 연대 카운터 장수의 한도 (카운터 이름 → 풀의 수 + 시작 때 지도의 수) — breakdowns.ts */
  breakdownMax?: Record<string, number>;
  /** 1.14 비상 증원 풀: 진영별 유닛의 본 (방출하면 판에 올린다), 보충표로 이번 증원 페이즈에 방출할 수 있는 수 */
  emergency?: { tpl: Record<Side, import('../../engine/units').Unit[]>; credit?: { side: Side; turn: number; n: number }; /** 도착표가 그 턴에 풀에 더하는 유닛 */ later?: Array<{ turn: number; side: Side; unit: import('../../engine/units').Unit }> };
  /** 1.8c 제한 진입점에 이번 턴에 들어온 증원 유닛의 RE (장소 이름별) */
  entryUsed?: { turn: number; re: Record<string, number> };
  /** 1.13b 소련 보충표 두 번째 굴림을 한 턴 */
  repl2Turn?: number;
  /** 2.6b: 이번 턴에 이미 경고한 자리 (헝가리·루마니아 유닛이 함께 있는 헥스·기지) */
  rivalsWarned?: { turn: number; where: string[] };
  /** 시나리오 파일의 'Replacement Pax' 카운터 가운데 나중에 올 것: 턴 → 진영별 수 (그 턴의 증원 페이즈에 보충 풀로) */
  paxArrivals?: Record<number, Partial<Record<import('../../engine/units').Side, number>>>;
  /** 1.13 보충표의 트럭 증원에 쓸 본 (진영별 트럭 카운터 — 증원 박스에 놓인 채로) */
  truckTpl?: Partial<Record<import('../../engine/units').Side, import('../../engine/units').Unit>>;
  /** 2.3a 수레 징발로 생기는 수레 포인트의 본 (추축 수레 카운터) */
  wagonTpl?: import('../../engine/units').Unit;
  /** 2.6f 노획 열차: 카운터의 본, 이미 생긴 열차 이름, 1942년 2월 1일 제거를 마쳤는가 */
  trains?: { tpl: Record<string, import('../../engine/units').Unit>; made: string[]; done?: boolean };
  /** 2.6h 도착해서 빼 둔 KG Scherer의 유닛 id (놓은 뒤에도 남는다 — 한 번만) */
  scherer?: string;
  /** 2.6g RONA: 대대의 본, 이미 편성한 이름, 추축이 브랸스크를 차지한 달·마지막으로 편성한 달 (연×12+월) */
  rona?: { tpl: Record<string, import('../../engine/units').Unit>; formed: string[]; capturedYm?: number; lastYm?: number };
  /** 3.2 해상 강습: 쓴 횟수(게임에 4번), 마지막으로 쓴 턴과 그 턴에 내린 RE, 실어 둔 짐(그 턴의 유닛 id·항구별 보급 토큰) */
  seaborne?: { used: number; turn?: number; re: number; loadTurn?: number; loaded: string[]; tokens: Record<HexId, number> };
  /** 2.4 추축이 요새로 선언한 도시 헥스 */
  fortresses?: HexId[];
  /** 2.4 요새 선언 때 독일 HQ에 주는 Kor 대대: 본(이름 → 유닛), 이미 받은 HQ의 id, 보급선이 끊긴 HQ·이어진 HQ에 준 수 */
  kor?: { tpl: Record<string, import('../../engine/units').Unit>; hq: string[]; cut: number; linked: number };
  /** 4.4 파르티잔: 달마다의 공격 수 표('연-월' → 수), 지금 달(연×12+월)에 남은 수, 이번 달에 차단한 철도 헥스, 대대의 본 */
  partisans?: { table: Record<string, number>; month: number; left: number; rail: HexId[]; template?: import('../../engine/units').Unit };
  /** 이번 턴에 쓴 해상 수송량(T): 진영·바다별 수송량과 남쪽 끝 박스의 바다별 항구 용량 (1.12a, 3.3) */
  sea?: { turn: number; used: Record<string, number> };
  /** 3.5b 이미 처리한 근위 군단 교환 (GUARDS_CORPS의 번호) */
  corpsExchanged?: number[];
  /** 3.5a 근위 교환을 기다리는 근위 유닛 id (온 차례대로) */
  guardsPool?: string[];
  /** 3.4e 근위 항공기 전환의 본: 카운터 이름 → 항공기 */
  guardsAir?: Record<string, import('../../engine/units').Aircraft>;
  /** 3.5j 스키 부대의 본 (대대·여단) — 규칙 모듈이 복사해 놓는다 */
  ski?: { bn?: import('../../engine/units').Unit; bde?: import('../../engine/units').Unit };
  /** 3.3 남쪽 끝 박스: 유닛 id → 박스를 드나든 턴 (한 턴에 들어가거나 나오거나 하나만) */
  southBox?: Record<string, number>;
  /** 3.5f 노동자 경보 부대: 복사해 놓을 유닛의 본, 이번 턴에 놓은 헥스, 끝났는가(1942년 1월 1일 제거 뒤) */
  workers?: { template?: import('../../engine/units').Unit; turn?: number; hexes?: HexId[]; done?: boolean; /** 3.5g: 스탈린그라드에 놓은 수 (캠페인에 한 번, 6개까지) */ stalingrad?: number };
  /** 3.5k·1.13b: 독일이 돈 강 북쪽(EatG C7.26–C46.07)으로 건넜다고 플레이어가 표시함 (한 번 켜지면 끝까지) */
  donCrossed?: boolean;
  /** 2.3 1941–42년 겨울 사건의 진행 (winter41.ts) */
  winter41?: { panje: string[]; mudSeen: boolean; trucks: boolean; frost: boolean; engines: boolean; frostHits?: Array<{ id: string; hex: HexId; turn: number }> };
  /** 점유 추적 (control.ts): 헥스 → 가진 쪽 */
  control?: Record<HexId, Side>;
  /** 4.7 모스크바 함락 효과가 켜져 있다고 알린 상태 */
  /** 자유 배치 박스 유닛의 놓는 조건: 유닛 id → 모듈의 Set Up 라벨에서 읽은 것 (freeSetup.ts). 시나리오를 만들 때 넣는다 */
  freeSetup?: Record<string, import('./freeSetup').FreeRule>;
  /** 6.2 Kharkov 1942의 24 전차 군단: 유닛의 본과 들어온 방법 (tk24.ts) */
  tk24?: import('./tk24').Tk24;
  /** 시나리오 승리 점수: 한 번이라도 점령한 헥스 (placeVp.taken) */
  takenVp?: HexId[];
  /** 1.12b 독일 철도 종점: 헥스와, 그 헥스에서 넘어가지 못하는(소련 궤간 쪽) 이웃 — gauge.ts */
  railheads?: Array<{ hex: HexId; soviet: HexId[] }>;
  /** 선택 6.2c를 적용했는지 (crete.ts) */
  crete?: boolean;
  /** 도착표의 Eq 보충 가운데 처리한 날짜(yyyymmdd), 선택 6.2e의 Eq 6을 줬는지 (eqArrivals.ts) */
  eqDone?: number[];
  tankHold?: boolean;
  /** 선택 6.3d: 뺀 소련 항공기의 이름, 공중전 등급을 올렸는지 (instructors.ts) */
  instructors?: { removed?: string[]; boosted?: boolean };
  /** 1.12b 고정된 독일 궤간 철도 헥스 (fixGauge가 한 번 계산해 넣는다 — 그 뒤로는 철도 공병의 전환으로만 바뀐다) */
  gaugeGe?: HexId[];
  /** 13.3g D 이번 이동 페이즈에 철도 공병이 전환한 헥스 수 (유닛 id → 수; 턴·플레이어가 바뀌면 비운다) */
  gaugeDone?: { key: string; n: Record<string, number>; hexes?: HexId[] };
  /** 시나리오 승리 점수: 공격하다 잃은 RE (placeVp.attackLoss) — open = 지금 공격 중인 유닛의 공격 전 RE, re = 지금까지 잃은 합 */
  attackLoss?: { open?: Array<{ id: string; re: number }>; re: number };
  moscowFallen?: boolean;
  /** 4.7b: 모스크바가 한 번이라도 함락됐으면 파르티잔 공격은 끝 (소련이 되찾아도 계속) */
  partisanBan?: boolean;
  /** 4.5 스탈린과 정부: 있는 헥스, 포획됨, 피난 횟수 (stalin.ts) */
  stalin?: { hex: HexId; captured?: boolean; evacuations?: number; /** 지도 밖으로 피난함 (hex는 떠난 자리) */ offMap?: boolean };
  /** 2.5 독일의 전략 선택, 5.0 연말 전략 승리 점수 기록 (strategic.ts) */
  strategic?: { choice?: 'stalingrad' | 'oil' | 'moscow'; record?: Partial<Record<1941 | 1942, { axis: number; allied: number }>> };
  /** 4.2 스탈린의 후퇴 금지가 풀렸음 (noRetreat.ts) */
  noRetreatLifted?: boolean;
  /** 3.5c 흩어져서 DG인 전차 군단 편제 (tankCorps.ts) */
  tankDg?: string[];
  /** 3.5c 규칙이 DG로 만든 유닛 id (다시 모이면 이 유닛들의 DG만 푼다 — 그 전부터 DG였던 유닛은 건드리지 않는다) */
  tankDgUnits?: string[];
  /** 4.1 시작 날짜: 적용하는 턴, 133% MA를 받는 유닛(지도 C에서 시작한 독일 유닛), 끝났는가 */
  startDates?: { turn: number; fast: string[]; done?: boolean };
  /** 3.1 대규모 공세: 선언한 턴들, 남은 추축 경보 대대 굴림(2.6e) */
  massive?: { turns: number[]; alertRolls: number; /** 남은 횟수 (시나리오 파일의 마커 수) */ left: number; /** 시나리오가 대규모 공세 도중에 시작 (11월 19일 시나리오) */ atStart?: boolean;
    /** 2.6e: 이번 턴 경보 대대 굴림의 결과 — 더 놓을 수 있는 수, 이미 쓴 '곳'(헥스|종류), 새로 놓은 헥스, Alarm KG HQ를 놓을 수 있는가 */
    alert?: { turn: number; left: number; anchors: string[]; placed: HexId[]; kg: boolean } };
  /** 2.6e 경보 대대·Alarm KG HQ를 복사해 놓을 본 */
  alertTpl?: { bn: import('../../engine/units').Unit; kg: import('../../engine/units').Unit } }
type CbState = GameState & { cb?: CbMarkers };
/** 읽고 쓰기 (없으면 만든다) */
export const cbMarkers = (s: GameState): CbMarkers => ((s as CbState).cb ??= { soup: { axis: 0, allied: 0 }, sausages: 0, placed: [] });
/** 읽기만 (없으면 undefined — 상태를 바꾸지 않는다) */
export const cbPeek = (s: GameState): CbMarkers | undefined => (s as CbState).cb;

/** 0..n-1 가운데 고르게 하나 (주사위 여러 개를 6진수로 이어 붙이고, 범위를 넘으면 다시) */
export function pickIndex(s: GameState, n: number): number {
  let digits = 1, span = 6;
  while (span < n) { span *= 6; digits++; }
  for (;;) {
    let v = 0;
    for (let i = 0; i < digits; i++) v = v * 6 + d6(s.rng) - 1;
    if (v < span - (span % n)) return v % n;
  }
}

/** 지도 마커(GameState.mapMarkers) 가운데 이 이름표(label)들의 것만 갈아 끼운다 — 기능마다 자기 마커만 다룬다 */
export function setCbMapMarkers(s: GameState, labels: string | string[], list: NonNullable<GameState['mapMarkers']>): void {
  const mine = new Set(typeof labels === 'string' ? [labels] : labels);
  s.mapMarkers = [...(s.mapMarkers ?? []).filter((m) => !mine.has(m.label)), ...list];
}

/**
 * 보충은 지도 위 카운터다 (13.5). Pax 하나를 쓰는 타이틀 규칙(싼 보병 1.13a, 스키 여단 3.5j)은
 * 그 헥스에 놓인 Pax 보충 카운터(이동 모드)를 먼저 쓰고, 없으면 아직 놓지 않은 보충에서 낸다.
 */
const paxCounterAt = (s: GameState, side: Side, hex: HexId) => s.units.find((u) => u.kind === 'repl' && u.type !== 'eq' && u.side === side && u.hex === hex && !u.dead && u.orientation === 'move' && (u.mode === null || u.mode === 'dg'));
/** 이 헥스에서 쓸 수 있는 Pax가 있는가 */
export const cbPaxAvailable = (s: GameState, side: Side, hex: HexId): boolean => !!paxCounterAt(s, side, hex) || s.repls[side].pax > 0;
/** Pax 하나를 쓴다. 반환 = 어디서 냈는지 (기록용), 없으면 null */
export function cbTakePax(s: GameState, side: Side, hex: HexId): string | null {
  const c = paxCounterAt(s, side, hex);
  if (c) { s.units = s.units.filter((u) => u !== c); return '이 헥스의 Pax 보충 카운터'; }
  if (s.repls[side].pax > 0) { s.repls[side].pax -= 1; return '아직 놓지 않은 Pax'; }
  return null;
}
