// Case Blue + GBII 4.4 Partisans — 파르티잔 공격.
//   소련은 도착표에 적힌 수만큼 달마다 파르티잔 공격을 받는다. 그 달에 한 번씩만 쓰고, 달 끝에 남은 것은 Pax 보충이 된다.
//   소련 이동 페이즈에, GBII 지도의 늪·울창한 숲 헥스에서 10헥스 안의 헥스에 쓴다. 쓰는 방법:
//   1) 철도 차단: 철도 헥스 하나를 고른다 — 보급선에는 영향이 없고, 그 헥스를 지나는 철도 수송의 수송량 비용이 두 배. 그 달 끝까지.
//   2) 항공 기지 습격: 시설 포격표로 13 포격력 — 목표 헥스에 있는 추축 유닛의 전투력만큼 뺀다. 공격마다 따로 굴린다.
//   4.4a 파르티잔 비정규 대대로 전환: 공수 또는 근위 유닛이 있는 헥스에 대대 하나 (지도 위 8개까지). 그 뒤로는 보통 소련 유닛.
// 달마다의 수는 시나리오 파일(VASSAL 모듈의 풀)에서 온다 — 시나리오를 만들 때 표와 대대의 본을 상태에 넣어 둔다.
// 가정: 달이 바뀐 것은 새 달의 첫 소련 증원 페이즈에 처리한다 (남은 공격 → Pax를 보충 풀에, 철도 차단 해제, 새 달의 수).
//   습격 포격력에서 빼는 추축 전투력은 유닛의 지금 면에 인쇄된 값.
//   철도 차단은 엔진의 railInterdicted 훅으로 추축 철도 수송의 경로 비용에 들어간다 — 항공 저지 구역과 같은 ×2이고 겹쳐도 한 번,
//   차단 헥스를 피해 갈 수 있는 경로가 있으면 그쪽으로 (엔진이 가장 싼 경로를 고른다).
// 아직 안 넣은 것: 지도 위의 파르티잔 공격 마커 그림.

import type { GameState } from '../../engine/game';
import { airbaseAt, logp, RuleError } from '../../engine/game';
import { resolveFacilityBarrage } from '../../engine/barrage';
import { hexDistance, type HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { currentStep, phasingSide } from '../../engine/sequence';
import type { Unit } from '../../engine/units';
import { cbDate, ym } from './calendar';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

export const PARTISAN_RANGE = 10;
export const PARTISAN_BN_LIMIT = 8;
export const PARTISAN_RAID_STRENGTH = 13;
const BN = 'partbn-';

const lairCache = new WeakMap<MapData, Array<[number, number]>>();
/** GBII 지도의 늪·울창한 숲 헥스 (축 좌표) */
function lairs(map: MapData): Array<[number, number]> {
  let l = lairCache.get(map);
  if (!l) {
    l = [];
    for (const h of map.hexes.values()) if ((h.zone ?? '').startsWith('GB') && h.q !== undefined && h.r !== undefined && (h.terrains.includes('swamp') || h.terrains.includes('heavywoods'))) l.push([h.q, h.r]);
    lairCache.set(map, l);
  }
  return l;
}
/** 이 헥스가 파르티잔 공격을 쓸 수 있는 곳인가: GBII 지도의 늪·울창한 숲에서 10헥스 안 */
export function partisanZone(map: MapData, hex: HexId): boolean {
  const h = map.hex(hex);
  if (!h || h.q === undefined || h.r === undefined) return false;
  const q = h.q, r = h.r;
  return lairs(map).some(([a, b]) => (Math.abs(a - q) + Math.abs(b - r) + Math.abs(a + b - q - r)) / 2 <= PARTISAN_RANGE);
}

const monthKey = (s: GameState): number | null => { const d = cbDate(s.pos.turn); return d ? ym(d[0], d[1]) : null; };
export const partisansLeft = (s: GameState): number => { const p = cbPeek(s)?.partisans; return p && p.month === monthKey(s) ? p.left : 0; };
export const partisanBns = (s: GameState): Unit[] => s.units.filter((u) => u.id.startsWith(BN) && !u.dead && !!u.hex);
/** 이번 달에 파르티잔이 차단한 철도 헥스 */
export const partisanRailCuts = (s: GameState): HexId[] => { const p = cbPeek(s)?.partisans; return p && p.month === monthKey(s) ? p.rail : []; };

/** 지금 이 헥스에 파르티잔 공격을 못 쓰는 이유 (공통 조건) */
function common(s: GameState, map: MapData, hex: HexId): string | null {
  if (!cbPeek(s)?.partisans) return '이 판에는 파르티잔 공격이 없음 (4.4)';
  if (cbPeek(s)?.partisanBan) return '모스크바가 함락된 뒤로는 파르티잔 공격을 할 수 없음 — 소련이 되찾아도 계속 (4.7b)';
  if (phasingSide(s.pos) !== 'allied' || !currentStep(s.pos).id.startsWith('mv.')) return '파르티잔 공격은 소련 이동 페이즈에 (4.4)';
  if (partisansLeft(s) < 1) return '이번 달에 남은 파르티잔 공격이 없음 (4.4)';
  if (!partisanZone(map, hex)) return `GBII 지도의 늪·울창한 숲 헥스에서 ${PARTISAN_RANGE}헥스 안에서만 (4.4)`;
  // 2.6g: RONA 유닛에서 5헥스 안에는 파르티잔 공격 불가
  if (s.units.some((u) => !u.dead && !!u.hex && !u.hex.startsWith('box:') && / RONA /.test(u.name) && hexDistance(u.hex, hex) <= 5)) return 'RONA 유닛에서 5헥스 안에는 파르티잔 공격을 할 수 없음 (2.6g)';
  return null;
}
export function partisanRailProblem(s: GameState, map: MapData, hex: HexId): string | null {
  const bad = common(s, map, hex);
  if (bad) return bad;
  if (!map.neighbors(hex).some((n) => map.side(hex, n)?.railroad)) return '철도 헥스에만 (4.4 1)';
  if (partisanRailCuts(s).includes(hex)) return '이미 이번 달에 차단한 헥스 (4.4 1)';
  return null;
}
/** 습격의 포격력: 13 − 그 헥스 추축 유닛의 전투력 */
export function raidStrength(s: GameState, hex: HexId): number {
  const axis = s.units.filter((u) => u.side === 'axis' && !u.dead && u.hex === hex).reduce((a, u) => a + ((u.orientation === 'combat' && u.faces.combat ? u.faces.combat : u.faces.move).strength ?? 0), 0);
  return PARTISAN_RAID_STRENGTH - axis;
}
export function partisanRaidProblem(s: GameState, map: MapData, hex: HexId): string | null {
  const bad = common(s, map, hex);
  if (bad) return bad;
  const ab = airbaseAt(s, hex);
  if (!ab || ab.side !== 'axis') return '추축 항공 기지가 있는 헥스에만 (4.4 2)';
  if (raidStrength(s, hex) < 1) return '이 헥스의 추축 전투력이 13 이상이라 습격의 포격력이 남지 않음 (4.4 2)';
  return null;
}
export function partisanBnProblem(s: GameState, map: MapData, hex: HexId): string | null {
  const bad = common(s, map, hex);
  if (bad) return bad;
  if (!cbPeek(s)?.partisans?.template) return '파르티잔 대대 카운터가 없음';
  if (!s.units.some((u) => u.side === 'allied' && !u.dead && u.hex === hex && !u.id.startsWith(BN) && /(^|[ .])(Gd|Abn)( |$)/.test(u.name))) return '공수 또는 근위 유닛이 있는 헥스에만 (4.4a)';
  if (partisanBns(s).length >= PARTISAN_BN_LIMIT) return `파르티잔 대대는 지도 위에 ${PARTISAN_BN_LIMIT}개까지 (4.4a)`;
  return null;
}

/** 새 달의 첫 소련 증원 페이즈: 남은 공격은 Pax로, 철도 차단 해제, 새 달의 수 */
function onStepEnter(s: GameState): void {
  const p = cbPeek(s)?.partisans, m = monthKey(s);
  if (!p || m === null || p.month === m || phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'reinforcement') return;
  const cb = cbMarkers(s).partisans!;
  const d = cbDate(s.pos.turn)!;
  const fresh = cb.table[`${d[0]}-${d[1]}`] ?? 0;
  if (cb.left > 0) { s.repls.allied.pax += cb.left; logp(s, `4.4 파르티잔: 지난달에 쓰지 않은 공격 ${cb.left}개 → Pax ${cb.left}`); }
  if (cb.rail.length) logp(s, `4.4 파르티잔: 지난달의 철도 차단 ${cb.rail.length}곳 해제`);
  cb.month = m; cb.left = fresh; cb.rail = [];
  if (fresh) logp(s, `4.4 파르티잔: ${d[0]}년 ${d[1]}월의 파르티잔 공격 ${fresh}개`);
}

const use = (s: GameState): number => { const p = cbMarkers(s).partisans!; p.left -= 1; return p.left; };

export const partisansFeature: CbFeature = {
  name: '4.4 파르티잔',
  onStepEnter,
  hexActions(s, map, hex) {
    const p = cbPeek(s)?.partisans;
    if (!p) return [];
    const cut = partisanRailCuts(s).includes(hex) ? [{ id: 'partisan-cut-info', label: '파르티잔 철도 차단 중', title: '이번 달 끝까지 이 헥스를 지나는 추축 철도 수송은 수송량 비용이 두 배 (4.4 1)', disabled: '표시' }] : [];
    if (common(s, map, hex)) return cut;
    const n = partisansLeft(s);
    const out = [...cut];
    const rail = partisanRailProblem(s, map, hex);
    if (!rail) out.push({ id: 'partisan-rail', label: `파르티잔: 철도 차단 (남은 ${n})`, title: '이 철도 헥스를 지나는 철도 수송의 수송량 비용이 이번 달 끝까지 두 배 — 보급선에는 영향 없음 (4.4 1)', disabled: '' });
    const raid = partisanRaidProblem(s, map, hex);
    if (!raid || /포격력이 남지/.test(raid)) out.push({ id: 'partisan-raid', label: `파르티잔: 항공 기지 습격 (포격력 ${Math.max(0, raidStrength(s, hex))}, 남은 ${n})`, title: '시설 포격표로 13 포격력에서 이 헥스 추축 유닛의 전투력을 뺀 값 (4.4 2)', disabled: raid ?? '' });
    const bn = partisanBnProblem(s, map, hex);
    if (!bn || /개까지/.test(bn)) out.push({ id: 'partisan-bn', label: `파르티잔 대대로 전환 (지도 위 ${partisanBns(s).length}/${PARTISAN_BN_LIMIT}, 남은 ${n})`, title: '파르티잔 공격 하나를 써서 이 헥스(공수·근위 유닛이 있는 곳)에 파르티잔 비정규 대대를 놓는다 (4.4a)', disabled: bn ?? '' });
    return out.map((a) => (a.disabled === '' ? { id: a.id, label: a.label, title: a.title } : a));
  },
  actions: {
    'partisan-rail'(s, ctx, hex) {
      const bad = partisanRailProblem(s, ctx.map, hex);
      if (bad) throw new RuleError(bad);
      cbMarkers(s).partisans!.rail.push(hex);
      logp(s, `소련 파르티잔: ${hex} 철도 차단 (4.4 1) — 이번 달 끝까지 이 헥스를 지나는 추축 철도 수송은 수송량 비용 두 배. 남은 공격 ${use(s)}`);
    },
    'partisan-raid'(s, ctx, hex) {
      const bad = partisanRaidProblem(s, ctx.map, hex);
      if (bad) throw new RuleError(bad);
      const str = raidStrength(s, hex);
      const res = resolveFacilityBarrage(s, ctx, hex, str, 'airbase', 'allied');
      logp(s, `소련 파르티잔: ${hex} 항공 기지 습격 (4.4 2, 포격력 ${str}) — ${res}. 남은 공격 ${use(s)}`);
    },
    'partisan-bn'(s, ctx, hex) {
      const bad = partisanBnProblem(s, ctx.map, hex);
      if (bad) throw new RuleError(bad);
      s.units.push({ ...structuredClone(cbMarkers(s).partisans!.template!), id: `${BN}${s.nextId++}`, hex, dead: false });
      logp(s, `소련 파르티잔: ${hex}에 파르티잔 대대 편성 (4.4a — 지도 위 ${partisanBns(s).length}/${PARTISAN_BN_LIMIT}). 남은 공격 ${use(s)}`);
    },
  },
};
