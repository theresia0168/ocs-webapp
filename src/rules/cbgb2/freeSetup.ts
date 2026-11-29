// Case Blue + GBII 자유 배치 — 시나리오 책이 정해진 헥스가 아니라 '놓는 조건'만 준 시작 유닛 (예: GBII 5.3·7.1의
//   "Stacked with any of the above on Map B: AG Bn (177), Flak Bn (276), 7x Arty Grp"). VASSAL 모듈은 이런 유닛을
//   'Set Up' 창에 묶음으로 두고 묶음마다 라벨에 조건을 적어 두었다 — tools/cbgb2/setup_labels.py가 그 라벨을 시나리오 파일에 옮긴다.
//   시나리오를 만들 때 유닛은 '자유 배치' 박스로 가고, 라벨에서 읽은 조건이 상태(cb.freeSetup)에 유닛별로 들어간다.
// 게임 전 배치에서 자기 차례에 놓는다: 박스에서 유닛을 고르면 놓을 수 있는 헥스가 강조되고, 그 헥스를 누르면 놓인다 (항공기 시작 배치와 같은 순서).
// 자유 배치 박스의 유닛은 모두 시작 유닛이다 — 항공기 시작 배치처럼, 다 놓아야 그 진영의 배치를 마친다.
// 라벨의 갈래 (freeRuleFromLabel):
//   · 앱이 가리는 조건 — 'w/ any Russian unit', 'W/ any friendly units', 'With any Axis unit', 'Any friendly hex',
//     'Stacked w/ any unit on Map B(, N of B22.06)', 'Any hex': 조건에 맞는 헥스만 강조되고 거기에만 놓인다.
//   · 앱이 가릴 수 없는 조건 (unchecked) — 'Flexible Forces'(전선의 동쪽 어디든), 'N of Donets, at least 5 leg MP from enemy units' 등:
//     조건을 글로 보여 주고, 적 유닛이 없는 구역 안의 육지 헥스면 받는다. 조건은 플레이어가 지킨다.
//   · 시작 유닛이 아닌 것 (skip) — 'Orphan units'(모듈을 만든 사람이 놓을 곳을 찾지 못한 유닛), 'Optional play continuation',
//     'See Rule 2.4 …'(요새 규칙이 따로 주는 유닛), 항공기 묶음에 섞여 있던 지상 유닛: 시나리오를 만들 때 판에 올리지 않는다.
// 가정: 'N of B22.06'은 그 헥스보다 위쪽(북쪽) 줄. 한 헥스의 스택 한도(10 RE)를 넘는 곳에는 못 놓는다.
//   게임이 시작된 뒤에는 이 방법이 닫힌다 — 박스에 남은 유닛은 박스의 '수동 배치'로.

import type { GameState } from '../../engine/game';
import { logp, RuleError, stackRE } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { currentRE, type Side, type Unit } from '../../engine/units';
import { cbOutsideArea } from './area';
import { cbPeek, cbRailBound, cbRailHex } from './state';
import type { CbFeature } from './feature';

export const FREE_SETUP_BOX: Record<Side, string> = { axis: 'box:추축 자유 배치', allied: 'box:소련 자유 배치' };
const STACK_LIMIT = 10;

export interface FreeRule {
  /** 모듈의 라벨 그대로 */
  label: string;
  /** 자동으로 놓을 때 이 헥스에 가까운 곳부터 (모듈이 한 헥스에 쌓아 둔 묶음의 그 헥스 — '보로네시 근처' 등). 조건은 아니다 */
  near?: HexId;
  /** 화면에 보일 설명 */
  text: string;
  /** must = 다 놓아야 함 (시작 유닛), skip = 시작 유닛이 아님 — 판에 올리지 않는다 */
  kind: 'must' | 'skip';
  /** 조건을 앱이 가리지 못한다 — 글로만 보여 주고, 놓는 곳은 플레이어가 지킨다 */
  unchecked?: boolean;
  /** 아군 유닛이 있는 헥스에만 */
  friendly?: boolean;
  /** 이 지도(헥스 이름 머리)에서만 */
  board?: string;
  /** 이 헥스보다 북쪽 줄에만 */
  northOf?: HexId;
}

/** 모듈의 Set Up 창 라벨 → 놓는 조건 */
export function freeRuleFromLabel(label: string, side: Side): FreeRule {
  const who = side === 'axis' ? '추축' : '소련';
  const mapB = /^Stacked w\/ any unit on Map B(?:, N of (B\d+\.\d+))?$/i.exec(label);
  if (mapB) {
    const north = mapB[1] ? `GB ${mapB[1]}` : undefined;
    return { label, kind: 'must', friendly: true, board: 'GB B', ...(north ? { northOf: north } : {}), text: `지도 B의 다른 ${who} 유닛이 있는 헥스에${north ? ` — ${mapB[1]}보다 북쪽` : ''} (${label})` };
  }
  if (/^w\/ any (Russian|friendly) units?$/i.test(label) || /^With any Axis unit$/i.test(label) || /^Any friendly hex$/i.test(label)) return { label, kind: 'must', friendly: true, text: `다른 ${who} 유닛이 있는 헥스에 (${label})` };
  if (/^Any hex$/i.test(label)) return { label, kind: 'must', text: `아무 헥스에 (${label})` };
  if (/orphan|optional play|see rule/i.test(label) || /air ?base/i.test(label)) return { label, kind: 'skip', text: `시작 유닛이 아님 (${label})` };
  return { label, kind: 'must', unchecked: true, text: `놓는 조건: ${label} — 조건은 직접 지킬 것 (앱은 적 유닛이 없는 구역 안의 육지 헥스면 받음)` };
}

const ruleOf = (s: GameState, u: Unit): FreeRule | undefined => cbPeek(s)?.freeSetup?.[u.id];
/** 그 진영의 자유 배치 박스에 남은 유닛 */
export const freeSetupLeft = (s: GameState, side: Side): Unit[] => s.units.filter((u) => u.side === side && u.hex === FREE_SETUP_BOX[side] && !u.dead && u.arrivesTurn === undefined);
/** 반드시 놓아야 하는 것 = 박스에 남은 것 전부 (자유 배치 박스에는 시작 유닛만 들어온다) */
export const freeSetupMust = (s: GameState, side: Side): Unit[] => freeSetupLeft(s, side);
/** 지금 자유 배치를 하는 진영: 게임 전 배치에서 그 차례의 진영만. 게임이 시작된 뒤에는 없다 */
const placing = (s: GameState): Side[] => {
  const ph = s.setupPhase;
  return ph && ph.idx < ph.order.length ? [ph.order[ph.idx]!] : [];
};

/** 이 유닛을 이 헥스에 못 놓는 이유 (null = 가능) */
export function freeSetupProblem(s: GameState, map: MapData, u: Unit, hex: HexId): string | null {
  if (u.hex !== FREE_SETUP_BOX[u.side] || u.dead) return '자유 배치를 기다리는 유닛이 아님';
  if (!placing(s).includes(u.side)) return s.setupPhase ? '지금은 상대의 배치 차례' : '자유 배치는 게임 전 배치에서만';
  const h = map.hex(hex);
  if (!h || !map.isLand(hex) || cbOutsideArea(hex, s)) return '플레이 구역 안의 육지 헥스에만';
  if (s.units.some((x) => x.side !== u.side && x.hex === hex && !x.dead)) return '적 유닛이 있는 헥스';
  if (cbRailBound(u) && !cbRailHex(map, hex)) return '열차포는 철도 헥스에만';
  const rule = ruleOf(s, u);
  if (rule && !rule.unchecked) {
    if (rule.board && !hex.startsWith(rule.board)) return rule.text;
    if (rule.northOf) { const ref = map.hex(rule.northOf); if (ref && !(h.px.y < ref.px.y - 1)) return rule.text; }
    if (rule.friendly && !s.units.some((x) => x.side === u.side && x.hex === hex && !x.dead && x.kind !== 'transport')) return rule.text;
  }
  if (u.kind !== 'transport' && stackRE(s, hex, u.side) + currentRE(u) > STACK_LIMIT) return `스택 한도 ${STACK_LIMIT} RE를 넘음 (4.8a)`;
  return null;
}

function put(s: GameState, u: Unit, hex: HexId): void {
  u.hex = hex; u.phaseStartHex = hex;
  logp(s, `[자유 배치] ${u.name} → ${hex}`);
}

/** 고른 유닛이 모두 자유 배치 박스의 것인가 (박스 훅이 이쪽으로 넘길지) */
export const isFreeSetupPick = (s: GameState, unitIds: string[]): boolean => unitIds.length > 0 && unitIds.every((id) => { const u = s.units.find((x) => x.id === id); return !!u && u.hex === FREE_SETUP_BOX[u.side]; });

/**
 * 박스에서 고른 유닛을 놓을 수 있는 헥스 (화면이 강조한다) — 고른 유닛 하나하나가 놓일 수 있는 곳.
 * 여러 개를 함께 고르면 스택 한도는 놓을 때 합쳐서 다시 본다
 */
export function freeSetupTargets(s: GameState, map: MapData, unitIds: string[]): HexId[] | null {
  if (!isFreeSetupPick(s, unitIds)) return null;
  const us = unitIds.map((id) => s.units.find((x) => x.id === id)!);
  if (!us.every((u) => placing(s).includes(u.side))) return [];
  const side = us[0]!.side;
  // 아군 유닛이 있는 헥스만 되는 유닛이 하나라도 있으면 그런 헥스만 보면 된다. 아니면 구역 안의 육지 전부
  const cand = us.some((u) => { const r = ruleOf(s, u); return !!r && !r.unchecked && r.friendly; })
    ? [...new Set(s.units.filter((x) => x.side === side && !x.dead && !!x.hex && !x.hex.startsWith('box:')).map((x) => x.hex!))]
    : [...map.hexes.keys()];
  return cand.filter((h) => us.every((u) => !freeSetupProblem(s, map, u, h)));
}

/** 박스에서 고른 유닛을 이 헥스에 놓는다 (게임 전 배치) */
export function freeSetupExit(s: GameState, map: MapData, unitIds: string[], hex: HexId): void {
  for (const id of unitIds) {
    const u = s.units.find((x) => x.id === id);
    if (!u) throw new RuleError('그 유닛이 없음');
    const bad = freeSetupProblem(s, map, u, hex); // 앞서 놓은 것까지 합쳐 스택 한도를 본다
    if (bad) throw new RuleError(`${u.name}: ${bad}`);
    put(s, u, hex);
  }
}

/** 게임 전 배치를 마치기 전: 자유 배치 박스에 유닛이 남아 있으면 마칠 수 없다 (항공기 시작 배치와 같다) */
export function freeSetupBlock(s: GameState, side: Side): string | null {
  const must = freeSetupMust(s, side);
  if (!must.length) return null;
  const texts = [...new Set(must.map((u) => ruleOf(s, u)?.text ?? '시나리오의 배치 지시대로'))];
  return `자유 배치 유닛 ${must.length}개를 먼저 놓으세요 — 배치 창의 카운터를 지도의 초록 헥스로 끌어다 놓거나 '자동으로 놓기'. ${texts.join(' / ')}`;
}

/** 할 일 칸의 안내: 게임 전 배치에서 지금 차례인 진영의 박스에 유닛이 남아 있으면, 조건의 갈래마다 한 줄 */
export function freeSetupTodo(s: GameState): Array<{ text: string; note?: string; side?: Side; buttons: Array<{ label: string; title?: string; cmd: string; args: string[] }> }> {
  const out: ReturnType<typeof freeSetupTodo> = [];
  const short = (us: Unit[]) => { const n = [...new Set(us.map((u) => u.name.replace(/^(Ge|Sv|Axis) /, '')))]; return `${n.slice(0, 6).join(', ')}${n.length > 6 ? ' …' : ''}`; };
  for (const side of placing(s)) {
    const left = freeSetupLeft(s, side);
    const by = new Map<string, { rule?: FreeRule; units: Unit[] }>();
    for (const u of left) { const r = ruleOf(s, u); const k = r ? `${r.kind}:${r.text}` : 'none'; (by.get(k) ?? by.set(k, { rule: r, units: [] }).get(k)!).units.push(u); }
    for (const { rule, units } of by.values()) {
      out.push({ side, buttons: [], text: `자유 배치 ${units.length}개 남음 — 아래 배치 창의 카운터를 지도의 초록 헥스로 끌어다 놓거나, 고르고 클릭`, note: `${rule?.text ?? '시나리오의 배치 지시대로'}. 다 놓아야 배치를 마칠 수 있음 · ${short(units)}` });
    }
  }
  return out;
}

/**
 * 게임 전 배치 창에 보일 묶음 (엔진의 titleTrays): 지금 차례인 진영의 자유 배치 유닛을 조건별로 — 묶음 제목이 조건 글.
 * 상대 진영 것은 보이지 않는다 (viewer가 있으면 그 진영 것만)
 */
export function freeSetupTrays(s: GameState, viewer: Side | null): Array<{ place: string; title: string; side: Side; unitIds: string[]; auto?: { label: string; title?: string; cmd: string; args: Array<string | number> } }> {
  const out: ReturnType<typeof freeSetupTrays> = [];
  for (const side of placing(s)) {
    if (viewer && viewer !== side) continue;
    const by = new Map<string, string[]>();
    for (const u of freeSetupLeft(s, side)) { const t = ruleOf(s, u)?.text ?? '시나리오의 배치 지시대로'; (by.get(t) ?? by.set(t, []).get(t)!).push(u.id); }
    // 묶음 옆의 '자동으로 놓기': 그 묶음만 (인자 = 진영, 진영 안에서 몇째 묶음인지)
    let i = 0;
    for (const [text, unitIds] of by) out.push({ place: FREE_SETUP_BOX[side], side, unitIds, title: `자유 배치 ${unitIds.length}개 — ${text}`,
      auto: { label: `이 ${unitIds.length}개 자동으로 놓기`, title: '조건에 맞는 헥스에 고르게 놓는다 (앱이 조건을 가리지 못하는 유닛은 아군 유닛이 있는 헥스에). 직접 고르려면 카운터를 지도로 끌어다 놓으세요', cmd: FREE_AUTO_CMD, args: [side, i++] } });
  }
  return out;
}

/** 할 일 칸의 '자동으로 놓기' 버튼이 내는 타이틀 명령 */
export const FREE_AUTO_CMD = 'freeSetupAuto';

/**
 * 자동 배치: 한 편제(전차 군단 등)는 한 헥스에 함께 놓는다 — 쌓기 한도(10 RE) 안에서. 편제가 없는 유닛은 하나씩.
 *   (전에는 덜 쌓인 헥스부터 하나씩 채워서, 전차 군단의 여단들이 전선 곳곳에 흩어졌다 — 3.5c로 보면 최악의 배치.)
 * 놓을 곳을 고르는 차례:
 *   1) 규칙에 '가까이 놓을 헥스'(near)가 있으면 그 헥스에 가까운 가능한 헥스부터 (예: '보로네시 근처')
 *   2) 아니면 아군 유닛이 있는 헥스 가운데 덜 쌓인 곳 — 앱이 조건을 가리지 못하는 유닛이 적진 한가운데에 놓이지 않게
 *   3) 그런 헥스가 없으면 (예: 열차포인데 아군이 철도 위에 없음) 아군 유닛에 가장 가까운 가능한 헥스
 * 묶음으로 놓을 곳이 없으면 하나씩 놓는다
 */
export function freeSetupAuto(s: GameState, map: MapData | null, side: Side, only?: ReadonlySet<string>): void {
  if (!map) return;
  const mine = (): Unit[] => s.units.filter((x) => x.side === side && !x.dead && !!x.hex && !x.hex.startsWith('box:') && x.kind !== 'transport' && !!map.hex(x.hex));
  const dist2 = (h: HexId, pts: Array<{ x: number; y: number }>): number => { const p = map.hex(h)!.px; let best = Infinity; for (const q of pts) { const d = (p.x - q.x) ** 2 + (p.y - q.y) ** 2; if (d < best) best = d; } return best; };
  const place = (us: Unit[]): boolean => {
    const re = us.reduce((a, u) => a + (u.kind === 'transport' ? 0 : currentRE(u)), 0);
    const fits = (h: HexId) => us.every((u) => !freeSetupProblem(s, map, u, h)) && stackRE(s, h, side) + re <= STACK_LIMIT;
    const near = us.map((u) => ruleOf(s, u)?.near).find((h): h is HexId => !!h && !!map.hex(h));
    let cand: HexId[];
    if (near) {
      // 그 헥스에서 가까운 차례로 (헥스 거리 8까지 — 지도 전체를 훑지 않는다)
      const ring: HexId[] = [near], seen = new Set<HexId>([near]);
      for (let i = 0, d = 0; d < 8; d++) { const end = ring.length; for (; i < end; i++) for (const n of map.neighbors(ring[i]!)) if (!seen.has(n)) { seen.add(n); ring.push(n); } }
      cand = ring.filter(fits);
    } else {
      cand = [...new Set(mine().map((x) => x.hex!))].filter(fits).sort((a, b) => stackRE(s, a, side) - stackRE(s, b, side) || a.localeCompare(b));
      if (!cand.length) {
        const pts = mine().map((x) => map.hex(x.hex!)!.px);
        cand = (freeSetupTargets(s, map, us.map((u) => u.id)) ?? []).filter(fits).map((h) => [dist2(h, pts), h] as const).sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1])).map((x) => x[1]);
      }
    }
    if (!cand[0]) return false;
    for (const u of us) put(s, u, cand[0]);
    return true;
  };
  const groups = new Map<string, Unit[]>();
  for (const u of freeSetupMust(s, side)) {
    if (only && !only.has(u.id)) continue; // 배치 창의 한 묶음만
    const k = u.formation ? `f:${u.formation}` : `u:${u.id}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(u);
  }
  for (const us of groups.values()) if (!place(us) && us.length > 1) for (const u of us) place([u]);
}

/** 기능 목록에 올려 두는 이름표 — 놓기는 박스 훅(boxes.exit)으로, 막기는 setupBlock으로 한다 (index.ts) */
export const freeSetupFeature: CbFeature = { name: '자유 배치 (시나리오 시작)' };
