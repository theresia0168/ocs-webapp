// Sicily II 오프맵 박스와 지도 사이 (규칙서 1.2d, 1.4, 1.5b, 2.1b, 3.1b, 3.2).
// 엔진 훅으로 꽂힌다: boxes(박스 → 지도·지도 → 박스), placeNames·placeHelp(화면의 박스 이름·설명), titleTrays·titleTodos('섬 도착' 대기 칸).

import { logp, RuleError, unitById, type GameRules, type GameState, type TitleTodo } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { enemyZoc } from '../../engine/movement';
import { actingSide, currentStep } from '../../engine/sequence';
import type { Ctx } from '../../engine/supply';
import { transportEquivalent, type Side, type Unit } from '../../engine/units';
import { portCapacityT } from '../../engine/logistics';
import { sicilyPeek } from './state';
import { AXIS_WAIT_BOX, deployExitTargets, placeDeployed } from './axisdeploy';

/** '섬 도착' 증원(2.1b)이 항구 배치를 기다리는 칸 */
export const ISLAND_ARRIVAL_BOX = 'box:섬 도착 (항구 배치)';
const TOE_BOX = 'box:The Toe', FF_BOX = 'box:Floating Forces';

const isToeHex = (ctx: Ctx, hex: HexId): boolean => { const h = ctx.map.hex(hex); return !!h && h.col >= 58 && ctx.map.isLand(hex); };

/** 2.1b: '섬' 도착 유닛은 적 ZOC 밖의 사용 가능한 항구(1.2c)에 놓는다 (이탈리아 끝 제외) */
/** 13.6a: 항구 배치 증원은 그 항구의 지금 남은 용량까지 (T) */
function portRoomT(s: GameState, ctx: Ctx, hex: HexId, side: Side): number {
  return portCapacityT(s, ctx, hex, side) - (s.ports[hex]?.usedT ?? 0);
}
const loadT = (us: Unit[]) => us.reduce((a, u) => a + transportEquivalent(u) * 4, 0);
/** 13.6a + 19.0a: 남은 용량 안이면 그만큼, 아니면 이번 페이즈에 아무도 안 쓴 용량 > 0 항구에 큰 유닛 하나만 (전체 용량을 씀). 놓을 수 없으면 null */
function portUseT(s: GameState, ctx: Ctx, hex: HexId, side: Side, us: Unit[]): number | null {
  const need = loadT(us), room = portRoomT(s, ctx, hex, side);
  if (need <= room + 1e-9) return need;
  const cap = portCapacityT(s, ctx, hex, side);
  return us.length === 1 && cap > 0 && !(s.ports[hex]?.usedT ?? 0) ? cap : null;
}

export function islandArrivalPorts(s: GameState, ctx: Ctx, side: Side): HexId[] {
  const zoc = enemyZoc(s, ctx.map, side);
  const out: HexId[] = [];
  for (const [id, h] of ctx.map.hexes) {
    if (!h.features.port && !h.features.ports) continue;
    if (isToeHex(ctx, id)) continue;
    if (ctx.rules.portUsable && !ctx.rules.portUsable(id, side)) continue;
    if (s.ports[id]?.owner !== side || zoc.has(id)) continue;
    out.push(id);
  }
  return out;
}

/** 박스의 유닛·함선이 규칙상 갈 수 있는 지도 헥스 (화면 하이라이트). 없으면 null */
function exitTargets(s: GameState, ctx: Ctx, unitIds: string[], shipIds: string[]): HexId[] | null {
  const side = actingSide(s.pos);
  if (!side) return null;
  const st = currentStep(s.pos);
  const us = unitIds.map((id) => s.units.find((u) => u.id === id)).filter((u): u is NonNullable<typeof u> => !!u);
  if (us.length && us.every((u) => u.hex === AXIS_WAIT_BOX)) return deployExitTargets(s, ctx, unitIds); // 4.4
  if (us.length && us.every((u) => u.hex === ISLAND_ARRIVAL_BOX) && st.id === 'reinforcement') return islandArrivalPorts(s, ctx, side).filter((h) => portUseT(s, ctx, h, side, us) !== null); // 13.6a·19.0a: 고른 유닛을 모두 합쳐서
  if (us.length && us.every((u) => u.hex === TOE_BOX) && st.groundMove) return [...ctx.map.hexes.keys()].filter((h) => isToeHex(ctx, h));
  if (shipIds.some((id) => s.ships.find((x) => x.id === id)?.hex === FF_BOX) && st.groundMove) return [...ctx.map.hexes.keys()].filter((h) => ctx.map.hex(h)!.features.nrp);
  return null;
}

/**
 * 박스 → 지도:
 *  - '섬 도착' 증원(2.1b): 자기 증원 페이즈에, 적 ZOC 밖의 사용 가능한 항구(1.2c)로
 *  - The Toe 박스(1.2d): 자기 이동 단계에, 이탈리아 끝의 아무 헥스로 1 MP
 *  - Floating Forces 박스의 함선(1.5b): 자기 이동 단계에, 아무 NRP 헥스로 0 MP
 *  그 밖의 박스 유닛은 항공·해상 수송이 필요하다 (1.4a).
 */
function exit(s: GameState, ctx: Ctx, unitIds: string[], shipIds: string[], hex: HexId): void {
  const st = currentStep(s.pos);
  const side = actingSide(s.pos);
  const h = ctx.map.hex(hex);
  if (!h) throw new RuleError('지도 헥스를 고르세요');
  // 4.4 추축 비밀 배치 대기 칸 → 기록한 헥스와 인접 헥스
  if (unitIds.length && !shipIds.length && unitIds.every((id) => unitById(s, id).hex === AXIS_WAIT_BOX)) { placeDeployed(s, ctx, unitIds, hex); return; }
  for (const id of unitIds) {
    const u = unitById(s, id);
    if (u.side !== side) throw new RuleError(`${u.name}: 지금 행동하는 진영이 아님`);
    if (u.hex === ISLAND_ARRIVAL_BOX) {
      if (st.id !== 'reinforcement') throw new RuleError('섬 도착 증원은 자기 증원 페이즈에 배치 (2.1b)');
      if (!islandArrivalPorts(s, ctx, u.side).includes(hex)) throw new RuleError('적 ZOC 밖의 사용 가능한 아군 항구에만 (2.1b, 1.2c)');
      const need = loadT([u]), use = portUseT(s, ctx, hex, u.side, [u]);
      if (use === null) throw new RuleError(`${hex} 항구의 남은 용량 ${Math.max(0, portRoomT(s, ctx, hex, u.side))}T — ${u.name}은 ${need}T 필요 (13.6a: 항구 배치 증원은 그 항구의 지금 용량까지. 용량보다 큰 유닛은 그 페이즈에 아무도 안 쓴 항구에 하나만, 19.0a)`);
      const ps = s.ports[hex] ?? (s.ports[hex] = { owner: u.side, hits: 0, usedT: 0 });
      ps.usedT += use;
      logp(s, `증원 배치: ${u.name} → ${hex} (2.1b, 항구 용량 ${use}T 사용 13.6a${use < need ? ` — 용량보다 큰 유닛이라 전체 용량, 이번 페이즈 이 항구의 유일한 하역 19.0a` : ''})`);
      u.hex = hex; u.phaseStartHex = hex;
    } else if (u.hex === TOE_BOX) {
      if (st.groundMove !== 'movement' && st.groundMove !== 'exploitation' && st.groundMove !== 'reaction') throw new RuleError('이탈리아 끝 박스에서 나가기는 자기 이동 단계에 (1.2d)');
      if (!isToeHex(ctx, hex)) throw new RuleError('이탈리아 끝 박스에서는 이탈리아 끝의 헥스로만 (1.2d)');
      u.hex = hex; u.phaseStartHex = hex; u.mpSpent += 1;
      logp(s, `${u.name}: 이탈리아 끝 박스 → ${hex} (1 MP, 1.2d)`);
    } else throw new RuleError(`${u.name}: 오프맵 박스와 지도 사이는 항공·해상 수송으로만 (1.4a) — '해상 수송' 또는 항공 수송 임무를 쓰세요`);
  }
  for (const id of shipIds) {
    const sh = s.ships.find((x) => x.id === id);
    if (!sh || sh.side !== side) throw new RuleError('지금 행동하는 진영의 함선이 아님');
    if (sh.hex !== FF_BOX) throw new RuleError(`${sh.name}: Floating Forces 박스의 함선이 아님`);
    if (!st.groundMove) throw new RuleError('함선은 자기 이동 단계에 (18.1e)');
    if (!h.features.nrp) throw new RuleError('Floating Forces 박스에서는 NRP 헥스로만 (1.5b)');
    const nrp = h.features.nrp as boolean | { restrictedUse?: boolean };
    if (typeof nrp === 'object' && nrp.restrictedUse && !sicilyPeek(s).northernInvasion && !(s.ports['6.19']?.owner === 'allied' && s.ports['5.15']?.owner === 'allied')) throw new RuleError('18.28 NRP는 연합이 트라파니·마르살라를 장악한 뒤에만 (1.5b, 3.4c 북부 상륙이면 처음부터)');
    { const why = ctx.rules.shipMoveLimit?.(s, sh, hex, ctx.map); if (why) throw new RuleError(why); }
    sh.hex = hex;
    logp(s, `${sh.name}: Floating Forces → NRP ${hex} (0 MP, 1.5b)`);
  }
}

/** 지도 → 박스: 이탈리아 끝 헥스의 유닛 → 이탈리아 끝 박스(1 MP, 1.2d), NRP의 함선 → Floating Forces (1.5b) */
function enter(s: GameState, ctx: Ctx, unitIds: string[], shipIds: string[], box: string): void {
  const st = currentStep(s.pos);
  const side = actingSide(s.pos);
  for (const id of unitIds) {
    const u = unitById(s, id);
    if (u.side !== side || !u.hex || u.hex.startsWith('box:') || u.dead) throw new RuleError(`${u.name}: 지금 움직일 수 있는 지도 위 유닛이 아님`);
    if (box !== TOE_BOX || !isToeHex(ctx, u.hex)) throw new RuleError('지상 유닛은 이탈리아 끝의 헥스에서 이탈리아 끝 박스로만 직접 갈 수 있음 (1.2d) — 다른 박스는 수송 필요 (1.4a)');
    if (!st.groundMove) throw new RuleError('자기 이동 단계에만');
    u.hex = box; u.mpSpent += 1; u.moved = true;
    logp(s, `${u.name} → 이탈리아 끝 박스 (1 MP, 1.2d)`);
  }
  for (const id of shipIds) {
    const sh = s.ships.find((x) => x.id === id);
    if (!sh || sh.side !== side || !sh.hex) throw new RuleError('지금 행동하는 진영의 함선이 아님');
    if (box !== FF_BOX || !ctx.map.hex(sh.hex)?.features.nrp) throw new RuleError('함선은 NRP 헥스에서 Floating Forces 박스로만 (1.5b)');
    sh.hex = box;
    logp(s, `${sh.name}: NRP → Floating Forces (1.5b)`);
  }
}

/** 시작 배치 범위 (규칙서 6.0 배치표): 섬(이탈리아 끝 제외), 섬 또는 이탈리아 끝, 이탈리아 끝 또는 오프맵 */
export const setupBases: NonNullable<GameRules['setupBases']> = (_s, ctx, where, own, off) => {
  switch (where) {
    case 'sicily': return own.filter((h) => !isToeHex(ctx, h));
    case 'sicilyOrToe': return own;
    case 'toeOrOffmap': return [...off, ...own.filter((h) => isToeHex(ctx, h))];
    // 'hexes:A,B' = 이 기지들 중에서 (에라타 시나리오 6 역사적 배치)
    default: return where.startsWith('hexes:') ? own.filter((h) => where.slice(6).split(',').includes(h)) : null;
  }
};

export const sicilyBoxes: NonNullable<GameRules['boxes']> = { exitTargets, exit, entryBoxes: [TOE_BOX, FF_BOX], enter };

export const PLACE_NAMES: Record<string, string> = {
  'box:Tunisia': '튀니지 박스 (연합)', 'box:Central Italy': '중부 이탈리아 박스 (추축)', [TOE_BOX]: '이탈리아 끝(The Toe) 박스 (추축)',
  [FF_BOX]: 'Floating Forces 박스 (연합 해상)', [ISLAND_ARRIVAL_BOX]: '섬 도착 증원 (항구 배치 대기)', [AXIS_WAIT_BOX]: '추축 비밀 배치 대기 (4.4)',
};
export const PLACE_HELP: Record<string, string> = {
  'box:Tunisia': '연합 증원이 도착하는 곳 (3.1b). 보급 무제한(1.4). 지도로는 해상 수송(3.2a) 또는 항공 수송(1.4a)으로만. 상륙정 불가(3.2e)',
  'box:Central Italy': "추축 '본토' 증원이 도착하는 곳 (2.1b). 보급 무제한(1.4). 지도로는 해상 수송(2.2a) 또는 항공 수송으로",
  [TOE_BOX]: '이탈리아 끝과 이어진 박스: 이탈리아 끝의 아무 헥스와 1 MP로 오감 (1.2d). 보급 무제한, 섬에서는 못 씀',
  [FF_BOX]: '상륙정만 지상 유닛을 지도로 옮김 (3.2b), 적재는 이동 페이즈 시작에만. 해상 수송 불가(3.2d). 함선은 NRP와 0 MP로 오감 (1.5b)',
  [AXIS_WAIT_BOX]: '선택 규칙 4.4: 7월 10일 추축 반응 페이즈의 이동 단계에, 편제마다 게임 전에 기록한 헥스와 그 인접 헥스로 배치 — 유닛을 고르고 초록 헥스를 클릭',
  [ISLAND_ARRIVAL_BOX]: '자기 증원 페이즈에 적 ZOC 밖의 사용 가능한 아군 항구(1.2c)에 배치 (2.1b) — 유닛을 고르고 초록 항구를 클릭',
};

const islandUnits = (s: GameState) => s.units.filter((u) => u.hex === ISLAND_ARRIVAL_BOX && !u.dead && u.arrivesTurn === undefined);

/** 지도 아래 '섬 도착' 대기 칸 */
export const islandTrays: NonNullable<GameRules['titleTrays']> = (s) => {
  const isl = islandUnits(s);
  return isl.length ? [{ place: ISLAND_ARRIVAL_BOX, title: '섬 도착 증원 — 적 ZOC 밖 아군 항구에 배치 (2.1b)', side: isl[0]!.side, unitIds: isl.map((u) => u.id) }] : [];
};

/** 할 일 안내: 자기 증원 페이즈에 '섬 도착' 유닛이 있으면 */
export const islandTodos: NonNullable<GameRules['titleTodos']> = (s) => {
  const side = actingSide(s.pos);
  const mine = islandUnits(s).filter((u) => u.side === side);
  if (!mine.length || currentStep(s.pos).id !== 'reinforcement') return [];
  const todo: TitleTodo = { text: `▶ 섬 도착 증원 ${mine.length}개: 지도 아래 칸에서 고르고 초록 항구를 클릭 (2.1b)`, buttons: [] };
  return [todo];
};
