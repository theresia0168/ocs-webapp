// Sicily II 상륙정 규칙:
//  3.2b Floating Forces 박스의 지상 유닛은 상륙정으로만 지도로 간다 — 박스에서 적재, 이동 페이즈 시작에만.
//  1.10b 상륙정 나눔: 7월 10일에 미군과 영연방은 처음 상륙정·LST·DUKW 포인트를 정확히 반씩 가진다 (시나리오 6).
// 엔진 훅으로 꽂힌다: lcLoadBoxes(박스 적재 허용), lcCheck(적재·합치기 제한). 나눔은 시나리오 생성(sicily2-build.ts)이 splitLandingCraft로.
// ⚠ 해석:
//  - '이동 페이즈 시작에만' = 연합 이동 페이즈의 이동 단계에, 상륙정이 아직 박스에 있을 때 (박스를 떠난 뒤에는 실을 수 없음)
//  - 1.10b의 '반씩 가진다' = 미군 몫 상륙정에는 미군(프랑스 포함) 짐만, 영연방 몫에는 영연방(캐나다 포함) 짐만 싣는다 (7월 10일 턴 동안).
//    상륙정 카운터에는 국적이 없어 시나리오 생성 때 포인트 합이 반이 되게 나눠 국적을 붙인다. 7월 10일에는 몫이 다른 상륙정끼리 합칠 수 없음.

import type { GameRules, GameState } from '../../engine/game';
import { currentStep } from '../../engine/sequence';
import type { Ship, Unit } from '../../engine/units';
import { sicily, sicilyPeek } from './state';

export const FF_BOX = 'box:Floating Forces';
const US = 'American', CW = 'Commonwealth';
/** 1.8 진영: 프랑스는 미군, 캐나다·영국은 영연방 */
const faction = (n?: string): string => (n === 'Canadian' || n === 'British' || n === CW ? CW : n === 'French' || n === US ? US : n ?? '');
const KO: Record<string, string> = { [US]: '미군', [CW]: '영연방' };

/** 포인트 목록에서 합이 정확히 target인 부분집합 (작은 동적 계획법). 없으면 가장 가까운 아래쪽 */
function pickHalf(points: number[], target: number): Set<number> {
  const best = new Map<number, number[]>([[0, []]]);
  points.forEach((p, i) => {
    for (const [sum, idx] of [...best]) { const n = sum + p; if (n <= target && !best.has(n)) best.set(n, [...idx, i]); }
  });
  const sums = [...best.keys()].sort((a, b) => b - a);
  return new Set(best.get(sums[0]!)!);
}

/**
 * 1.10b: 연합 상륙정(LST·Landing Craft 따로)과 DUKW의 포인트를 미군·영연방 반씩 나눠 국적을 붙이고, 이 제한을 쓸 턴을 기록.
 * 정확히 반이 안 되면 가장 가까운 쪽 — 그 내용은 돌려주는 메모에 남김
 */
export function splitLandingCraftNationality(s: GameState, turn: number): string[] {
  const notes: string[] = [];
  const lcs = s.ships.filter((x) => x.side === 'allied' && x.kind === 'landingCraft' && !x.dead);
  const groups: Array<[string, Array<{ set: (n: string) => void; pts: number }>]> = [
    ['LST', lcs.filter((x) => /LST/.test(x.name)).map((x) => ({ set: (n: string) => { x.nationality = n; }, pts: x.capacity ?? 0 }))],
    ['상륙정', lcs.filter((x) => !/LST/.test(x.name)).map((x) => ({ set: (n: string) => { x.nationality = n; }, pts: x.capacity ?? 0 }))],
    ['DUKW', s.units.filter((u) => u.side === 'allied' && /DUKW/.test(u.name) && !u.dead).map((u) => ({ set: (n: string) => { u.nationality = n; }, pts: u.points ?? 1 }))],
  ];
  for (const [name, list] of groups) {
    if (!list.length) continue;
    const total = list.reduce((a, x) => a + x.pts, 0);
    const us = pickHalf(list.map((x) => x.pts), total / 2);
    list.forEach((x, i) => x.set(us.has(i) ? US : CW));
    const usPts = list.filter((_, i) => us.has(i)).reduce((a, x) => a + x.pts, 0);
    notes.push(`${name} ${total}포인트 → 미군 ${usPts} · 영연방 ${total - usPts}${usPts * 2 === total ? '' : ' (정확히 반으로 못 나눔)'}`);
  }
  sicily(s).lcSplitTurn = turn;
  return notes;
}

export const lcCheck: NonNullable<GameRules['lcCheck']> = (s, op, lcs, units) => {
  // 시나리오 5: 이동 페이즈 중간에서 시작하므로, 남겨 둔 상륙정 2포인트는 그 턴 뒤에도 Floating Forces 박스에서 실을 수 있음 (규칙서 6.0 시나리오 5 '나중에 쓰려고 남겨 둠')
  const s5Held = !!sicilyPeek(s).s5 && s.pos.turn === (s.scenario?.startTurn ?? 1);
  if (op === 'load' && lcs[0]?.hex === FF_BOX && currentStep(s.pos).id !== 'mv.move' && !s5Held) return 'Floating Forces 박스의 적재는 이동 페이즈 시작에만 (3.2b)';
  if (sicilyPeek(s).lcSplitTurn !== s.pos.turn) return null;
  const fs = new Set(lcs.map((x: Ship) => faction(x.nationality)));
  if (op === 'merge' && fs.size > 1) return '7월 10일에는 미군 몫과 영연방 몫 상륙정을 합칠 수 없음 (1.10b)';
  if (op === 'load') {
    const f = faction(lcs[0]?.nationality);
    const bad = units.filter((u: Unit) => faction(u.nationality) !== f);
    if (bad.length && (f === US || f === CW)) return `7월 10일 ${KO[f]} 몫 상륙정에는 ${KO[f]} 짐만 (1.10b) — ${bad.map((u) => u.name).join(', ')}`;
  }
  return null;
};
