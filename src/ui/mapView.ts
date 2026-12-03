// 지도 캔버스: 이동·확대, 헥스 강조, 유닛·보급 저장소·시설·항공기·함선 표시. 게임 규칙은 모른다.

import { hexCorners, hexId, hexRadius, pixelToHex } from '../engine/hexgrid';
import type { HexId } from '../engine/hexgrid';
import type { MapData } from '../engine/mapdata';
import type { ReachNode } from '../engine/movement';
import type { GameState } from '../engine/game';
import { dumpHex } from '../engine/game';
import { currentStep } from '../engine/sequence';
import { stackOrder as fogStackOrder, visibleTopAir } from '../engine/fog';
import { otherSide as otherSideOf, face, fmtTokens, modeName, onMap, stepsLeft, type Unit } from '../engine/units';

export interface MapViewState {
  game: GameState | null;
  selectedHex: HexId | null;
  selectedIds: Set<string>;
  reach: Map<HexId, ReachNode> | null;
  zoc: Set<HexId> | null;
  /** 클릭 대상 후보 (후퇴 도착지, 철도 도착지 등) */
  targets: Set<HexId> | null;
  showGrid: boolean;
  /** 지도 표시 켜고 끄기 (없으면 켬): 경계 영공·항공 저지 지대·이동 MP 숫자·승점 별·스택 초과 */
  show?: { patrol?: boolean; train?: boolean; reachNum?: boolean; victory?: boolean; over?: boolean; /** 철도 궤간 경계 하이라이트 — 기본 끔 */ gauge?: boolean };
  /** 게임 규칙의 철도 표시 (GameRules.railMarks — 예: 궤간 경계 헥스변·종점) */
  railMarks?: { edges?: Array<[HexId, HexId]>; hexes?: HexId[]; label?: string } | null;
  /** 카운터 위 상태 표시 양: all = 전부, key = 모드·경고만(행동·스텝·연료·MP 숨김), none = 끔 */
  chipLevel?: 'all' | 'key' | 'none';
  /** 더블클릭으로 펼친 스택 */
  expandedHex: HexId | null;
  /** 펼친 스택의 종류 (없으면 지상 유닛) — 항공기·함선 스택도 더블클릭으로 펼침 */
  expandedKind?: 'ground' | 'air' | 'ship';
  /** 선택한 항공기·함선 (지도·박스에서 테두리 표시) */
  selectedAir?: Set<string>;
  selectedShips?: Set<string>;
  /** 보급 범위 겹쳐 보기 */
  supply?: { sources: Set<HexId>; draw: Set<HexId>; hq: Set<HexId>; side: 'allied' | 'axis' } | null;
  /** 고른 저장소·사령부의 범위 (헥스 집합, 기준 헥스, 색) */
  range?: { cells: Set<HexId>; origin: HexId; color: string } | null;
  /** SP를 쓰려는 유닛이 쓸 수 있는 저장소 (직접 = 초록, 사령부 경유 = 노랑) */
  spSources?: Array<{ hex: HexId; direct: boolean; hqHexes: HexId[]; preferred: boolean }> | null;
  /** 전장의 안개 (4.9): 이 진영의 눈으로 그린다. null = 모두 보임 */
  fogSide?: 'allied' | 'axis' | null;
  /** 강조할 오프맵 기지·박스 ('off:Tunisia', 'box:Tunisia') */
  targetBoxes?: Set<string> | null;
  /** 전투 단계: 공격할 수 있는 적 헥스 (빨간 테두리) */
  attackTargets?: Set<HexId> | null;
  /** 전투 단계: 이번 단계에 이미 공격받은 헥스 (9.1c, 회색) */
  attackedHexes?: Set<HexId> | null;
  /** 연료(12.5)가 있는 유닛 — 단일 유닛·편제·사령부 방식 모두, 사령부 연료 마커를 놓은 HQ 포함. 카운터 오른쪽 아래 초록 '연료' */
  fueledIds?: Set<string> | null;
  /** 타이틀 고유 칩 (GameRules.unitChips) — 유닛 id → 칩 */
  titleChips?: Map<string, { t: string; k: 'act' | 'warn' }[]> | null;
  /** 전투 단계: 이미 공격한 유닛을 흐리게 */
  combatSpent?: boolean;
  /** 이동 중(움직이기 시작했고 아직 끝나지 않은) 아군 유닛의 남은 MP — 카운터 왼쪽 아래 'MP n' */
  mpLeft?: Map<string, number> | null;
  /** 처리 중인 전투: 목표 헥스와 공격 출발 헥스 */
  combatHexes?: { target: HexId; from: HexId[] } | null;
  /** 요격 고르기 (14.5): 후보 요격기의 경계 영공(기지에서 10헥스, 14.4c), 출격 기지, 임무 목표 */
  patrol?: { target: HexId; bases: HexId[]; zone: Set<HexId> } | null;
  /** 귀환 기지 고르기 (14.1c): 지금 고르는 항공기가 갈 수 있는 지도 위 기지(초록, 거리), 고른 기지(노랑), 임무 헥스(빨간 점선) */
  retBases?: { from: HexId; bases: Array<{ hex: HexId; dist: number }>; chosen: string | null } | null;
  /** 스택 초과 헥스 (4.8a): 빨간 점선 테두리 + RE 배지 */
  over?: Array<{ hex: HexId; re: number }>;
  /** 보급이 오는 길 (보급원 표에서 고른 저장소 → [HQ →] 쓰는 유닛): 번호 붙은 화살표 */
  supRoute?: Array<{ path: HexId[]; n: number; hq?: boolean }> | null;
}

/** 지도 아래 받침(트레이)에 그리는 임시 칸: 시작 배치 대기 항공기, 섬 도착 증원 */
export interface TrayBox { place: string; title: string; side: 'allied' | 'axis'; units: Unit[]; aircraft: GameState['aircraft'] }

type Rect = [number, number, number, number];
/** 지도 위 보조표 칸 좌표 (data/sicily2/map_boxes.json) */
export interface MapBoxes {
  turnTrack: { turns: number[]; cells: Rect[] };
  portDamageTables: Record<string, { hex: HexId; cells: Rect[] }>;
  offMapAirfields?: Record<string, Rect | string>;
  /** 인쇄된 오프맵 박스의 바깥 틀 (제목 포함, 선택). 플레이 구역 밖이면 이 사각형째 구역 옆으로 옮겨 그림 — 안에 든 항공 칸·지상 칸이 함께 움직임. 없으면 칸 둘레를 어림해 씀 */
  offMapPanels?: Record<string, Rect | string>;
  airBarrageTrack?: { cells: Rect[] };
  shippingTrack?: { spCells: Rect[]; tokenCells: Rect[] };
}
export type BoxHit =
  | { kind: 'port'; name: string; hex: HexId; hits: number }
  | { kind: 'turn'; turn: number }
  | { kind: 'airfield'; base: string }
  | { kind: 'gs'; n: number }
  | { kind: 'ship'; unit: 'sp' | 't'; n: number };
/** 지도 보조표 위에서 끌어 옮길 수 있는 마커 */
interface TrackMarker { id: string; rect: Rect; bg: string; lines: string[]; cells: Rect[]; drop: (i: number) => void }
const SIDES = ['allied', 'axis'] as const;
const SIDE_SHORT = { allied: '연합', axis: '추축' } as const;
const TRAY_W = 1400, TRAY_S = 64;
/** SP 카운터 (VASSAL 모듈의 보급 마커 단계 그림): 큰 것부터 */
const SP_PIECES: Array<[string, number]> = [['15', 60], ['10', 40], ['5', 20], ['4', 16], ['3', 12], ['2', 8], ['1', 4], ['3T', 3], ['2T', 2], ['1T', 1]];
/** 토큰 수 → SP 카운터 그림들 (가장 적은 장수) */
export function spPieces(tokens: number): string[] {
  const out: string[] = [];
  let t = Math.round(tokens);
  for (const [k, v] of SP_PIECES) while (t >= v) { out.push(k); t -= v; }
  return out;
}
const inRect = (r: Rect, x: number, y: number) => x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];

export interface ClickMods { ctrl: boolean; shift: boolean; right: boolean }

const SIDE_COLOR = { allied: '#c9b27a', axis: '#8fa3b8' } as const;
const SIDE_INK = { allied: '#3b2f12', axis: '#16222f' } as const;
/** 카운터 위에 겹치는 모드 표시 (전투 모드는 표시 없음). 룰북 한글판 용어 */
/** 더블클릭한 카운터의 스택 종류 (클릭 영역 id: 'air:…' 항공기, 'ship:…' 함선, 나머지 지상) */
function stackKind(id?: string): 'ground' | 'air' | 'ship' {
  return id?.startsWith('air:') ? 'air' : id?.startsWith('ship:') ? 'ship' : 'ground';
}
const MODE_LABEL: Record<string, string> = { combat: '', move: '', reserve: '예비', strat: '전략이동', dg: '혼란', exploit: '돌파' };
type ChipKind = 'mode' | 'warn' | 'act' | 'info';
const CHIP_BG: Record<ChipKind, string> = { mode: 'rgba(30,80,160,0.95)', warn: 'rgba(176,0,32,0.95)', act: 'rgba(80,80,80,0.95)', info: 'rgba(40,40,40,0.85)' };
/** 아군(또는 안개 없음) 카운터의 상태 칩 — 모드 칩은 호출하는 쪽이 앞에 붙임 */
function unitChips(u: Unit): { t: string; k: ChipKind }[] {
  const out: { t: string; k: ChipKind }[] = [];
  if (u.exploitAr !== undefined && u.mode === 'exploit') out.push({ t: `AR≥${u.exploitAr}`, k: 'mode' });
  if (u.released) out.push({ t: '해제', k: 'mode' }); // 5.7b: 예비에서 풀려 이번 반응·돌파 페이즈에 움직이고 싸울 수 있음
  if (u.outOfSupply) out.push({ t: '보급부족', k: 'warn' });
  if (u.internal !== 'ok') out.push({ t: u.internal === 'low' ? '탄약부족' : '탄약고갈', k: 'warn' });
  if (u.coastal && !u.loyalty) out.push({ t: '충성?', k: 'warn' });
  if (u.landedMp !== undefined) out.push({ t: '상륙', k: 'act' });
  if (u.zocHalt) out.push({ t: 'ZOC 정지', k: 'act' }); // 4.5a A: 더 이동은 못 하고 오버런만
  if (u.fired) out.push({ t: '포격함', k: 'act' });
  if (u.constructed) out.push({ t: '공사함', k: 'act' });
  if (u.steps > 1) out.push({ t: `${stepsLeft(u)}/${u.steps}`, k: 'info' });
  return out;
}

export class MapView {
  private ctx: CanvasRenderingContext2D;
  private scale = 0.2;
  private ox = 0;
  private oy = 0;
  private dpr = window.devicePixelRatio || 1;
  private fitted = false;
  /** 마지막으로 맞춘 뒤 사용자가 옮기거나 확대하지 않았으면, 칸 크기가 바뀔 때 다시 맞춤 (휴대폰 시트 높이 등) */
  private refit: (() => void) | null = null;
  private drag: { x: number; y: number; ox: number; oy: number; moved: boolean } | null = null;
  /** 항구 피해 카운터 끌기 (월드 좌표) */
  private markerDrag: { id: string; x: number; y: number } | null = null;
  boxes: MapBoxes | null = null;
  /** 항구 피해 표에서 카운터를 다른 칸으로 옮김 */
  onPortHits: (hex: HexId, hits: number) => void = () => {};
  /** GS 트랙에서 진영 마커를 옮김 (남은 지상 지원 폭격 횟수) */
  onGroundSupport: (side: 'allied' | 'axis', n: number) => void = () => {};
  /** 해상 수송량 트랙에서 진영 마커를 옮김 (남은 수송량, 토큰) */
  onShipping: (side: 'allied' | 'axis', remainingT: number) => void = () => {};
  /** 카운터 그림을 새로 불러왔을 때 (지도 밖에 카운터를 그리는 곳 — 펼친 스택 칸 — 을 다시 그리게) */
  onCounterImage: () => void = () => {};
  /** 마커가 없는 트랙 칸 클릭 (main이 지금 진영으로 처리) */
  onTrackClick: (b: BoxHit) => void = () => {};
  /** 진영별 해상 수송량 (토큰). main에서 게임 규칙으로 설정 */
  shippingCapT?: (side: 'allied' | 'axis') => number;
  /** 오프맵 기지 정비 한도 조회 (main에서 설정) */
  refitLimit?: (base: string) => number | undefined;
  state: MapViewState = { game: null, selectedHex: null, selectedIds: new Set(), reach: null, zoc: null, targets: null, showGrid: false, expandedHex: null };
  /** 마지막으로 그린 카운터의 클릭 영역 (지도 좌표, 위에 그린 것이 뒤쪽) */
  private hits: Array<{ id: string; hex: HexId; x: number; y: number; w: number; h: number }> = [];
  /** 카운터 이미지 경로 (예: 'assets/counters/sicily2/') */
  /** 카운터 그림 이름 → 주소 (main에서 설정) */
  counterUrl: (name: string) => string = (n) => n;
  private imgCache = new Map<string, HTMLImageElement | null>();
  onHexClick: (id: HexId, m: ClickMods) => void = () => {};
  onCounterClick: (unitId: string, m: ClickMods) => void = () => {};
  onStackDblClick: (hex: HexId, kind: 'ground' | 'air' | 'ship', hitId?: string) => void = () => {};
  /** 카운터 오른쪽 클릭 (모드 메뉴 등) */
  onCounterMenu: (unitId: string, clientX: number, clientY: number) => void = () => {};
  onHover: (id: HexId | null, clientX: number, clientY: number) => void = () => {};
  /** 지상 박스·트레이 칸·오프맵 비행장의 빈 곳 클릭 ('box:..', 'off:..') */
  onPlaceClick: (place: string, m: ClickMods) => void = () => {};
  /** 항공기·함선 카운터 클릭 */
  onAirClick: (id: string, m: ClickMods) => void = () => {};
  onShipClick: (id: string, m: ClickMods) => void = () => {};
  /** 강조된 SP 저장소 클릭 */
  onSpClick: (hex: HexId) => void = () => {};
  /** 지도 위 SP 더미 클릭 (spd:헥스|진영) 또는 트럭 적재분 클릭 (spc:유닛) */
  onSpMenu: (id: string, clientX: number, clientY: number) => void = () => {};
  /** SP를 끌어다 놓기: 출발(spd:/spc:), 놓은 곳의 카운터 id(없으면 null)와 헥스 */
  onSpDrop: (from: string, toId: string | null, toHex: HexId | null, clientX: number, clientY: number) => void = () => {};
  private spDrag: { id: string; sx: number; sy: number; wx: number; wy: number; moved: boolean } | null = null;
  /** 박스·대기 칸의 카운터(지상 유닛·항공기)를 끌어 지도 헥스(또는 박스)에 놓기 — 끌기 시작하면 고르고, 놓으면 그곳을 누른 것과 같음 */
  onCounterDragStart: (id: string) => void = () => {};
  onCounterDrop: (id: string, hex: HexId | null, place: string | null) => void = () => {};
  /** 지도 위 카운터도 끌 수 있는가 (예: 게임 전 배치의 배치표 범위 안 옮기기). 아니면 지도 끌기 */
  canDragCounter: (id: string) => boolean = () => false;
  private cDrag: { id: string; sx: number; sy: number; wx: number; wy: number; moved: boolean; m: ClickMods } | null = null;
  /** 지금 끌고 있는 카운터의 그림 (화면 쪽 칸에서 끌 때도 지도 위에 그림) */
  dragGhost: { img: string | null; wx: number; wy: number } | null = null;
  /** 화면 좌표의 박스·대기 칸 (지도 헥스가 아니면) */
  placeAtClient(cx: number, cy: number): string | null { const [wx, wy] = this.world(cx, cy); return this.placeAt(wx, wy); }
  /** 화면 좌표 → 지도 좌표 (끄는 그림용) */
  mapPoint(cx: number, cy: number): { x: number; y: number } { return this.toMap(cx, cy); }
  /** 지상 유닛 오프맵 박스 (data/sicily2/offmap_boxes.json) */
  groundBoxes: Record<string, Rect> = {};
  /** 트레이 칸 (main이 상태에서 만들어 줌) */
  tray: (g: GameState) => TrayBox[] = () => [];
  private trayRects: Array<{ place: string; rect: Rect }> = [];
  /** 시나리오가 지도 일부만 쓸 때의 플레이 구역 (null = 지도 전체). 밖은 어둡게, 화면용 박스·트레이는 구역 옆으로 */
  private area: { key: string; inside: ReadonlySet<HexId>; bbox: Rect; dim: Path2D; edge: Path2D } | null = null;
  /** 데이터에 적힌 박스 자리 (구역 옆으로 옮기기 전) */
  private groundBase: Record<string, Rect> | null = null;
  /** 데이터에 적힌 오프맵 항공 기지 칸 자리 (옮기기 전) */
  private airBase: Record<string, Rect | string> | null = null;
  private movedBoxes = new Set<string>();
  /** 구역 옆으로 통째로 옮긴 인쇄 박스: src = 지도 그림의 원래 자리, dst = 그릴 자리 (항공 칸 + 지상 칸을 한 덩어리로 — 사용자 지시 2026-12-03) */
  private panels: Array<{ src: Rect; dst: Rect }> = [];

  constructor(private canvas: HTMLCanvasElement, private map: MapData, private img: HTMLImageElement | null) {
    this.ctx = canvas.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.setupTouch(canvas);
    canvas.addEventListener('pointerdown', (e) => {
      if (this.pinch || this.touches.size > 1) return;
      canvas.setPointerCapture(e.pointerId);
      const [wx, wy] = this.world(e.clientX, e.clientY);
      const mk = e.button === 0 ? this.markerAt(wx, wy) : null;
      if (mk) { this.markerDrag = { id: mk.id, x: wx, y: wy }; canvas.style.cursor = 'grabbing'; return; }
      // SP 더미·트럭 적재분: 끌어서 옮기거나 클릭해서 메뉴
      const sh = e.button === 0 ? this.counterAt(e.clientX, e.clientY) : null;
      if (sh && (sh.id.startsWith('spd:') || sh.id.startsWith('spc:'))) { this.spDrag = { id: sh.id, sx: e.clientX, sy: e.clientY, wx, wy, moved: false }; return; }
      // 박스·대기 칸·오프맵 기지의 카운터는 끌어서 놓을 수 있음 (지도 위 카운터는 지금처럼 지도 끌기)
      if (sh && !sh.id.startsWith('sp') && !sh.id.startsWith('ship:') && (sh.hex.includes(':') || (!sh.id.startsWith('air:') && this.canDragCounter(sh.id)))) { this.cDrag = { id: sh.id, sx: e.clientX, sy: e.clientY, wx, wy, moved: false, m: { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, right: false } }; return; }
      this.drag = { x: e.clientX, y: e.clientY, ox: this.ox, oy: this.oy, moved: false };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (this.markerDrag) { const [wx, wy] = this.world(e.clientX, e.clientY); this.markerDrag.x = wx; this.markerDrag.y = wy; this.draw(); return; }
      if (this.spDrag) {
        const d = this.spDrag;
        if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 6) { d.moved = true; canvas.style.cursor = 'grabbing'; }
        if (d.moved) { const p = this.toMap(e.clientX, e.clientY); d.wx = p.x; d.wy = p.y; this.draw(); }
        return;
      }
      if (this.cDrag) {
        const d = this.cDrag;
        if (!d.moved && Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 6) { d.moved = true; canvas.style.cursor = 'grabbing'; this.onCounterDragStart(d.id); }
        if (d.moved) { const p = this.toMap(e.clientX, e.clientY); d.wx = p.x; d.wy = p.y; this.dragGhost = { img: this.ghostImage(d.id), wx: p.x, wy: p.y }; this.draw(); this.onHover(this.hexAt(e.clientX, e.clientY), e.clientX, e.clientY); }
        return;
      }
      if (this.drag) {
        const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) this.drag.moved = true;
        if (this.drag.moved) { this.refit = null; this.ox = this.drag.ox + dx; this.oy = this.drag.oy + dy; this.draw(); }
      }
      this.onHover(this.hexAt(e.clientX, e.clientY), e.clientX, e.clientY);
    });
    canvas.addEventListener('pointerup', (e) => {
      const [wx, wy] = this.world(e.clientX, e.clientY);
      if (this.markerDrag) {
        const md = this.markerDrag; this.markerDrag = null; canvas.style.cursor = '';
        const g = this.state.game, mk = g ? this.trackMarkers(g).find((m) => m.id === md.id) : null;
        const i = mk ? mk.cells.findIndex((r) => inRect(r, wx, wy)) : -1;
        if (mk && i >= 0) mk.drop(i);
        this.draw(); return;
      }
      if (this.cDrag) {
        const d = this.cDrag; this.cDrag = null; canvas.style.cursor = ''; this.dragGhost = null;
        if (!d.moved) { if (d.id.startsWith('air:')) this.onAirClick(d.id.slice(4), d.m); else this.onCounterClick(d.id, d.m); return; }
        this.draw();
        this.onCounterDrop(d.id, this.hexAt(e.clientX, e.clientY), this.placeAt(wx, wy));
        return;
      }
      if (this.spDrag) {
        const sd = this.spDrag; this.spDrag = null; canvas.style.cursor = '';
        if (!sd.moved) { this.onSpMenu(sd.id, e.clientX, e.clientY); return; }
        this.draw();
        const hit = this.hits.slice().reverse().find((b) => { const p = this.toMap(e.clientX, e.clientY); return !b.id.startsWith('sp') && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h; });
        this.onSpDrop(sd.id, hit?.id ?? null, hit?.hex ?? this.hexAt(e.clientX, e.clientY), e.clientX, e.clientY);
        return;
      }
      const d = this.drag; this.drag = null;
      if (!d || d.moved) return;
      const m: ClickMods = { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, right: e.button === 2 };
      const hit = this.counterAt(e.clientX, e.clientY);
      if (hit?.id.startsWith('air:')) { this.onAirClick(hit.id.slice(4), m); return; }
      if (hit?.id.startsWith('ship:')) { this.onShipClick(hit.id.slice(5), m); return; }
      if (hit?.id.startsWith('sp:')) { this.onSpClick(hit.hex); return; }
      if (hit && m.right) { this.onCounterMenu(hit.id, e.clientX, e.clientY); return; }
      if (hit) { this.onCounterClick(hit.id, m); return; }
      const place = this.placeAt(wx, wy);
      if (place) { this.onPlaceClick(place, m); return; }
      if (e.button === 0) {
        const b = this.boxAt(wx, wy);
        if (b?.kind === 'port') { this.onPortHits(b.hex, b.hits); return; }
        if (b?.kind === 'gs' || b?.kind === 'ship') { this.onTrackClick(b); return; }
      }
      const h = this.hexAt(e.clientX, e.clientY);
      if (h) this.onHexClick(h, m);
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('dblclick', (e) => {
      if (performance.now() - this.touchDblAt < 600) return; // 두 번 탭으로 이미 처리 (브라우저가 dblclick도 보내는 경우)
      const hit = this.counterAt(e.clientX, e.clientY);
      const h = hit?.hex ?? this.hexAt(e.clientX, e.clientY);
      if (h) this.onStackDblClick(h, stackKind(hit?.id), hit?.id);
    });
    canvas.addEventListener('pointerleave', () => this.onHover(null, 0, 0));
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });
  }

  // ---------------- 터치 ----------------
  private touches = new Map<number, { x: number; y: number }>();
  private pinch: { d: number; mx: number; my: number } | null = null;
  private longPress: { timer: number; x: number; y: number } | null = null;
  /** 두 번 탭 = 스택 펼치기 (휴대폰에는 더블클릭이 없음) */
  private tapStart: { x: number; y: number; t: number } | null = null;
  private lastTap: { x: number; y: number; t: number } | null = null;
  private touchDblAt = 0;

  private setupTouch(canvas: HTMLCanvasElement): void {
    const mid = () => { const p = [...this.touches.values()]; return { x: (p[0]!.x + p[1]!.x) / 2, y: (p[0]!.y + p[1]!.y) / 2, d: Math.hypot(p[0]!.x - p[1]!.x, p[0]!.y - p[1]!.y) }; };
    const cancelLong = () => { if (this.longPress) { clearTimeout(this.longPress.timer); this.longPress = null; } };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.touches.size === 2) {
        cancelLong(); this.drag = null;
        const m = mid(); this.pinch = { d: m.d, mx: m.x, my: m.y };
      } else if (this.touches.size === 1) {
        this.tapStart = { x: e.clientX, y: e.clientY, t: performance.now() };
        // 길게 누르기 = 오른쪽 클릭 (모드 메뉴)
        const x = e.clientX, y = e.clientY;
        this.longPress = { x, y, timer: window.setTimeout(() => {
          this.longPress = null;
          const hit = this.counterAt(x, y);
          if (!hit || hit.id.startsWith('air:') || hit.id.startsWith('ship:')) return;
          this.drag = null;
          navigator.vibrate?.(15);
          this.onCounterMenu(hit.id, x, y);
        }, 550) };
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch' || !this.touches.has(e.pointerId)) return;
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.longPress && Math.hypot(e.clientX - this.longPress.x, e.clientY - this.longPress.y) > 8) cancelLong();
      if (this.pinch && this.touches.size >= 2) {
        const m = mid(), r = canvas.getBoundingClientRect();
        this.refit = null; this.ox += m.x - this.pinch.mx; this.oy += m.y - this.pinch.my;
        if (this.pinch.d > 0) this.zoomAt(m.x - r.left, m.y - r.top, m.d / this.pinch.d);
        this.pinch = { d: m.d, mx: m.x, my: m.y };
      }
    });
    const end = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      const wasPinch = !!this.pinch || this.touches.size > 1;
      this.touches.delete(e.pointerId);
      const longFired = !this.longPress && !!this.tapStart && performance.now() - this.tapStart.t >= 550;
      cancelLong();
      // 짧고 제자리인 탭 두 번 (350ms·30px 안) = 스택 펼치기
      const st = this.tapStart; this.tapStart = null;
      if (e.type === 'pointerup' && st && !wasPinch && !longFired && Math.hypot(e.clientX - st.x, e.clientY - st.y) < 12) {
        const now = performance.now(), lt = this.lastTap;
        if (lt && now - lt.t < 350 && Math.hypot(e.clientX - lt.x, e.clientY - lt.y) < 30) {
          this.lastTap = null; this.touchDblAt = now;
          const x = e.clientX, y = e.clientY;
          setTimeout(() => { const hit = this.counterAt(x, y); const h = hit?.hex ?? this.hexAt(x, y); if (h) this.onStackDblClick(h, stackKind(hit?.id), hit?.id); }, 0);
        } else this.lastTap = { x: e.clientX, y: e.clientY, t: now };
      }
      if (this.touches.size < 2 && this.pinch) { this.pinch = null; this.drag = null; }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  /** 화면 가운데 기준 확대·축소 (버튼용) */
  /** 다른 타이틀로 바꿀 때 지도·그림 교체 */
  setMap(map: MapData, img: HTMLImageElement | null): void {
    this.map = map; this.img = img;
    this.imgCache.clear();
    this.tileCache.clear();
    this.fitted = false;
    this.boxes = null; this.groundBoxes = {}; this.groundBase = null; this.airBase = null; this.panels = []; this.area = null; this.movedBoxes.clear();
    this.state = { ...this.state, game: null, selectedHex: null, selectedIds: new Set(), reach: null, zoc: null, targets: null, expandedHex: null };
  }

  /**
   * 플레이 구역 지정. inside = 구역 안 헥스 (null·지도 전체면 해제).
   * 화면용 지상 박스(데이터에 적힌 자리)가 구역 테두리 밖에 있으면 구역 왼쪽·오른쪽 바로 옆으로 옮긴다.
   */
  setPlayArea(key: string, inside: (ReadonlySet<HexId> & { half?: ReadonlySet<HexId> }) | null): void {
    if (inside && inside.size >= this.map.hexes.size) inside = null;
    if ((this.area?.key ?? null) === (inside ? key : null)) return;
    this.groundBase ??= { ...this.groundBoxes };
    if (this.boxes) this.airBase ??= { ...(this.boxes.offMapAirfields ?? {}) };
    this.movedBoxes.clear(); this.panels = [];
    // 박스 자리를 데이터 자리로 되돌려 놓고 시작 (구역 계산이 옮긴 자리를 보지 않게)
    this.groundBoxes = { ...this.groundBase };
    if (this.boxes && this.airBase) this.boxes = { ...this.boxes, offMapAirfields: { ...this.airBase } };
    if (!inside || !inside.size) { this.area = null; this.draw(); return; }
    const W = this.map.meta.image.width, H = this.map.meta.image.height, M = 1e5;
    const dim = new Path2D(); dim.rect(-M, -M, W + 2 * M, H + 2 * M);
    const edge = new Path2D();
    // 종이 지도 테두리처럼 직선(사각형) 테두리 — 사용자 지시 (2026-12-03, CB+GBII 세션 전달). 여러 장 이은 지도는 반쪽 헥스 가운데(cut), 한 장 지도의 부분 시나리오는 마지막 줄이 온전히 보이게(full)
    // 한 장 지도(full): 선은 마지막 줄 바깥 가장자리에 긋되, 밝게 칠하는 것은 구역 헥스만 — 선 안에 반쪽 들어오는 바깥 이웃은 구역 밖이면 어둡게 (사용자 판정 2026-12-03 시나리오 3 '규칙서대로 둠')
    const multi = (this.map.meta.tiles?.boards.length ?? 0) > 1;
    // 한 장 지도: 선 안은 모두 밝게 — 선 안에 반쪽 들어온 바깥 헥스를 어둡게 칠하면 테두리를 따라 검은 네모가 줄지어 생김 (사용자 지시 2026-12-03, 그 헥스는 여전히 구역 밖)
    const r = this.straightArea(inside, dim, edge, multi ? 'cut' : 'full');
    let [x0, y0, x1, y1] = r;
    // 구역에 걸친 인쇄된 표·박스(늘 밝게 보임)까지 구역 범위로 — 화면 맞춤에 다 들어오고, 옆으로 옮기는 박스가 그 위에 겹치지 않게
    let prs: Rect[] = [];
    { const bx = this.groundBoxes, ab = this.boxes?.offMapAirfields; this.groundBoxes = {}; if (this.boxes) this.boxes = { ...this.boxes, offMapAirfields: {} };
      prs = this.interactiveRects(inside); this.groundBoxes = bx; if (this.boxes) this.boxes = { ...this.boxes, offMapAirfields: ab };
      for (const q of prs) if (q[0] < x1 + 60 && q[2] > x0 - 60 && q[1] < y1 + 60 && q[3] > y0 - 60) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[2]); y1 = Math.max(y1, q[3]); } }
    // 인쇄된 오프맵 박스(항공 칸 + 같은 이름의 지상 칸 = 한 덩어리)가 구역 밖이면 그림째 구역 옆 세로 줄로 (가운데보다 왼쪽에 있던 것 = 왼쪽 줄)
    const pad = (r: Rect, t: number, sd: number, b: number): Rect => [r[0] - sd, r[1] - t, r[2] + sd, r[3] + b];
    const uni = (p: Rect, q: Rect): Rect => [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[2], q[2]), Math.max(p[3], q[3])];
    type Panel = { rect: Rect; ground: string[]; air: string[] };
    // 데이터가 박스 틀(offMapPanels)을 주면 그대로: 그 안에 가운데가 든 칸들이 한 덩어리
    const ctr = (r: Rect) => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2] as const;
    const given = Object.values(this.boxes?.offMapPanels ?? {}).filter((r): r is Rect => typeof r !== 'string');
    const panels: Panel[] = given.map((rect) => ({ rect, ground: [], air: [] }));
    const owner = (r: Rect) => { const [x, y] = ctr(r); return panels.find((p, i) => i < given.length && inRect(p.rect, x, y)); };
    for (const [n, r] of Object.entries(this.groundBase)) { const o = owner(r); if (o) o.ground.push(n); else panels.push({ rect: pad(r, 110, 28, 28), ground: [n], air: [] }); } // 위쪽에 박스 제목
    for (const [n, r] of Object.entries(this.airBase ?? {})) {
      if (typeof r === 'string') continue;
      { const o = owner(r); if (o) { o.air.push(n); continue; } }
      const pr = pad(r, 80, 28, 28);
      // 같은 박스 = 이름이 같거나 한쪽이 다른 쪽으로 시작하고(Central → Central Italy) 가까이 붙어 있음
      const near = (q: Rect) => pr[0] < q[2] + 300 && q[0] < pr[2] + 300 && pr[1] < q[3] + 300 && q[1] < pr[3] + 300;
      const mate = panels.find((p) => p.ground.some((g) => g === n || g.startsWith(n) || n.startsWith(g)) && near(p.rect));
      if (mate) { mate.rect = uni(mate.rect, pr); mate.air.push(n); } else panels.push({ rect: pr, ground: [], air: [n] });
    }
    // 구역(과 거기 걸친 표)에 걸치거나 붙은 박스는 제자리 — 구역 범위에 넣음
    const keep = new Set<Panel>();
    for (const p of panels) { const q = p.rect; if (q[0] < x1 + 60 && q[2] > x0 - 60 && q[1] < y1 + 60 && q[3] > y0 - 60) { keep.add(p); x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[2]); y1 = Math.max(y1, q[3]); } }
    this.area = { key, inside, bbox: [x0, y0, x1, y1], dim, edge };
    // 간격은 구역 크기에 비례 (여러 장 이은 큰 지도에서 80px이면 화면에서 붙어 보임)
    const gap = Math.max(80, Math.round(Math.max(x1 - x0, y1 - y0) * 0.02)), cx = (x0 + x1) / 2;
    // 줄마다: 바깥쪽 가장자리 x, 지금 y, 이 줄의 가장 넓은 폭 — 구역 아래로 넘치면 한 줄 더 바깥에 새 줄
    const col = { L: { edge: x0 - gap * 2, y: y0, w: 0 }, R: { edge: x1 + gap * 2, y: y0, w: 0 } };
    const gOut: Record<string, Rect> = { ...this.groundBase }, aOut: Record<string, Rect | string> = { ...(this.airBase ?? {}) };
    const sh = (r: Rect, dx: number, dy: number): Rect => [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy];
    for (const p of panels) {
      const r = p.rect;
      if (keep.has(p)) continue;
      const w = r[2] - r[0], hh = r[3] - r[1];
      const side = (r[0] + r[2]) / 2 < cx ? 'L' : 'R', k = col[side];
      const at = (): Rect => (side === 'L' ? [k.edge - w, k.y, k.edge, k.y + hh] : [k.edge, k.y, k.edge + w, k.y + hh]);
      // 밝게 남는 인쇄 표(턴 트랙 등)와 겹치면 그 아래로 내림, 구역 아래로 넘치면 한 줄 더 바깥에 새 줄
      for (let guard = 0; guard < 20; guard++) {
        if (k.y > y0 && k.y + hh > y1) { k.edge += side === 'L' ? -(k.w + gap) : k.w + gap; k.y = y0; k.w = 0; }
        const d = at(), hit = prs.find((q) => q[0] < d[2] + 20 && q[2] > d[0] - 20 && q[1] < d[3] + 20 && q[3] > d[1] - 20);
        if (!hit) break;
        k.y = hit[3] + gap;
      }
      const dst = at();
      k.y += hh + gap; k.w = Math.max(k.w, w);
      const dx = dst[0] - r[0], dy = dst[1] - r[1];
      for (const n of p.ground) { gOut[n] = sh(this.groundBase[n]!, dx, dy); this.movedBoxes.add(n); }
      for (const n of p.air) aOut[n] = sh(this.airBase![n] as Rect, dx, dy);
      this.panels.push({ src: r, dst });
    }
    this.groundBoxes = gOut;
    if (this.boxes) this.boxes = { ...this.boxes, offMapAirfields: aOut };
    this.draw();
  }

  get hasArea(): boolean { return !!this.area; }

  /** 구역 밖 헥스인가 (플레이 구역이 있을 때만) */
  outsideArea(id: HexId): boolean { return !!this.area && !this.area.inside.has(id); }

  /** 지도 그림 중 사람이 누르는 인쇄 칸 (턴 트랙·표·오프맵 비행장 등) — 구역 밖이어도 어둡게 덮지 않는다 */
  private interactiveRects(inside: ReadonlySet<HexId> | null = this.area?.inside ?? null): Rect[] {
    const b = this.boxes; if (!b) return [];
    // 인쇄된 표·박스는 칸만이 아니라 제목·틀까지 통째로 (구역 밖이어도 늘 밝게, 테두리 선도 가로지르지 않게 — 사용자 지시 2026-12-03)
    const box = (rs: readonly Rect[], top: number, side = 20, bottom = 20): Rect[] => {
      if (!rs.length) return [];
      return [[Math.min(...rs.map((r) => r[0])) - side, Math.min(...rs.map((r) => r[1])) - top, Math.max(...rs.map((r) => r[2])) + side, Math.max(...rs.map((r) => r[3])) + bottom]];
    };
    const out: Rect[] = [...box(b.turnTrack?.cells ?? [], 40)];
    // 위쪽에 '○○ Port Cap & Damage' 제목. 구역 밖 항구의 표는 어둡게 — 그 판에서 안 쓰는 항구이고, 옮긴 오프맵 박스 자리를 흩뜨림
    for (const t of Object.values(b.portDamageTables ?? {})) if (!inside || !t.hex || inside.has(t.hex)) out.push(...box(t.cells, 75, 18, 18)); // 위쪽에 '○○ Port Cap & Damage' 제목
    for (const r of Object.values(b.offMapAirfields ?? {})) if (typeof r !== 'string') out.push(...box([r], 80, 28, 28)); // 위쪽에 '○○ Airfields' 제목
    out.push(...box(b.airBarrageTrack?.cells ?? [], 55, 18, 18), ...box([...(b.shippingTrack?.spCells ?? []), ...(b.shippingTrack?.tokenCells ?? [])], 55, 18, 18));
    for (const r of Object.values(this.groundBoxes)) out.push(...box([r], 20, 18, 18)); // 지도 위 지상 유닛 박스 (Ground Units 등)
    return out;
  }

  /**
   * 직선 테두리 플레이 구역: 헥스마다 칸 사각형(가로 = 열 사이 가운데까지, 세로 = 헥스 높이)을 이어 붙여 위·아래·좌·우가 직선이 되게.
   * - cut (여러 장 이은 지도): 위·아래로 반 칸 튀어나온 헥스를 가운데에서 자름 → 선이 반쪽 헥스의 가운데를 지남. 규칙이 준 반쪽 헥스(inside.half)도 바깥 반을 자름.
   * - full (지도 한 장의 부분 시나리오): 마지막 줄 헥스가 온전히 보이게 선을 바깥 가장자리에 — 엇갈린 줄 때문에 바깥 이웃 헥스가 반쪽씩 들어옴. 맨 끝 열은 헥스 끝까지.
   * 선에 걸린 헥스는 잘린 채로 구역 안 (유닛이 들어갈 수 있음 — 사용자 지시 2026-12-03). dim에 칸 사각형, edge에 테두리를 더하고 범위를 돌려준다
   */
  private straightArea(inside: ReadonlySet<HexId> & { half?: ReadonlySet<HexId> }, dim: Path2D, edge: Path2D, mode: 'cut' | 'full' | 'plain'): Rect {
    const g = this.map.grid, hw = g.dx / 2, hh = g.dy / 2, eps = 1, colTol = g.dx * 0.25; // 지도를 겹쳐 붙인 곳은 같은 열도 x가 1픽셀쯤 어긋남
    const R = hexRadius(g);
    type Cell = { x: number; t: number; b: number; l: number; r: number };
    const cells: Cell[] = [];
    const at = (id: HexId) => this.map.hex(id)?.px;
    for (const id of inside) {
      const p = at(id); if (!p) continue;
      let t = p.y - hh, b = p.y + hh;
      const r = this.map.neighbors(id).filter((n) => this.map.hex(n)).map((n) => { const q = at(n)!; return { dx: q.x - p.x, dy: q.y - p.y, inn: inside.has(n) }; });
      const up = r.find((o) => Math.abs(o.dx) < colTol && o.dy < 0), down = r.find((o) => Math.abs(o.dx) < colTol && o.dy > 0);
      // 옆 열과 비교: sticks = 이 헥스가 옆 열보다 반 칸 더 나감, lower = 옆 열이 이 헥스보다 반 칸 더 나감
      const side = (dir: -1 | 1, mine: boolean) => [-1, 1].some((sx) => {
        const near = r.filter((o) => Math.sign(o.dx) === sx && Math.abs(o.dx) > colTol);
        const fwd = near.find((o) => Math.sign(o.dy) === dir), back = near.find((o) => Math.sign(o.dy) === -dir);
        return mine ? !!back?.inn && !fwd?.inn : !!fwd?.inn;
      });
      const half = inside.half?.has(id);
      if (mode === 'cut') {
        if (!up?.inn && (side(-1, true) || (half && down?.inn))) t = p.y;
        if (!down?.inn && (side(1, true) || (half && up?.inn))) b = p.y;
      } else {
        // 지도 끝(바깥 이웃 헥스가 없음): 종이 지도 끝처럼 튀어나온 헥스를 가운데에서 자름
        if (!up && side(-1, true)) t = p.y;
        if (!down && side(1, true)) b = p.y;
        // 구역 경계(바깥 이웃이 있음): full이면 옆 열이 더 나가 있을 때 이 열의 바깥 이웃 반쪽까지 (선 위치용 — 밝게 칠하는 것은 plain)
        if (mode === 'full' && up && !up.inn && side(-1, false)) t = p.y - g.dy;
        if (mode === 'full' && down && !down.inn && side(1, false)) b = p.y + g.dy;
      }
      cells.push({ x: p.x, t, b, l: 0, r: 0 });
    }
    // 열로 묶기 (허용 오차) — 열 x는 평균, 칸의 좌우 경계는 이웃 열과의 한가운데 (이음매 1픽셀 틈이 어두운 줄로 보이지 않게)
    const cols: Array<{ x: number; list: Cell[] }> = [];
    for (const c of cells) { let col = cols.find((o) => Math.abs(o.x - c.x) < colTol); if (!col) { col = { x: c.x, list: [] }; cols.push(col); } col.list.push(c); }
    for (const col of cols) col.x = col.list.reduce((a, c) => a + c.x, 0) / col.list.length;
    cols.sort((a, b) => a.x - b.x);
    for (let i = 0; i < cols.length; i++) {
      const col = cols[i]!, prev = cols[i - 1], next = cols[i + 1];
      const edgeW = mode === 'cut' ? hw : R; // 맨 끝 열: 한 장 지도면 헥스 끝까지
      const l = prev && col.x - prev.x < g.dx * 1.5 ? (prev.x + col.x) / 2 : col.x - edgeW;
      const rr = next && next.x - col.x < g.dx * 1.5 ? (col.x + next.x) / 2 : col.x + edgeW;
      for (const c of col.list) { c.x = col.x; c.l = l; c.r = rr; }
      // 같은 열의 위아래 칸 사이 작은 틈·겹침을 붙임
      col.list.sort((a, b) => a.t - b.t);
      for (let k = 1; k < col.list.length; k++) { const u = col.list[k - 1]!, d = col.list[k]!; if (Math.abs(d.t - u.b) < g.dy * 0.4) d.t = u.b; }
    }
    // 위·아래 테두리 높이를 맞춤: 몇 픽셀 차이(이음매)는 같은 선으로
    const snap = (vals: number[], pick: (a: number, b: number) => number): ((v: number) => number) => {
      const s = [...new Set(vals.map((v) => Math.round(v)))].sort((a, b) => a - b), out = new Map<number, number>();
      for (let k = 0; k < s.length;) { let j = k; while (j + 1 < s.length && s[j + 1]! - s[k]! < g.dy * 0.1) j++; const v = s.slice(k, j + 1).reduce((a, b) => pick(a, b)); for (let m = k; m <= j; m++) out.set(s[m]!, v); k = j + 1; }
      return (v) => out.get(Math.round(v)) ?? v;
    };
    const tops: Cell[] = [], bots: Cell[] = [];
    for (const { list } of cols) for (let k = 0; k < list.length; k++) { if (k === 0 || list[k - 1]!.b < list[k]!.t - eps) tops.push(list[k]!); if (k === list.length - 1 || list[k + 1]!.t > list[k]!.b + eps) bots.push(list[k]!); }
    const st = snap(tops.map((c) => c.t), Math.min), sb = snap(bots.map((c) => c.b), Math.max);
    for (const c of tops) c.t = st(c.t);
    for (const c of bots) c.b = sb(c.b);
    // 지도 그림 밖으로는 나가지 않게 (지도 끝 열·행)
    const IW = this.map.meta.image.width, IH = this.map.meta.image.height;
    for (const c of cells) { c.l = Math.max(0, c.l); c.r = Math.min(IW, c.r); c.t = Math.max(0, c.t); c.b = Math.min(IH, c.b); }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of cells) {
      if (c.b <= c.t + eps) continue;
      dim.rect(c.l, c.t, c.r - c.l, c.b - c.t);
      x0 = Math.min(x0, c.l); x1 = Math.max(x1, c.r); y0 = Math.min(y0, c.t); y1 = Math.max(y1, c.b);
    }
    // 테두리: 같은 열 위·아래로 이어지지 않는 변, 옆 열 칸이 덮지 않는 세로 구간 (몇 픽셀 차이는 무시)
    const tol = g.dy * 0.1;
    for (let i = 0; i < cols.length; i++) {
      const list = cols[i]!.list.filter((c) => c.b > c.t + eps);
      for (let k = 0; k < list.length; k++) {
        const c = list[k]!, prev = list[k - 1], next = list[k + 1];
        if (!prev || prev.b < c.t - eps) { edge.moveTo(c.l, c.t); edge.lineTo(c.r, c.t); }
        if (!next || next.t > c.b + eps) { edge.moveTo(c.l, c.b); edge.lineTo(c.r, c.b); }
        for (const sx of [-1, 1] as const) {
          const nc = cols[i + sx], x = sx < 0 ? c.l : c.r;
          const near = nc && Math.abs(nc.x - c.x) < g.dx * 1.5 ? nc.list : [];
          const cov = near.map((o) => [Math.max(o.t, c.t), Math.min(o.b, c.b)] as [number, number]).filter(([a, b]) => b > a + eps).sort((a, b) => a[0] - b[0]);
          let y = c.t;
          for (const [a, b] of cov) { if (a > y + tol) { edge.moveTo(x, y); edge.lineTo(x, a); } y = Math.max(y, b); }
          if (y < c.b - tol) { edge.moveTo(x, y); edge.lineTo(x, c.b); }
        }
      }
    }
    return [x0, y0, x1, y1];
  }

  /** 구역 옆으로 옮긴 인쇄 박스: 지도 그림의 원래 자리를 새 자리에 그대로 그림 (화면에 보일 때만) */
  private drawPanels(): void {
    if (!this.panels.length) return;
    const c = this.ctx, v = this.viewRect(40);
    for (const { src, dst } of this.panels) {
      if (dst[0] > v.x1 || dst[2] < v.x0 || dst[1] > v.y1 || dst[3] < v.y0) continue;
      const w = src[2] - src[0], h = src[3] - src[1];
      c.save();
      c.fillStyle = '#1b1d21'; c.fillRect(dst[0], dst[1], w, h);
      if (this.img) c.drawImage(this.img, src[0], src[1], w, h, dst[0], dst[1], w, h);
      else { const cl = new Path2D(); cl.rect(dst[0], dst[1], w, h); c.clip(cl); c.translate(dst[0] - src[0], dst[1] - src[1]); this.drawTiles(src); }
      c.restore();
      c.strokeStyle = 'rgba(255,214,90,0.8)'; c.lineWidth = 6; c.strokeRect(dst[0], dst[1], w, h);
    }
  }

  private drawAreaShade(): void {
    const a = this.area; if (!a) return;
    const c = this.ctx, holes = this.interactiveRects();
    // 겹치는 구멍은 하나로 합침 (evenodd 클립에서 겹친 곳이 다시 어두워지지 않게)
    for (let changed = true; changed;) {
      changed = false;
      for (let i = 0; i < holes.length && !changed; i++) for (let j = i + 1; j < holes.length; j++) {
        const p = holes[i]!, q = holes[j]!;
        if (p[0] <= q[2] && q[0] <= p[2] && p[1] <= q[3] && q[1] <= p[3]) { holes[i] = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[2], q[2]), Math.max(p[3], q[3])]; holes.splice(j, 1); changed = true; break; }
      }
    }
    c.save();
    if (holes.length) {
      const M = 1e5, clip = new Path2D(); clip.rect(-M, -M, 3 * M, 3 * M);
      for (const r of holes) clip.rect(r[0], r[1], r[2] - r[0], r[3] - r[1]);
      c.clip(clip, 'evenodd');
    }
    c.fillStyle = 'rgba(12,14,18,0.74)';
    c.fill(a.dim, 'evenodd');
    // 테두리 선도 같은 클립 안에서 — 박스 위로 지나가지 않게
    c.lineJoin = 'round';
    c.strokeStyle = 'rgba(0,0,0,0.55)'; c.lineWidth = 14; c.stroke(a.edge);
    c.strokeStyle = 'rgba(255,214,90,0.95)'; c.lineWidth = 6; c.stroke(a.edge);
    c.restore();
  }

  zoomCenter(f: number): void {
    const r = this.canvas.getBoundingClientRect();
    this.zoomAt(r.width / 2, r.height / 2, f);
  }

  private resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    if (!this.fitted && r.width > 0 && r.height > 0) { this.fitted = true; this.fit(); return; }
    if (this.refit && r.width > 0 && r.height > 0) { this.refit(); return; }
    this.draw();
  }

  /** 플레이 구역 + 옆에 붙인 박스 + 트레이를 모두 담는 사각형 (구역이 없으면 null) */
  private areaExtent(): Rect | null {
    const a = this.area; if (!a) return null;
    let [x0, y0, x1, y1] = a.bbox;
    for (const { dst: r } of this.panels) { x0 = Math.min(x0, r[0]); y0 = Math.min(y0, r[1]); x1 = Math.max(x1, r[2]); y1 = Math.max(y1, r[3]); }
    const g = this.state.game, tr = g ? this.tray(g) : [];
    if (tr.length) { y1 = Math.max(y1, this.trayTop() + Math.max(...tr.map((b) => this.trayHeight(b)))); x1 = Math.max(x1, this.trayLeft() + tr.length * (TRAY_W + 30)); }
    return [x0, y0, x1, y1];
  }

  private trayTop(): number { return this.area ? this.area.bbox[3] + 160 : this.map.meta.image.height + 40; }
  private trayLeft(): number { return this.area ? this.area.bbox[0] : 0; }

  /** 지도 좌표의 사각형이 화면에 꽉 차게 (큰 지도에서 유닛이 있는 곳만 보이기) */
  fitRect(x0: number, y0: number, x1: number, y1: number): void {
    const r = this.canvas.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0) || x1 <= x0 || y1 <= y0) { if (!this.area) this.fit(); return; }
    this.fitted = true;
    this.refit = () => this.fitRect(x0, y0, x1, y1);
    this.scale = Math.min(2, r.width / (x1 - x0), r.height / (y1 - y0));
    this.ox = r.width / 2 - ((x0 + x1) / 2) * this.scale;
    this.oy = r.height / 2 - ((y0 + y1) / 2) * this.scale;
    // 세로로 긴 화면: 남는 세로 공간을 위가 아니라 아래로 (fit과 같은 까닭)
    if (r.height > r.width) { const spare = r.height - (y1 - y0) * this.scale; if (spare > 16) this.oy -= spare / 2 - 8; }
    this.draw();
  }

  fit(): void {
    const ar = this.areaExtent();
    if (ar) { this.fitRect(ar[0] - 150, ar[1] - 150, ar[2] + 150, ar[3] + 150); return; }
    const r = this.canvas.getBoundingClientRect();
    const { width } = this.map.meta.image;
    const height = this.worldHeight();
    this.scale = Math.min(r.width / width, r.height / height);
    this.ox = (r.width - width * this.scale) / 2;
    // 가운데에 — 화면 개편(2026-12-02) 뒤로는 배치 창·판정 창이 작업 패널에 있어 지도를 가리지 않음 (전에는 세로 화면에서 위에 붙였음)
    this.oy = (r.height - height * this.scale) / 2;
    this.refit = () => this.fit();
    this.draw();
  }

  zoomAt(sx: number, sy: number, f: number): void {
    const ns = Math.min(2, Math.max(this.map.meta.tiles ? 0.02 : 0.08, this.scale * f));
    const k = ns / this.scale;
    this.refit = null;
    this.ox = sx - (sx - this.ox) * k;
    this.oy = sy - (sy - this.oy) * k;
    this.scale = ns;
    this.draw();
  }

  centerOn(id: HexId, scale?: number): void {
    const h = this.map.hex(id); if (!h) return;
    if (scale) this.scale = scale;
    this.refit = null;
    const r = this.canvas.getBoundingClientRect();
    this.ox = r.width / 2 - h.px.x * this.scale;
    this.oy = r.height / 2 - h.px.y * this.scale;
    this.draw();
  }

  private flyAnim = 0;
  /** 헥스로 부드럽게 이동·확대 (yFrac = 화면 세로 어디에 둘지: 위쪽 알림 창을 피해 아래로) */
  flyTo(id: HexId, scale = 0.5, yFrac = 0.64, ms = 650, xFrac = 0.5): void {
    const h = this.map.hex(id); if (!h) return;
    const r = this.canvas.getBoundingClientRect();
    const s1 = Math.max(this.scale * 0.6, Math.min(2, scale));
    this.flyCamera({ scale: s1, ox: r.width * xFrac - h.px.x * s1, oy: r.height * yFrac - h.px.y * s1 }, ms);
  }

  /** 여러 헥스가 다 보이게 이동·확대 (한 곳이면 flyTo와 같음). xFrac·yFrac = 가운데를 둘 화면 위치 */
  flyToHexes(ids: HexId[], scale = 0.5, yFrac = 0.64, ms = 650, xFrac = 0.5): void {
    const ps = ids.map((id) => this.map.hex(id)?.px).filter((p): p is { x: number; y: number } => !!p);
    if (!ps.length) return;
    if (ps.length === 1) { this.flyTo(ids[0]!, scale, yFrac, ms, xFrac); return; }
    const r = this.canvas.getBoundingClientRect();
    const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y), pad = 160;
    const w = Math.max(...xs) - Math.min(...xs) + 2 * pad, hh = Math.max(...ys) - Math.min(...ys) + 2 * pad;
    const fitW = r.width * Math.min(xFrac, 1 - xFrac) * 2, fitH = r.height * Math.min(yFrac, 1 - yFrac) * 2;
    const s1 = Math.max(0.08, Math.min(scale, fitW / w, fitH / hh));
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    this.flyCamera({ scale: s1, ox: r.width * xFrac - cx * s1, oy: r.height * yFrac - cy * s1 }, ms);
  }

  getCamera(): { scale: number; ox: number; oy: number } { return { scale: this.scale, ox: this.ox, oy: this.oy }; }

  /** 화면 위치·배율로 부드럽게 이동 */
  flyCamera(cam: { scale: number; ox: number; oy: number }, ms = 650): void {
    const s0 = this.scale, ox0 = this.ox, oy0 = this.oy;
    const s1 = cam.scale, ox1 = cam.ox, oy1 = cam.oy;
    const t0 = performance.now(), id0 = ++this.flyAnim;
    this.refit = null;
    const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const tick = (now: number) => {
      if (id0 !== this.flyAnim) return;
      const k = ease(Math.min(1, (now - t0) / ms));
      this.scale = s0 + (s1 - s0) * k; this.ox = ox0 + (ox1 - ox0) * k; this.oy = oy0 + (oy1 - oy0) * k;
      this.draw();
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** 알림 단계에서 강조하는 헥스 (맥박 치는 고리). more = 같이 강조할 헥스 (굴리기 전 대상 여러 곳) */
  focus: { hex: HexId; color: string; more?: HexId[] } | null = null;
  private pulseOn = false;
  setFocus(f: { hex: HexId; color: string; more?: HexId[] } | null): void {
    this.focus = f;
    if (f && !this.pulseOn) {
      this.pulseOn = true;
      const loop = () => { if (!this.focus) { this.pulseOn = false; this.draw(); return; } this.draw(); requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    }
    if (!f) this.draw();
  }

  private drawFocus(): void {
    const f0 = this.focus; if (!f0) return;
    for (const hex of [f0.hex, ...(f0.more ?? [])]) this.drawFocusAt(hex, f0.color);
  }
  private drawFocusAt(hex: HexId, color: string): void {
    const f = { hex, color };
    const h = this.map.hex(f.hex); if (!h) return;
    const c = this.ctx, t = (performance.now() % 1400) / 1400;
    // 색은 '#rrggbb'든 'rgba(…,1)'든 — 안은 옅게만 칠해 헥스 내용(카운터·지형)이 보이게
    const al = (a: number) => (f.color.startsWith('#') ? `rgba(${parseInt(f.color.slice(1, 3), 16)},${parseInt(f.color.slice(3, 5), 16)},${parseInt(f.color.slice(5, 7), 16)},${a})` : f.color.replace(/[\d.]+\)$/, `${a})`));
    this.path(f.hex); c.fillStyle = al(0.14); c.fill();
    c.lineWidth = 8; c.strokeStyle = al(1); this.path(f.hex); c.stroke();
    for (const k of [t, (t + 0.5) % 1]) {
      c.beginPath(); c.arc(h.px.x, h.px.y, 60 + k * 90, 0, Math.PI * 2);
      c.strokeStyle = al((1 - k) * 0.8); c.lineWidth = 6; c.stroke();
    }
  }

  private toMap(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: (clientX - r.left - this.ox) / this.scale, y: (clientY - r.top - this.oy) / this.scale };
  }

  /** 클릭 위치의 맨 위 카운터 */
  counterAt(clientX: number, clientY: number): { id: string; hex: HexId } | null {
    const p = this.toMap(clientX, clientY);
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const b = this.hits[i]!;
      if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return b;
    }
    return null;
  }

  hexAt(clientX: number, clientY: number): HexId | null {
    const r = this.canvas.getBoundingClientRect();
    const x = (clientX - r.left - this.ox) / this.scale, y = (clientY - r.top - this.oy) / this.scale;
    const id = this.map.axial ? this.map.hexAtPixel(x, y) : (() => { const p = pixelToHex(this.map.grid, x, y); const k = hexId(p.col, p.row); return this.map.hex(k) ? k : null; })();
    return id && !this.outsideArea(id) ? id : null; // 구역 밖은 누를 수 없음
  }

  /** 카운터 이미지 (불러오는 중이면 null, 다 불러오면 다시 그림) */
  counterImage(name: string | null | undefined): HTMLImageElement | null {
    if (!name) return null;
    if (this.imgCache.has(name)) return this.imgCache.get(name) ?? null;
    this.imgCache.set(name, null);
    const im = new Image();
    im.onload = () => { this.imgCache.set(name, im); this.scheduleDraw(); this.onCounterImage(); };
    im.src = this.counterUrl(name);
    return null;
  }

  /** 화면에 보이는 지도 좌표 범위 (여유 pad) */
  private viewRect(pad = 0): { x0: number; y0: number; x1: number; y1: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x0: -this.ox / this.scale - pad, y0: -this.oy / this.scale - pad, x1: (r.width - this.ox) / this.scale + pad, y1: (r.height - this.oy) / this.scale + pad };
  }

  // ---------------- 타일 지도 (큰 지도: 보드별 타일 피라미드) ----------------
  private tileCache = new Map<string, HTMLImageElement | null>();

  private tile(key: string, url: string): HTMLImageElement | null {
    const hit = this.tileCache.get(key);
    if (hit !== undefined) {
      if (hit) { this.tileCache.delete(key); this.tileCache.set(key, hit); } // 최근 사용 순서 유지
      return hit;
    }
    this.tileCache.set(key, null);
    const im = new Image();
    im.onload = () => {
      this.tileCache.set(key, im);
      // 오래 안 쓴 타일부터 버린다 (가장 거친 단계는 남김)
      if (this.tileCache.size > 220) {
        const last = `z${(this.map.meta.tiles?.levels ?? 1) - 1}/`;
        for (const k of this.tileCache.keys()) { if (this.tileCache.size <= 180) break; if (!k.includes(last) && this.tileCache.get(k)) this.tileCache.delete(k); }
      }
      this.scheduleDraw();
    };
    im.onerror = () => { /* 없는 타일(보드 밖)은 빈칸 */ };
    im.src = url;
    return null;
  }

  private drawTiles(only?: Rect): void {
    const t = this.map.meta.tiles; if (!t) return;
    const c = this.ctx, v = only ? { x0: only[0], y0: only[1], x1: only[2], y1: only[3] } : this.viewRect();
    // 화면 1px이 지도 몇 px인가 → 그보다 거칠지 않은 단계
    const want = Math.max(0, Math.min(t.levels - 1, Math.floor(Math.log2(1 / (this.scale * this.dpr)) + 0.35)));
    c.imageSmoothingEnabled = true;
    for (const b of t.boards) {
      if (b.x > v.x1 || b.x + b.w < v.x0 || b.y > v.y1 || b.y + b.h < v.y0) continue;
      // 거친 단계부터 겹쳐 그려 아직 안 온 타일 자리를 메운다
      for (let z = t.levels - 1; z >= want; z--) {
        const span = t.size << z; // 타일 하나가 덮는 지도 px
        const lw = b.w >> z, lh = b.h >> z;
        const tx0 = Math.max(0, Math.floor((v.x0 - b.x) / span)), tx1 = Math.min(Math.ceil(lw / t.size) - 1, Math.floor((v.x1 - b.x) / span));
        const ty0 = Math.max(0, Math.floor((v.y0 - b.y) / span)), ty1 = Math.min(Math.ceil(lh / t.size) - 1, Math.floor((v.y1 - b.y) / span));
        for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
          const key = `${b.key}/z${z}/${tx}_${ty}`;
          const im = this.tile(key, `${t.base}${key}.jpg`);
          if (!im) continue;
          // 축소 단계의 마지막 타일은 반올림으로 1px쯤 어긋나므로 실제 크기 비율로 편다
          const sx = b.w / lw, sy = b.h / lh;
          c.drawImage(im, b.x + tx * t.size * sx, b.y + ty * t.size * sy, im.naturalWidth * sx + 0.5, im.naturalHeight * sy + 0.5);
        }
      }
    }
  }

  private drawPending = false;
  private scheduleDraw(): void {
    if (this.drawPending) return;
    this.drawPending = true;
    requestAnimationFrame(() => { this.drawPending = false; this.draw(); });
  }

  private path(id: HexId): void {
    const h = this.map.hex(id)!; const c = this.ctx;
    const pts = hexCorners(this.map.grid, h.px.x, h.px.y);
    c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.closePath();
  }

  private fill(ids: Iterable<HexId>, color: string): void {
    this.ctx.fillStyle = color;
    for (const id of ids) if (this.map.hex(id)) { this.path(id); this.ctx.fill(); }
  }

  /** 끄는 카운터의 그림 이름 (지상 유닛은 보이는 면, 항공기는 손상 면) */
  ghostImage(id: string): string | null {
    const g = this.state.game; if (!g) return null;
    if (id.startsWith('air:')) { const a = g.aircraft.find((x) => x.id === id.slice(4)); return a?.images?.[a.stepsLost ? 1 : 0] ?? null; }
    const u = g.units.find((x) => x.id === id); if (!u) return null;
    return (u.orientation === 'move' && u.faces.combat && u.images?.[1]) ? u.images[1] : u.images?.[0] ?? null;
  }

  draw(): void {
    const c = this.ctx, s = this.state;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#1b1d21';
    c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    c.setTransform(this.dpr * this.scale, 0, 0, this.dpr * this.scale, this.dpr * this.ox, this.dpr * this.oy);
    c.imageSmoothingQuality = 'high';
    if (this.img) c.drawImage(this.img, 0, 0);
    else this.drawTiles();

    if (s.showGrid) {
      c.strokeStyle = 'rgba(0,0,0,0.25)'; c.lineWidth = 1.5;
      const v = this.viewRect(80);
      for (const [id, h] of this.map.hexes) { if (h.px.x < v.x0 || h.px.x > v.x1 || h.px.y < v.y0 || h.px.y > v.y1) continue; this.path(id); c.stroke(); }
    }
    this.drawAreaShade();
    this.drawPanels();
    if (s.zoc) this.fill(s.zoc, 'rgba(200,40,40,0.16)');
    const on = (k: keyof NonNullable<MapViewState['show']>) => s.show?.[k] !== false;
    // 14.8b 항공 저지 지대: 마커 헥스(진하게) + 인접 6헥스(옅게) — 마커 카운터는 시설 칸에 (drawFacilities)
    if (s.game && on('train')) {
      const tb = s.game.trainbusting.map((t) => t.hex);
      this.fill([...new Set(tb.flatMap((h) => this.map.neighbors(h)))].filter((h) => !tb.includes(h)), 'rgba(160,0,200,0.13)');
      this.fill(tb, 'rgba(160,0,200,0.30)');
    }
    // 게임 규칙의 철도 표시 (예: 1.12b 궤간 경계) — 종점은 지도 위 카운터(마커)로 놓이고, 보기 메뉴로 켜면 그 헥스들을 하이라이트만 (기본 끔)
    if (s.railMarks && s.show?.gauge === true) {
      const hs = new Set<HexId>([...(s.railMarks.hexes ?? []), ...(s.railMarks.edges ?? []).map(([a]) => a)].filter((h) => this.map.hex(h)));
      this.fill(hs, 'rgba(255,138,30,0.28)');
      const px = 1 / Math.max(this.scale, 1e-6); // 멀리서 봐도 보이게 화면 기준 최소 굵기
      for (const h of s.railMarks.hexes ?? []) { if (!this.map.hex(h)) continue; this.path(h); c.strokeStyle = '#ff8a1e'; c.lineWidth = Math.max(6, 3 * px); c.stroke(); }
    }
    if (s.reach) {
      for (const n of s.reach.values()) { this.path(n.hex); c.fillStyle = n.stop ? 'rgba(255,170,0,0.35)' : 'rgba(40,160,255,0.30)'; c.fill(); }
      c.font = 'bold 24px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      if (on('reachNum')) for (const n of s.reach.values()) {
        const h = this.map.hex(n.hex)!;
        const t = String(+n.spent.toFixed(2));
        c.lineWidth = 5; c.strokeStyle = 'rgba(255,255,255,0.9)'; c.strokeText(t, h.px.x, h.px.y + 40);
        c.fillStyle = '#0b2a4a'; c.fillText(t, h.px.x, h.px.y + 40);
      }
    }
    if (s.supply) {
      // 보급 가능(초록) 한 가지 색: 보급원에서 직접이든 사령부를 거쳐서든 — 겹쳐 칠하면 겹친 곳만 진해져 두 겹처럼 보이므로 합쳐서 한 번만
      this.fill(new Set([...s.supply.draw, ...s.supply.hq, ...s.supply.sources]), 'rgba(60,170,60,0.26)');
    }
    if (s.range) {
      this.fill(s.range.cells, s.range.color);
      // 범위 바깥 테두리
      c.strokeStyle = s.range.color.replace(/[\d.]+\)$/, '0.95)'); c.lineWidth = 4;
      for (const id of s.range.cells) {
        const h = this.map.hex(id)!; const pts = hexCorners(this.map.grid, h.px.x, h.px.y);
        const nb = this.map.neighbors(id);
        for (let k = 0; k < 6; k++) {
          const a = pts[k]!, b = pts[(k + 1) % 6]!, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          const other = nb.find((n) => { const q = this.map.hex(n)!.px; return Math.hypot(q.x - (2 * mx - h.px.x), q.y - (2 * my - h.px.y)) < 30; });
          if (!other || !s.range.cells.has(other)) { c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); }
        }
      }
      if (this.map.hex(s.range.origin)) { this.path(s.range.origin); c.lineWidth = 8; c.strokeStyle = '#fff'; c.stroke(); }
    }
    if (s.targets) { this.fill(s.targets, 'rgba(60,220,120,0.35)'); }
    if (s.attackedHexes) for (const h of s.attackedHexes) { if (!this.map.hex(h)) continue; this.path(h); c.fillStyle = 'rgba(40,40,40,0.35)'; c.fill(); c.strokeStyle = 'rgba(160,160,160,0.9)'; c.lineWidth = 3; c.stroke(); }
    if (s.attackTargets) for (const h of s.attackTargets) { if (!this.map.hex(h)) continue; this.path(h); c.fillStyle = 'rgba(230,40,40,0.16)'; c.fill(); c.strokeStyle = 'rgba(235,45,45,0.95)'; c.lineWidth = 4; c.stroke(); }
    if (s.combatHexes) {
      for (const h of s.combatHexes.from) { if (!this.map.hex(h)) continue; this.path(h); c.strokeStyle = 'rgba(255,150,30,0.9)'; c.lineWidth = 4; c.setLineDash([10, 6]); c.stroke(); c.setLineDash([]); }
      if (this.map.hex(s.combatHexes.target)) { this.path(s.combatHexes.target); c.fillStyle = 'rgba(230,40,40,0.22)'; c.fill(); c.strokeStyle = '#ff3b30'; c.lineWidth = 6; c.stroke(); }
    }
    if (s.patrol && on('patrol')) {
      this.fill(s.patrol.zone, 'rgba(40,130,255,0.26)');
      for (const h of s.patrol.bases) { if (!this.map.hex(h)) continue; this.path(h); c.fillStyle = 'rgba(80,170,255,0.45)'; c.fill(); c.strokeStyle = '#4fb0ff'; c.lineWidth = 7; c.stroke(); }
      if (this.map.hex(s.patrol.target)) { this.path(s.patrol.target); c.fillStyle = 'rgba(230,40,40,0.2)'; c.fill(); c.strokeStyle = '#ff3b30'; c.lineWidth = 6; c.setLineDash([12, 6]); c.stroke(); c.setLineDash([]); }
    }
    if (s.retBases) {
      for (const b of s.retBases.bases) { if (!this.map.hex(b.hex)) continue; this.path(b.hex); c.fillStyle = 'rgba(60,210,120,0.30)'; c.fill(); c.strokeStyle = b.hex === s.retBases.chosen ? '#ffde3b' : '#3cd278'; c.lineWidth = b.hex === s.retBases.chosen ? 9 : 6; c.stroke(); }
      if (this.map.hex(s.retBases.from)) { this.path(s.retBases.from); c.strokeStyle = '#ff3b30'; c.lineWidth = 6; c.setLineDash([12, 6]); c.stroke(); c.setLineDash([]); }
    }
    if (s.selectedHex && this.map.hex(s.selectedHex)) { this.path(s.selectedHex); c.strokeStyle = '#ffde3b'; c.lineWidth = 6; c.stroke(); }
    if (s.game) { this.hits = []; this.drawBoxes(s.game); this.drawFacilities(s.game); this.drawUnits(s.game); this.drawGroundBoxes(s.game); this.drawTray(s.game); this.drawSupplySources(); }
    // 귀환 기지 후보의 거리 표 (카운터 위에)
    if (s.over && on('over')) for (const o of s.over) {
      const h = this.map.hex(o.hex); if (!h) continue;
      this.path(o.hex); c.strokeStyle = '#ff3b30'; c.lineWidth = 7; c.setLineDash([10, 6]); c.stroke(); c.setLineDash([]);
      this.badge(h.px.x, h.px.y - 52, `⚠ ${+o.re.toFixed(1)} RE`, '#b00020', '#fff', 13);
    }
    if (s.supRoute) for (const r of s.supRoute) {
      const pts = r.path.map((h) => this.map.hex(h)?.px).filter((p): p is { x: number; y: number } => !!p);
      if (pts.length < 2) continue;
      c.strokeStyle = 'rgba(30,20,10,0.55)'; c.lineWidth = 14; c.lineJoin = 'round'; c.lineCap = 'round';
      c.beginPath(); c.moveTo(pts[0]!.x, pts[0]!.y); for (const p of pts.slice(1)) c.lineTo(p.x, p.y); c.stroke();
      c.strokeStyle = r.hq ? '#f0a020' : '#ff7a2e'; c.lineWidth = 8;
      c.beginPath(); c.moveTo(pts[0]!.x, pts[0]!.y); for (const p of pts.slice(1)) c.lineTo(p.x, p.y); c.stroke();
      const a = pts.at(-2)!, b = pts.at(-1)!, ang = Math.atan2(b.y - a.y, b.x - a.x), tip = { x: b.x - Math.cos(ang) * 26, y: b.y - Math.sin(ang) * 26 };
      c.fillStyle = r.hq ? '#f0a020' : '#ff7a2e'; c.beginPath(); c.moveTo(tip.x, tip.y);
      c.lineTo(tip.x - Math.cos(ang - 0.5) * 30, tip.y - Math.sin(ang - 0.5) * 30); c.lineTo(tip.x - Math.cos(ang + 0.5) * 30, tip.y - Math.sin(ang + 0.5) * 30); c.closePath(); c.fill();
      const m = pts[Math.floor((pts.length - 1) / 2)]!, m2 = pts[Math.ceil((pts.length - 1) / 2)]!;
      this.badge((m.x + m2.x) / 2, (m.y + m2.y) / 2, String(r.n), r.hq ? '#f0a020' : '#ff7a2e', '#1a1208', 18);
    }
    if (s.retBases) for (const b of s.retBases.bases) { const h = this.map.hex(b.hex); if (h) this.badge(h.px.x, h.px.y + 46, `${b.hex === s.retBases.chosen ? '✓ ' : ''}${b.dist}헥스`, b.hex === s.retBases.chosen ? '#ffde3b' : '#1f7a45', b.hex === s.retBases.chosen ? '#1a1208' : '#fff', 13); }
    this.drawFocus();
    if (this.dragGhost) {
      const im = this.counterImage(this.dragGhost.img), S = 56;
      c.globalAlpha = 0.85;
      if (im) c.drawImage(im, this.dragGhost.wx - S / 2, this.dragGhost.wy - S / 2, S, S); else { c.fillStyle = '#ddd'; c.fillRect(this.dragGhost.wx - S / 2, this.dragGhost.wy - S / 2, S, S); }
      c.globalAlpha = 1;
    }
    if (this.spDrag?.moved) {
      const im = this.counterImage('SP_1.png'), S = 44;
      c.globalAlpha = 0.85;
      if (im) c.drawImage(im, this.spDrag.wx - S / 2, this.spDrag.wy - S / 2, S, S); else { c.fillStyle = '#ddd'; c.fillRect(this.spDrag.wx - S / 2, this.spDrag.wy - S / 2, S, S); }
      c.globalAlpha = 1;
    }
  }

  // ---------------- 지도 위 보조표 (턴 트랙, 항구 피해 표, 오프맵 항공 기지) ----------------

  world(clientX: number, clientY: number): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [(clientX - r.left - this.ox) / this.scale, (clientY - r.top - this.oy) / this.scale];
  }

  /** 월드 좌표의 보조표 칸. 항구 표는 칸 번호 = 피해 수 */
  boxAt(wx: number, wy: number): BoxHit | null {
    const b = this.boxes; if (!b) return null;
    for (const [name, t] of Object.entries(b.portDamageTables)) {
      const i = t.cells.findIndex((r) => inRect(r, wx, wy));
      if (i >= 0) return { kind: 'port', name, hex: t.hex, hits: i };
    }
    const ti = b.turnTrack.cells.findIndex((r) => inRect(r, wx, wy));
    if (ti >= 0) return { kind: 'turn', turn: b.turnTrack.turns[ti]! };
    for (const [base, r] of Object.entries(b.offMapAirfields ?? {})) if (typeof r !== 'string' && inRect(r, wx, wy)) return { kind: 'airfield', base };
    const gi = b.airBarrageTrack?.cells.findIndex((r) => inRect(r, wx, wy)) ?? -1;
    if (gi >= 0) return { kind: 'gs', n: gi };
    const si = b.shippingTrack?.spCells.findIndex((r) => inRect(r, wx, wy)) ?? -1;
    if (si >= 0) return { kind: 'ship', unit: 'sp', n: si };
    const ki = b.shippingTrack?.tokenCells.findIndex((r) => inRect(r, wx, wy)) ?? -1;
    if (ki >= 0) return { kind: 'ship', unit: 't', n: ki };
    return null;
  }

  private markerRect(cell: Rect): Rect {
    const sz = Math.min(cell[3] - cell[1] - 8, 66), cx = cell[2] - sz / 2 - 6, cy = (cell[1] + cell[3]) / 2;
    return [cx - sz / 2, cy - sz / 2, cx + sz / 2, cy + sz / 2];
  }

  /** 한 칸에 두 진영 마커: 연합은 왼쪽, 추축은 오른쪽 */
  private sideRect(cell: Rect, side: 'allied' | 'axis'): Rect {
    const w = cell[2] - cell[0], h = cell[3] - cell[1], sz = Math.min(h - 12, w / 2 - 6, 52);
    const x = side === 'allied' ? cell[0] + 4 : cell[2] - 4 - sz, y = cell[3] - 4 - sz;
    return [x, y, x + sz, y + sz];
  }

  /** 지금 상태에서 보조표 위에 놓이는 마커들 (그리기·끌기 공용) */
  private trackMarkers(g: GameState): TrackMarker[] {
    const b = this.boxes; if (!b) return [];
    const out: TrackMarker[] = [];
    for (const t of Object.values(b.portDamageTables)) {
      const hits = g.ports[t.hex]?.hits ?? 0, cell = t.cells[hits]; if (!cell) continue;
      out.push({ id: `port:${t.hex}`, rect: this.markerRect(cell), bg: '#8a2433', lines: ['HITS', String(hits)], cells: t.cells, drop: (i) => this.onPortHits(t.hex, i) });
    }
    const gsCells = b.airBarrageTrack?.cells;
    if (gsCells) for (const side of SIDES) {
      const v = g.gsAvail?.[side]; if (v === undefined) continue;
      const cell = gsCells[Math.min(v, gsCells.length - 1)]; if (!cell) continue;
      out.push({ id: `gs:${side}`, rect: this.sideRect(cell, side), bg: SIDE_INK[side], lines: [SIDE_SHORT[side], 'GS'], cells: gsCells, drop: (i) => this.onGroundSupport(side, i) });
    }
    const st = b.shippingTrack;
    if (st && this.shippingCapT) for (const side of SIDES) {
      const cap = this.shippingCapT(side), rem = Math.max(0, cap - g.seaCapUsed[side] * 4);
      const sp = Math.floor(rem / 4), tk = rem % 4;
      const spCell = st.spCells[Math.min(sp, st.spCells.length - 1)], tkCell = st.tokenCells[tk];
      if (spCell) out.push({ id: `sp:${side}`, rect: this.sideRect(spCell, side), bg: SIDE_INK[side], lines: [SIDE_SHORT[side], 'SP'], cells: st.spCells, drop: (i) => this.onShipping(side, Math.min(cap, i * 4 + tk)) });
      if (tkCell) out.push({ id: `tk:${side}`, rect: this.sideRect(tkCell, side), bg: SIDE_INK[side], lines: [SIDE_SHORT[side], 'T'], cells: st.tokenCells, drop: (i) => this.onShipping(side, Math.min(cap, sp * 4 + i)) });
    }
    return out;
  }

  private markerAt(wx: number, wy: number): TrackMarker | null {
    const g = this.state.game; if (!g) return null;
    return this.trackMarkers(g).find((m) => inRect(m.rect, wx, wy)) ?? null;
  }

  private drawBoxes(g: GameState): void {
    const b = this.boxes; if (!b) return;
    const c = this.ctx;
    const marker = (r: Rect, bg: string, lines: string[], ghost = false) => {
      const w = r[2] - r[0];
      c.globalAlpha = ghost ? 0.85 : 1;
      c.fillStyle = 'rgba(0,0,0,0.45)'; c.fillRect(r[0] + 3, r[1] + 3, w, w);
      c.fillStyle = bg; c.fillRect(r[0], r[1], w, w);
      c.strokeStyle = '#fff'; c.lineWidth = 2; c.strokeRect(r[0] + 2, r[1] + 2, w - 4, w - 4);
      c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
      lines.forEach((t, i) => { c.font = `bold ${i ? Math.round(w * 0.42) : Math.round(w * 0.2)}px system-ui, sans-serif`; c.fillText(t, r[0] + w / 2, r[1] + w * (i ? 0.62 : 0.24)); });
      c.globalAlpha = 1;
    };
    // 턴 트랙: 현재 턴 칸 강조 + 턴 마커 (색 = 지금 플레이어 턴 진영)
    const ti = b.turnTrack.turns.indexOf(g.pos.turn), tc = b.turnTrack.cells[ti];
    if (tc) {
      c.strokeStyle = '#ffde3b'; c.lineWidth = 6; c.strokeRect(tc[0] - 3, tc[1] - 3, tc[2] - tc[0] + 6, tc[3] - tc[1] + 6);
      const r: Rect = [tc[0] - 72, tc[1] + 2, tc[0] - 6, tc[1] + 68];
      const side = g.pos.playerTurn === 0 ? null : g.pos.playerTurn === 1 ? g.pos.firstPlayer : otherSideOf(g.pos.firstPlayer);
      marker(r, side ? SIDE_INK[side] : '#444', ['TURN', String(g.pos.turn)]);
    }
    // 항구 피해 표, GS 트랙, 해상 수송량 트랙 (끌고 있는 마커는 맨 위에, 놓을 수 있는 칸은 초록 테두리)
    const ms = this.trackMarkers(g), dragId = this.markerDrag?.id;
    for (const m of ms) if (m.id !== dragId) marker(m.rect, m.bg, m.lines);
    const dm = ms.find((m) => m.id === dragId);
    if (dm) {
      c.strokeStyle = 'rgba(60,220,120,0.9)'; c.lineWidth = 4;
      for (const cl of dm.cells) c.strokeRect(cl[0], cl[1], cl[2] - cl[0], cl[3] - cl[1]);
      const w = dm.rect[2] - dm.rect[0], p = this.markerDrag!;
      marker([p.x - w / 2, p.y - w / 2, p.x + w / 2, p.y + w / 2], dm.bg, dm.lines, true);
    }
    // 오프맵 항공 기지: 활성은 왼쪽, 비활성은 오른쪽 절반
    for (const [base, r] of Object.entries(b.offMapAirfields ?? {})) {
      if (typeof r === 'string') continue;
      if (this.state.targetBoxes?.has(`off:${base}`)) { c.strokeStyle = 'rgba(60,220,120,0.95)'; c.lineWidth = 8; c.strokeRect(r[0], r[1], r[2] - r[0], r[3] - r[1]); }
      // 귀환 기지 고르기 (14.1c): 갈 수 있는 오프맵 기지 칸도 초록(고른 곳은 노랑) + 거리
      const rb = this.state.retBases?.bases.find((x) => x.hex === `off:${base}`);
      if (rb) {
        const chosen = this.state.retBases!.chosen === `off:${base}`;
        c.fillStyle = 'rgba(60,210,120,0.18)'; c.fillRect(r[0], r[1], r[2] - r[0], r[3] - r[1]);
        c.strokeStyle = chosen ? '#ffde3b' : '#3cd278'; c.lineWidth = chosen ? 12 : 8; c.strokeRect(r[0], r[1], r[2] - r[0], r[3] - r[1]);
        this.badge((r[0] + r[2]) / 2, r[1] + 28, `${chosen ? '✓ ' : ''}${rb.dist}헥스`, chosen ? '#ffde3b' : '#1f7a45', chosen ? '#1a1208' : '#fff', 22);
      }
      const planes = g.aircraft.filter((a) => !a.dead && a.base === `off:${base}` && a.arrivesTurn === undefined);
      const half = (r[2] - r[0]) / 2, gap = 6;
      for (const [i, list] of [planes.filter((a) => a.active), planes.filter((a) => !a.active)].entries()) {
        // 칸 안에 다 들어가도록 카운터 크기를 줄인다
        let S = 58;
        while (S > 24 && Math.ceil(list.length / Math.max(1, Math.floor((half - 20) / (S + gap)))) * (S + gap) > r[3] - r[1] - 60) S -= 4;
        const x0 = r[0] + i * half + 10, perRow = Math.max(1, Math.floor((half - 20) / (S + gap)));
        list.forEach((a, k) => {
          const x = x0 + (k % perRow) * (S + gap), y = r[1] + 56 + Math.floor(k / perRow) * (S + gap);
          this.drawAirCounter(a, x, y, S);
          this.hits.push({ id: `air:${a.id}`, hex: `off:${base}`, x, y, w: S, h: S });
        });
      }
      const lim = this.refitLimit?.(base), used = g.offMapRefitUsed?.[base] ?? 0;
      if (lim !== undefined) this.badge(r[0] + 70, r[3] - 22, `정비 ${used}/${lim}`, used >= lim ? '#8a2433' : '#2f5d8a', '#fff', 15);
    }
  }

  private badge(x: number, y: number, text: string, bg: string, fg = '#fff', size = 14): void {
    const c = this.ctx;
    c.font = `bold ${size}px system-ui, sans-serif`;
    const w = c.measureText(text).width + 8;
    c.fillStyle = bg; c.fillRect(x - w / 2, y - size / 2 - 3, w, size + 6);
    c.fillStyle = fg; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, x, y);
  }

  /** 시설 카운터 (그림이 없으면 글자 배지) */
  /**
   * 한 헥스 안의 고정 자리 (평평한 윗변 헥스, 반지름 R = 63px 기준을 지도 격자에 맞춰 늘이고 줄임).
   * 모든 자리가 그 헥스 안에 들어가 이웃 헥스의 것과 겹치지 않는다:
   *  가운데 = 지상 스택(함선도 같은 자리), 왼쪽 꼭짓점 = 보급 저장소, 오른쪽 꼭짓점 = 항공기,
   *  아래 왼쪽 = 진지, 아래 오른쪽 = 항공 기지, 위 띠 = 승점 별·항구 피해·게임 마커
   */
  private slots() {
    const k = hexRadius(this.map.grid) / 63.27;
    const sq = (S: number, x: number, y: number) => ({ S: S * k, x: x * k, y: y * k });
    return {
      k,
      ground: sq(56, -28, -36),
      sp: sq(30, -60, -21),
      air: sq(30, 30, -21),
      hog: sq(28, -30, 24),
      ab: sq(28, 2, 24),
      marker: sq(30, -15, -55),
      star: { x: -24 * k, y: -42 * k, r: 11 * k },
      port: { x: 16 * k, y: -44 * k },
    };
  }

  private drawFacilityCounter(img: string, x: number, y: number, S: number, side: 'allied' | 'axis', fallback: string, overlays?: readonly string[]): void {
    const c = this.ctx, im = this.counterImage(img);
    if (!im) { this.badge(x + S / 2, y + S / 2, fallback, SIDE_INK[side], '#fff', 12); return; }
    c.fillStyle = 'rgba(0,0,0,0.45)'; c.fillRect(x + 2, y + 2, S, S);
    c.drawImage(im, x, y, S, S);
    // 겹쳐 그릴 그림 (예: 철도 종점 카운터의 방향별 Line·Head) — 같은 크기로 차례대로
    for (const o of overlays ?? []) { const oi = this.counterImage(o); if (oi) c.drawImage(oi, x, y, S, S); }
    c.strokeStyle = SIDE_INK[side]; c.lineWidth = 2.5; c.strokeRect(x, y, S, S);
  }

  private drawFacilities(g: GameState): void {
    const L = this.slots();
    for (const vh of this.state.show?.victory === false ? [] : g.victoryHexes ?? []) {
      const h = this.map.hex(vh); if (!h) continue;
      const c = this.ctx, st = L.star;
      c.save(); c.translate(h.px.x + st.x, h.px.y + st.y);
      c.beginPath();
      for (let i = 0; i < 10; i++) { const r = i % 2 ? st.r * 0.45 : st.r, a = -Math.PI / 2 + (i * Math.PI) / 5; c.lineTo(r * Math.cos(a), r * Math.sin(a)); }
      c.closePath(); c.fillStyle = '#ffd21f'; c.fill(); c.strokeStyle = '#5a3d00'; c.lineWidth = 2; c.stroke(); c.restore();
    }
    // 진지 (16.0)·항공 기지 (15.0) 카운터: 헥스 아래쪽 왼편·오른편, 유닛 스택 밑에 깔린다
    // 14.8 항공 저지 마커 카운터 (보라 'TB')
    if (this.state.show?.train !== false) for (const t of g.trainbusting) { const h = this.map.hex(t.hex); if (h) this.badge(h.px.x, h.px.y - 34, '항공 저지', '#6b2a8a', '#fff', 12); }
    for (const hh of g.hedgehogs) { const h = this.map.hex(hh.hex); if (h) this.drawFacilityCounter(`Hedgehog_${Math.min(4, Math.max(1, hh.level))}.png`, h.px.x + L.hog.x, h.px.y + L.hog.y, L.hog.S, hh.side, `진지${hh.level}`); }
    for (const b of g.airbases) {
      const h = this.map.hex(b.hex); if (!h) continue;
      if (b.strip) this.badge(h.px.x + L.ab.x + L.ab.S / 2, h.px.y + L.ab.y + L.ab.S / 2, '비행장', SIDE_INK[b.side], '#fff', 11);
      else this.drawFacilityCounter(`Airbase_${b.side}_${Math.min(3, Math.max(1, b.level))}.png`, h.px.x + L.ab.x, h.px.y + L.ab.y, L.ab.S, b.side, `✈${b.level}`);
    }
    // 게임 규칙의 마커 (헥스 위쪽 가운데)
    for (const m of g.mapMarkers ?? []) {
      if ((m.turn !== undefined && m.turn !== g.pos.turn) || (m.playerTurn !== undefined && m.playerTurn !== g.pos.playerTurn)) continue;
      const h = this.map.hex(m.hex); if (h) this.drawFacilityCounter(m.image, h.px.x + L.marker.x, h.px.y + L.marker.y, L.marker.S, m.side, m.label, m.overlays);
    }
    for (const [hex, p] of Object.entries(g.ports)) { const h = this.map.hex(hex); if (h && p.hits) this.badge(h.px.x + L.port.x, h.px.y + L.port.y, `피해${p.hits}`, '#8a2433', '#fff', 11); }
    // 보급 저장소 — 그 헥스의 수송 유닛(트럭·마차)에 실린 SP도 합쳐서 (헥스를 누르지 않아도 그 헥스의 SP 총량이 보이게). 배에 실린 것은 함선 칸에서 따로
    const dumps = new Map<string, number>();
    for (const d of g.dumps) {
      if (d.onUnitId && !g.units.some((u) => u.id === d.onUnitId && !u.dead)) continue;
      const hx = dumpHex(g, d); if (!hx) continue;
      if (this.hidden(d.side) && g.units.some((u) => u.side === d.side && u.hex === hx && !u.dead)) continue; // 4.9a 스택 아래 SP는 안 보임
      const k = `${hx}|${d.side}`; dumps.set(k, (dumps.get(k) ?? 0) + d.tokens);
    }
    for (const [k, t] of dumps) {
      const [hx, side] = k.split('|'); const h = this.map.hex(hx!); if (!h) continue;
      // 4.9a: 적 저장소는 있다는 것만 보이고 양은 모른다
      const sx = h.px.x + L.sp.x, sy = h.px.y + L.sp.y;
      if (this.hidden(side as 'allied' | 'axis')) { this.drawHiddenSp(sx, sy, L.sp.S, side as 'allied' | 'axis'); continue; }
      this.drawSpStack(sx, sy, t, side as 'allied' | 'axis', L.sp.S, 4 * L.k);
      this.hits.push({ id: `spd:${hx}|${side}`, hex: hx!, x: sx - 2, y: sy - 14 * L.k, w: L.sp.S + 16 * L.k, h: L.sp.S + 16 * L.k });
    }
    // SP를 쓸 수 있는 저장소 강조 + 클릭 영역
    for (const src of this.state.spSources ?? []) {
      const h = this.map.hex(src.hex); if (!h) continue;
      const c = this.ctx, col = src.direct ? 'rgba(60,220,120,1)' : 'rgba(250,200,40,1)';
      const spx = h.px.x + L.sp.x + L.sp.S / 2, spy = h.px.y + L.sp.y + L.sp.S / 2;
      for (const q of src.hqHexes) {
        const hq = this.map.hex(q); if (!hq) continue;
        c.setLineDash([14, 10]); c.strokeStyle = 'rgba(250,200,40,0.9)'; c.lineWidth = 5;
        c.beginPath(); c.moveTo(spx, spy); c.lineTo(hq.px.x, hq.px.y); c.stroke(); c.setLineDash([]);
      }
      c.lineWidth = 6; c.strokeStyle = col;
      c.beginPath(); c.arc(spx, spy, L.sp.S * 0.85, 0, Math.PI * 2); c.stroke();
      if (src.preferred) { c.fillStyle = '#ffde3b'; c.font = `bold ${Math.round(22 * L.k)}px system-ui`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('★', spx, spy - L.sp.S * 1.05); }
      this.hits.push({ id: `sp:${src.hex}`, hex: src.hex, x: spx - L.sp.S, y: spy - L.sp.S, w: L.sp.S * 2, h: L.sp.S * 2 });
    }
    // 지도 위 기지의 항공기: 지상 스택처럼 맨 위 한 장 + 가장자리 두께 + 개수 (헥스를 누르면 전부 보임)
    // 항모(18.2)가 여럿인 헥스도 지도에는 스택 하나 (헥스 밖으로 넘치지 않게) — 더블클릭해 펼치면 항모별로 나뉨
    const air = new Map<string, typeof g.aircraft>();
    for (const a of g.aircraft) if (!a.dead && a.base && !a.base.startsWith('off:') && a.arrivesTurn === undefined) (air.get(a.base) ?? air.set(a.base, []).get(a.base)!).push(a);
    for (const [hx, list0] of air) {
      const h = this.map.hex(hx); if (!h) continue;
      const enemy = this.hidden(list0[0]!.side);
      const sel = this.state.selectedAir;
      // 맨 위: 선택한 것 > 활동 > 비활동
      const rank = (a: (typeof list0)[number]) => (sel?.has(a.id) ? 2 : a.active ? 1 : 0);
      const top = enemy ? visibleTopAir(list0)! : [...list0].sort((a, b) => rank(a) - rank(b)).at(-1)!;
      const S = L.air.S, x = h.px.x + L.air.x, y = h.px.y + L.air.y;
      if (this.isExpanded(hx, 'air')) { this.placeholder(x, y, S); continue; }
      if (list0.length > 1) this.drawEdges(x, y, S, list0.length, top.side);
      const im = this.counterImage(top.images?.[top.stepsLost && top.images[1] ? 1 : 0]);
      if (im) { this.ctx.globalAlpha = top.active ? 1 : 0.55; this.ctx.drawImage(im, x, y, S, S); this.ctx.globalAlpha = 1; }
      else this.badge(x + S / 2, y + S / 2, top.airType, '#222');
      if (!enemy && list0.some((a) => sel?.has(a.id))) { this.ctx.strokeStyle = '#ffde3b'; this.ctx.lineWidth = 4; this.ctx.strokeRect(x, y, S, S); }
      if (list0.length > 1) this.badge(x + S - 2, y + 2, `${list0.length}`, '#111', '#ffde3b', 11);
      this.hits.push({ id: `air:${top.id}`, hex: hx, x, y, w: S, h: S });
    }
    // 함선
    const ships = new Map<string, typeof g.ships>();
    for (const sh of g.ships) if (!sh.dead && sh.hex && !sh.hex.startsWith('box:') && sh.arrivesTurn === undefined) (ships.get(sh.hex) ?? ships.set(sh.hex, []).get(sh.hex)!).push(sh);
    // 지상·항공 스택처럼 맨 위 한 장 + 가장자리 두께 + 개수 (헥스를 누르면 오른쪽 칸에 전부)
    for (const [hx, list] of ships) {
      const h = this.map.hex(hx); if (!h) continue;
      const sel = this.state.selectedShips;
      // 맨 위: 선택한 것 > 전투 함선(항모·순양함 …) > 상륙정
      const rank = (sh: (typeof list)[number]) => (sel?.has(sh.id) ? 2 : sh.kind === 'landingCraft' ? 0 : 1);
      const top = [...list].sort((a, b) => rank(a) - rank(b)).at(-1)!;
      const S = L.ground.S, x = h.px.x + L.ground.x, y = h.px.y + L.ground.y;
      if (this.isExpanded(hx, 'ship')) { this.placeholder(x, y, S); continue; }
      if (list.length > 1) this.drawEdges(x, y, S, list.length, top.side);
      const im = this.counterImage(top.images?.[top.damaged && top.images[1] ? 1 : 0]);
      if (im) this.ctx.drawImage(im, x, y, S, S);
      else this.badge(h.px.x, h.px.y + 10, top.kind === 'landingCraft' ? 'LC' : '⚓', '#16324a', '#fff', 18);
      if (list.some((sh) => sel?.has(sh.id))) { this.ctx.strokeStyle = '#ffde3b'; this.ctx.lineWidth = 4; this.ctx.strokeRect(x, y, S, S); }
      if (list.length > 1) this.badge(x + S - 2, y + 2, `${list.length}`, '#111', '#ffde3b', 11);
      const onShip = list.reduce((a, sh) => a + g.dumps.filter((d) => d.onUnitId === sh.id).reduce((s2, d) => s2 + d.tokens, 0) + (sh.cargoTokens ?? 0), 0);
      if (onShip > 0 && !this.hidden(top.side)) this.drawCarried(x, y + S, onShip, S);
      if (list.some((sh) => sh.portDeployed)) {
        // 18.4f E: 전환한 페이즈에는 작동 안 함 (보급원·해상 수송은 다음 페이즈부터)
        const gp = this.state.game?.pos;
        const fresh = !!gp && list.some((sh) => sh.portDeployed && sh.deployedAt === `${gp.turn}:${gp.playerTurn}:${currentStep(gp).phase}`);
        this.badge(x + S / 2, y + S + 8, fresh ? 'LST 항구 · 다음 페이즈부터' : 'LST 항구', fresh ? '#555' : '#1f4d7a', '#fff', 12);
      }
      this.hits.push({ id: `ship:${top.id}`, hex: hx, x, y, w: S, h: S });
    }
  }

  private drawCounter(u: Unit, x: number, y: number, S: number, register = true, showCarried = true, fogged = false): void {
    const c = this.ctx;
    const sel = this.state.selectedIds.has(u.id);
    c.fillStyle = 'rgba(0,0,0,0.45)'; c.fillRect(x + 3, y + 3, S, S);
    const useBack = u.orientation === 'move' && !!u.faces.combat && !!u.images?.[1];
    const im = this.counterImage(u.images?.[useBack ? 1 : 0]);
    if (im) c.drawImage(im, x, y, S, S);
    else {
      c.fillStyle = SIDE_COLOR[u.side]; c.fillRect(x, y, S, S);
      c.fillStyle = SIDE_INK[u.side]; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = 'bold 15px system-ui, sans-serif'; c.fillText(u.type.toUpperCase(), x + S / 2, y + 14);
      const f = face(u);
      c.font = 'bold 16px system-ui, sans-serif';
      const top = u.kind === 'transport' || u.kind === 'extender' ? `${u.points ?? ''}${u.kind === 'extender' ? 'EX' : 'T'}` : f.attackCapable ? `${f.strength}` : `(${f.strength})`;
      c.fillText(`${top}-${f.ma}`, x + S / 2, y + S - 13);
    }
    c.strokeStyle = sel ? '#ffde3b' : '#111'; c.lineWidth = sel ? 5 : 1.5; c.strokeRect(x, y, S, S);
    // 상태 칩: 종류별 색 (모드 = 파랑, 경고 = 빨강, 이번 페이즈 행동 = 회색, 스텝 = 어두운 회색). 폭을 넘으면 다음 줄
    const lv = this.state.chipLevel ?? 'all';
    // 4.9a: 안개여도 맨 위 유닛의 보급 부족은 상대도 앎 (모드 마커는 아래에서). 탄약·잃은 스텝은 모름
    const chips = fogged
      ? (u.outOfSupply ? [{ t: '보급부족', k: 'warn' as ChipKind }] : [])
      : [...unitChips(u), ...(this.state.titleChips?.get(u.id) ?? [])];
    if (!fogged) { const ml = MODE_LABEL[modeName(u)]; if (ml && u.kind !== 'transport' && u.kind !== 'extender') chips.unshift({ t: ml, k: modeName(u) === 'dg' ? 'warn' : 'mode' }); }
    else if (modeName(u) === 'dg' || modeName(u) === 'reserve' || modeName(u) === 'strat' || modeName(u) === 'exploit') chips.push({ t: MODE_LABEL[modeName(u)]!, k: modeName(u) === 'dg' ? 'warn' : 'mode' }); // 모드 마커는 맨 위 카운터에 보임
    if (lv === 'none') chips.length = 0;
    else if (lv === 'key') chips.splice(0, chips.length, ...chips.filter((ch) => ch.k === 'mode' || ch.k === 'warn'));
    if (chips.length) {
      c.font = 'bold 11px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      let row = 0, cx = x + S;
      for (const ch of chips) {
        const w = c.measureText(ch.t).width + 6;
        if (cx - w < x - 2 && cx < x + S) { row++; cx = x + S; }
        c.fillStyle = CHIP_BG[ch.k]; c.fillRect(cx - w, y + row * 15, w, 15);
        c.fillStyle = '#fff'; c.fillText(ch.t, cx - w / 2, y + row * 15 + 8);
        cx -= w + 1;
      }
    }
    if (u.moved) { c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(x, y, S, S); }
    // 연료 (12.5c): 이번 페이즈(단일 유닛) 또는 다음 정리까지(편제·사령부) 연료가 있음 — 상대 유닛은 안개(4.9)면 숨김
    if (!fogged && lv === 'all' && this.state.fueledIds?.has(u.id)) {
      const hq = u.kind === 'hq' && u.hqFuelMarker;
      c.font = 'bold 12px system-ui, sans-serif';
      const txt = hq ? '연료 HQ' : '연료', w = c.measureText(txt).width + 8;
      c.fillStyle = '#17803d'; c.fillRect(x + S - w, y + S - 17, w, 17);
      c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.strokeRect(x + S - w, y + S - 17, w, 17);
      c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(txt, x + S - w / 2, y + S - 8);
    }
    const left = !fogged && lv === 'all' ? this.state.mpLeft?.get(u.id) : undefined;
    if (left !== undefined) {
      c.font = 'bold 12px system-ui, sans-serif';
      const txt = `MP ${+left.toFixed(1)}`, w = c.measureText(txt).width + 8;
      c.fillStyle = 'rgba(20,90,170,0.95)'; c.fillRect(x, y + S - 17, w, 17);
      c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(txt, x + w / 2, y + S - 8);
    }
    if (this.state.combatSpent && u.attacked) {
      c.fillStyle = 'rgba(30,30,30,0.5)'; c.fillRect(x, y, S, S);
      c.font = 'bold 11px system-ui, sans-serif'; const w = c.measureText('공격함').width + 6;
      c.fillStyle = 'rgba(90,90,90,0.95)'; c.fillRect(x, y + S - 15, w, 15);
      c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('공격함', x + w / 2, y + S - 7);
    }
    const carried = this.state.game?.dumps.filter((d) => d.onUnitId === u.id).reduce((a, d) => a + d.tokens, 0) ?? 0;
    if (carried > 0 && showCarried) this.drawCarried(x, y + S, carried, S);
    if (register) this.hits.push({ id: u.id, hex: u.hex!, x, y, w: S, h: S });
    if (register && carried > 0 && showCarried && u.kind === 'transport') { const s = Math.round(S * 0.42); this.hits.push({ id: `spc:${u.id}`, hex: u.hex!, x: x - 2, y: y + S - s, w: s * 2.4, h: s + 4 }); }
  }

  /** 펼친 스택: 헥스 위쪽에 한 줄로 늘어놓는다 */
  private isExpanded(hex: HexId, kind: 'ground' | 'air' | 'ship'): boolean {
    return this.state.expandedHex === hex && (this.state.expandedKind ?? 'ground') === kind;
  }
  /** 펼친 스택의 원래 자리: 흐린 점선 자리표시 */
  private placeholder(x: number, y: number, S: number): void {
    const c = this.ctx;
    c.strokeStyle = 'rgba(255,222,59,0.9)'; c.setLineDash([6, 4]); c.lineWidth = 3; c.strokeRect(x, y, S, S); c.setLineDash([]);
  }

  /** 펼친 스택의 카운터 목록 (화면 아래 펼침 칸이 그림). 항모(18.2) 탑재기는 항모별 묶음 이름 */
  expandedItems(): Array<{ kind: 'ground' | 'air' | 'ship'; id: string; name: string; group?: string }> {
    const g = this.state.game, hex = this.state.expandedHex;
    if (!g || !hex) return [];
    const kind = this.state.expandedKind ?? 'ground';
    if (kind === 'air') {
      const sel = this.state.selectedAir;
      const rank = (a: GameState['aircraft'][number]) => (sel?.has(a.id) ? 2 : a.active ? 1 : 0);
      const cvName = (a: GameState['aircraft'][number]) => (a.carrierId ? `항모 ${g.ships.find((sh) => sh.id === a.carrierId)?.name ?? ''}` : '기지');
      const list = g.aircraft.filter((a) => !a.dead && a.base === hex && a.arrivesTurn === undefined)
        .sort((a, b) => (a.carrierId ?? '').localeCompare(b.carrierId ?? '') || rank(b) - rank(a))
        .map((a) => ({ kind, id: a.id, name: a.name, group: cvName(a) as string | undefined }));
      if (!list.some((it) => it.group !== '기지')) for (const it of list) it.group = undefined; // 항모가 없으면 묶음 표시 없음
      return list;
    }
    if (kind === 'ship') {
      const rank = (sh: GameState['ships'][number]) => (sh.kind === 'landingCraft' ? 0 : 1);
      return g.ships.filter((sh) => !sh.dead && sh.hex === hex && sh.arrivesTurn === undefined).sort((a, b) => rank(a) - rank(b)).map((sh) => ({ kind, id: sh.id, name: sh.name }));
    }
    // 맨 위 카운터가 왼쪽 (지도 스택의 위부터)
    return this.stackOrder(g.units.filter((u) => onMap(u) && u.hex === hex)).reverse().map((u) => ({ kind, id: u.id, name: u.name }));
  }

  /** 펼침 칸의 캔버스에 카운터 하나를 지도와 똑같이 그림 (모드·상태 칩, MP, 연료, 실은 보급, 고름 표시) */
  paintCounter(cv: HTMLCanvasElement, kind: 'ground' | 'air' | 'ship', id: string, S = 64): void {
    const g = this.state.game; if (!g) return;
    const W = S + 10, H = S + 22, d = this.dpr;
    if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); cv.style.width = `${W}px`; cv.style.height = `${H}px`; }
    const c2 = cv.getContext('2d'); if (!c2) return;
    const saved = this.ctx;
    this.ctx = c2;
    try {
      c2.setTransform(d, 0, 0, d, 0, 0); c2.clearRect(0, 0, W, H);
      if (kind === 'air') { const a = g.aircraft.find((x) => x.id === id); if (a) this.drawAirCounter(a, 5, 4, S); }
      else if (kind === 'ship') { const sh = g.ships.find((x) => x.id === id); if (sh) this.drawShipCounter(sh, 5, 4, S); }
      else { const u = g.units.find((x) => x.id === id); if (u) this.drawCounter(u, 5, 4, S, false, true, false); }
    } finally { this.ctx = saved; }
  }

  /** 지도 그림 아래 트레이까지 포함한 높이 */
  private worldHeight(): number {
    const g = this.state.game, h = this.map.meta.image.height;
    if (!g) return h;
    const tr = this.tray(g);
    return tr.length ? h + 40 + Math.max(...tr.map((b) => this.trayHeight(b))) : h;
  }

  private trayHeight(b: TrayBox): number {
    const n = b.units.length + b.aircraft.length, per = Math.floor((TRAY_W - 20) / (TRAY_S + 8));
    return 64 + Math.max(1, Math.ceil(n / per)) * (TRAY_S + 8) + 10;
  }

  /** 월드 좌표의 박스·트레이 칸·오프맵 비행장 */
  placeAt(wx: number, wy: number): string | null {
    for (const t of this.trayRects) if (inRect(t.rect, wx, wy)) return t.place;
    for (const [name, r] of Object.entries(this.groundBoxes)) if (inRect(r, wx, wy)) return `box:${name}`;
    for (const [base, r] of Object.entries(this.boxes?.offMapAirfields ?? {})) if (typeof r !== 'string' && inRect(r, wx, wy)) return `off:${base}`;
    return null;
  }

  /** 박스 안에 카운터를 격자로 (클릭 영역 등록) */
  private gridCounters(r: Rect, top: number, items: Array<{ hitId: string; place: string; draw: (x: number, y: number, S: number) => void }>, S: number): void {
    const gap = 8, per = Math.max(1, Math.floor((r[2] - r[0] - 16 + gap) / (S + gap)));
    items.forEach((it, i) => {
      const x = r[0] + 8 + (i % per) * (S + gap), y = r[1] + top + Math.floor(i / per) * (S + gap);
      it.draw(x, y, S);
      this.hits.push({ id: it.hitId, hex: it.place, x, y, w: S, h: S });
    });
  }

  private drawAirCounter(a: GameState['aircraft'][number], x: number, y: number, S: number): void {
    if (this.hidden(a.side)) { this.drawBlank(x, y, S, a.side); return; }
    const c = this.ctx, sel = this.state.selectedAir?.has(a.id);
    const im = this.counterImage(a.images?.[a.stepsLost && a.images[1] ? 1 : 0]);
    c.fillStyle = 'rgba(0,0,0,0.4)'; c.fillRect(x + 2, y + 2, S, S);
    if (im) { c.globalAlpha = a.active ? 1 : 0.6; c.drawImage(im, x, y, S, S); c.globalAlpha = 1; }
    else { c.fillStyle = '#333'; c.fillRect(x, y, S, S); c.fillStyle = '#fff'; c.font = 'bold 13px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(a.airType, x + S / 2, y + S / 2); }
    if (a.flown) { c.fillStyle = 'rgba(0,0,0,0.4)'; c.fillRect(x, y, S, S); }
    if (sel) { c.strokeStyle = '#ffde3b'; c.lineWidth = 5; c.strokeRect(x, y, S, S); }
  }

  private drawShipCounter(sh: GameState['ships'][number], x: number, y: number, S: number): void {
    const c = this.ctx;
    const im = this.counterImage(sh.images?.[sh.damaged && sh.images[1] ? 1 : 0]);
    c.fillStyle = 'rgba(0,0,0,0.4)'; c.fillRect(x + 2, y + 2, S, S);
    if (im) c.drawImage(im, x, y, S, S); else { c.fillStyle = '#16324a'; c.fillRect(x, y, S, S); }
    if (this.state.selectedShips?.has(sh.id)) { c.strokeStyle = '#ffde3b'; c.lineWidth = 5; c.strokeRect(x, y, S, S); }
  }

  /** 지상 유닛 오프맵 박스: 지도에 인쇄된 칸 안에 유닛·함선·보급을 늘어놓는다 */
  private drawGroundBoxes(g: GameState): void {
    const c = this.ctx;
    for (const [name, r] of Object.entries(this.groundBoxes)) {
      const place = `box:${name}`;
      const units = this.stackOrder(g.units.filter((u) => u.hex === place && !u.dead && u.arrivesTurn === undefined));
      const ships = g.ships.filter((x) => x.hex === place && !x.dead && x.arrivesTurn === undefined);
      const sp = g.dumps.filter((d) => d.hex === place && !d.onUnitId);
      if (this.state.targetBoxes?.has(place)) { c.strokeStyle = 'rgba(60,220,120,0.95)'; c.lineWidth = 8; c.strokeRect(r[0], r[1], r[2] - r[0], r[3] - r[1]); }
      if (sp.some((d) => d.unlimited)) this.badge(r[2] - 110, r[1] + 22, '보급 무제한 (1.4)', '#2e5a2a', '#fff', 15);
      else if (sp.length && this.hidden(sp[0]!.side)) this.drawHiddenSp(r[2] - 66, r[1] + 6, 44, sp[0]!.side);
      else if (sp.length) { const tot = sp.reduce((a, d) => a + d.tokens, 0); this.drawSpStack(r[2] - 66, r[1] + 6, tot, sp[0]!.side, 44, 8); }
      const n = units.length + ships.length;
      const S = n > 40 ? 44 : n > 24 ? 52 : 60;
      this.gridCounters(r, 44, [
        ...units.map((u) => ({ hitId: u.id, place, draw: (x: number, y: number, s: number) => (this.hidden(u.side) ? this.drawBlank(x, y, s, u.side) : this.drawCounter(u, x, y, s, false)) })),
        ...ships.map((sh) => ({ hitId: `ship:${sh.id}`, place, draw: (x: number, y: number, s: number) => this.drawShipCounter(sh, x, y, s) })),
      ], S);
    }
  }

  /** 지도 그림 아래 트레이: 시작 배치 대기 항공기, 섬 도착 증원 */
  private drawTray(g: GameState): void {
    this.trayRects = [];
    const boxes = this.tray(g); if (!boxes.length) return;
    const c = this.ctx, y0 = this.trayTop(), left = this.trayLeft();
    boxes.forEach((b, i) => {
      const x0 = left + i * (TRAY_W + 30), h = this.trayHeight(b), r: Rect = [x0, y0, x0 + TRAY_W, y0 + h];
      this.trayRects.push({ place: b.place, rect: r });
      c.fillStyle = 'rgba(30,33,38,0.95)'; c.fillRect(r[0], r[1], TRAY_W, h);
      c.strokeStyle = this.state.targetBoxes?.has(b.place) ? 'rgba(60,220,120,0.95)' : SIDE_COLOR[b.side]; c.lineWidth = 6; c.strokeRect(r[0], r[1], TRAY_W, h);
      c.fillStyle = '#fff'; c.font = 'bold 30px system-ui, sans-serif'; c.textAlign = 'left'; c.textBaseline = 'middle';
      c.fillText(`${b.title} (${b.units.length + b.aircraft.length})`, r[0] + 16, r[1] + 30);
      this.gridCounters(r, 64, [
        ...b.units.map((u) => ({ hitId: u.id, place: b.place, draw: (x: number, y: number, s: number) => this.drawCounter(u, x, y, s, false) })),
        ...b.aircraft.map((a) => ({ hitId: `air:${a.id}`, place: b.place, draw: (x: number, y: number, s: number) => this.drawAirCounter(a, x, y, s) })),
      ], TRAY_S);
    });
  }

  private drawSupplySources(): void {
    const sup = this.state.supply; if (!sup) return;
    for (const hx of sup.sources) {
      const h = this.map.hex(hx); if (!h) continue;
      const c = this.ctx;
      // 헥스 아래 가운데 (자기 헥스 안 — 이웃 헥스와 겹치지 않게)
      const k = hexRadius(this.map.grid) / 63.27, sx = h.px.x, sy = h.px.y + 40 * k, r = 13 * k;
      c.beginPath(); c.arc(sx, sy, r, 0, Math.PI * 2); c.fillStyle = '#1f6b2a'; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 3; c.stroke();
      c.fillStyle = '#fff'; c.font = `bold ${Math.round(15 * k)}px system-ui`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('S', sx, sy + 1);
    }
  }

  /** 보급 저장소: SP 카운터를 비스듬히 쌓고(최대 4장), 아래에 합계 */
  private drawSpStack(x: number, y: number, tokens: number, side: 'allied' | 'axis', S: number, step = 6): void {
    const c = this.ctx;
    const pieces = spPieces(tokens);
    const shown = pieces.slice(0, 4).reverse(); // 큰 것을 맨 위에
    shown.forEach((k, i) => {
      const px = x + i * step, py = y - i * step;
      const im = this.counterImage(`SP_${k}.png`);
      c.fillStyle = 'rgba(0,0,0,0.45)'; c.fillRect(px + 2, py + 2, S, S);
      if (im) c.drawImage(im, px, py, S, S); else { c.fillStyle = '#ddd'; c.fillRect(px, py, S, S); }
      c.strokeStyle = SIDE_INK[side]; c.lineWidth = 2.5; c.strokeRect(px, py, S, S);
    });
    const n = shown.length;
    this.badge(x + S / 2 + (n - 1) * step / 2, y + S + 8 - (n - 1) * step, fmtTokens(tokens) + (pieces.length > 4 ? ` (${pieces.length}장)` : ''), SIDE_INK[side], '#fff', 12);
  }

  /** 양을 알 수 없는 적 보급 저장소 (4.9a) */
  private drawHiddenSp(x: number, y: number, S: number, side: 'allied' | 'axis'): void {
    const c = this.ctx;
    c.fillStyle = 'rgba(0,0,0,0.45)'; c.fillRect(x + 2, y + 2, S, S);
    c.fillStyle = SIDE_COLOR[side]; c.fillRect(x, y, S, S);
    c.strokeStyle = SIDE_INK[side]; c.lineWidth = 2.5; c.strokeRect(x, y, S, S);
    c.fillStyle = SIDE_INK[side]; c.font = `bold ${Math.round(S * 0.36)}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('SP', x + S / 2, y + S * 0.4); c.font = `bold ${Math.round(S * 0.3)}px system-ui, sans-serif`; c.fillText('?', x + S / 2, y + S * 0.75);
  }

  /** 트럭·상륙정에 실은 SP: 카운터 아래 작은 SP 그림 + 양 */
  private drawCarried(x: number, y: number, tokens: number, S: number): void {
    const c = this.ctx, s = Math.round(S * 0.42);
    const im = this.counterImage(`SP_${spPieces(tokens)[0] ?? '1T'}.png`);
    c.fillStyle = 'rgba(0,0,0,0.5)'; c.fillRect(x - 1, y - s + 1, s + 2, s + 2);
    if (im) c.drawImage(im, x, y - s + 2, s, s);
    c.font = `bold ${Math.round(s * 0.42)}px system-ui, sans-serif`;
    const txt = fmtTokens(tokens), w = c.measureText(txt).width + 6;
    c.fillStyle = 'rgba(20,60,20,0.92)'; c.fillRect(x + s, y - s * 0.55, w, s * 0.55);
    c.fillStyle = '#fff'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(txt, x + s + 3, y - s * 0.27);
  }

  private stackOrder(list: Unit[]): Unit[] {
    // 4.8b: 비전투(트럭 등) 아래, ZOC 유닛(4.9a에서 보이는 유닛)이 맨 위
    return fogStackOrder(list);
  }

  /** 안개 때문에 이 진영의 것을 가려야 하는가 */
  private hidden(side: 'allied' | 'axis'): boolean {
    return !!this.state.fogSide && side !== this.state.fogSide;
  }

  /** 뒷면만 보이는 카운터 (안개 속 박스·기지) */
  private drawBlank(x: number, y: number, S: number, side: 'allied' | 'axis'): void {
    const c = this.ctx;
    c.fillStyle = 'rgba(0,0,0,0.45)'; c.fillRect(x + 2, y + 2, S, S);
    c.fillStyle = SIDE_COLOR[side]; c.fillRect(x, y, S, S);
    c.strokeStyle = SIDE_INK[side]; c.lineWidth = 2; c.strokeRect(x, y, S, S);
    c.fillStyle = SIDE_INK[side]; c.font = `bold ${Math.round(S * 0.45)}px system-ui`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('?', x + S / 2, y + S / 2);
  }

  /** 겹친 카운터의 가장자리 (스택 두께만 보이게) */
  private drawEdges(x: number, y: number, S: number, n: number, side: 'allied' | 'axis'): void {
    const c = this.ctx, k = Math.min(n - 1, 3);
    for (let i = k; i >= 1; i--) {
      c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(x - i * 3 + 2, y + i * 3 + 2, S, S);
      c.fillStyle = SIDE_COLOR[side]; c.fillRect(x - i * 3, y + i * 3, S, S);
      c.strokeStyle = SIDE_INK[side]; c.lineWidth = 1.5; c.strokeRect(x - i * 3, y + i * 3, S, S);
    }
  }

  private drawUnits(g: GameState): void {
    const c = this.ctx;
    const byHex = new Map<HexId, Unit[]>();
    for (const u of g.units) if (onMap(u)) (byHex.get(u.hex!) ?? byHex.set(u.hex!, []).get(u.hex!)!).push(u);
    const L = this.slots(), S = L.ground.S;
    for (const [hex, list0] of byHex) {
      const h = this.map.hex(hex); if (!h) continue;
      if (this.isExpanded(hex, 'ground')) {
        // 펼쳐진 스택은 원래 자리에 흐린 자리표시만
        c.strokeStyle = 'rgba(255,222,59,0.9)'; c.setLineDash([6, 4]); c.lineWidth = 3; c.strokeRect(h.px.x + L.ground.x, h.px.y + L.ground.y, S, S); c.setLineDash([]);
        continue;
      }
      let list = this.stackOrder(list0);
      // 고른 아군 유닛은 스택 맨 위에 (펼친 칸에서 고르고 접은 뒤에도 무엇을 골랐는지 보이게) — 상대 스택(안개)은 그대로
      const picked = list.filter((u) => this.state.selectedIds.has(u.id));
      if (picked.length && picked.length < list.length && !this.hidden(list[0]!.side)) list = [...list.filter((u) => !this.state.selectedIds.has(u.id)), ...picked];
      const top = list[list.length - 1]!;
      const fogged = this.hidden(top.side);
      const x0 = h.px.x + L.ground.x, y0 = h.px.y + L.ground.y;
      // 스택은 맨 위 카운터만, 아래는 가장자리로 두께만 (더블클릭 = 펼치기)
      if (list.length > 1) this.drawEdges(x0, y0, S, list.length, top.side);
      this.drawCounter(top, x0, y0, S, true, list.length === 1 && !fogged, fogged);
      if (list.length > 1 && !fogged) {
        const ids = new Set(list.map((u) => u.id));
        const carried = g.dumps.filter((d) => d.onUnitId && ids.has(d.onUnitId)).reduce((a, d) => a + d.tokens, 0);
        if (carried > 0) this.drawCarried(x0 - 9, y0 + S + 9, carried, S);
      }
      if (list.length > 1) this.badge(x0 + S - 2, y0 + 2, `${list.length}`, '#111', '#ffde3b', 12);
      // 스택 아래 유닛의 경고 상태 요약 (펼치지 않아도) — 적 스택은 안개(4.9a)면 숨김
      if (list.length > 1 && !fogged) {
        const warn = list.slice(0, -1).filter((u) => u.mode === 'dg' || u.outOfSupply || u.internal !== 'ok').length;
        if (warn) this.badge(x0 + 2, y0 + 2, `⚠${warn}`, '#b00020', '#fff', 12);
      }
    }
  }
}
