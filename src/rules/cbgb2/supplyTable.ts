// Case Blue + GBII 1.5 보급표, 1.12a 철도·해상 수송량 (VASSAL 모듈 CB Axis/Soviet Supply Tables.jpg).

import type { GameRules, GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import type { Side } from '../../engine/units';
import { logp } from '../../engine/game';
import { roll2d6 } from '../../engine/rng';
import { cbDate, ym } from './calendar';
import { cbEdgeSources, cbEntryEdges, cbMap, cbOutsideArea } from './area';
import { halve, holder, moscowFallen } from './control';
import { ASTRAKHAN, BASKUNCHAK, OIL_GROZNY, OIL_MAIKOP, SEVASTOPOL } from './places';
import { cbScenario, type CbMapSet } from './state';
import type { CbFeature } from './feature';
import { queueSupply } from '../../engine/reinforce';
import { cbRollStep } from './feature';

/** 2d6 → 표의 행 (2–3, 4–5, 6–8, 9–10, 11–12) */
const diceRow = (r: number): number => (r <= 3 ? 0 : r <= 5 ? 1 : r <= 8 ? 2 : r <= 10 ? 3 : 4);
/** 독일 보급표: 보급 상태 1 이하 … 13 이상 */
const GE_SUPPLY = [
  [1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13],
  [2, 2, 3, 4, 5, 6, 8, 9, 10, 11, 13, 15, 18],
  [2, 3, 4, 5, 6, 8, 10, 11, 12, 13, 15, 18, 21],
  [2, 3, 5, 6, 7, 9, 12, 13, 14, 15, 17, 20, 24],
  [3, 4, 5, 6, 8, 10, 13, 14, 16, 18, 20, 24, 28],
];
/** 소련 보급표: 보급 상태 1 이하 … 12 이상 */
const SV_SUPPLY = [
  [1, 2, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14],
  [2, 3, 5, 6, 8, 10, 11, 13, 14, 16, 18, 19],
  [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24],
  [2, 5, 7, 9, 12, 14, 16, 18, 21, 23, 25, 28],
  [3, 5, 8, 10, 13, 15, 18, 20, 23, 25, 28, 30],
];
/** 독일 보급 상태의 시기: 0 = 41년 10–11월(9월 포함), 1 = 41년 12월–42년 1월, 2 = 42년 2–3월, 3 = 42년 4–12월, 4 = 43년 1월 이후 */
const gePeriod = (y: number, m: number): number => (ym(y, m) <= ym(1941, 11) ? 0 : ym(y, m) <= ym(1942, 1) ? 1 : ym(y, m) <= ym(1942, 3) ? 2 : ym(y, m) <= ym(1942, 12) ? 3 : 4);
const GE_STATUS: Record<CbMapSet, number[]> = { GBII: [6, 4, 5, 5, 4], EatG: [2, 1, 2, 3, 4], CB: [0, 1, 1, 2, 2] };
const SV_STATUS: Record<CbMapSet, number[]> = { GBII: [5, 5], EatG: [3, 5], CB: [1, 2] }; // 1941 / 1942–43
/** 철도 수송량: 독일은 41년 10–11월 / 12–1월 / 42년 2–3월 / 4월 이후, 소련은 1941 / 1942 이후 */
const GE_RAIL: Record<CbMapSet | 'main', number[]> = { GBII: [4, 0, 4, 5], EatG: [2, 0, 2, 4], CB: [0, 0, 1, 2], main: [5, 3, 3, 4] };
const SV_RAIL: Record<CbMapSet | 'main', number[]> = { GBII: [9, 10], EatG: [4, 6], CB: [2, 2], main: [6, 8] };

/** 도착표의 '역사상 주공(Schwerpunkt / Main Effort)' — 1.5a: 전체 캠페인이 아니면 이 배정을 따른다 */
export function cbMainEffort(side: Side, y: number, m: number): CbMapSet {
  const t = ym(y, m);
  if (side === 'axis') return t <= ym(1942, 5) ? 'GBII' : 'EatG';
  if (t <= ym(1942, 3)) return 'GBII';
  if (t === ym(1942, 6)) return 'GBII';
  return 'EatG';
}

/** 바스쿤차크에서 북쪽으로 가는 철도의 헥스 (1.9 4): 철도 헥스변을 따라 남쪽으로 내려가지 않는 쪽으로만 따라간다 */
export function baskunchakLine(map: MapData): HexId[] {
  const start = map.hex(BASKUNCHAK);
  if (!start) return [];
  const seen = new Set<HexId>([BASKUNCHAK]), q = [BASKUNCHAK];
  while (q.length) {
    const id = q.pop()!, a = map.hex(id)!;
    for (const n of map.neighbors(id)) {
      const b = map.hex(n);
      if (!b || seen.has(n) || !map.side(id, n)?.railroad || b.px.y > a.px.y + 1) continue;
      seen.add(n); q.push(n);
    }
  }
  return [...seen];
}

/**
 * 1.9 경제 (보급표의 'Modifiers to Supply Status'). 플레이 구역 안의 것만 센다.
 *   독일: 마이코프 유전 +1, 그로즈니 유전 +1 — 그 유전 세 헥스를 모두 차지하고 크라스노다르 석유 개발 여단이 (어느 쪽이든) 유전 헥스에 있을 때.
 *   소련: 그로즈니 유전(위 조건) −1, 바스쿤차크 철도·아스트라한 −2 (둘 다여도 한 번), 모스크바 함락 −4.
 * 가정: '차지'는 마지막으로 들어간 쪽(control.ts). 바스쿤차크 철도는 지금 추축 유닛이 그 철도 헥스에 있거나 바스쿤차크를 가진 때.
 */
export function cbEconomyMods(s: GameState, map: MapData, side: Side): Array<{ name: string; mod: number }> {
  const inPlay = (hs: readonly HexId[]) => hs.every((h) => map.hex(h) && !cbOutsideArea(h, s));
  const axisAll = (hs: readonly HexId[]) => inPlay(hs) && hs.every((h) => holder(s, h) === 'axis');
  const oilHexes = [...OIL_MAIKOP, ...OIL_GROZNY];
  const bde = s.units.some((u) => u.side === 'axis' && !u.dead && !!u.hex && oilHexes.includes(u.hex) && /Oil Exploitation/i.test(u.name));
  const maikop = bde && axisAll(OIL_MAIKOP), grozny = bde && axisAll(OIL_GROZNY);
  const out: Array<{ name: string; mod: number }> = [];
  if (side === 'axis') {
    if (maikop) out.push({ name: '마이코프 유전', mod: 1 });
    if (grozny) out.push({ name: '그로즈니 유전', mod: 1 });
    return out;
  }
  if (grozny) out.push({ name: '그로즈니 유전 상실', mod: -1 });
  const line = inPlay([BASKUNCHAK]) ? baskunchakLine(map).filter((h) => !cbOutsideArea(h, s)) : [];
  const railCut = line.length > 0 && (holder(s, BASKUNCHAK) === 'axis' || s.units.some((u) => u.side === 'axis' && !u.dead && !!u.hex && line.includes(u.hex)));
  if (railCut || axisAll(ASTRAKHAN)) out.push({ name: railCut ? '바스쿤차크 철도 차단' : '아스트라한 상실', mod: -2 });
  if (moscowFallen(s)) out.push({ name: '모스크바 함락', mod: -4 });
  return out;
}

/** 보급 상태 (지도 세트 합계 + 주공·스탈린그라드 수송 수정). 유전·아스트라한·모스크바 수정은 판의 상태를 봐야 해서 cbEconomyMods가 따로 낸다 */
export function cbSupplyStatus(side: Side, sets: CbMapSet[], y: number, m: number, d: number, noMain = false): number {
  let st = 0;
  for (const k of sets) st += side === 'axis' ? GE_STATUS[k][gePeriod(y, m)]! : SV_STATUS[k][y <= 1941 ? 0 : 1]!;
  if (!noMain && sets.includes(cbMainEffort(side, y, m))) st += 2;
  // 소련 '스탈린그라드 수송' −1: 1942년 11월 19일 – 1943년 1월 29일, 그 지역(EatG)이 게임에 없을 때
  if (side === 'allied' && !sets.includes('EatG')) {
    const day = ym(y, m) * 100 + d;
    if (day >= ym(1942, 11) * 100 + 19 && day <= ym(1943, 1) * 100 + 29) st -= 1;
  }
  return st;
}

/** 보급표 값: 2d6 합과 보급 상태 → SP */
export function cbSupplyRoll(side: Side, dice: number, status: number): number {
  const t = side === 'axis' ? GE_SUPPLY : SV_SUPPLY;
  return t[diceRow(dice)]![Math.max(1, Math.min(t[0]!.length, status)) - 1]!;
}

export function cbRailCap(side: Side, sets: CbMapSet[], y: number, m: number, noMain = false): number {
  const t = side === 'axis' ? GE_RAIL : SV_RAIL;
  const i = side === 'axis' ? Math.min(3, gePeriod(y, m)) : y <= 1941 ? 0 : 1;
  let cap = 0;
  for (const k of sets) cap += t[k][i]!;
  if (!noMain && sets.includes(cbMainEffort(side, y, m))) cap += t.main[i]!;
  return cap;
}

/** 새 SP가 놓일 곳: 1.8의 '지도 가장자리 철도·도로 헥스' 가운데 아군 사령부에 가장 가깝고 적이 없는 곳 (도시 진입 헥스 선택은 수동) */
function supplyEntryHex(s: GameState, map: MapData, side: Side): HexId | null {
  // 보급원이기도 한 진입 헥스를 먼저 (철도가 닿는 곳), 없으면 진입 가장자리 아무 곳
  const free = (h: HexId) => !s.units.some((u) => u.side !== side && u.hex === h && !u.dead);
  const entry = new Set(cbEntryEdges(map, s)[side]);
  let src = cbEdgeSources(map, s)[side].filter((h) => entry.has(h) && free(h));
  if (!src.length) src = [...entry].filter(free);
  if (!src.length) return null;
  const hqs = s.units.filter((u) => u.side === side && u.kind === 'hq' && u.hex && !u.dead && map.hex(u.hex));
  if (!hqs.length) return src[0]!;
  let best = src[0]!, bd = Infinity;
  for (const h of src) {
    const a = map.hex(h)!;
    for (const q of hqs) { const b = map.hex(q.hex!)!; const d = Math.abs(a.q! - b.q!) + Math.abs(a.r! - b.r!) + Math.abs(a.q! + a.r! - b.q! - b.r!); if (d < bd) { bd = d; best = h; } }
  }
  return best;
}

/** 증원 페이즈의 보급표 굴림 (1.5). 시나리오가 턴당 SP를 정했으면 굴리지 않는다 */
function supplyRoll(s: GameState, side: Side): string[] {
  const sc = cbScenario(s);
  const d = cbDate(s.pos.turn);
  const map = cbMap();
  const fixed = sc?.supplyStatus;
  if (!sc || (!sc.mapSets?.length && fixed === undefined) || sc.spPerTurn?.[side] !== undefined || !d || !map) return [];
  const sets = sc.mapSets ?? [];
  const main = cbMainEffort(side, d[0], d[1]);
  const mods = cbEconomyMods(s, map, side);
  const status = (fixed ?? cbSupplyStatus(side, sets, d[0], d[1], d[2], sc.noMainEffort)) + mods.reduce((a, m) => a + m.mod, 0);
  // 4.7a: 모스크바가 넘어가 있으면 소련 보급표 굴림은 늘 2 (표의 최저 줄)
  const plum = side === 'allied' && moscowFallen(s);
  const rolled = plum ? null : roll2d6(s.rng);
  const r = rolled ? rolled.total : 2;
  let sp = cbSupplyRoll(side, r, status);
  const f = sc.supplyFactor;
  if (f) sp = f.round === 'up' ? Math.ceil(sp * f.mult) : Math.floor(sp * f.mult);
  const who = side === 'axis' ? '추축' : '소련';
  const why = fixed !== undefined ? '시나리오가 정한 칸' : `지도 세트 ${sets.join('·')}, ${sc.noMainEffort ? '주공 없음' : `주공 ${main}${sets.includes(main) ? ' +2' : ''}`}`;
  const modTxt = mods.map((m) => `, ${m.name} ${m.mod > 0 ? '+' : ''}${m.mod}`).join('');
  // 한 줄에 한 가지: 받은 것이 맨 앞, 굴림의 근거는 '※'(참고)로 뒤에 — index.ts가 묶음별로 모은다
  const lines = [
    `보급 → ${sp} SP`,
    `※ 보급표 2d6 = ${r}${plum ? ' (모스크바 함락: 굴리지 않고 2, 4.7a)' : ''} · 보급 상태 ${status} (${why}${modTxt})${f ? ` · 시나리오 ×${f.mult}` : ''}`,
  ];
  // 1.8: 받은 SP는 진입 헥스 가운데 플레이어가 고른 곳에 (곳이 하나뿐이면 바로 거기에) — 코어의 '받은 보급 놓기'
  const places = sp > 0 ? cbSupplyEntryHexes(s, map, side) : [];
  if (sp > 0) queueSupply(s, side, sp * 4, `${who} 보급표 1.5`, places);
  if (places.length > 1) {
    // 어디가 어디인지 한눈에: 열린 진입 도시는 이름과 함께, 나머지는 지도 가장자리 헥스
    const city = new Map<HexId, string>();
    for (const c of openCities(s, map, side)) for (const h of c.hexes) city.set(h, c.name);
    const inCity = places.filter((h) => city.has(h)), edge = places.filter((h) => !city.has(h));
    const cut = (hs: string[]) => `${hs.slice(0, 6).join(', ')}${hs.length > 6 ? ` … 외 ${hs.length - 6}곳` : ''}`;
    const extra: string[] = [`· 놓을 곳 ${places.length}곳 가운데 고름`];
    if (inCity.length) extra.push(`· 열린 진입 도시: ${cut(inCity.map((h) => `${city.get(h)} ${h}`))}`);
    if (edge.length) extra.push(`· 지도 가장자리: ${cut(edge)}`);
    lines.splice(1, 0, ...extra);
    lines.push(`▶ 받은 ${sp} SP를 놓을 곳 고르기: 지도의 초록 헥스를 누르거나 할 일 칸에서 (나눠 놓아도 됨)`);
  } else if (places.length === 1) lines.splice(1, 0, `· 놓인 곳: ${places[0]} (지도 가장자리 진입 헥스)`);
  else if (sp > 0) lines.push('▶ 놓을 진입 헥스가 없어 받은 SP를 잃음: 필요하면 직접 추가');
  cbRollStep({ place: `${who} 보급표 (1.5) — 이번 턴에 받는 SP`, dice: rolled ? [...rolled.dice] : [], mod: `보급 상태 ${status} (${why}${modTxt})${f ? ` · 시나리오 ×${f.mult}` : ''}`, result: `${sp} SP${places.length === 1 ? ` → ${places[0]}` : ''}`, ...(places.length === 1 ? { hex: places[0]! } : {}) });
  logp(s, `${who} 보급표 (1.5): 상태 ${status}, 2d6 ${r} → ${sp} SP`);
  return lines;
}

/**
 * 받은 SP를 놓을 수 있는 곳 (1.8): 지도 가장자리 진입 헥스와 열린 진입 도시 — 적 유닛이 있는 곳은 뺀다.
 * 첫째는 아군 사령부에 가장 가까운 가장자리 헥스 (자동 진행이 쓰는 곳)
 */
// 열린 진입 도시의 헥스는 entry.ts가 안다 — 기능 모듈은 서로를 모르므로 index.ts가 이어 준다
let openCities: (s: GameState, map: MapData, side: Side) => Array<{ name: string; hexes: HexId[] }> = () => [];
export const setSupplyEntryCities = (f: typeof openCities): void => { openCities = f; };
export function cbSupplyEntryHexes(s: GameState, map: MapData, side: Side): HexId[] {
  const free = (h: HexId) => !!map.hex(h) && !s.units.some((u) => u.side !== side && u.hex === h && !u.dead);
  const best = supplyEntryHex(s, map, side);
  const cities = openCities(s, map, side).flatMap((c) => c.hexes);
  // 가장자리는 1.8a 8·1.8b 12의 진입 가장자리 (추축 서쪽·소련 동쪽의 철도·도로 헥스) — 보급원(1.6)과 다르다
  return [...new Set([...(best ? [best] : []), ...cities, ...cbEntryEdges(map, s)[side]])].filter(free);
}

/** 1.12a 철도 수송량: 지도 세트별 값 + 주공 보너스. 엔진은 수송량이 하나라 쓰는 세트의 합계로 둔다 (세트별 한도·목적지 세트 규칙은 수동) */
export const cbRailCapOf: GameRules['railCap'] = (s, side) => {
  const sc = cbScenario(s);
    if (sc?.railCap?.[side] !== undefined) return sc.railCap[side]!;
    const d = cbDate(s.pos.turn);
    if (!sc?.mapSets?.length || !d) return 0;
    const base = cbRailCap(side, sc.mapSets, d[0], d[1], sc.noMainEffort);
    const f = sc.supplyFactor;
    const cap = f ? (f.round === 'up' ? Math.ceil(base * f.mult) : Math.floor(base * f.mult)) : base;
    // 4.7a: 모스크바가 넘어가 있으면 소련 철도 수송량은 절반
    return side === 'allied' && moscowFallen(s) ? halve(cap) : cap;
};

/** 해상 수송: 소련 흑해 4(1941)/2(1942 이후) — Case Blue 지도를 쓸 때. 독일 흑해 1은 세바스토폴을 가진 뒤에만 (표의 주). 소련은 카스피해 3을 더한 합계 (엔진의 수송량은 하나 — 바다별 한도는 ports.ts) */
export const cbSeaCapOf: GameRules['seaCap'] = (s, side) => {
  const sc = cbScenario(s);
    const d = cbDate(s.pos.turn);
    if (!sc?.mapSets?.includes('CB') || !d) return 0;
    if (side === 'axis') return SEVASTOPOL.every((h) => !cbOutsideArea(h, s) && holder(s, h) === 'axis') ? 1 : 0;
    return (d[0] <= 1941 ? 4 : 2) + 3; // 흑해 + 카스피해 3 — 바다별 한도는 ports.ts의 seaRouteBlocked가 따로 센다
};

export const supplyTableFeature: CbFeature = { name: '1.5 보급표', beforeArrivals: supplyRoll };
