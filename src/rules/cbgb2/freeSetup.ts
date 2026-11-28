// Case Blue + GBII 자유 배치 — 시나리오 책이 정해진 헥스가 아니라 '놓는 조건'만 준 시작 유닛 (예: GBII 5.3·7.1의
//   "Stacked with any of the above on Map B: AG Bn (177), Flak Bn (276), 7x Arty Grp"). 모듈은 이런 유닛을 지도 밖 묶음에 두었고,
//   시나리오를 만들 때 '자유 배치' 박스로 옮겨 둔다 (src/scenarios/cbgb2.ts).
// 게임 전 배치에서 자기 차례에 놓는다: 박스에서 유닛을 고르면 놓을 수 있는 헥스가 강조되고, 그 헥스를 누르면 놓인다 (항공기 시작 배치와 같은 순서).
//   책의 조건을 아는 시나리오(FREE_SETUP_RULES)는 그 조건을 지키게 하고, 다 놓기 전에는 그 진영의 배치를 마칠 수 없다.
//   조건을 모르는 시나리오는 막지 않는다 — 놓을 수 있을 뿐이고(적 유닛이 없는 구역 안의 육지 헥스), 남겨 두어도 진행된다.
// 가정: 한 헥스의 스택 한도(10 RE)를 넘는 곳에는 못 놓는다. 게임이 시작된 뒤에는 이 방법이 닫힌다 — 박스에 남은 유닛은 박스의 '수동 배치'로.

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

/** 시나리오 책이 준 조건: 아군 시작 유닛이 있는 헥스에. board가 있으면 그 지도(헥스 이름 머리)에서만 */
interface FreeRule { board: string; text: string }
const WITH_ABOVE_B: FreeRule = { board: 'GB B', text: '지도 B의 다른 독일 유닛이 있는 헥스에 (시나리오 책: Stacked with any of the above on Map B)' };
const WITH_ANY_RUSSIAN: FreeRule = { board: '', text: '다른 소련 유닛이 있는 헥스에 (시나리오 책: With any Russian Unit)' };
/**
 * 시나리오 책에서 확인한 것만 넣는다.
 *   GBII 5.1·5.2: 소련 Katy Bde / 5.3: 소련 Rail Arty Rgt, 추축 AG Bn 177·Flak Bn 276·Arty Grp 7
 *   GBII 7.1 (6.1과 합본 7.1+7.2가 같은 배치를 쓴다): 소련 UR Bde 5·Katy Bde·Rail Arty Rgt, 추축은 5.3과 같음
 * 아직 안 넣은 것: 6.7·7.7의 'Flexible Forces — Set Up anywhere East of the Front Line'(전선의 동쪽을 가릴 수 없음)과 나머지 캠페인 시나리오.
 */
export const FREE_SETUP_RULES: Record<string, Partial<Record<Side, FreeRule>>> = {
  'cbgb2-gbii-5-1': { allied: WITH_ANY_RUSSIAN }, 'cbgb2-gbii-5-2': { allied: WITH_ANY_RUSSIAN },
  'cbgb2-gbii-5-3': { axis: WITH_ABOVE_B, allied: WITH_ANY_RUSSIAN },
  'cbgb2-gbii-6-1': { axis: WITH_ABOVE_B, allied: WITH_ANY_RUSSIAN }, 'cbgb2-gbii-7-1': { axis: WITH_ABOVE_B, allied: WITH_ANY_RUSSIAN },
  'cbgb2-cb-7-1-7-2': { axis: WITH_ABOVE_B, allied: WITH_ANY_RUSSIAN }, 'cbgb2-cb-7-1-7-2-crimea': { axis: WITH_ABOVE_B, allied: WITH_ANY_RUSSIAN },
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
    if (rule.board && !hex.startsWith(rule.board)) return rule.text;
    if (!s.units.some((x) => x.side === u.side && x.hex === hex && !x.dead && x.kind !== 'transport')) return rule.text;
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
  // 조건을 아는 시나리오는 아군 유닛이 있는 헥스만 보면 된다. 모르는 시나리오는 구역 안의 육지 전부
  const cand = ruleOf(s, side)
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

/** 게임 전 배치를 마치기 전: 조건을 아는 시나리오는 다 놓아야 한다 */
export function freeSetupBlock(s: GameState, side: Side): string | null {
  const rule = ruleOf(s, side), left = freeSetupLeft(s, side);
  if (!rule || !left.length) return null;
  return `자유 배치 박스의 유닛 ${left.length}개를 먼저 놓으세요 — 박스에서 유닛을 고른 뒤 지도의 강조된 헥스를 누릅니다. ${rule.text}`;
}

/** 할 일 칸의 안내: 게임 전 배치에서 지금 차례인 진영의 자유 배치 유닛이 남아 있으면 */
export function freeSetupTodo(s: GameState): Array<{ text: string; note?: string; side?: Side; buttons: [] }> {
  return placing(s).flatMap((side) => {
    const left = freeSetupLeft(s, side);
    if (!left.length) return [];
    const rule = ruleOf(s, side);
    const names = [...new Set(left.map((u) => u.name.replace(/^(Ge|Sv|Axis) /, '')))];
    return [{
      side,
      // 책의 조건을 아는 것만 '자유 배치'라고 부른다. 모르는 것은 모듈이 지도 밖에 둔 유닛일 뿐 — 시작 유닛인지도 확인하지 못했다
      text: rule
        ? `자유 배치 ${left.length}개 남음 — '${FREE_SETUP_BOX[side].slice(4)}' 박스의 유닛을 고르고, 지도의 초록 헥스를 클릭`
        : `'${FREE_SETUP_BOX[side].slice(4)}' 박스에 유닛 ${left.length}개 — 모듈이 지도 밖에 둔 것 (시나리오 책에서 놓는 곳을 확인하지 못함)`,
      note: `${rule ? `${rule.text}. 다 놓아야 배치를 마칠 수 있음` : '놓으려면 유닛을 고르고 초록 헥스를 클릭. 놓지 않아도 진행됨 — 책의 배치 목록에 없는 유닛일 수 있음'} · ${names.slice(0, 6).join(', ')}${names.length > 6 ? ' …' : ''}`,
      buttons: [] as [],
    }];
  });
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

/** 기능 목록에 올려 두는 이름표 — 놓기는 박스 훅(boxes.exit)으로, 막기는 setupBlock으로 한다 (index.ts) */
export const freeSetupFeature: CbFeature = { name: '자유 배치 (시나리오 시작)' };
