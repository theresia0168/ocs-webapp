// Case Blue + GBII 자유 배치 — 시나리오 책이 정해진 헥스가 아니라 '놓는 조건'만 준 시작 유닛 (예: GBII 5.3·7.1의
//   "Stacked with any of the above on Map B: AG Bn (177), Flak Bn (276), 7x Arty Grp"). 모듈은 이런 유닛을 지도 밖 묶음에 두었고,
//   시나리오를 만들 때 '자유 배치' 박스로 옮겨 둔다 (src/scenarios/cbgb2.ts).
// 게임 전 배치에서 자기 차례에 놓는다: 헥스를 고르면 정보 칸에 '자유 배치' 버튼이 뜬다.
//   책의 조건을 아는 시나리오(FREE_SETUP_RULES)는 그 조건을 지키게 하고, 다 놓기 전에는 그 진영의 배치를 마칠 수 없다.
//   조건을 모르는 시나리오는 막지 않는다 — 버튼으로 놓을 수 있을 뿐이고(적 유닛이 없는 구역 안의 육지 헥스), 남겨 두어도 진행된다.
// 가정: 한 헥스의 스택 한도(10 RE)는 버튼이 막는다. 게임이 시작된 뒤에는 버튼이 없다 — 박스에 남은 유닛은 박스의 '수동 배치'로.

import type { GameState } from '../../engine/game';
import { logp, RuleError, stackRE } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { currentRE, type Side, type Unit } from '../../engine/units';
import { cbOutsideArea } from './area';
import { cbPeek } from './state';
import type { CbFeature } from './feature';

export const FREE_SETUP_BOX: Record<Side, string> = { axis: 'box:추축 자유 배치', allied: 'box:소련 자유 배치' };
const STACK_LIMIT = 10;
const MAX_BUTTONS = 8;

/** 시나리오 책이 준 조건: 그 지도(헥스 이름 머리)의, 아군 시작 유닛이 있는 헥스에 */
interface FreeRule { board: string; text: string }
const WITH_ABOVE_B: FreeRule = { board: 'GB B', text: '지도 B의 다른 독일 유닛이 있는 헥스에 (시나리오 책: Stacked with any of the above on Map B)' };
export const FREE_SETUP_RULES: Record<string, Partial<Record<Side, FreeRule>>> = {
  'cbgb2-gbii-5-3': { axis: WITH_ABOVE_B }, 'cbgb2-gbii-6-1': { axis: WITH_ABOVE_B }, 'cbgb2-gbii-7-1': { axis: WITH_ABOVE_B },
  'cbgb2-cb-7-1-7-2': { axis: WITH_ABOVE_B }, 'cbgb2-cb-7-1-7-2-crimea': { axis: WITH_ABOVE_B },
};

const ruleOf = (s: GameState, side: Side): FreeRule | undefined => cbPeek(s)?.freeSetup?.[side];
/** 그 진영의 자유 배치 박스에 남은 유닛 */
export const freeSetupLeft = (s: GameState, side: Side): Unit[] => s.units.filter((u) => u.side === side && u.hex === FREE_SETUP_BOX[side] && !u.dead && u.arrivesTurn === undefined);
/** 지금 자유 배치를 하는 진영: 게임 전 배치에서 그 차례의 진영만. 게임이 시작된 뒤에는 없다 (남은 유닛은 박스의 '수동 배치'로) */
const placing = (s: GameState): Side[] => {
  const ph = s.setupPhase;
  return ph && ph.idx < ph.order.length ? [ph.order[ph.idx]!] : [];
};

/** 이 유닛을 이 헥스에 못 놓는 이유 (null = 가능) */
export function freeSetupProblem(s: GameState, map: MapData, u: Unit, hex: HexId): string | null {
  if (u.hex !== FREE_SETUP_BOX[u.side] || u.dead) return '자유 배치 박스에 있는 유닛이 아님';
  if (!placing(s).includes(u.side)) return s.setupPhase ? '지금은 상대의 배치 차례' : '자유 배치는 게임 전 배치에서만';
  if (!map.hex(hex) || !map.isLand(hex) || cbOutsideArea(hex, s)) return '플레이 구역 안의 육지 헥스에만';
  if (s.units.some((x) => x.side !== u.side && x.hex === hex && !x.dead)) return '적 유닛이 있는 헥스';
  const rule = ruleOf(s, u.side);
  if (rule) {
    if (!hex.startsWith(rule.board + (/\d$/.test(rule.board) ? '.' : ''))) return rule.text;
    if (!s.units.some((x) => x.side === u.side && x.hex === hex && !x.dead && x.kind !== 'transport')) return rule.text;
  }
  if (u.kind !== 'transport' && stackRE(s, hex, u.side) + currentRE(u) > STACK_LIMIT) return `스택 한도 ${STACK_LIMIT} RE를 넘음 (4.8a)`;
  return null;
}

function put(s: GameState, u: Unit, hex: HexId): void {
  u.hex = hex; u.phaseStartHex = hex;
  logp(s, `[자유 배치] ${u.name} → ${hex}`);
}

/** 박스에 남은 유닛을 이름별로 묶은 것 (같은 카운터가 여러 장인 포병 그룹 등) */
function groups(s: GameState, side: Side): Array<{ name: string; units: Unit[] }> {
  const out = new Map<string, Unit[]>();
  for (const u of freeSetupLeft(s, side)) (out.get(u.name) ?? out.set(u.name, []).get(u.name)!).push(u);
  return [...out].map(([name, units]) => ({ name, units }));
}

/** 게임 전 배치를 마치기 전: 조건을 아는 시나리오는 다 놓아야 한다 */
export function freeSetupBlock(s: GameState, side: Side): string | null {
  const rule = ruleOf(s, side), left = freeSetupLeft(s, side);
  if (!rule || !left.length) return null;
  return `자유 배치 박스의 유닛 ${left.length}개를 먼저 놓으세요 — ${rule.text}. 헥스를 고르면 정보 칸에 '자유 배치' 버튼이 뜹니다`;
}

/** 자동 배치: 조건을 아는 시나리오의 남은 유닛을 조건에 맞는 헥스에 고르게 (유닛이 적은 헥스부터) */
export function freeSetupAuto(s: GameState, map: MapData | null, side: Side): void {
  if (!map || !ruleOf(s, side)) return;
  for (const u of freeSetupLeft(s, side)) {
    const cand = [...new Set(s.units.filter((x) => x.side === side && !x.dead && !!x.hex && !x.hex.startsWith('box:')).map((x) => x.hex!))]
      .filter((h) => !freeSetupProblem(s, map, u, h))
      .sort((a, b) => stackRE(s, a, side) - stackRE(s, b, side) || a.localeCompare(b));
    if (cand[0]) put(s, u, cand[0]);
  }
}

export const freeSetupFeature: CbFeature = {
  name: '자유 배치 (시나리오 시작)',
  hexActions(s, map, hex) {
    const out = [];
    for (const side of placing(s)) {
      for (const [i, g] of groups(s, side).slice(0, MAX_BUTTONS).entries()) {
        if (freeSetupProblem(s, map, g.units[0]!, hex)) continue;
        out.push({ id: `free-setup:${side}:${i}`, label: `자유 배치: ${g.name.replace(/^(Ge|Sv|Axis) /, '')}${g.units.length > 1 ? ` (남은 ${g.units.length})` : ''} → 여기`, title: ruleOf(s, side)?.text ?? '시작 유닛을 이 헥스에 놓는다 (시나리오 책의 배치 지시를 확인하세요)' });
      }
    }
    return out;
  },
  actions: Object.fromEntries((['axis', 'allied'] as const).flatMap((side) => Array.from({ length: MAX_BUTTONS }, (_, i) => [`free-setup:${side}:${i}`, (s: GameState, ctx: { map: MapData }, hex: HexId) => {
    const u = groups(s, side)[i]?.units[0];
    if (!u) throw new RuleError('그 유닛은 자유 배치 박스에 없음');
    const bad = freeSetupProblem(s, ctx.map, u, hex);
    if (bad) throw new RuleError(bad);
    put(s, u, hex);
  }] as const))),
};
