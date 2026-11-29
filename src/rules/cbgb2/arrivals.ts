// 1.8 증원 진입: 지도 밖에서 오는 새 증원(유닛·SP)은 정해진 곳으로만 들어온다.
// SP는 보급표(supplyTable.ts)가 그 헥스 가운데 고르게 한다. 여기는 증원 박스의 유닛 — 박스 훅(boxes)으로 진입 헥스만 받는다.
// 진입 헥스 목록은 보급표 쪽과 같은 것을 index.ts가 이어 준다 (기능 모듈은 서로를 모른다).
//
// 앱이 가리지 못하는 것 (플레이어가 지킨다):
//  - 지도 세트 사이의 '이동(transfer)'은 증원이 아니다 (도착 책자의 주 6) — 박스에서는 둘을 가를 수 없어 모두 진입 헥스로 받는다
//  - 도착 책자가 헥스를 따로 정한 유닛
// 이런 때는 유닛 패널의 '수동 배치 (규칙 무시)'로 놓는다.
import type { GameState } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import { currentStep, phasingSide } from '../../engine/sequence';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { stackRE } from '../../engine/game';
import { currentRE, type Side, type Unit } from '../../engine/units';
import type { CbFeature } from './feature';
import { cbMarkers, cbPeek, cbRailBound, cbRailHex } from './state';

/** 증원 박스 (src/scenarios/cbgb2.ts의 CB_ARRIVAL_BOX와 같다) */
export const ARRIVAL_BOX: Record<Side, string> = { axis: 'box:추축 증원', allied: 'box:소련 증원' };

let entryHexes: (s: GameState, map: MapData, side: Side) => HexId[] = () => [];
/** 진영의 증원 진입 헥스 (1.8) — index.ts가 보급표의 것과 같은 목록을 넣는다 */
export const setArrivalEntryHexes = (f: typeof entryHexes): void => { entryHexes = f; };

let limited: (s: GameState, map: MapData) => Array<{ name: string; hexes: HexId[]; cap: number }> = () => [];
/** 1.8c 소련 제한 진입점과 지금의 한도 — index.ts가 entry.ts의 것을 넣는다 */
export const setArrivalLimits = (f: typeof limited): void => { limited = f; };

/** 이번 턴에 그 제한 진입점으로 이미 들어온 증원 유닛의 RE */
export const arrivalUsed = (s: GameState, name: string): number => { const e = cbPeek(s)?.entryUsed; return e && e.turn === s.pos.turn ? e.re[name] ?? 0 : 0; };

/** 제한 진입점에 이번 턴에 들어온 양을 더해 적는다 (유닛의 RE + SP — 1 SP = 1 RE, 시리즈 4.7a) */
function addUsed(s: GameState, p: { name: string; cap: number }, re: number): void {
  const m = cbMarkers(s);
  if (m.entryUsed?.turn !== s.pos.turn) m.entryUsed = { turn: s.pos.turn, re: {} };
  m.entryUsed.re[p.name] = (m.entryUsed.re[p.name] ?? 0) + re;
  logp(s, `${p.name}: 이번 턴 증원 ${fmtRe(m.entryUsed.re[p.name]!)} / ${p.cap} RE (1.8c — 유닛과 SP를 합쳐서)`);
}
const fmtRe = (n: number): string => String(Math.round(n * 100) / 100);
/** 이름 + 은/는 (받침에 맞춰 — '세바스토폴은', '엘리스타는') */
const topic = (name: string): string => { const c = name.charCodeAt(name.length - 1); return `${name}${c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? '은' : '는'}`; };

/** 1.8c: 받은 SP를 이 헥스에 이만큼(토큰) 놓으면 한도를 넘는가 — 넘으면 이유. 제한 진입점이 아니거나 추축이면 null */
export function arrivalSupplyProblem(s: GameState, map: MapData, side: Side, hex: HexId, tokens: number): string | null {
  if (side !== 'allied') return null;
  const p = entryOf(s, map, side).list.find((x) => x.hexes.includes(hex));
  if (!p) return null;
  const re = tokens / 4, used = arrivalUsed(s, p.name);
  if (used + re <= p.cap) return null;
  const room = Math.max(0, Math.floor((p.cap - used) * 4));
  return `${topic(p.name)} 턴마다 증원 ${p.cap} RE까지 (1.8c — 유닛과 SP를 합쳐서, 1 SP = 1 RE${p.cap === 3 ? '. 지도 가장자리에서 철도가 이어지지 않음' : ''}) — 이번 턴에 ${fmtRe(used)} RE가 들어왔음. 여기에는 ${room >= 4 ? `${room / 4} SP` : `${room}T`}까지만 놓을 수 있음`;
}

/** 1.8c: 받은 SP를 제한 진입점에 놓았으면 그만큼을 한도에 더한다 */
export function arrivalSupplyPlaced(s: GameState, map: MapData, side: Side, hex: HexId, tokens: number): void {
  if (side !== 'allied') return;
  const p = limited(s, map).find((x) => x.hexes.includes(hex));
  if (p) addUsed(s, p, tokens / 4);
}

/** 1.8c: 이 유닛들을 이 헥스로 들이면 한도를 넘는가 — 넘으면 이유, 아니면 null. 제한 진입점이 아니면 null */
export function arrivalLimitProblem(s: GameState, map: MapData, us: readonly Unit[], hex: HexId, list?: ReturnType<typeof limited>): string | null {
  if (us[0]?.side !== 'allied') return null;
  const p = (list ?? limited(s, map)).find((x) => x.hexes.includes(hex)); // list = 미리 구해 둔 목록 (철도 연결 판정이 무거워 헥스마다 다시 하지 않는다)
  if (!p) return null;
  const re = us.reduce((a, u) => a + currentRE(u), 0), used = arrivalUsed(s, p.name);
  return used + re > p.cap ? `${topic(p.name)} 턴마다 증원 ${p.cap} RE까지 (1.8c${p.cap === 3 ? ' — 지도 가장자리에서 철도가 이어지지 않음' : ''}) — 이번 턴에 ${fmtRe(used)} RE가 들어왔고, 고른 것은 ${re} RE` : null;
}

const arrived = (s: GameState, id: string): Unit | null => {
  const u = s.units.find((x) => x.id === id);
  return u && !u.dead && u.arrivesTurn === undefined && u.hex === ARRIVAL_BOX[u.side] ? u : null;
};

/** 지금이 그 진영의 증원 페이즈인가 — 증원은 자기 증원 페이즈에만 놓는다 (시리즈 13.6). 화면의 '증원 배치' 창도 이때만 뜬다 */
export const arrivalPhase = (s: GameState, side: Side): boolean => !s.setupPhase && currentStep(s.pos).id === 'reinforcement' && phasingSide(s.pos) === side;
const NOT_NOW = '증원은 자기 증원 페이즈에만 놓음 (13.6·1.8)';

/** 고른 유닛이 모두 증원 박스에 이미 도착해 있는 한 진영의 유닛인가 (박스 훅이 이쪽으로 넘길지) */
export function isArrivalPick(s: GameState, unitIds: string[]): boolean {
  const us = unitIds.map((id) => arrived(s, id));
  return us.length > 0 && us.every((u) => !!u && u.side === us[0]!.side);
}

/**
 * 증원 박스의 유닛을 놓을 수 있는 헥스 (1.8): 열린 진입 도시와 지도 가장자리 진입 헥스 — 적 유닛이 있는 곳은 뺀다.
 * 고른 것이 증원 박스의 유닛이 아니면 null (다른 박스 규칙으로). 진입 헥스가 하나도 없는 판도 null — 막다른 길을 만들지 않는다
 */
export function arrivalTargets(s: GameState, map: MapData, unitIds: string[]): HexId[] | null {
  if (!isArrivalPick(s, unitIds)) return null;
  const us = unitIds.map((id) => arrived(s, id)!);
  if (!arrivalPhase(s, us[0]!.side)) return []; // 증원 페이즈가 아니면 놓을 곳이 없다 (막다른 길이 아니라 '지금은 아님')
  const { all, list } = entryOf(s, map, us[0]!.side);
  if (!all.length) return null;
  const rail = us.some(cbRailBound); // 열차포는 철도 헥스로만 들어온다
  return all.filter((h) => !arrivalLimitProblem(s, map, us, h, list) && (!rail || cbRailHex(map, h))); // 1.8c 한도가 찬 제한 진입점은 뺀다
}

// 화면은 같은 상태로 여러 번 묻는다 (고를 때마다·그릴 때마다) — 철도 연결 판정이 무거우니 상태 객체마다 한 번만 구한다.
// 명령은 상태를 복사해 고치므로, 고치는 쪽(arrivalExit)은 이 기억을 쓰지 않는다
const memo = new WeakMap<GameState, Partial<Record<Side, { all: HexId[]; list: ReturnType<typeof limited> }>>>();
function entryOf(s: GameState, map: MapData, side: Side): { all: HexId[]; list: ReturnType<typeof limited> } {
  const m = memo.get(s) ?? {};
  if (!memo.has(s)) memo.set(s, m);
  return (m[side] ??= { all: entryHexes(s, map, side).filter((h) => map.isLand(h)), list: side === 'allied' ? limited(s, map) : [] });
}

/** 한도와 상관없이 그 진영의 진입 헥스인가 (거절하는 이유를 가르려고) */
function isEntryHex(s: GameState, map: MapData, side: Side, hex: HexId): boolean {
  return entryHexes(s, map, side).includes(hex) && map.isLand(hex);
}

/** 증원 박스에서 고른 유닛을 이 진입 헥스에 놓는다 */
export function arrivalExit(s: GameState, map: MapData, unitIds: string[], hex: HexId): void {
  if (!isArrivalPick(s, unitIds)) throw new RuleError('증원 박스에 도착해 있는 유닛이 아님');
  const us = unitIds.map((id) => arrived(s, id)!);
  if (!arrivalPhase(s, us[0]!.side)) throw new RuleError(NOT_NOW);
  const list = us[0]!.side === 'allied' ? limited(s, map) : [];
  const entry = isEntryHex(s, map, us[0]!.side, hex);
  const over = entry ? arrivalLimitProblem(s, map, us, hex, list) : null;
  if (over) throw new RuleError(`${hex}: ${over}`);
  if (entry && us.some(cbRailBound) && !cbRailHex(map, hex)) throw new RuleError(`${hex}: 열차포는 철도 헥스에만`);
  if (!entry) throw new RuleError(`${hex}: 증원 진입 헥스가 아님 — 열린 진입 도시나 지도 가장자리의 철도·도로 헥스로만, 적 유닛이 있는 헥스 불가 (1.8). 책자가 헥스를 따로 정한 유닛은 '수동 배치'로`);
  for (const id of unitIds) {
    const u = arrived(s, id)!;
    logp(s, `[증원 진입 1.8] ${u.name}: ${u.hex!.slice(4)} → ${hex}`);
    u.hex = hex; u.phaseStartHex = hex;
  }
  const p = list.find((x) => x.hexes.includes(hex));
  if (p) addUsed(s, p, us.reduce((a, u) => a + currentRE(u), 0));
}

let southBox: (s: GameState) => string | null = () => null;
/** 1.8b 6: 소련 증원이 바로 들어갈 수 있는 남쪽 끝 박스 (이 판에 없으면 null) — index.ts가 southBox.ts의 것을 넣는다 */
export const setArrivalSouthBox = (f: typeof southBox): void => { southBox = f; };

/** 자기 증원 페이즈에 놓을 수 있는(진입 헥스가 하나라도 있는) 기다리는 증원 — 이것이 남아 있으면 다음 단계로 못 넘어간다 */
export function arrivalMust(s: GameState, map: MapData, side: Side): Unit[] {
  if (!arrivalPhase(s, side)) return [];
  return arrivalWaiting(s, side).filter((u) => (arrivalTargets(s, map, [u.id]) ?? []).length > 0);
}

/**
 * 13.6: 증원의 진입은 미룰 수 없다 — 자기 증원 페이즈에 놓을 수 있는 증원이 남아 있으면 다음 단계로 못 넘어간다.
 * 놓을 곳이 없는 증원(진입 헥스 없음·1.8c 한도가 다 참)은 세지 않는다 — 다음 증원 페이즈에 다시 나온다.
 * 빠져나갈 길: '남은 증원 자동 배치', 창의 '수동 배치'(책자가 헥스를 따로 정한 유닛·교환으로 온 유닛), 할 일 칸의 '증원 받지 않기'(선택 증원)
 */
export function arrivalsBlock(s: GameState, map: MapData): string | null {
  const side = phasingSide(s.pos);
  if (!side) return null;
  const must = arrivalMust(s, map, side);
  return must.length ? `증원 유닛 ${must.length}개를 먼저 놓으세요 — 증원은 미룰 수 없음 (13.6). '남은 증원 자동 배치'로 한꺼번에 놓을 수 있고, 받지 않을 선택 증원은 할 일 칸의 '증원 받지 않기'로` : null;
}

/**
 * 남은 증원 자동 배치: 한 편제(사단 등)는 한 헥스에 함께, 아군 사령부에 가장 가까운 진입 헥스로 — 쌓기 한도(10 RE)를 넘지 않는 곳을 먼저 고른다.
 *   (전에는 덜 쌓인 헥스부터 채워서, 한 사단의 연대들이 지도 구석의 가장자리 헥스에 하나씩 흩어졌다.)
 * 사령부가 지도에 없으면 아군 유닛에 가장 가까운 곳. 1.8c 한도·열차포의 철도 조건은 묶음마다 다시 본다 — 묶음으로 안 되면 하나씩.
 * 놓을 곳이 없는 증원은 그대로 둔다
 */
export function arrivalAuto(s: GameState, map: MapData, side: Side): void {
  if (!arrivalPhase(s, side)) throw new RuleError(NOT_NOW);
  const onMapMine = s.units.filter((x) => x.side === side && !x.dead && !!x.hex && !x.hex.startsWith('box:') && !!map.hex(x.hex));
  const hqs = onMapMine.filter((x) => x.kind === 'hq');
  const anchors = (hqs.length ? hqs : onMapMine).map((x) => map.hex(x.hex!)!.px);
  const far = (h: HexId): number => { const p = map.hex(h)!.px; let best = Infinity; for (const q of anchors) { const d = (p.x - q.x) ** 2 + (p.y - q.y) ** 2; if (d < best) best = d; } return best; };
  const place = (us: Unit[]): boolean => {
    const ids = us.map((u) => u.id), re = us.reduce((a, u) => a + currentRE(u), 0);
    const cand = (arrivalTargets(s, map, ids) ?? []).map((h) => [stackRE(s, h, side) + re > 10 ? 1 : 0, far(h), h] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2]));
    if (!cand[0]) return false;
    arrivalExit(s, map, ids, cand[0][2]);
    return true;
  };
  // 편제별 묶음 (편제가 없는 유닛은 하나씩)
  const groups = new Map<string, Unit[]>();
  for (const u of arrivalWaiting(s, side)) { const k = u.formation ? `f:${u.formation}` : `u:${u.id}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(u); }
  for (const us of groups.values()) if (!place(us) && us.length > 1) for (const u of us) place([u]);
}

/** 할 일 칸의 '증원 받지 않기' 버튼이 내는 타이틀 명령 */
export const ARRIVAL_DECLINE_CMD = 'arrivalDecline';

/** 증원 받지 않기: 도착표의 선택(Optional) 증원처럼 받지 않아도 되는 유닛을 판에서 뺀다 (재건 대상도 아니다). 되돌리기는 화면의 '되돌리기'로 */
export function arrivalDecline(s: GameState, unitId: string): void {
  const u = s.units.find((x) => x.id === unitId);
  if (!u || u.dead || u.arrivesTurn !== undefined || u.hex !== ARRIVAL_BOX[u.side]) throw new RuleError('증원 박스에 도착해 기다리는 그 유닛이 없음');
  if (!arrivalPhase(s, u.side)) throw new RuleError(NOT_NOW);
  logp(s, `[증원 받지 않음] ${u.name} — 판에서 뺌 (선택 증원 등)`);
  u.dead = true; u.hex = null; u.noRebuild = true;
}

/** 할 일 칸의 '남쪽 끝 박스로' 버튼이 내는 타이틀 명령 */
export const ARRIVAL_SOUTH_CMD = 'arrivalToSouthBox';

/**
 * 1.8b 6: 증원 박스에서 기다리는 소련 유닛을 남쪽 끝 박스로 들인다 (which = 유닛 id, 또는 'all').
 * 박스에서 지도로 나오는 것은 3.3대로 (자기 이동 단계에 별 헥스로)
 */
export function arrivalToSouthBox(s: GameState, which: string): void {
  const box = southBox(s);
  if (!box) throw new RuleError('이 판에는 남쪽 끝 박스가 없음');
  if (!arrivalPhase(s, 'allied')) throw new RuleError(NOT_NOW);
  const us = arrivalWaiting(s, 'allied').filter((u) => which === 'all' || u.id === which);
  if (!us.length) throw new RuleError('증원 박스에 도착해 기다리는 그 유닛이 없음');
  for (const u of us) { logp(s, `[증원 진입 1.8b 6] ${u.name}: 소련 증원 → 남쪽 끝 박스`); u.hex = box; u.phaseStartHex = box; }
}

/** 그 진영의 증원 박스에 도착해 기다리는 유닛 */
export const arrivalWaiting = (s: GameState, side: Side): Unit[] => s.units.filter((u) => u.side === side && !u.dead && u.arrivesTurn === undefined && u.hex === ARRIVAL_BOX[side]);

const WHO: Record<Side, string> = { axis: '추축', allied: '소련' };

/**
 * 할 일 칸의 안내: 자기 증원 페이즈에, 증원 박스에 도착한 유닛이 기다리고 있으면 한 줄 — 무엇을 어디에 어떻게 놓는지.
 * 다른 단계에는 보이지 않는다 (증원은 증원 페이즈에만 놓고, '증원 배치' 창도 그때만 뜬다)
 */
export function arrivalsTodo(s: GameState): Array<{ text: string; note?: string; side?: Side; buttons: Array<{ label: string; title?: string; cmd: string; args: Array<string | { pick: 'choice'; title: string; choices: Array<[string, string]> }> }> }> {
  const side = phasingSide(s.pos);
  if (!side || s.over || !arrivalPhase(s, side)) return [];
  const us = arrivalWaiting(s, side);
  if (!us.length) return [];
  const names = [...new Set(us.map((u) => u.name.replace(/^(Ge|Sv|Axis) /, '')))];
  // 1.8b 6: 소련 증원은 남쪽 끝 박스로도 들어올 수 있다 — 어느 유닛을 보낼지 고른다
  const south = side === 'allied' && southBox(s)
    ? [{ label: '남쪽 끝 박스로 들이기 (1.8b 6)', title: '소련 증원은 남쪽 끝 박스로도 들어올 수 있다 (늘 열려 있음). 박스에서 지도로는 자기 이동 단계에 남쪽 끝의 별 헥스로 나온다 (3.3)', cmd: ARRIVAL_SOUTH_CMD,
        args: [{ pick: 'choice' as const, title: '남쪽 끝 박스로 들일 증원 유닛', choices: [[`기다리는 ${us.length}개 전부`, 'all'] as [string, string], ...us.map((u): [string, string] => [u.name.replace(/^Sv /, ''), u.id])] }] }]
    : [];
  // 받지 않아도 되는 증원 (도착표의 Optional 등): 어느 유닛인지는 플레이어가 안다 — 고르게 한다
  const decline = [{ label: '증원 받지 않기', title: "도착표의 선택(Optional) 증원처럼 받지 않아도 되는 유닛을 판에서 뺀다 (재건 대상도 아님). 잘못 눌렀으면 '되돌리기'", cmd: ARRIVAL_DECLINE_CMD,
    args: [{ pick: 'choice' as const, title: '받지 않을 증원 유닛', choices: us.map((u): [string, string] => [u.name.replace(/^(Ge|Sv|Axis) /, ''), u.id]) }] }];
  return [{ side, buttons: [...south, ...decline], text: `${WHO[side]} 증원 유닛 ${us.length}개가 기다림 — 아래 '증원 배치' 창의 유닛을 지도의 초록 진입 헥스로 끌거나, 고르고 클릭`,
    note: `${names.slice(0, 6).join(', ')}${names.length > 6 ? ' …' : ''}. 진입 헥스 (1.8): 열린 진입 도시와 지도 가장자리의 철도·도로 헥스. 책자가 헥스를 따로 정한 유닛은 유닛 패널의 '수동 배치'로` }];
}

/** 증원 페이즈 알림의 할 일 줄: 이번 턴에 도착하는 유닛과 이미 기다리는 유닛 */
function arrivalLines(s: GameState, side: Side): string[] {
  const box = s.units.filter((u) => u.side === side && !u.dead && u.hex === ARRIVAL_BOX[side]);
  const now = box.filter((u) => u.arrivesTurn !== undefined && u.arrivesTurn <= s.pos.turn).length, waiting = box.filter((u) => u.arrivesTurn === undefined).length;
  if (!now && !waiting) return [];
  return [`▶ 증원 유닛 ${now + waiting}개 놓기 — 아래 '증원 배치' 창의 유닛을 지도의 초록 진입 헥스로 끌거나, 고르고 클릭 (1.8)`,
    // 둘이 섞여 있을 때만 나눠 적는다 (시작 턴의 증원은 '기다리는 것'으로 잡혀 '이번 턴 도착 0개'라고 나오던 것)
    ...(now && waiting ? [`· 이번 턴 도착 ${now}개, 앞서 와서 기다리는 것 ${waiting}개`] : [])];
}

/** 놓기는 박스 훅(boxes)으로 한다 (index.ts). 증원 페이즈 알림에는 도착한 유닛을 놓으라는 할 일 줄을 넣는다 */
export const arrivalsFeature: CbFeature = { name: '1.8 증원 진입 헥스', beforeArrivals: arrivalLines };
