// Case Blue + GBII 1.8 Reinforcement Entry — 철도 연결(특히 복선)로 열리는 증원 진입 도시의 판정.
//   1.8a 독일: 1) 스몰렌스크 — (GBII) B1.25로 나가는 복선으로  2) 코노토프 — C1.11로 나가는 복선으로
//              3) 쿠르스크 — C1.11로 나가는 복선으로  4) 벨리키예 루키 — A1.09나 A1.12의 철도로
//              5) 하리코프 — 쿠르스크·코노토프를 거쳐 C1.11로 가는 복선으로 (GBII가 없으면 EatG A35.35로 북쪽으로 나가는 철도면 됨)
//              7) 로스토프 — 하리코프까지 철도로 이어지고 하리코프도 열려 있을 때
//   1.8b 소련: 4) 하리코프 — 동쪽 지도 가장자리와 아무 철도로  5) 보로네시 — 동쪽 지도 가장자리와 복선으로
//   도시는 그 진영이 가지고 있어야 하고, 철도 연결은 철도 수송을 쓸 수 있는 길이어야 한다 (적 ZOC·적 유닛·적이 가진 헥스를 지나지 못함).
// 여기서는 '지금 열려 있는가'만 답한다 (순수 판정) — 증원을 실제로 어디에 놓는지는 아직 플레이어가 지킨다.
//   1.8b 7)·8)·11) 살스크·엘리스타·프롤로보: 독일 유닛이 없으면 열림 — 1.8c의 제한(턴당 6 RE·3 RE)은 알림에 적기만 한다.
//   1.8b 1) 모스크바 — GBII 지도 D·E의 동쪽으로 나가는 철도로  9) 아스트라한 — 소련이 가지고 있으면 (보급원이기도)
// 지도 가장자리(1.8a 8·1.8b 12)는 area.ts의 cbEntryEdges.
//   1.8b 3) 세바스토폴 — 소련이 가지고 있으면 (제한 진입점. '항구가 기능할 때'는 플레이어가 확인 — 알림에 적는다)
//   1.8b 10) 로스토프 — 아르마비르(J43.35)를 거쳐 마하치칼라(K54.03)까지 철도로. 가정: K54.03까지 철도가 이어지는지만 본다 (그 길이 아르마비르를 지나므로)
// 1.8c의 한도는 cbLimitedEntries가 답한다 (증원 유닛을 세어 막는 것은 arrivals.ts — SP는 세지 않는다).
//   1.8a 6) 폴타바 — EatG A1.25로 나가는 철도로 (도시 헥스는 지도 그림으로 확인: A11.19·A10.18)
//   1.8b 2) 스탈린그라드 — 볼가강 동쪽의 철도로 (슬로보다까지만 이어지면 됨), 또는 볼가강 자체로 (스탈린그라드 북쪽의 볼가강에 붙은 헥스에 추축 유닛이 없을 때)
//      가정: '스탈린그라드 북쪽의 볼가강' = 스탈린그라드 헥스에 닿은 볼가급 헥스변에서 북쪽으로 이어진 볼가급 헥스변 전부 (volgaNorthHexes)
// 아직 안 넣은 것: 1.8b 6) 남쪽 끝 박스.
// 가정: '동쪽 지도 가장자리'는 그 지도 세트에서 열 번호가 가장 큰 줄(GBII는 지도 D·E·F의 26열, EatG는 지도 E의 26열)의 철도 헥스.
//       하리코프의 5)는 C1.11까지 복선으로 이어지는지만 본다 (그 길이 쿠르스크·코노토프를 지나는지는 따로 보지 않음 — 복선이 그 길뿐이라).

import type { GameState } from '../../engine/game';
import { combatUnitsAt } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { enemyZoc } from '../../engine/movement';
import type { Side } from '../../engine/units';
import { cbEntryEdges, cbOutsideArea } from './area';
import { holder } from './control';
import { ASTRAKHAN, KHARKOV, KONOTOP, KURSK, MOSCOW, POLTAVA, ROSTOV, SEVASTOPOL, SLOBODA, SMOLENSK, STALINGRAD, VELIKIYE_LUKI, VORONEZH } from './places';
import { cbScenario } from './state';

/** 철도로 이어져 있는가 (철도 수송을 쓸 수 있는 길로). doubleOnly면 복선 헥스변만 탄다 */
export function railLinked(s: GameState, map: MapData, side: Side, from: readonly HexId[], to: readonly HexId[], doubleOnly: boolean): boolean {
  const zoc = enemyZoc(s, map, side);
  const enemy: Side = side === 'axis' ? 'allied' : 'axis';
  const blocked = (h: HexId) => zoc.has(h) || s.control[h] === enemy || combatUnitsAt(s, h).some((u) => u.side !== side);
  const goal = new Set(to.filter((h) => map.hex(h)));
  const seen = new Set<HexId>(), q: HexId[] = [];
  for (const h of from) if (map.hex(h) && !blocked(h)) { seen.add(h); q.push(h); }
  while (q.length) {
    const h = q.shift()!;
    if (goal.has(h)) return true;
    for (const n of map.neighbors(h)) {
      const e = map.side(h, n);
      if (seen.has(n) || !e?.railroad || (doubleOnly && !e.multiTrack) || blocked(n)) continue;
      seen.add(n); q.push(n);
    }
  }
  return false;
}

/** 그 지도 세트의 동쪽 가장자리 철도 헥스 (열 번호가 가장 큰 줄) */
export function eastEdgeRail(map: MapData, set: 'GB' | 'EatG'): HexId[] {
  const boards = set === 'GB' ? 'DEF' : 'E';
  const out: HexId[] = [];
  for (const [id] of map.hexes) {
    const m = /^(GB|EatG) ([A-Z])(\d+)\./.exec(id);
    if (!m || m[1] !== set || !boards.includes(m[2]!) || Number(m[3]) !== 26) continue;
    if (map.neighbors(id).some((n) => map.side(id, n)?.railroad)) out.push(id);
  }
  return out;
}

/**
 * 스탈린그라드 북쪽의 볼가강에 붙은 헥스 (1.8b 2): 스탈린그라드 헥스에 닿은 볼가급 헥스변에서 시작해, 헥스를 함께 쓰는 볼가급 헥스변으로
 * 북쪽으로만 번져 간다 (남쪽의 아흐투바 갈래·다른 볼가급 강은 이어지지 않거나 남쪽이라 빠진다)
 */
const volgaCache = new WeakMap<MapData, HexId[]>();
export function volgaNorthHexes(map: MapData): HexId[] {
  const hit = volgaCache.get(map);
  if (hit) return hit;
  const city = STALINGRAD.filter((h) => map.hex(h));
  const out = new Set<HexId>();
  if (city.length) {
    const south = Math.min(...city.map((h) => map.hex(h)!.px.y)) + 60; // 이보다 남쪽의 헥스변은 보지 않는다
    const mid = (a: HexId, b: HexId) => (map.hex(a)!.px.y + map.hex(b)!.px.y) / 2;
    const seen = new Set<string>(), q: Array<[HexId, HexId]> = [];
    const push = (a: HexId, b: HexId) => { const k = a < b ? `${a}~${b}` : `${b}~${a}`; if (seen.has(k) || map.riverKind(a, b) !== 'volga' || mid(a, b) > south) return; seen.add(k); q.push([a, b]); };
    for (const h of city) for (const n of map.neighbors(h)) push(h, n);
    while (q.length) {
      const [a, b] = q.shift()!;
      out.add(a); out.add(b);
      for (const h of [a, b]) for (const n of map.neighbors(h)) push(h, n);
    }
  }
  const list = [...out];
  volgaCache.set(map, list);
  return list;
}

/** Case Blue 지도 세트만 쓰는 판인가 */
const cbOnly = (s: GameState): boolean => { const sets = cbScenario(s)?.mapSets; return !!sets && sets.length === 1 && sets[0] === 'CB'; };

export interface EntryPoint { rule: string; name: string; side: Side; open: boolean; why: string; /** 그 도시의 헥스 */ hexes: HexId[] }

/** 1.8a·b 가운데 철도 연결로 열리는 진입 도시의 지금 상태. 판에 없는 도시는 빼고 돌려준다 */
export function cbEntryPoints(s: GameState, map: MapData, side: Side): EntryPoint[] {
  const sets = cbScenario(s)?.mapSets;
  // 판에 있는 도시만: 플레이 구역 안이고, 그 지도 세트를 쓰는 시나리오 (Case Blue만 쓰는 판에 GBII 도시가 나오지 않게)
  const setOf = (h: HexId) => (h.startsWith('GB ') ? 'GBII' : h.startsWith('EatG ') ? 'EatG' : 'CB');
  const inPlay = (hs: readonly HexId[]) => hs.every((h) => !!map.hex(h) && !cbOutsideArea(h, s) && (!sets || sets.includes(setOf(h))));
  const held = (hs: readonly HexId[]) => hs.every((h) => holder(s, h) === side);
  const gb = !sets || sets.includes('GBII');
  const out: EntryPoint[] = [];
  const add = (rule: string, name: string, city: readonly HexId[], linked: () => boolean, need: string) => {
    if (!inPlay(city)) return;
    const own = held(city);
    const ok = own && linked();
    out.push({ rule, name, side, hexes: [...city], open: ok, why: ok ? need : own ? `${need} — 이어져 있지 않음` : `${side === 'axis' ? '독일' : '소련'}이 가지고 있지 않음` });
  };
  // 1.8a 9: Case Blue 지도만 쓰면 추축 증원은 도시가 아니라 Case Blue 철도 수송량이나 F13.34·G21.35로 들어온다
  if (side === 'axis' && cbOnly(s)) return out;
  if (side === 'axis') {
    add('1.8a 1', '스몰렌스크', SMOLENSK, () => railLinked(s, map, side, SMOLENSK, ['GB B1.25'], true), 'B1.25로 나가는 복선');
    add('1.8a 2', '코노토프', KONOTOP, () => railLinked(s, map, side, KONOTOP, ['GB C1.11'], true), 'C1.11로 나가는 복선');
    add('1.8a 3', '쿠르스크', KURSK, () => railLinked(s, map, side, KURSK, ['GB C1.11'], true), 'C1.11로 나가는 복선');
    add('1.8a 4', '벨리키예 루키', VELIKIYE_LUKI, () => railLinked(s, map, side, VELIKIYE_LUKI, ['GB A1.09', 'GB A1.12'], false), 'A1.09·A1.12의 철도');
    const kharkov = () => (gb ? railLinked(s, map, side, KHARKOV, ['GB C1.11'], true) : railLinked(s, map, side, KHARKOV, ['EatG A35.35'], false));
    add('1.8a 5', '하리코프', KHARKOV, kharkov, gb ? '쿠르스크·코노토프를 거쳐 C1.11로 가는 복선' : 'EatG A35.35로 북쪽으로 나가는 철도');
    add('1.8a 6', '폴타바', POLTAVA, () => railLinked(s, map, side, POLTAVA, ['EatG A1.25'], false), 'EatG A1.25로 나가는 철도');
    add('1.8a 7', '로스토프', ROSTOV, () => held(KHARKOV) && kharkov() && railLinked(s, map, side, ROSTOV, KHARKOV, false), '하리코프까지 철도 + 하리코프가 열려 있음');
  } else {
    add('1.8b 1', '모스크바', MOSCOW, () => railLinked(s, map, side, MOSCOW, eastEdgeRail(map, 'GB').filter((h) => /^GB [DE]/.test(h)), false), '지도 D·E의 동쪽으로 나가는 철도');
    if (inPlay(STALINGRAD)) {
      // 1.8b 2: 볼가강 동쪽의 철도 (슬로보다에서 동쪽 가장자리까지) 또는 볼가강 자체 (북쪽 강가에 추축 유닛이 없을 때)
      const own = held(STALINGRAD);
      const rail = own && railLinked(s, map, side, [SLOBODA], cbEntryEdges(map, s).allied, false);
      const river = own && !rail && !s.units.some((u) => u.side === 'axis' && !u.dead && !!u.hex && volgaNorthHexes(map).includes(u.hex));
      out.push({ rule: '1.8b 2', name: '스탈린그라드', side, hexes: [...STALINGRAD], open: rail || river,
        why: !own ? '소련이 가지고 있지 않음' : rail ? '볼가강 동쪽의 철도 (슬로보다)' : river ? '볼가강 (북쪽 강가에 추축 유닛 없음)' : '슬로보다의 철도가 동쪽 가장자리와 이어져 있지 않고, 스탈린그라드 북쪽 볼가강가에 추축 유닛이 있음' });
    }
    add('1.8b 9', '아스트라한', ASTRAKHAN, () => true, '소련이 가지고 있음');
    add('1.8b 4', '하리코프', KHARKOV, () => railLinked(s, map, side, KHARKOV, eastEdgeRail(map, 'EatG'), false), '동쪽 지도 가장자리와 철도');
    // 1.8b 7·8·11과 1.8c: 살스크·엘리스타·프롤로보는 보급원이면서 제한 진입점 (턴당 6 RE, 가장자리와 철도로 이어지지 않으면 3 RE — 엘리스타는 늘 3 RE)
    const limited = (rule: string, name: string, hex: HexId, cap: string) => {
      if (!inPlay([hex])) return;
      const german = s.units.some((u) => u.side === 'axis' && u.hex === hex && !u.dead);
      out.push({ rule, name, side, hexes: [hex], open: !german, why: german ? '독일 유닛이 차지함' : cap });
    };
    limited('1.8b 7', '살스크', 'CB G49.21', '턴당 6 RE까지 — 가장자리와 철도로 이어지지 않으면 3 RE (1.8c)');
    limited('1.8b 8', '엘리스타', 'CB H16.19', '턴당 3 RE까지 (1.8c)');
    limited('1.8b 11', '프롤로보', 'EatG C43.15', '턴당 6 RE까지 — 가장자리와 철도로 이어지지 않으면 3 RE (1.8c)');
    if (inPlay(SEVASTOPOL)) {
      const own = held(SEVASTOPOL);
      out.push({ rule: '1.8b 3', name: '세바스토폴', side, hexes: [...SEVASTOPOL], open: own, why: own ? '항구가 기능할 때만 — 턴당 6 RE까지, 가장자리와 철도로 이어지지 않으면 3 RE (1.8c)' : '소련이 가지고 있지 않음' });
    }
    add('1.8b 10', '로스토프', ROSTOV, () => railLinked(s, map, side, ROSTOV, ['CB K54.03'], false), '아르마비르를 거쳐 마하치칼라(K54.03)까지 철도');
    add('1.8b 5', '보로네시', VORONEZH, () => railLinked(s, map, side, VORONEZH, eastEdgeRail(map, 'GB'), true), '동쪽 지도 가장자리와 복선');
  }
  return out;
}

/**
 * 1.8c 소련 제한 진입점과 지금의 한도: 프롤로보·살스크·세바스토폴은 턴마다 6 RE, 지도 가장자리에서 그곳까지 철도가 이어지지 않으면 3 RE.
 * 엘리스타는 늘 3 RE (철도가 없다). 닫힌 곳·판에 없는 곳은 빼고 돌려준다.
 * 가정: '지도 가장자리'는 소련 증원이 들어오는 가장자리(1.8b 12의 동쪽 가장자리 헥스)
 */
export function cbLimitedEntries(s: GameState, map: MapData): Array<{ name: string; hexes: HexId[]; cap: number }> {
  const edge = cbEntryEdges(map, s).allied;
  return cbEntryPoints(s, map, 'allied').filter((p) => p.open && /^1\.8b (3|7|8|11)$/.test(p.rule)).map((p) => ({
    name: p.name, hexes: p.hexes,
    cap: p.rule !== '1.8b 8' && railLinked(s, map, 'allied', p.hexes, edge, false) ? 6 : 3,
  }));
}

/** 증원 페이즈 알림에 붙일 한 줄 (해당 도시가 판에 없으면 빈 배열) */
export function entryLines(s: GameState, map: MapData, side: Side): string[] {
  if (side === 'axis' && cbOnly(s)) return ['증원 진입 (1.8a 9): Case Blue 지도만 쓰는 판 — 추축 증원은 Case Blue 철도 수송량으로 들어오거나 F13.34·G21.35에 도착'];
  const pts = cbEntryPoints(s, map, side);
  if (!pts.length) return [];
  return [`증원 진입 도시 (1.8${side === 'axis' ? 'a' : 'b'}, 철도 연결로 열리는 곳): ${pts.map((p) => `${p.name} ${p.open ? (/RE까지/.test(p.why) ? `열림(${p.why.replace(/ \(1\.8c\)/, '')})` : '열림') : `닫힘(${p.why})`}`).join(' · ')}`];
}
