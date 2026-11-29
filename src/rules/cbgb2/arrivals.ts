// 1.8 증원 진입: 지도 밖에서 오는 새 증원(유닛·SP)은 정해진 곳으로만 들어온다.
// SP는 보급표(supplyTable.ts)가 그 헥스 가운데 고르게 한다. 여기는 증원 박스의 유닛 — 박스 훅(boxes)으로 진입 헥스만 받는다.
// 진입 헥스 목록은 보급표 쪽과 같은 것을 index.ts가 이어 준다 (기능 모듈은 서로를 모른다).
//
// 앱이 가리지 못하는 것 (플레이어가 지킨다):
//  - 지도 세트 사이의 '이동(transfer)'은 증원이 아니다 (도착 책자의 주 6) — 박스에서는 둘을 가를 수 없어 모두 진입 헥스로 받는다
//  - 1.8b 6 남쪽 끝 박스로 바로 들어오기
//  - 1.8c의 한도에 SP를 함께 세기 (유닛의 RE만 센다 — 그곳에 놓는 SP는 플레이어가 더해 볼 것)
//  - 도착 책자가 헥스를 따로 정한 유닛
// 이런 때는 유닛 패널의 '수동 배치 (규칙 무시)'로 놓는다.
import type { GameState } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { currentRE, type Side, type Unit } from '../../engine/units';
import type { CbFeature } from './feature';
import { cbMarkers, cbPeek } from './state';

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

/** 1.8c: 이 유닛들을 이 헥스로 들이면 한도를 넘는가 — 넘으면 이유, 아니면 null. 제한 진입점이 아니면 null */
export function arrivalLimitProblem(s: GameState, map: MapData, us: readonly Unit[], hex: HexId, list?: ReturnType<typeof limited>): string | null {
  if (us[0]?.side !== 'allied') return null;
  const p = (list ?? limited(s, map)).find((x) => x.hexes.includes(hex)); // list = 미리 구해 둔 목록 (철도 연결 판정이 무거워 헥스마다 다시 하지 않는다)
  if (!p) return null;
  const re = us.reduce((a, u) => a + currentRE(u), 0), used = arrivalUsed(s, p.name);
  return used + re > p.cap ? `${p.name}는 턴마다 증원 ${p.cap} RE까지 (1.8c${p.cap === 3 ? ' — 지도 가장자리에서 철도가 이어지지 않음' : ''}) — 이번 턴에 ${used} RE가 들어왔고, 고른 것은 ${re} RE` : null;
}

const arrived = (s: GameState, id: string): Unit | null => {
  const u = s.units.find((x) => x.id === id);
  return u && !u.dead && u.arrivesTurn === undefined && u.hex === ARRIVAL_BOX[u.side] ? u : null;
};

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
  const { all, list } = entryOf(s, map, us[0]!.side);
  if (!all.length) return null;
  return all.filter((h) => !arrivalLimitProblem(s, map, us, h, list)); // 1.8c 한도가 찬 제한 진입점은 뺀다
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
  const list = us[0]!.side === 'allied' ? limited(s, map) : [];
  const entry = isEntryHex(s, map, us[0]!.side, hex);
  const over = entry ? arrivalLimitProblem(s, map, us, hex, list) : null;
  if (over) throw new RuleError(`${hex}: ${over}`);
  if (!entry) throw new RuleError(`${hex}: 증원 진입 헥스가 아님 — 열린 진입 도시나 지도 가장자리의 철도·도로 헥스로만, 적 유닛이 있는 헥스 불가 (1.8). 책자가 헥스를 따로 정한 유닛은 '수동 배치'로`);
  for (const id of unitIds) {
    const u = arrived(s, id)!;
    logp(s, `[증원 진입 1.8] ${u.name}: ${u.hex!.slice(4)} → ${hex}`);
    u.hex = hex; u.phaseStartHex = hex;
  }
  const p = list.find((x) => x.hexes.includes(hex));
  if (p) {
    const m = cbMarkers(s);
    if (m.entryUsed?.turn !== s.pos.turn) m.entryUsed = { turn: s.pos.turn, re: {} };
    m.entryUsed.re[p.name] = (m.entryUsed.re[p.name] ?? 0) + us.reduce((a, u) => a + currentRE(u), 0);
    logp(s, `${p.name}: 이번 턴 증원 ${m.entryUsed.re[p.name]} / ${p.cap} RE (1.8c — 그곳에 놓는 SP도 이 한도에 듦, 직접 더해 볼 것)`);
  }
}

/** 기능 목록에 올려 두는 이름표 — 놓기는 박스 훅(boxes)으로 한다 (index.ts) */
export const arrivalsFeature: CbFeature = { name: '1.8 증원 진입 헥스' };
