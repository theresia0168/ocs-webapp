// 유닛 모델 (OCS 4.3 3.0, 4.6, 5.0, 13.x).
// 실제 카운터 수치는 아직 없다(VASSAL 카운터 이미지에서 읽어야 함). 형식만 정한다.

import type { HexId } from './hexgrid';
import type { Mobility } from './mapdata';

export type Side = 'axis' | 'allied';
export const otherSide = (s: Side): Side => (s === 'axis' ? 'allied' : 'axis');

/** 카운터 한 면 (3.1a 이동 유형은 면마다 다를 수 있다) */
export interface UnitFace {
  strength: number;
  /** 괄호 안 전투력이면 false (3.2b, 4.4) */
  attackCapable: boolean;
  ma: number;
  mobility: Mobility;
  /** 포병 포격력 (13.4) */
  barrage?: number;
  /** 사령부 보급 범위 MP와 그 이동 유형 (12.3b) */
  throwRange?: number;
  throwMobility?: Mobility;
}

/**
 * 유닛 종류
 * - combat: 일반 전투 유닛
 * - hq: HQ (13.1) — 전투 유닛
 * - artillery: 포병 (13.4) — 전투 유닛
 * - repl: 보충 유닛 Pax/Eq (13.5) — 전투 유닛, 1/4 RE
 * - transport: 수송 유닛 (13.2) — 비전투
 * - extender: 확장기지 (12.7) — 비전투
 */
export type UnitKind = 'combat' | 'hq' | 'artillery' | 'repl' | 'transport' | 'extender';
export type CombatClass = 'armor' | 'mech' | 'other';
export type AtLevel = 'heavy' | 'light' | 'none';

export interface UnitDef {
  id: string;
  side: Side;
  name: string;
  /** 병과 기호 (inf, arm, mech, art, hq, para, eng, cd, trk ...) — 표시·특수능력 판단 */
  type: string;
  kind: UnitKind;
  nationality?: string;
  /** 다중 유닛 편제 이름 (3.1c) */
  formation?: string;
  /** 사단 HQ면 자기 사단 + 같은 국적 독립 유닛에만 보급 (13.1d) */
  divisionalHq?: boolean;
  combatClass: CombatClass;
  at: AtLevel;
  ar: number;
  /** RE 크기 (4.6). 다단계 유닛은 스텝 수 = RE */
  re: number;
  /** 스텝 수 (다단계 유닛이 아니면 1) */
  steps: number;
  faces: { combat?: UnitFace; move: UnitFace };
  /** 포병 사거리 (10.1a) */
  range?: number;
  /** 재건 불가 (노란 점, 13.5c) */
  noRebuild?: boolean;
  engineer?: boolean;
  /** 부교 유닛 (예: Case Blue 3.5h): 전투 모드·DG면 자기 헥스의 모든 하천 헥스변 이동 비용을 없앤다 (볼가급 포함). 전투의 하천 효과는 그대로 */
  pontoon?: boolean;
  railRepair?: boolean;
  para?: boolean;
  /** 해안포 (18.3g) */
  coastal?: boolean;
  /** 증원으로 도착할 때 아군 사령부와 함께 놓음 (Sicily II 도착표: 노새) */
  arriveWithHq?: boolean;
  /** Sicily II 2.6b 충성도 검사 결과 (없음 = 아직 안 함) */
  loyalty?: 'passed';
  /** 보충 유닛 종류 */
  repl?: 'pax' | 'eq';
  /** 수송 유닛 크기 (13.2) */
  points?: number;
  /** 보충 카운터가 속한 보충 그룹 (GameRules.replGroupOf — 예: Sicily II 1.7a 진영) */
  replGroup?: string;
  /** 편제 소속 트럭 (13.2g) */
  organic?: boolean;
  /** 분견대 (20.0) */
  breakdown?: boolean;
  /** 카운터 이미지 [앞(전투 모드), 뒤(이동 모드)] — assets/counters/<게임>/ 기준 파일명 */
  images?: [string, string | null];
}

export type Orientation = 'combat' | 'move';
/** 마커로 표시하는 모드 (5.2). null이면 방향에 따라 Combat 또는 이동 모드 */
export type ModeMarker = 'reserve' | 'strat' | 'dg' | 'exploit' | null;
export type Internal = 'ok' | 'low' | 'exhausted';

/** 죽은 유닛 더미에 들어간 때: 턴 · 그때 페이즈 플레이어 (턴 준비면 null) · 페이즈 이름 */
export interface DeadAt { turn: number; side: Side | null; phase: string }

export interface Unit extends UnitDef {
  hex: HexId | null;
  /** 죽은 유닛 더미 (Dead Pile) */
  dead: boolean;
  /** 죽은 유닛 더미에 들어간 때 (화면의 '제거' 탭 — 엔진 판정에는 안 씀) */
  deadAt?: DeadAt;
  /** 증원 대기 (도착 예정 턴) */
  arrivesTurn?: number;
  orientation: Orientation;
  mode: ModeMarker;
  /** 돌파 마커의 최소 AR (5.9b) */
  exploitAr?: number;
  stepsLost: number;
  internal: Internal;
  outOfSupply: boolean;
  /** 지난 보급 페이즈에 일반 보급이 끊겨 지도의 보급 포인트로 먹고 버팀 (12.6c) — 12.8e 첫 턴 면제가 없음 */
  ateOffMap?: boolean;
  /** 21.10b: 이번에 보급이 끊긴 뒤 이미 Forage를 씀 (다시 일반 보급이 닿으면 풀림) */
  foraged?: boolean;
  /** 공수 강하로 내린 턴 (12.6h: 그 턴에는 일반 보급 추적이 필요 없음) */
  droppedTurn?: number;
  /** 이번 페이즈 MP 사용, 이동 완료 여부 (6.1g) */
  mpSpent: number;
  moved: boolean;
  /** 트럭 MP로 적 ZOC에 들어와 멈춤 (4.5a A): 더 이동할 수 없고 그 헥스에서 오버런만 할 수 있음. 페이즈가 끝나거나 다른 유닛이 움직이면 이동 끝 */
  zocHalt?: boolean;
  /** 이번 페이즈 시작 때 있던 헥스 (8.1: 함께 시작한 스택만 오버런) */
  phaseStartHex: HexId | null;
  released: boolean;
  /** 연료: 'phase' = 단일 유닛 방식 이번 페이즈만, 'cleanup' = HQ·편제 방식 다음 정리까지 (12.5c) */
  fuel: 'none' | 'phase' | 'cleanup';
  /** 수송·상륙(ALT)·해안 강습에서 셀 RE의 상한 — 타이틀이 정함 (예: Sicily II 3.2c B 연합 보병 사단은 3 RE) */
  transportRE?: number;
  /** ALT 상륙 직후 상륙 후 이동의 시작 MP (18.5h). mpSpent가 이 값 그대로이고 moved가 아니면 아직 해안에서 움직이기 전 → 전투·이동 모드를 고를 수 있음 (18.5c, 5.4) */
  landedMp?: number;
  /** 4.7d: 이번 페이즈에 쓴 수송 수단 (철도·해상·페리·항공). 페이즈가 바뀌면 지움 */
  transportUsed?: 'rail' | 'sea' | 'ferry' | 'air';
  /** 사령부 연료 마커 (12.5c B) */
  hqFuelMarker?: boolean;
  /** 이번 전투 단계에 공격했는지 (9.1c) */
  attacked: boolean;
  /** 이번 페이즈 포격했는지 (10.0e B) */
  fired: boolean;
  /** 이번 페이즈 시설 공사 (13.8d) / 진지 작업 */
  constructed: boolean;
  /** 지금 함께 움직이는 스택 id (6.1f) */
  stackId?: string;
  /** 상륙정에 실려 있으면 그 함선 id */
  onShip?: string;
  /** 적의 행동이 아닌 이유로 없어짐 (소유자 제거·소모 등) — 13.5e: 이런 트럭은 재건 불가 */
  selfLost?: boolean;
  /** 게임 규칙이 건 이동력 조정 (예: Case Blue 4.1 시작 날짜). mult = 인쇄 MA에 곱함 (가장 가까운 정수로), noReserveMove = 이동 페이즈의 예비 모드 ¼ 이동 불가 */
  maRule?: { mult?: number; noReserveMove?: boolean };
}

export function makeUnit(def: Partial<UnitDef> & Pick<UnitDef, 'id' | 'side' | 'name' | 'faces'>, hex: HexId | null, orientation: Orientation = 'combat', mode: ModeMarker = null): Unit {
  const full: UnitDef = {
    type: 'inf', kind: 'combat', combatClass: 'other', at: 'none', ar: 2, re: 1, steps: 1, ...def,
  };
  // HQ 숨은 수치 (13.1c), 포병 숨은 수치 (13.4b)
  if (full.kind === 'hq') {
    full.ar = 0;
    if (full.faces.combat) full.faces.combat = { ...full.faces.combat, strength: 5, attackCapable: false };
    full.faces.move = { ...full.faces.move, strength: 1, attackCapable: false };
    full.re = 1;
  }
  if (full.kind === 'artillery') {
    if (full.faces.combat) full.faces.combat = { ...full.faces.combat, strength: 1, attackCapable: false };
    full.faces.move = { ...full.faces.move, strength: 1, attackCapable: false };
  }
  if (full.kind === 'repl') full.re = 0.25;
  const hasCombat = !!full.faces.combat && full.kind !== 'transport' && full.kind !== 'repl' && full.kind !== 'extender';
  return {
    ...full,
    hex, dead: false,
    orientation: hasCombat ? orientation : 'move',
    mode: full.kind === 'transport' || full.kind === 'extender' ? null : mode,
    stepsLost: 0, internal: 'ok', outOfSupply: false,
    mpSpent: 0, moved: false, phaseStartHex: hex, released: false,
    fuel: 'none', attacked: false, fired: false, constructed: false,
  };
}

/** 전투 유닛 (3.2). HQ·포병·보충 포함, 수송·확장기지 제외 */
export function isCombatUnit(u: UnitDef): boolean {
  return u.kind === 'combat' || u.kind === 'hq' || u.kind === 'artillery' || u.kind === 'repl';
}

/** 지도 위 헥스에 있는가. 오프맵 박스('box:이름')·데드 파일·도착 대기는 제외 */
export function onMap(u: Unit): boolean {
  return !!u.hex && !u.hex.startsWith('box:') && !u.dead && u.arrivesTurn === undefined;
}

/** 오프맵 박스에 있는가 (Tunisia, Floating Forces, The Toe 등) */
export function inBox(u: Unit): boolean {
  return !!u.hex && u.hex.startsWith('box:') && !u.dead && u.arrivesTurn === undefined;
}

export function face(u: Unit): UnitFace {
  return (u.orientation === 'combat' && u.faces.combat) || u.faces.move;
}

export function modeName(u: Unit): 'combat' | 'move' | 'reserve' | 'strat' | 'dg' | 'exploit' {
  return u.mode ?? u.orientation;
}

export function stepsLeft(u: Unit): number {
  return u.steps - u.stepsLost;
}

/** 현재 RE (4.6, 9.11d) */
export function currentRE(u: Unit): number {
  if (!isCombatUnit(u)) return 0;
  if (u.steps > 1) return Math.max(0, u.re - u.stepsLost);
  return u.re;
}

/** 수송 환산 (4.7b): 이동 모드 MA 1–6 Leg면 절반 */
/** 수송·상륙·해안 강습에서 세는 RE: 지금 RE, 타이틀이 상한을 정했으면 그 안에서 (Unit.transportRE) */
export function cargoRE(u: Unit): number {
  return Math.min(currentRE(u), u.transportRE ?? Infinity);
}

export function transportEquivalent(u: Unit): number {
  if (u.kind === 'transport') return Math.min(u.points ?? 1, u.transportRE ?? Infinity); // 타이틀 상한 (예: Sicily II 에라타 3.2c B — 미 2기갑 편제 트럭은 1 RE)
  const mv = u.faces.move;
  const re = cargoRE(u);
  return mv.mobility === 'leg' && mv.ma >= 1 && mv.ma <= 6 ? re / 2 : re;
}

/** 현재 AR (9.6a) */
export function effectiveAR(u: Unit): number {
  if (u.mode === 'strat') return 0;
  if (u.mode === 'dg') return u.ar - 1;
  return u.ar;
}

/** ZOC 보유 (4.4b, 4.5, 5.5e, 5.9c) */
export function hasZoc(u: Unit): boolean {
  if (!isCombatUnit(u) || !onMap(u) || u.outOfSupply) return false;
  if (!face(u).attackCapable) return false;
  if (u.orientation !== 'combat') return false;
  return u.mode === null || u.mode === 'exploit';
}

/** 공격 가능 (4.4, 9.1e) */
export function canAttack(u: Unit): boolean {
  if (!isCombatUnit(u) || !onMap(u)) return false;
  if (!face(u).attackCapable) return false;
  if (u.mode === 'strat' || u.mode === 'reserve') return false;
  if (u.kind === 'hq' || u.kind === 'artillery') return false;
  return true;
}

/** 공병 능력 (13.8a) */
export function engineerCapable(u: Unit): boolean {
  if (!(u.kind === 'hq' || u.engineer)) return false;
  return u.orientation === 'combat' && (u.mode === null || u.mode === 'dg');
}

export type MovePhase = 'movement' | 'reaction' | 'exploitation';

/**
 * 이 페이즈에서 쓸 수 있는 MA. 움직일 수 없으면 0.
 * - 이동 페이즈: Reserve 1/4 (5.7), Strat x2 (5.8), DG 1/2 (5.10b)
 * - 반응 페이즈: 해제된 Reserve만, MA 1/2 (2.3, 7.0a)
 * - 돌파 페이즈: 해제된 Reserve 전체 MA, 돌파 모드 1/2 (2.3, 5.9, 11.0b)
 * 감소한 MA는 반올림하지 않는다 (6.1h).
 */
/** DUKW 수송 유닛 (18.4e) */
export const isDukw = (u: Pick<Unit, 'type' | 'name'>): boolean => u.type === 'dukw' || /DUKW/.test(u.name);

export function effectiveMA(u: Unit, phase: MovePhase): number {
  const printed = face(u).ma;
  if (printed <= 0) return 0;
  const base = u.maRule?.mult ? Math.round(printed * u.maRule.mult) : printed;
  // 18.4e: DUKW는 수송 포인트로 움직일 때 MA 3배 (카운터의 8은 상륙정 이동력)
  // 13.2c 수송은 이동 페이즈. 5.7f 예외: 예비 모드(또는 거기서 해제된) 편제 트럭은 다른 예비 유닛처럼 — 이동 페이즈 1/4, 반응 1/2, 돌파 전부
  if (u.kind === 'transport' && !(u.organic && (u.mode === 'reserve' || u.released))) return phase === 'movement' ? (isDukw(u) ? base * 3 : base) : 0;
  switch (phase) {
    case 'movement':
      if (u.mode === 'reserve') return u.maRule?.noReserveMove ? 0 : base / 4;
      if (u.mode === 'strat') return base * 2;
      if (u.mode === 'dg') return base / 2;
      if (u.mode === 'exploit') return 0;
      return base;
    case 'reaction':
      return u.released ? base / 2 : 0;
    case 'exploitation':
      if (u.released) return base;
      if (u.mode === 'exploit') return base / 2;
      return 0;
  }
}

/** 지원 단위: 토큰 수 (1 SP = 4T) */
export const T_PER_SP = 4;
export function fmtTokens(t: number): string {
  const sp = Math.floor(t / 4), tk = t % 4;
  if (sp && tk) return `${sp}SP ${tk}T`;
  if (sp) return `${sp}SP`;
  return `${tk}T`;
}

// ---------------- 비지상 객체 ----------------

/** 보급 저장소 (12.1b). onUnitId가 있으면 그 수송 유닛에 실린 것 */
export interface Dump {
  id: string;
  side: Side;
  hex: HexId | null;
  tokens: number;
  onUnitId?: string;
  /** 이번 페이즈에 내렸는지 (12.2a 도약 금지) */
  unloadedThisPhase?: boolean;
  movedBy?: 'transport' | 'rail' | 'sea' | 'air';
  /** 무제한 보급 (오프맵 박스의 개념상 보급 저장소, Sicily II 1.4) */
  unlimited?: boolean;
}

export type AirType = 'F' | 'T' | 'S' | 'Tpt' | 'T/Tpt' | 'F/T';
export interface AirFace { airCombat: number; airCombatParen: boolean; barrage: number; torpedo?: boolean; capacityT?: number }
export interface Aircraft {
  id: string;
  /** 이번 임무에서 항속의 1/2보다 멀리 날아감 (선택 규칙 21.4 Long Range Air) — 임무를 선언할 때·요격에 나설 때 정함 */
  longRange?: boolean;
  /** 시작 전 배치 대기: GameState.setupGroups 키 */
  setup?: string;
  side: Side;
  name: string;
  nationality?: string;
  airType: AirType;
  range: number;
  full: AirFace;
  reduced: AirFace;
  stepsLost: 0 | 1 | 2;
  active: boolean;
  /** 기지 헥스 (오프맵 기지는 'off:<이름>') */
  base: HexId | null;
  /** 이번 페이즈 임무를 마쳤는지 */
  flown: boolean;
  arrivesTurn?: number;
  dead: boolean;
  /** 죽은 유닛 더미에 들어간 때 (화면의 '제거' 탭 — 엔진 판정에는 안 씀) */
  deadAt?: DeadAt;
  /** 항모 탑재면 함선 id */
  carrierId?: string;
  /** 카운터 이미지 [정상, 손상] */
  images?: [string, string | null];
}
export function airFace(a: Aircraft): AirFace { return a.stepsLost ? a.reduced : a.full; }
/** 4.7d: 이번 페이즈에 상륙정(ALT)으로 들어온 유닛은 같은 페이즈에 다른 수송 수단(철도·해상·항공·페리)을 못 씀. 없으면 null */
export function landedTransportBlock(u: Unit): string | null {
  if (u.landedMp !== undefined) return `${u.name}: 이번 페이즈에 상륙정으로 들어와 다른 수송 수단은 못 씀 (4.7d)`;
  // 4.7d: 한 페이즈에 수송 수단 하나 — 철도·해상·페리·항공 수송을 이미 썼으면 다른(같은 것도 다시) 수송은 못 씀
  if (u.transportUsed) return `${u.name}: 이번 페이즈에 이미 ${TRANSPORT_KO[u.transportUsed]}을 씀 — 한 페이즈에 수송 수단 하나 (4.7d)`;
  return null;
}
const TRANSPORT_KO: Record<NonNullable<Unit['transportUsed']>, string> = { rail: '철도 수송', sea: '해상 수송', ferry: '페리', air: '항공 수송' };

export function isFighter(a: Aircraft): boolean { return a.airType === 'F' || a.airType === 'F/T'; }
export function isTransport(a: Aircraft): boolean { return a.airType === 'Tpt' || a.airType === 'T/Tpt'; }

/** 여러 척을 묶은 함선 카운터 (구축함·순양함 등 — 18.1f: 손상돼도 정상 속도) */
export function isMultiShip(sh: Pick<Ship, 'kind' | 'name'>): boolean {
  return sh.kind === 'ship' && /destroyers|cruisers|\bDDs\b|\bCLs\b|\bCAs\b/i.test(sh.name);
}

export interface Ship {
  id: string;
  side: Side;
  name: string;
  nationality?: string;
  /** LST가 항구로 전환됨 (18.4f) — 1 SP 항구, 그 페이즈에는 작동 안 함 */
  portDeployed?: boolean;
  /** 전환한 페이즈 (턴:플레이어 턴:페이즈) */
  deployedAt?: string;
  kind: 'ship' | 'landingCraft' | 'carrier';
  barrage: number;
  barrageDamaged: number;
  range: number;
  flak: number;
  protection: number;
  slow: boolean;
  damaged: boolean;
  dg: boolean;
  hex: HexId | null;
  mpSpent: number;
  /** 이번 게임 턴에 지상 목표 사격 (18.3a B) */
  firedGroundTurn: number | null;
  firedPhase: boolean;
  /** 6.1g: 이번 페이즈에 이동을 마침 (다른 유닛·함선이 움직이기 시작하면 앞 함선은 끝) */
  moveDone?: boolean;
  /** 상륙정 용량 (RE/SP) */
  capacity?: number;
  /** 실은 유닛 id, 보급(토큰) */
  cargoUnits?: string[];
  cargoTokens?: number;
  /** 상륙정으로 움직이는 DUKW (18.4e): 원래 수송 유닛 id. 그 유닛은 배 위(hex null, onShip = 이 배) */
  dukwUnitId?: string;
  dead: boolean;
  /** 죽은 유닛 더미에 들어간 때 (화면의 '제거' 탭 — 엔진 판정에는 안 씀) */
  deadAt?: DeadAt;
  arrivesTurn?: number;
  /** 카운터 이미지 [정상, 손상] */
  images?: [string, string | null];
}

export interface AirBase { hex: HexId; side: Side; level: number; strip?: boolean; builtTurn?: number; reducedPhase?: string; refitted?: boolean; unloadedT?: number }
export interface Hedgehog { hex: HexId; side: Side; level: number; changedTurn?: number }
export interface PortState { owner: Side | null; hits: number; usedT: number; repairedTurn?: number; reducedTurn?: number }
export interface Trainbusting { hex: HexId; bySide: Side }
