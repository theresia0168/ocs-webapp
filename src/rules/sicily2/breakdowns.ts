// Sicily II 1.7b 분견대 카운터 장수: 카운터 시트에 있는 만큼만 분견대를 만들 수 있다.
// 엔진 훅으로 꽂힌다: breakdownLimit (엔진은 다 쓴 형판을 빼고 부모 AR 이하에서 가장 높은 것을 고름 — 20.0b).
// ⚠ 해석:
//  - 장수는 사용자가 알려 준 카운터 시트 수. 죽은(제거된) 분견대 카운터는 다시 쓸 수 있음 — 살아 있는(지도·박스·증원 대기) 것만 셈.
//  - 이탈리아 4-1-3·4-4-3은 산악 표시가 있지만, 산악 유닛에서만 뗀다는 제한은 넣지 않음 (AR로만 고름).

import type { GameRules } from '../../engine/game';
import { logp, RuleError, type GameState as GS } from '../../engine/game';
import { hexDistance, type HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { enemyZoc } from '../../engine/movement';
import { currentStep, phasingSide } from '../../engine/sequence';
import { makeUnit, onMap, type Unit, type UnitDef } from '../../engine/units';

export const BREAKDOWN_COUNTERS: Record<string, number> = {
  'US 5-4-3 Brkdwn': 2,
  'US 5-3-3 Brkdwn': 6,
  'CW 5-4-3 Brkdwn': 8,
  'CW 5-3-3 Brkdwn': 2,
  'CW Can 5-4-3 Brkdwn': 2,
  'Italian 4-1-3 Breakdown': 1,
  'Italian 4-3-3 Breakdown': 3,
  'Italian 4-4-3 Breakdown': 1,
};

export const breakdownLimit: NonNullable<GameRules['breakdownLimit']> = (s, tpl) => {
  const max = BREAKDOWN_COUNTERS[tpl.name];
  if (max === undefined) return null;
  const used = s.units.filter((u) => u.name === tpl.name && !u.dead).length;
  return used >= max ? `${tpl.name}: 카운터 ${max}장을 모두 쓰고 있음 (1.7b)` : null;
};

// ---------------- 에라타 (2019-09-06) 규칙 7: 연합은 재건할 다른 유닛이 없으면 Pax로 분견대를 만들 수 있음 ----------------
// ⚠ 해석:
//  - '재건할 다른 유닛이 없음' = 그 진영(미군·영연방, 1.7a)에 Pax로 재건할 수 있는 죽은 유닛이나 스텝을 잃은 유닛이 없음.
//  - 놓는 곳은 재건과 같음 (13.5a): 그 진영의 전투 모드 HQ 2헥스 안 육지, 적 유닛·적 ZOC 아님. Pax 1 = 분견대 1개.
//  - 카운터 장수 한도는 1.7b(breakdownLimit)와 같음.

const ALLIED_GROUPS = ['American', 'Commonwealth'] as const;
const groupOf = (n?: string): string => (n === 'Canadian' || n === 'British' ? 'Commonwealth' : n === 'French' ? 'American' : n ?? '');
type Tpl = Omit<UnitDef, 'id' | 'side'>;

const paxCost = (u: Unit): boolean => !(u.combatClass === 'armor' || u.combatClass === 'mech' || u.kind === 'artillery' || /^(at|flak|aa)$/i.test(u.type));

/** 이 진영에 Pax로 재건할 유닛이 남아 있으면 그 이름 */
function paxRebuildable(s: GS, group: string): Unit | undefined {
  return s.units.find((u) => u.side === 'allied' && groupOf(u.nationality) === group && !u.breakdown && u.kind === 'combat' && paxCost(u) && !u.noRebuild
    && ((u.dead && u.arrivesTurn === undefined) || (!u.dead && onMap(u) && u.stepsLost > 0)));
}

function paxLeft(s: GS, group: string): number {
  const p = s.replsGroup?.[group];
  return p ? p.pax + p.choice : 0;
}

function templates(s: GS, group: string): Tpl[] {
  return Object.values(s.breakdownTemplates).flat().filter((t) => groupOf(t.nationality) === group);
}

function whyNot(s: GS, map: MapData, hex: HexId, group: string): string | null {
  if (!map.hex(hex) || !map.isLand(hex)) return '지도 위 육지에만 (13.5a)';
  if (s.units.some((u) => u.side === 'axis' && !u.dead && u.hex === hex && u.kind === 'combat')) return '적 유닛이 있는 헥스';
  if (!s.units.some((h) => h.side === 'allied' && h.kind === 'hq' && onMap(h) && h.orientation === 'combat' && (h.mode === null || h.mode === 'dg') && groupOf(h.nationality) === group && hexDistance(h.hex!, hex) <= 2))
    return `2헥스 안에 ${group === 'American' ? '미군' : '영연방'} 전투 모드 HQ 필요 (13.5a, 1.8c)`;
  const left = paxLeft(s, group);
  if (left < 1) return 'Pax 보충 없음';
  const r = paxRebuildable(s, group);
  if (r) return `재건할 유닛이 남아 있음 (${r.name}) — 그때는 분견대를 만들 수 없음 (에라타)`;
  return null;
}

export const paxBreakdownHexActions = (s: GS, map: MapData, hex: HexId): Array<{ id: string; label: string; title?: string; disabled?: string }> => {
  if (currentStep(s.pos).id !== 'reinforcement' || s.setupPhase || phasingSide(s.pos) !== 'allied') return [];
  const out: Array<{ id: string; label: string; title?: string; disabled?: string }> = [];
  for (const g of ALLIED_GROUPS) {
    if (paxLeft(s, g) < 1) continue; // Pax가 없으면 버튼도 안 보임
    const why = whyNot(s, map, hex, g);
    if (why && /HQ 필요|육지/.test(why)) continue; // 놓을 수 없는 헥스엔 안 보임
    for (const t of templates(s, g)) {
      const lim = breakdownLimit(s, t as never);
      out.push({ id: `paxBreakdown:${t.name}`, label: `Pax로 분견대: ${t.name}`, title: '에라타 규칙 7: 재건할 다른 유닛이 없으면 Pax 1로 분견대 1개 (카운터 장수까지)', disabled: why ?? lim ?? undefined });
    }
  }
  return out;
};

export function paxBreakdown(s: GS, map: MapData, name: string, hex: HexId): void {
  if (currentStep(s.pos).id !== 'reinforcement' || phasingSide(s.pos) !== 'allied') throw new RuleError('연합 증원 페이즈에만 (에라타 규칙 7)');
  const tpl = Object.values(s.breakdownTemplates).flat().find((t) => t.name === name);
  if (!tpl) throw new RuleError(`분견대 형판 없음: ${name}`);
  const g = groupOf(tpl.nationality);
  if (!(ALLIED_GROUPS as readonly string[]).includes(g)) throw new RuleError('연합 분견대만 (에라타 규칙 7)');
  const why = whyNot(s, map, hex, g) ?? breakdownLimit(s, tpl as never);
  if (why) throw new RuleError(why);
  if (enemyZoc(s, map, 'allied').has(hex)) throw new RuleError('적 ZOC 안에서는 재건 불가 (4.5a K)');
  const p = s.replsGroup![g]!;
  if (p.pax > 0) p.pax -= 1; else p.choice -= 1;
  const b = makeUnit({ ...tpl, id: `B${s.nextId++}`, side: 'allied', breakdown: true, steps: 1, re: 1 }, hex, 'combat', null);
  s.units.push(b);
  logp(s, `Pax로 분견대: ${b.name} → ${hex} (재건할 다른 유닛 없음, 에라타 규칙 7)`);
}
