// 지상 전투 (OCS 4.3 9.0), 오버런 (8.0), 특수 전투 (9.14), 후퇴·전진 (9.12), 돌파 (9.13).

import { coreOn } from './options';
import type { HexId } from './hexgrid';
import { hexDistance } from './hexgrid';
import type { MapData, MoveCtx, TerrainKey } from './mapdata';
import {
  airbaseAt, combatUnitsAt, dgHex, dumpHex, enemyNonCombatAt, hedgehogAt, logp, logOwn, notify, ownLine, RuleError, unitById, unitsAt,
  type GameState, type NoticeStep, type PendingCombat,
} from './game';
import { ALL, canEnterForCombat, enemyZoc, negatedHexes, stepCost, trainbustCost } from './movement';
import { amphibiousLanding } from './logistics';
import { captureDisplaceOptions } from './air';
import { d6, roll2d6 } from './rng';
import { currentStep } from './sequence';
import { accessibleDumps, payTokens, applyStepLosses, attackCostFn, defaultAttackPlan, isDivisional, ensureFuel, extenderCollapseHexes, loseStep, payAttackSupply, payDefenseSupply, pruneDumps, type Ctx, type SupplyPlan } from './supply';
import {
  COMBAT_COLUMNS, COMBAT_TABLE, CAPTURE, parseCombatResult, SURPRISE, AIRBASE_CAPTURE_LOSS_MAX, type TerrainCat,
} from '../rules/ocs43-charts';
import {
  canAttack, currentRE, effectiveAR, effectiveMA, face, isCombatUnit, onMap, otherSide, stepsLeft,
  type AtLevel, type Side, type Unit, cargoRE,
} from './units';

// ---------------- 지형 배수 (9.3, 9.4) ----------------

interface Mult { v: number; attackOnly: boolean }
function parseMod(str: string | undefined): Mult {
  if (!str || str === 'ot' || str === 'P') return { v: 1, attackOnly: false };
  const attackOnly = str.includes('[');
  const m = /x(\d+)(?:\/(\d+))?/.exec(str);
  if (!m) return { v: 1, attackOnly };
  return { v: Number(m[1]) / (m[2] ? Number(m[2]) : 1), attackOnly };
}

function lineToCat(line: string): TerrainCat {
  if (line.startsWith('Open')) return 'open';
  if (line.startsWith('V')) return 'vclose';
  if (line.startsWith('Ext')) return 'xclose';
  return 'close';
}

/** 방어측이 고를 수 있는 헥스 지형 (9.3b, 9.4c) */
interface TerrainOpt { key: string; label: string; cat: TerrainCat; mods: Record<string, string> }

/** 방어 헥스에서 고를 수 있는 지형 (화면: 방어측이 지형을 고름, 9.4b) */
export function defenseTerrainChoices(map: MapData, hex: HexId, weather?: string): Array<{ key: string; label: string; cat: TerrainCat }> {
  return hexTerrainOptions(map, hex, { weather }).map((o) => ({ key: o.key, label: o.label, cat: o.cat }));
}

function hexTerrainOptions(map: MapData, hex: HexId, mc: MoveCtx = {}): TerrainOpt[] {
  const h = map.hex(hex)!;
  const out: TerrainOpt[] = [];
  for (const t of h.terrains) {
    // 물은 얼어서 들어갈 수 있을 때만 (규칙 훅의 결빙 칸)
    if ((t === 'sea' || t === 'lake') && !map.frozenWaterHex?.(hex, mc)) continue;
    const row = map.combatLookup?.('hex', t, hex, mc) ?? map.terrain.hexTerrain[t as TerrainKey];
    if (row) out.push({ key: t, label: row.nameKo, cat: lineToCat(row.combatLine), mods: row.mod });
  }
  if (h.features.settlement) {
    const row = map.terrain.hexFeatures[h.features.settlement];
    if (row) out.push({ key: h.features.settlement, label: row.nameKo, cat: lineToCat(row.combatLine), mods: row.mod });
  }
  if (!out.length) out.push({ key: 'open', label: '개활지', cat: 'open', mods: { armor: 'x1', mech: 'x1', other: 'x1' } });
  return out;
}

/** 18.6a F: 해안 강습의 명목 헥스변 — 모든 공격 유닛 ×1/2 (방어측이 이것과 헥스 지형 중 고름) */
function beachOption(): TerrainOpt {
  return { key: 'beach', label: '해안 강습 명목 헥스변 (×1/2)', cat: 'open', mods: { armor: '[x1/2]', mech: '[x1/2]', other: '[x1/2]' } } as TerrainOpt;
}

function riverOption(map: MapData, kind: 'minor' | 'major' | 'volga' = 'minor', at?: HexId, mc: MoveCtx = {}): TerrainOpt {
  const key = kind === 'minor' ? 'minorRiver' : kind === 'major' ? 'majorRiver' : 'volgaRiver';
  const row = (at && map.combatLookup?.('line', key, at, mc)) || map.terrain.lineFeatures[key] || map.terrain.lineFeatures['minorRiver']!;
  // 'P'(금지) 헥스변 너머 공격은 도로·부교에서만, 효과는 [x1/4] (Case Blue 전투 TEC 각주)
  const mods = Object.fromEntries(Object.entries(row.mod).map(([k, v]) => [k, v === 'P' ? '[x1/4]' : v]));
  return { key: 'river', label: row.nameKo, cat: 'open', mods };
}

const AT_RANK: Record<AtLevel, number> = { none: 0, light: 1, heavy: 2 };

function hexAtLevel(s: GameState, hex: HexId, defenders: Unit[]): number {
  if (hedgehogAt(s, hex)) return 2; // 16.0e
  return Math.max(0, ...defenders.map((u) => AT_RANK[u.at]));
}

/** 21.2 Proportional Loss (선택 규칙): 스텝을 잃은 여러 스텝 유닛의 전투력 = 인쇄 전투력 × 남은 스텝 / 원래 스텝, 바로 반올림 (예: 11 × 2/3 = 7) */
export function propStrength(u: Unit): number {
  const base = face(u).strength;
  if (u.steps <= 1 || u.stepsLost <= 0) return base;
  return Math.floor((base * (u.steps - u.stepsLost)) / u.steps + 0.5);
}

/** 공격 유닛 1개의 수정 전투력 */
function attackStrength(u: Unit, opt: TerrainOpt, defAt: number, prop = false): number {
  let v = prop ? propStrength(u) : face(u).strength;
  const mod = parseMod(opt.mods[u.combatClass]);
  let mult = mod.v;
  // 9.4e 대전차 효과
  if (mult === 2 && (u.combatClass === 'armor' || u.combatClass === 'mech') && u.at !== 'none' && defAt >= AT_RANK[u.at]) mult = 1.5;
  v *= mult;
  if (u.mode === 'dg') v /= 2;            // 5.10b
  if (u.outOfSupply) v /= 2;             // 9.5a
  if (!prop && u.steps > 1 && u.stepsLost > 0) v /= 2; // 9.11d (21.2를 쓰면 그 대신 비례)
  return v;
}

/** 방어 유닛 1개의 수정 전투력 */
function defenseStrength(u: Unit, opt: TerrainOpt, supplied: boolean, prop = false): number {
  if (u.mode === 'strat') return 0;       // 5.8
  let v = prop ? propStrength(u) : face(u).strength;
  const mod = parseMod(opt.mods[u.combatClass]);
  if (!mod.attackOnly) v *= mod.v;        // 9.4d
  if (u.mode === 'dg') v /= 2;
  if (u.mode === 'reserve') v /= 2;      // 5.7
  if (u.outOfSupply) v /= 2;             // 9.5a
  if (!supplied) v /= 2;                 // 9.5 B
  if (!prop && u.steps > 1 && u.stepsLost * 2 >= u.steps) v /= 2; // 9.11d (21.2를 쓰면 그 대신 비례)
  return v;
}

/** 4.1 반올림 후 열 번호 (9.7, 9.1g, 9.14a) */
export function oddsColumn(att: number, def: number, cat: TerrainCat): { col: number; label: string } {
  const cols = COMBAT_COLUMNS[cat];
  if (att <= 0 && def <= 0) return { col: Math.max(0, cols.findIndex((c) => c === 1)), label: '1:1 (양쪽 0)' };
  if (def <= 0) return { col: cols.length - 1, label: '방어 0 → 최우측' };
  if (att <= 0) return { col: 0, label: '공격 0 → 최좌측' };
  const round = (x: number) => Math.floor(x + 0.5);
  const ratio = att >= def ? round(att / def) : 1 / round(def / att);
  const label = att >= def ? `${round(att / def)}:1` : `1:${round(def / att)}`;
  let col = 0;
  for (let i = 0; i < cols.length; i++) if (cols[i]! <= ratio + 1e-9) col = i;
  return { col, label };
}

export interface AttackPlan {
  attackers: Unit[];
  defenders: Unit[];
  attackHexes: HexId[];
  defTerrain: TerrainOpt;
  attackTerrain: Record<HexId, TerrainOpt>;
  att: number;
  def: number;
  cat: TerrainCat;
  col: number;
  oddsLabel: string;
  hedgehog: number;
}

const CAT_RANK: Record<TerrainCat, number> = { open: 0, close: 1, vclose: 2, xclose: 3 };

/** 방어측 지형 선택: 최종 열이 가장 낮아지는 조합 (방어측 최선, 9.4b·c) */
function bestDefense(s: GameState, map: MapData, attackers: Unit[], defenders: Unit[], hex: HexId, defSupplied: boolean, beach = false, unsupplied: string[] = [], defTerrainKey?: string) {
  const defAt = hexAtLevel(s, hex, defenders);
  const prop = coreOn(s, '21.2'); // 선택 규칙 21.2: 9.11d 대신 비례 전투력
  const mc: MoveCtx = { weather: s.weather };
  const allOpts = hexTerrainOptions(map, hex, mc);
  // 9.4b: 방어측이 지형을 골랐으면 그것만 (없으면 방어측에 가장 유리한 것)
  const hexOpts = defTerrainKey && allOpts.some((o) => o.key === defTerrainKey) ? allOpts.filter((o) => o.key === defTerrainKey) : allOpts;
  const byHex = new Map<HexId, Unit[]>();
  for (const u of attackers) (byHex.get(u.hex!) ?? byHex.set(u.hex!, []).get(u.hex!)!).push(u);
  const attackTerrain: Record<HexId, TerrainOpt> = {};
  let att = 0;
  for (const [ah, list] of byHex) {
    const opts = [...hexOpts];
    const rk = map.riverKind(ah, hex);
    if (rk) opts.push(riverOption(map, rk, hex, mc));
    // 얼어서 건널 수 있게 된 호수 헥스변: 규칙 훅이 주는 전투 칸 (예: Case Blue 'Frozen Lake Hexside')
    if (map.side(ah, hex)?.lakeSide && map.waterSideLookup?.(ah, hex, mc) === 'open') { const lr = map.combatLookup?.('line', 'lakeSide', hex, mc); if (lr) opts.push({ key: 'lakeSide', label: lr.nameKo, cat: 'open', mods: lr.mod }); }
    if (beach) opts.push(beachOption());
    let best = opts[0]!, bestV = Infinity;
    for (const o of opts) {
      const v = list.reduce((a, u) => a + attackStrength(u, o, defAt, prop), 0);
      if (v < bestV) { bestV = v; best = o; }
    }
    attackTerrain[ah] = best; att += bestV;
  }
  let pick = hexOpts[0]!, pickCol = Infinity, pickDef = 0, pickLabel = '';
  for (const o of hexOpts) {
    const def = defenders.reduce((a, u) => a + defenseStrength(u, o, defSupplied && !unsupplied.includes(u.id), prop), 0);
    const { col, label } = oddsColumn(att, def, o.cat);
    // 열·방어력이 같으면 더 막힌 지형(도시 등)을 표시 — 결과는 같고, '개활지'로 찍히면 헷갈림
    const tighter = CAT_RANK[o.cat] > CAT_RANK[pick.cat];
    if (col < pickCol || (col === pickCol && (def > pickDef || (def === pickDef && tighter)))) { pick = o; pickCol = col; pickDef = def; pickLabel = label; }
  }
  return { defTerrain: pick, attackTerrain, att, def: pickDef, col: pickCol, oddsLabel: pickLabel, cat: pick.cat, byHex };
}

function validateAttack(s: GameState, ctx: Ctx, attackers: Unit[], hex: HexId, overrun: boolean): Unit[] {
  const { map } = ctx;
  if (!attackers.length) throw new RuleError('공격 유닛을 고르세요');
  const side = attackers[0]!.side;
  const defenders = combatUnitsAt(s, hex, otherSide(side));
  if (!defenders.length) throw new RuleError('적 전투 유닛이 없는 헥스는 공격할 수 없음 (9.0 — 9.14 참조)');
  for (const u of attackers) {
    if (u.side !== side) throw new RuleError('같은 진영만');
    if (!canAttack(u)) throw new RuleError(`${u.name}: 공격 불가 (4.4, 9.1e)`);
    if (hexDistance(u.hex!, hex) !== 1) throw new RuleError(`${u.name}: 인접하지 않음`);
    if (!canEnterForCombat(map, u.hex!, hex, face(u).mobility, overrun, { weather: s.weather, side })) throw new RuleError(`${u.name}: 이동으로 들어갈 수 없는 헥스는 공격 불가 (9.1f${overrun ? ', 8.1b·c' : ''})`);
    if (overrun) {
      // 8.1b: 들어가는 비용은 지형·헥스변에 항공 저지(14.8c)까지 합쳐 3 MP 이하
      const sc = stepCost(map, u.hex!, hex, face(u).mobility, { noRoad: true, weather: s.weather, side });
      const tb = trainbustCost(s, map, side, hex, face(u).mobility);
      if (sc && sc.cost !== ALL && tb && sc.cost + tb > 3) throw new RuleError(`${u.name}: 항공 저지 구역이라 들어가는 비용이 ${sc.cost + tb} MP — 3 MP를 넘으면 오버런 불가 (8.1b, 14.8c)`);
    }
    if (!overrun && u.attacked) throw new RuleError(`${u.name}: 이번 전투 단계에 이미 공격함 (9.1c)`);
  }
  return defenders;
}

export function previewAttack(s: GameState, ctx: Ctx, attackerIds: string[], hex: HexId, overrun = false): AttackPlan {
  const attackers = attackerIds.map((id) => unitById(s, id));
  const defenders = validateAttack(s, ctx, attackers, hex, overrun);
  const b = bestDefense(s, ctx.map, attackers, defenders, hex, true);
  return {
    attackers, defenders, attackHexes: [...b.byHex.keys()], defTerrain: b.defTerrain, attackTerrain: b.attackTerrain,
    att: b.att, def: b.def, cat: b.cat, col: b.col, oddsLabel: b.oddsLabel, hedgehog: hedgehogAt(s, hex)?.level ?? 0,
  };
}

function bestAR(list: Unit[]): Unit {
  return [...list].sort((a, b) => effectiveAR(b) - effectiveAR(a))[0]!;
}

/** 공격 선언 → 보급 → 승산 → 기습 → 판정. 결과는 s.pending에 남는다 */
/** 빈 헥스 공격 (선택 규칙 21.8): 적 유닛이 없는(적 전투 유닛이 없는) 인접 헥스를 공격 — 공격 보급은 평소대로 내고(21.8b),
 * 굴림·돌파 결과 없이 고른 유닛이 그 헥스로 전진. 이번 턴 공수 강하한 유닛은 보급 없이(21.8c). 비전투 유닛만 있으면 9.14 특수 전투 */
export function attackEmpty(s: GameState, ctx: Ctx, attackerIds: string[], hex: HexId, plan?: SupplyPlan): void {
  if (!coreOn(s, '21.8')) throw new RuleError('빈 헥스 공격은 선택 규칙 21.8을 켠 판에서만');
  if (s.pending) throw new RuleError('처리 중인 전투가 있음');
  const step = currentStep(s.pos);
  if (step.id !== 'cb.combat' && step.id !== 'ex.combat') throw new RuleError('전투 단계가 아님 (21.8a)');
  const attackers = attackerIds.map((id) => unitById(s, id));
  if (!attackers.length) throw new RuleError('공격 유닛을 고르세요');
  const side = attackers[0]!.side;
  if (combatUnitsAt(s, hex, otherSide(side)).length) throw new RuleError('적 전투 유닛이 있는 헥스 — 보통 공격으로');
  if (!ctx.map.isLand(hex)) throw new RuleError('육지 헥스만');
  if (s.attackedHexes.includes(hex)) throw new RuleError('이 헥스는 이번 단계에 이미 공격받음 (9.1c)');
  if (ctx.rules.factionOf && new Set(attackers.map((u) => ctx.rules.factionOf!(u.nationality))).size > 1) throw new RuleError('한 공격에는 같은 진영 유닛만 (Sicily II 1.8a)');
  for (const u of attackers) {
    if (u.side !== side || !onMap(u)) throw new RuleError(`${u.name}: 같은 진영의 지도 위 유닛만`);
    if (!canAttack(u)) throw new RuleError(`${u.name}: 공격 불가 (4.4, 9.1e)`);
    if (u.attacked) throw new RuleError(`${u.name}: 이번 전투 단계에 이미 공격함 (9.1c)`);
    if (hexDistance(u.hex!, hex) !== 1) throw new RuleError(`${u.name}: 인접하지 않음`);
    if (!canEnterForCombat(ctx.map, u.hex!, hex, face(u).mobility, false, { weather: s.weather, side })) throw new RuleError(`${u.name}: 이동으로 들어갈 수 없는 헥스 (9.1f)`);
    if (step.id === 'ex.combat' && !(u.released || u.mode === 'exploit')) throw new RuleError(`${u.name}: 돌파 페이즈에는 해제된 예비·돌파 모드 유닛만 (11.0a)`);
  }
  const free = attackers.filter((u) => u.droppedTurn === s.pos.turn); // 21.8c
  const pay = attackers.filter((u) => !free.includes(u));
  const notes = pay.length ? payAttackSupply(s, ctx, pay, plan) : [];
  pruneDumps(s);
  const from = [...new Set(attackers.map((u) => u.hex!))];
  for (const u of attackers) { u.hex = hex; u.attacked = true; }
  s.attackedHexes.push(hex);
  logp(s, `빈 헥스 공격 (21.8): ${attackers.map((u) => u.name).join(', ')} ${from.join('·')} → ${hex} — 전투 굴림·돌파 없음${notes.length ? ` · ${notes.join(' · ')}` : ''}${free.length ? ` · 이번 턴 공수 강하 유닛은 보급 없음 (21.8c): ${free.map((u) => u.name).join(', ')}` : ''}`);
  if (enemyNonCombatAt(s, ctx.map, hex, side)) specializedCombat(s, ctx, hex, side, true); // 9.14
}

export function declareAttack(s: GameState, ctx: Ctx, attackerIds: string[], hex: HexId, opts: { overrun?: boolean; arAttacker?: string; arDefender?: string; defenderWithhold?: boolean; askDefender?: boolean; beach?: string; supplyPlan?: SupplyPlan } = {}): void {
  if (s.pending) throw new RuleError('처리 중인 전투가 있음');
  s.lastCombat = null;
  const overrun = !!opts.overrun;
  const attackers = attackerIds.map((id) => unitById(s, id));
  const defenders = opts.beach ? combatUnitsAt(s, hex, otherSide(attackers[0]!.side)) : validateAttack(s, ctx, attackers, hex, overrun);
  if (opts.arAttacker && !attackerIds.includes(opts.arAttacker)) throw new RuleError('AR 유닛은 공격에 참여하는 유닛이어야 함 (9.6)');
  // 21.3: 독립 유닛과 사단 유닛이 함께 공격하면 AR은 사단 유닛으로
  if (opts.arAttacker && coreOn(s, '21.3') && attackers.some(isDivisional) && !isDivisional(unitById(s, opts.arAttacker))) throw new RuleError(`${unitById(s, opts.arAttacker).name}: 사단 유닛과 함께 공격하면 AR은 사단 유닛으로 (21.3)`);
  if (ctx.rules.factionOf) {
    const fs = new Set(attackers.map((u) => ctx.rules.factionOf!(u.nationality)));
    if (fs.size > 1) throw new RuleError(`한 공격에는 같은 진영 유닛만 (Sicily II 1.8a): ${[...fs].join(', ')}`);
  }
  const step = currentStep(s.pos);
  if (!overrun) {
    if (step.id !== 'cb.combat' && step.id !== 'ex.combat') throw new RuleError('전투 단계가 아님');
    if (s.attackedHexes.includes(hex)) throw new RuleError('이 헥스는 이번 단계에 이미 공격받음 (9.1c)');
    if (step.id === 'ex.combat' && attackers.some((u) => !(u.released || u.mode === 'exploit'))) throw new RuleError('돌파 페이즈에는 해제된 예비·돌파 모드 유닛만 (11.0a)');
  }
  // 게임 규칙의 선언 직후 처리 (예: Sicily II 2.6b 충성도 검사) — 보급·기습 전
  const pre = ctx.rules.onCombatDeclared?.(s, { hex, overrun, attackers, defenders });
  if (pre) {
    const aLeft = attackers.filter((u) => !u.dead), dLeft = defenders.filter((u) => !u.dead);
    if (!aLeft.length) { logp(s, `공격 유닛이 모두 ${pre.why} — 공격 취소 (${pre.rule})`); return; }
    if (!dLeft.length) {
      // 방어 전투 유닛이 모두 없어짐 → 전투 단계에서는 공격 가능 유닛이 보급 없이 전진 가능 (이것이 이번 공격, Sicily II 2.6b B)
      // Sicily II 2.6b A·B: 오버런이면 3 MP는 그대로 내고, 공짜 전진은 전투 단계에서만 — 전투가 없었으니 8.0의 필수 전진도 없음 (그냥 이어서 이동)
      if (overrun) { logp(s, `${hex}의 방어 유닛이 모두 ${pre.why} — 전투 없음: 오버런 3 MP는 그대로, 공짜 전진은 전투 단계에서만이라 전진 없음 (${pre.rule} A·B). 이어서 이동할 수 있음`); return; }
      for (const u of aLeft) u.attacked = true;
      s.attackedHexes.push(hex);
      const can = aLeft.filter((u) => face(u).attackCapable).map((u) => u.id);
      s.pending = {
        kind: 'combat', id: s.nextId++, overrun: false, attackerSide: aLeft[0]!.side, defenderHex: hex,
        attackerIds: aLeft.map((u) => u.id), defenderIds: defenders.map((u) => u.id), enemyHexesAtStart: [], attackHexes: [...new Set(aLeft.map((u) => u.hex!))],
        arAttacker: aLeft[0]!.id, arDefender: defenders[0]!.id,
        result: { attacker: { loss: 0, option: 0 }, defender: { loss: 0, option: 0 }, text: `방어측 전원 ${pre.why}` },
        stage: can.length ? 'advance' : 'done', attackerRetreated: false, suppliedAttackers: can, exploitEligible: false,
        summary: [`방어 전투 유닛이 모두 ${pre.why} (${pre.rule}) — 공격 가능 유닛은 보급 없이 전진할 수 있음 (이것이 이번 공격)`],
      };
      if (!can.length) s.pending = null;
      return;
    }
    attackers.splice(0, attackers.length, ...aLeft);
    defenders.splice(0, defenders.length, ...dLeft);
  }
  const summary: string[] = [];
  // 2) 보급 (9.2): 공격측이 먼저 내고, 방어측은 그다음에 낼지 정한다 (9.5 B)
  summary.push(...payAttackSupply(s, ctx, attackers, opts.supplyPlan).map((l) => ownLine(attackers[0]!.side, l))); // 4.9b: 보급을 어디서 얼마나 냈는지는 공격측만
  if (opts.askDefender) {
    const side = defenders[0]!.side;
    const re = defenders.reduce((a, u) => a + currentRE(u), 0);
    const avail = new Map<string, number>();
    for (const u of defenders) for (const a of accessibleDumps(s, ctx, side, u.hex!, u)) avail.set(a.dump.id, a.dump.unlimited ? 999 : a.dump.tokens);
    s.pending = {
      kind: 'combat', id: s.nextId++, overrun, attackerSide: attackers[0]!.side, defenderHex: hex,
      attackerIds: attackers.map((u) => u.id), defenderIds: defenders.map((u) => u.id),
      enemyHexesAtStart: [...new Set(attackers.map((u) => u.hex!))], attackHexes: [...new Set(attackers.map((u) => u.hex!))],
      arAttacker: '', arDefender: '', result: { attacker: { loss: 0, option: 0 }, defender: { loss: 0, option: 0 }, text: '' },
      stage: 'defSupply', attackerRetreated: false, suppliedAttackers: attackers.map((u) => u.id), exploitEligible: false, summary,
      beach: opts.beach ? { lcId: opts.beach } : undefined,
      pre: { arAttacker: opts.arAttacker, arDefender: opts.arDefender, defCost: re <= 1 ? 1 : 2, defAvailT: [...avail.values()].reduce((a, b) => a + b, 0), defInternal: defenders.filter((u) => u.internal !== 'exhausted').map((u) => u.name) },
    };
    logp(s, `${overrun ? '오버런' : '공격'}: ${attackers.map((u) => u.name).join(', ')} → ${hex} — 방어측 보급 결정 대기 (9.5)`);
    return;
  }
  resolveAttack(s, ctx, attackers, defenders, hex, overrun, opts, summary, !!opts.defenderWithhold);
}

/** 방어측 보급 결정 (9.5 B): 내면 정상, 안 내면 방어력 1/2 */
export function defenderSupplyChoice(s: GameState, ctx: Ctx, pay: boolean, arDefender?: string, plan?: SupplyPlan, defTerrain?: string, stepwise = false): void {
  const p = s.pending;
  if (!p || p.stage !== 'defSupply' || !p.pre) throw new RuleError('방어측 보급 결정 단계가 아님');
  const attackers = p.attackerIds.map((id) => unitById(s, id));
  const defenders = p.defenderIds.map((id) => unitById(s, id));
  const summary = [...p.summary];
  const pre = p.pre;
  s.pending = null;
  // 9.6: AR은 공격측이 먼저 밝히고(선언 때), 방어측이 그다음에 고른다
  if (arDefender && !defenders.some((u) => u.id === arDefender)) throw new RuleError('AR 유닛은 전투에 참여하는 유닛이어야 함 (9.6)');
  if (defTerrain && !hexTerrainOptions(ctx.map, p.defenderHex, { weather: s.weather }).some((o) => o.key === defTerrain)) throw new RuleError('이 헥스에 없는 지형');
  resolveAttack(s, ctx, attackers, defenders, p.defenderHex, p.overrun, { arAttacker: pre.arAttacker, arDefender: arDefender ?? pre.arDefender, beach: p.beach?.lcId, defPlan: plan, defTerrain, stepwise }, summary, !pay);
}

function resolveAttack(s: GameState, ctx: Ctx, attackers: Unit[], defenders: Unit[], hex: HexId, overrun: boolean, opts: { arAttacker?: string; arDefender?: string; beach?: string; defPlan?: SupplyPlan; defTerrain?: string; stepwise?: boolean }, summary: string[], withhold: boolean): void {
  const step = currentStep(s.pos);
  const ds = payDefenseSupply(s, ctx, defenders, withhold, opts.defPlan);
  if (ds.note) summary.push(withhold ? ds.note : ownLine(defenders[0]!.side, ds.note)); // 4.9: 방어 보급 출처·내부 비축은 방어측만 (보류 → 1/2은 전투력 합계로 드러남)
  // 3) AR 유닛
  // 고른 AR 유닛이 그사이 빠졌으면 (예: Sicily II 2.6b 항복) 남은 유닛 중 최고 AR로 (9.6)
  const arPool = coreOn(s, '21.3') && attackers.some((u) => isDivisional(u) && !u.dead) ? attackers.filter((u) => isDivisional(u) && !u.dead) : attackers; // 21.3: 섞인 공격은 사단 유닛 AR
  const arA = arPool.find((u) => u.id === opts.arAttacker && !u.dead) ?? bestAR(arPool);
  // 게임 규칙이 방어측 AR 유닛을 정하면 그것이 먼저 (예: Case Blue 3.5i)
  const forced = ctx.rules.defenderAr?.(s, defenders) ?? null;
  const forcedUnit = forced ? defenders.find((u) => u.id === forced.unitId && !u.dead) : undefined;
  const arD = forcedUnit ?? defenders.find((u) => u.id === opts.arDefender && !u.dead) ?? bestAR(defenders);
  const arDv = forcedUnit ? forced!.ar : effectiveAR(arD);
  if (forcedUnit) summary.push(`방어측 AR: ${arD.name} ${arDv} — ${forced!.rule}`);
  // 4) 지형·승산
  const b = bestDefense(s, ctx.map, attackers, defenders, hex, ds.supplied, !!opts.beach, ds.unsupplied, opts.defTerrain);
  if (opts.defTerrain) summary.push(`방어측이 고른 지형: ${b.defTerrain.label} (9.4b)`);
  summary.push(`방어 지형: ${b.defTerrain.label} (${b.cat})` + Object.entries(b.attackTerrain).map(([h, o]) => ` · ${h}→${o.label}`).join(''));
  // 4.1·9.7a: 승산은 반올림, 그 지형 줄에서 그 승산 이하의 가장 높은 칸을 씀 — 둘이 다르면 왜 다른지
  { const cn = colName(b.cat, b.col); summary.push(`전투력 ${+b.att.toFixed(2)} : ${+b.def.toFixed(2)} → ${b.oddsLabel}${cn && !/[→0]/.test(b.oddsLabel) && cn !== b.oddsLabel ? ` (이 지형 줄에서 쓰는 칸: ${cn} — 9.7a·b)` : ''}`); }
  // 5) DRM
  const hog = hedgehogAt(s, hex);
  const drm = effectiveAR(arA) - arDv;

  // 9.13b 돌파 가능 조건
  const hexes = [...b.byHex.keys()];
  const mutuallyAdj = hexes.length <= 1 || (hexes.length === 2 && hexDistance(hexes[0]!, hexes[1]!) === 1);
  const exploitEligible = !overrun && step.id === 'cb.combat' && mutuallyAdj;

  for (const u of attackers) if (!overrun) u.attacked = true;
  if (!overrun) s.attackedHexes.push(hex);

  const p: PendingCombat = {
    kind: 'combat', id: s.nextId++, overrun, attackerSide: attackers[0]!.side, defenderHex: hex,
    attackerIds: attackers.map((u) => u.id), defenderIds: defenders.map((u) => u.id),
    enemyHexesAtStart: [...new Set(attackers.map((u) => u.hex!))],
    attackHexes: hexes, arAttacker: arA.id, arDefender: arD.id,
    ...(forcedUnit ? { defenderRule: { rule: forced!.rule, lossLast: forced!.lossLast, optionsAsLosses: forced!.optionsAsLosses } } : {}),
    result: { attacker: { loss: 0, option: 0 }, defender: { loss: 0, option: 0 }, text: '' }, stage: 'surprise', attackerRetreated: false,
    suppliedAttackers: attackers.map((u) => u.id), exploitEligible, summary,
    beach: opts.beach ? { lcId: opts.beach } : undefined,
    calc: {
      att: +b.att.toFixed(2), def: +b.def.toFixed(2), odds: b.oddsLabel, cat: b.cat, terrain: b.defTerrain.label, supplied: ds.supplied,
      arA: { id: arA.id, ar: effectiveAR(arA) }, arD: { id: arD.id, ar: arDv }, drm, hog: hog?.level ?? 0,
      sDice: [], sMod: 0, surprise: null, shift: 0, colLabel: colName(b.cat, b.col), cDice: [], cMod: 0, col: b.col,
    },
    effects: [],
  };
  s.pending = p;
  // 화면은 한 단계씩: 기습 굴림(9.8)으로 열을 확정한 뒤 전투 굴림(9.9). 옛 기록·테스트는 한 번에
  if (opts.stepwise) { logp(s, `${overrun ? '오버런' : '공격'}: ${attackers.map((u) => u.name).join(', ')} → ${hex} — 전투비 ${b.oddsLabel}, 기습 굴림 대기 (9.8)`); return; }
  rollSurprise(s);
  rollCombat(s);
}

/** 기습 굴림 (9.8): 2d6 + DRM(진지 −1). 공격측·방어측 기습이면 1d6만큼 열 이동 → 최종 열 확정 */
export function rollSurprise(s: GameState): void {
  const p = s.pending;
  if (!p || p.stage !== 'surprise' || !p.calc) throw new RuleError('기습 굴림 단계가 아님');
  const c = p.calc;
  const cat = c.cat as TerrainCat;
  const sr = roll2d6(s.rng);
  const hogL = c.hog ? 1 : 0;
  const sMod = sr.total + c.drm - hogL;
  const th = p.overrun ? SURPRISE.overrun : SURPRISE.regular;
  let col = c.col ?? 0, shift = 0, surprise: 'atk' | 'def' | null = null;
  if (sMod >= th.attacker) { shift = d6(s.rng); col = Math.min(COMBAT_COLUMNS[cat].length - 1, col + shift); surprise = 'atk'; p.summary.push(`기습 굴림 ${sr.total}${fmt(c.drm - hogL)}=${sMod} → 공격측 기습, ${shift}열 오른쪽`); }
  else if (sMod <= th.defender) { shift = d6(s.rng); col = Math.max(0, col - shift); surprise = 'def'; p.summary.push(`기습 굴림 ${sr.total}${fmt(c.drm - hogL)}=${sMod} → 방어측 기습, ${shift}열 왼쪽`); }
  else p.summary.push(`기습 굴림 ${sr.total}${fmt(c.drm - hogL)}=${sMod} → 기습 없음`);
  Object.assign(c, { sDice: [...sr.dice], sMod, surprise, shift, col, colLabel: colName(cat, col) });
  p.stage = 'combatRoll';
}

/** 전투 굴림 (9.9): 2d6 + DRM(진지 −레벨), 확정한 열에서 결과 → 공격측 결과 단계 */
export function rollCombat(s: GameState): void {
  const p = s.pending;
  if (!p || p.stage !== 'combatRoll' || !p.calc) throw new RuleError('전투 굴림 단계가 아님');
  const c = p.calc;
  const col = c.col ?? 0;
  const cr = roll2d6(s.rng);
  const mod = cr.total + c.drm - c.hog;
  const row = Math.max(1, Math.min(15, mod)) - 1;
  const text = COMBAT_TABLE[row]![col]!;
  const res = parseCombatResult(text);
  p.summary.push(`전투 굴림 ${cr.total}${fmt(c.drm)}${c.hog ? ` −${c.hog}(진지)` : ''} = ${mod}, ${c.colLabel} 열 → ${text}`);
  Object.assign(c, { cDice: [...cr.dice], cMod: mod });
  p.result = res;
  p.stage = 'attacker';
  p.rs = undefined;
  // 결과 알림 (리플레이용 — 화면은 전투 창이 보여 줌)
  const hex = p.defenderHex;
  const sTxt = c.surprise === 'atk' ? `공격측 기습 → ${c.shift}열 오른쪽` : c.surprise === 'def' ? `방어측 기습 → ${c.shift}열 왼쪽` : '기습 없음';
  const side = (r: { loss: number; option: number; exploit?: number; dg?: boolean }) => [r.loss ? `손실 ${r.loss}` : '', r.option ? `옵션 ${r.option}` : '', r.exploit ? `돌파 e${r.exploit}` : '', r.dg ? 'DG' : ''].filter(Boolean).join(' · ') || '없음';
  notify(s, `${p.overrun ? '오버런' : '전투'} — ${hex}`, p.summary, 'roll', [
    { hex, place: `기습 굴림 (9.8) · ${c.odds}`, dice: c.sDice, mod: `AR ${c.arA.ar} − ${c.arD.ar} = ${fmt(c.drm) || '±0'}${c.hog ? ', 진지 −1' : ''}`, result: sTxt, detail: `전투력 ${c.att} : ${c.def}${c.supplied ? '' : ' (방어측 보급 없음 ½)'} · ${c.terrain}`, severity: c.surprise === 'atk' ? 1 : c.surprise === 'def' ? 2 : 0 },
    { hex, place: `전투 굴림 (9.9) · ${c.colLabel} 열`, dice: [...cr.dice], mod: `DRM ${fmt(c.drm) || '±0'}${c.hog ? ` −${c.hog}(진지)` : ''} = ${mod}`, result: text, detail: `공격측: ${side(res.attacker)} / 방어측: ${side(res.defender)}`, severity: res.attacker.loss || res.attacker.option > res.defender.option ? 2 : res.defender.loss ? 0 : 1 },
  ]);
  const atk = p.attackerIds.map((id) => unitById(s, id));
  logp(s, `${p.overrun ? '오버런' : '공격'}: ${atk.map((u) => u.name).join(', ')} → ${hex}`);
  for (const l of p.summary) logOwn(s, l, '  ');
}

const fmt = (n: number) => (n === 0 ? '' : n > 0 ? `+${n}` : `${n}`);
function colName(cat: TerrainCat, col: number): string {
  const v = COMBAT_COLUMNS[cat][col]!;
  return v >= 1 ? `${Math.round(v)}:1` : `1:${Math.round(1 / v)}`;
}

// ---------------- 후퇴 (9.12) ----------------

export interface RetreatOption { dest: HexId; path: HexId[]; zocEntries: number }

/** 후퇴 가능한 도착 헥스 (직선거리 = n). 경로는 지그재그 가능, 금지 지형·적 전투 유닛 헥스 불가 */
export function retreatOptions(s: GameState, map: MapData, units: Unit[], from: HexId, n: number, forbidden: HexId[]): RetreatOption[] {
  if (n <= 0) return [];
  const side = units[0]!.side;
  const zoc = enemyZoc(s, map, side);
  const forbid = new Set(forbidden);
  for (const u of s.units) if (u.side !== side && onMap(u) && isCombatUnit(u)) forbid.add(u.hex!);
  const mobilities = [...new Set(units.map((u) => u.faces.move.mobility))];
  const best = new Map<HexId, RetreatOption>(), long = new Map<HexId, RetreatOption>();
  // BFS 상태: (hex, 경로) — 길이 n+2까지
  type St = { hex: HexId; path: HexId[]; z: number };
  let frontier: St[] = [{ hex: from, path: [from], z: 0 }];
  for (let len = 1; len <= n + 2 && frontier.length; len++) {
    const next: St[] = [];
    const seen = new Map<HexId, number>();
    for (const st of frontier) {
      for (const nb of map.neighbors(st.hex)) {
        if (st.path.includes(nb) || forbid.has(nb) || !map.isLand(nb)) continue;
        if (mobilities.some((m) => !stepCost(map, st.hex, nb, m))) continue;
        const z = st.z + (zoc.has(nb) ? 1 : 0);
        const prev = seen.get(nb);
        if (prev !== undefined && prev <= z) continue;
        seen.set(nb, z);
        const ns: St = { hex: nb, path: [...st.path, nb], z };
        next.push(ns);
        if (hexDistance(from, nb) === n) {
          // 9.12: 후퇴는 결과만큼의 헥스 — 그 길이의 경로가 있으면 그것만 (적 ZOC를 덜 지나려고 돌아가지 않음). 더 긴 경로는 금지 지형·적 유닛 때문에 n헥스 길이 없을 때만 (QA s8 X9)
          const tbl = ns.path.length - 1 === n ? best : long;
          const o = tbl.get(nb);
          if (!o || z < o.zocEntries || (z === o.zocEntries && ns.path.length < o.path.length)) tbl.set(nb, { dest: nb, path: ns.path, zocEntries: z });
        }
      }
    }
    frontier = next;
  }
  const pool = best.size ? best : long;
  return [...pool.values()].sort((a, b) => a.zocEntries - b.zocEntries || a.path.length - b.path.length);
}

/** 자동 후퇴 도착지: ZOC 최소 → 공격 헥스에서 가장 멀리 */
function autoRetreat(opts: RetreatOption[], awayFrom: HexId[]): RetreatOption | undefined {
  return [...opts].sort((a, b) => a.zocEntries - b.zocEntries
    || awayFrom.reduce((x, h) => x + hexDistance(b.dest, h), 0) - awayFrom.reduce((x, h) => x + hexDistance(a.dest, h), 0)
    || a.path.length - b.path.length)[0];
}

/** 유닛 묶음을 경로대로 후퇴시킨다. 9.12a(2헥스째 DG), 9.12e(ZOC), 5.8a(Strat), 9.12b(MA 0), 9.12f(적 비전투 유닛 헥스 = 9.14) */
function doRetreat(s: GameState, ctx: Ctx, units: Unit[], opt: RetreatOption, askLoss = false): void {
  // 9.12e: 적 ZOC 손실은 소유자가 후퇴하던 DG 유닛 중에서 고름 — askLoss면 끝에 모아서 묻고, 아니면(옛 기록·자동) 바로 적용
  let zocLoss = 0;
  const zocCand = new Set<Unit>();
  const map = ctx.map;
  const side = units[0]!.side;
  const zoc = enemyZoc(s, map, side);
  for (const u of units) {
    if (u.faces.move.ma <= 0 && (u.faces.combat?.ma ?? 0) <= 0) { logp(s, `  ${u.name}: 움직일 수 없어 제거 (9.12b)`); u.dead = true; u.hex = null; continue; }
    if (face(u).ma <= 0) u.orientation = 'move'; // 9.12b
    if (u.kind === 'hq' && u.orientation === 'combat') { u.orientation = 'move'; logp(s, `  ${u.name}: 후퇴하는 HQ는 이동 모드로 (13.1c)`); }
  }
  let alive = units.filter((u) => !u.dead);
  opt.path.slice(1).forEach((h, i) => {
    // 9.12e: 들어가기 '전에' DG였는가 — 같은 헥스에서 생기는 2헥스째 DG(9.12a)는 세지 않음
    const dgBefore = new Set(alive.filter((u) => u.mode === 'dg'));
    for (const u of alive) u.hex = h;
    if (zoc.has(h)) {
      for (const u of alive) if (u.mode === 'strat') { logp(s, `  ${u.name}: 전략 이동 모드로 적 ZOC 후퇴 → 제거 (5.8a)`); u.dead = true; u.hex = null; }
      alive = alive.filter((u) => !u.dead);
    }
    if (i === 1) {
      // 9.12a·5.10a B: 둘째 헥스에 들어가는 순간 DG — 그 헥스에 원래 있던 아군 전투 유닛도 (5.10a: 헥스의 모든 전투 유닛)
      const others = unitsAt(s, h).filter((u) => u.side === side && isCombatUnit(u) && !alive.includes(u) && u.mode !== 'dg');
      dgHex(s, h, side);
      logp(s, `  ${h}: 후퇴 둘째 헥스 → DG (9.12a)${others.length ? ` — 그 헥스에 있던 ${others.map((u) => u.name).join(', ')}도 DG (5.10a: 헥스의 모든 전투 유닛)` : ''}`);
    }
    if (zoc.has(h)) {
      const wasDg = alive.filter((u) => dgBefore.has(u));
      if (wasDg.length && askLoss) { zocLoss++; for (const u of wasDg) zocCand.add(u); }
      else if (wasDg.length) applyStepLosses(s, wasDg, 1, false);
      dgHex(s, h, side);
      logp(s, `  ${h}: 적 ZOC로 후퇴 → DG${wasDg.length ? ', 1스텝 손실' : ''} (9.12e)`);
      alive = alive.filter((u) => !u.dead);
    }
    // 9.12f: 적 비전투 유닛·저장소·항공 기지·항구가 있는 헥스는 이동 때처럼 9.14 (공격 가능 유닛이 들어갈 때만)
    if (alive.some((u) => isCombatUnit(u) && face(u).attackCapable) && enemyNonCombatAt(s, map, h, side)) {
      logp(s, `  ${h}: 후퇴 경로의 적 비전투 유닛·시설 → 특수 전투 (9.12f, 9.14)`);
      specializedCombat(s, ctx, h, side, false);
    }
  });
  logp(s, `  후퇴: ${opt.path.join(' → ')}`);
  if (zocLoss) {
    const cand = [...zocCand].filter((u) => !u.dead);
    const steps = cand.reduce((a, u) => a + stepsLeft(u), 0);
    if (cand.length > 1 && steps > zocLoss) {
      const pl = { hex: opt.dest, side, n: zocLoss, why: '후퇴 중 적 ZOC (9.12e)', unitIds: cand.map((u) => u.id), kind: 'retreat' as const };
      if (s.pendingLoss) (s.pendingLossNext ??= []).push(pl); else s.pendingLoss = pl;
      logp(s, `  적 ZOC 손실 ${zocLoss}스텝 — 후퇴하던 DG 유닛 중에서 소유자가 고름 (9.12e)`);
    } else applyStepLosses(s, cand, zocLoss, false);
  }
  { const left = units.filter((u) => !u.dead); if (left.length) ctx.rules.afterRetreat?.(s, ctx, { units: left, from: opt.path[0]!, to: opt.dest }); }
}

// ---------------- 결과 적용 ----------------

export interface SideChoice {
  /** 옵션 중 스텝 손실로 낼 수 (나머지는 후퇴). 안 주면 공격측은 옵션 전부 손실, 방어측은 전부 후퇴 (9.11 — 화면은 늘 정해서 보냄) */
  optionAsLoss?: number;
  /** 9.12e: 적 ZOC 후퇴 손실을 소유자가 고름 (손실 고르기 대기). 안 주면 옛 기록처럼 엔진이 정함 */
  askLoss?: boolean;
  /** 후퇴 도착지 (방어측) */
  retreatTo?: HexId;
  /** 방어측: 공격측이 후퇴했어도 옵션을 그대로 이행 (9.10c) */
  applyIgnorableOption?: boolean;
  /** 9.11a: AR 유닛 다음으로 손실을 입을 순서 (유닛 id). 9.11c(모두 한 스텝씩 먼저)는 그대로 지킨다 */
  lossOrder?: string[];
}

/** AR 유닛이 먼저 (9.11c), 그다음은 소유자가 정한 순서 (9.11a) */
function lossOrdered(list: Unit[], arId: string, order?: string[]): Unit[] {
  const ar = list.find((u) => u.id === arId);
  const rest = list.filter((u) => u !== ar);
  if (order?.length) rest.sort((a, b) => (order.indexOf(a.id) + 1 || 999) - (order.indexOf(b.id) + 1 || 999));
  return ar ? [ar, ...rest] : rest;
}

/** 결과 적용 한 단계 (화면): 손실(L) → 옵션 중 손실로 낼 수 → 남은 옵션만큼 후퇴 (9.10·9.11·9.12) */
export type ResultAct =
  | { kind: 'loss'; order?: string[] }
  | { kind: 'option'; asLoss: number; order?: string[] }
  | { kind: 'ignore' }
  | { kind: 'retreat'; to?: HexId; askLoss?: boolean; /** 9.12c: 스택을 나눠 후퇴 — 유닛 id → 도착 헥스 (빠진 유닛은 to나 자동 경로로) */ split?: Record<string, HexId> }
  | { kind: 'ok' };

/** 9.12c: 나눠 후퇴 — split에 같은 도착지를 받은 유닛끼리 한 묶음, split에 없는 유닛은 남은 한 묶음 (도착지 순서대로) */
function groupsBySplit(units: Unit[], split?: Record<string, HexId>): Unit[][] {
  if (!split) return [units];
  const by = new Map<string, Unit[]>();
  for (const u of units) { const k = split[u.id] ?? ''; (by.get(k) ?? by.set(k, []).get(k)!).push(u); }
  return [...by.values()];
}
const splitDest = (list: Unit[], split?: Record<string, HexId>): HexId | undefined => (split ? split[list[0]!.id] : undefined);

function sideAlive(s: GameState, p: PendingCombat, isA: boolean): Unit[] {
  return isA ? p.attackerIds.map((id) => unitById(s, id)).filter((u) => !u.dead)
    : p.defenderIds.map((id) => unitById(s, id)).filter((u) => !u.dead && u.hex === p.defenderHex);
}
function sideOrdered(s: GameState, p: PendingCombat, isA: boolean, order?: string[]): Unit[] {
  let ordered = lossOrdered(sideAlive(s, p, isA), isA ? p.arAttacker : p.arDefender, order);
  // 게임 규칙이 정한 AR 유닛은 마지막에 손실 (예: Case Blue 3.5i)
  if (!isA && p.defenderRule?.lossLast) { const ar = ordered.find((u) => u.id === p.arDefender); if (ar) ordered = [...ordered.filter((u) => u !== ar), ar]; }
  return ordered;
}
/** 방어측 옵션을 무시할 수 있는가 (9.10c: 공격측이 후퇴했거나 전멸) */
export function defenderOptionIgnorable(s: GameState, p: PendingCombat): boolean {
  if (p.defenderRule?.optionsAsLosses) return false;
  return p.attackerRetreated || !p.attackerIds.some((id) => !unitById(s, id).dead);
}
function rsOf(s: GameState, p: PendingCombat): NonNullable<PendingCombat['rs']> {
  if (p.rs && p.rs.stage === p.stage) return p.rs;
  const isA = p.stage === 'attacker';
  const r = isA ? p.result.attacker : p.result.defender;
  if (!isA) {
    // 결과를 받으면 예비 해제 (5.7d), DG (9.12a) — 손실보다 먼저
    // 5.7d: 결과를 받은 '스택'의 예비 마커를 뗌 — 편제 트럭(5.7f)처럼 전투에 끼지 않은 예비 유닛도
    if (r.loss || r.option || (r as { dg?: boolean }).dg) { const dside = otherSide(p.attackerSide); for (const u of s.units) if (!u.dead && u.side === dside && u.hex === p.defenderHex && u.mode === 'reserve') u.mode = null; }
    if ((r as { dg?: boolean }).dg) { dgHex(s, p.defenderHex, otherSide(p.attackerSide)); logp(s, '방어측 DG (9.12a)'); }
  }
  p.rs = { stage: p.stage as 'attacker' | 'defender', phase: r.loss ? 'loss' : 'option', took: {} };
  return p.rs;
}

export function resultStep(s: GameState, ctx: Ctx, a: ResultAct): void {
  const p = s.pending;
  if (!p || (p.stage !== 'attacker' && p.stage !== 'defender')) throw new RuleError('결과 적용 단계가 아님');
  const n0 = s.log.length;
  const isA = p.stage === 'attacker';
  const who = isA ? '공격측' : '방어측';
  const rs = rsOf(s, p);
  const r = isA ? p.result.attacker : p.result.defender;
  const took = new Map(Object.entries(rs.took));
  if (rs.phase === 'loss') {
    if (a.kind !== 'loss') throw new RuleError(`${who}: 먼저 손실 L${r.loss}을 적용 (9.10a)`);
    logp(s, `${who} 손실 L${r.loss}`);
    applyStepLosses(s, sideOrdered(s, p, isA, a.order), r.loss, true, took);
    rs.phase = r.option > 0 && sideAlive(s, p, isA).length ? 'option' : 'done';
  } else if (rs.phase === 'option') {
    const o = r.option;
    if (o === 0 || !sideAlive(s, p, isA).length) {
      if (a.kind !== 'ok' && a.kind !== 'option') throw new RuleError('적용할 옵션이 없음');
      rs.phase = 'done';
    } else if (a.kind === 'ignore') {
      if (isA || !defenderOptionIgnorable(s, p)) throw new RuleError('옵션을 무시할 수 없음 (9.10c)');
      logp(s, `방어측 옵션 ${o} 무시 (9.10c)`);
      rs.phase = 'done';
    } else {
      if (a.kind !== 'option') throw new RuleError(`${who}: 옵션 ${o} — 몇 스텝을 손실로 낼지 고르세요 (9.10b)`);
      const forcedRule = isA ? (p.beach ? '해안 강습 18.6a C' : '') : p.defenderRule?.optionsAsLosses ? p.defenderRule.rule : '';
      const k = forcedRule ? o : Math.max(0, Math.min(o, Math.floor(a.asLoss)));
      if (k) { logp(s, `${who} 옵션 ${k}스텝 손실${forcedRule && !isA ? ` — ${forcedRule}` : ''}`); applyStepLosses(s, sideOrdered(s, p, isA, a.order), k, true, took); }
      rs.asLoss = k;
      rs.ret = o - k;
      rs.phase = rs.ret > 0 && sideAlive(s, p, isA).length ? 'retreat' : 'done';
    }
  } else if (rs.phase === 'retreat') {
    if (a.kind !== 'retreat') throw new RuleError(`${who}: ${rs.ret}헥스 후퇴 (9.12)`);
    const ret = rs.ret ?? 0;
    const left = sideAlive(s, p, isA);
    if (isA) {
      p.attackerRetreated = true;
      const byHex = new Map<HexId, Unit[]>();
      for (const u of left) (byHex.get(u.hex!) ?? byHex.set(u.hex!, []).get(u.hex!)!).push(u);
      for (const [h, all] of byHex) {
        // 9.12c: 스택째 또는 나눠서 — 나눈 도착지별로 묶음
        const tag = unitsAt(s, h).filter((u) => u.side === all[0]!.side && u.kind === 'transport' && u.organic && !all.includes(u));
        groupsBySplit(all, a.split).forEach((list, gi) => {
          const opts = retreatOptions(s, ctx.map, list, h, ret, [p.defenderHex]);
          const want = splitDest(list, a.split) ?? (byHex.size === 1 ? a.to : undefined);
          if (want && a.split && !opts.some((x) => x.dest === want)) throw new RuleError(`${list.map((u) => u.name).join(', ')}: ${want}로는 ${ret}헥스 후퇴할 수 없음 (9.12)`);
          // 공격 스택이 한 헥스면 플레이어가 고른 도착지 (9.12c — 후퇴는 각자 자기 유닛), 아니면 자동
          const pick = (want ? opts.find((x) => x.dest === want) : undefined) ?? autoRetreat(opts, [p.defenderHex]);
          if (!pick) { logp(s, `  ${h}: 후퇴 불가 → 남은 옵션을 손실로`); applyStepLosses(s, list, ret, true, took); return; }
          doRetreat(s, ctx, list, pick, !!a.askLoss);
          if (gi === 0) for (const t of tag) t.hex = pick.dest; // 9.12d 따라붙기: 그 헥스의 같은 편 Organic 트럭 (첫 묶음과 함께)
          for (const u of list) if (p.overrun) u.moved = true; // 8.1f
        });
      }
      if (p.overrun) s.activeIds = [];
    } else {
      // 9.12d 따라붙기: 같은 헥스의 Organic 트럭
      const tag = unitsAt(s, p.defenderHex).filter((u) => u.side === left[0]!.side && u.kind === 'transport' && u.organic);
      const groups = groupsBySplit(left, a.split);
      if (groups.length > 1) logp(s, `  스택을 나눠 후퇴 (9.12c): ${groups.length}묶음`);
      groups.forEach((list, gi) => {
        const opts = retreatOptions(s, ctx.map, list, p.defenderHex, ret, p.enemyHexesAtStart);
        const want = splitDest(list, a.split) ?? a.to;
        if (want && a.split && !opts.some((x) => x.dest === want)) throw new RuleError(`${list.map((u) => u.name).join(', ')}: ${want}로는 ${ret}헥스 후퇴할 수 없음 (9.12)`);
        const pick = (want && opts.find((x) => x.dest === want)) || autoRetreat(opts, p.attackHexes);
        if (!pick) { logp(s, `  ${list.map((u) => u.name).join(', ')}: 후퇴할 곳 없음 → 손실로 대체`); applyStepLosses(s, list, ret, true, took); }
        else { doRetreat(s, ctx, list, pick, !!a.askLoss); if (gi === 0) for (const t of tag) t.hex = pick.dest; }
      });
    }
    rs.phase = 'done';
  } else throw new RuleError('이미 끝난 단계');
  rs.took = Object.fromEntries(took);
  noteEffects(s, p, n0);
  if (rs.phase === 'done') finishSide(s, ctx, p, isA);
}

function finishSide(s: GameState, ctx: Ctx, p: PendingCombat, isA: boolean): void {
  const rs = p.rs;
  p.rs = undefined;
  if (isA) {
    const r = p.result.attacker;
    // 9.10d 돌파: 옵션 전부를 손실로 냈을 때만
    if (r.exploit && p.exploitEligible && !p.attackerRetreated && (r.option === 0 || rs?.asLoss === r.option)) grantExploit(s, p, r.exploit);
    if (!p.attackerIds.some((id) => !unitById(s, id).dead)) logp(s, '공격측 전멸');
    p.stage = 'defender';
    return;
  }
  const n0 = s.log.length;
  const empty = combatUnitsAt(s, p.defenderHex, otherSide(p.attackerSide)).length === 0;
  const canAdvance = empty && !p.attackerRetreated && p.suppliedAttackers.some((id) => !unitById(s, id).dead);
  p.stage = canAdvance ? 'advance' : 'done';
  noteEffects(s, p, n0);
  if (p.beach) { finishBeach(s, ctx, p, empty); return; }
  if (p.overrun && canAdvance) advanceAfterCombat(s, ctx, p.suppliedAttackers.filter((id) => !unitById(s, id).dead)); // 9.12g D
  if (p.stage === 'done') finishCombat(s);
}

/** 한 번에 적용 (옛 기록·테스트·자동 진행): 손실 → 옵션(기본 전부 손실) → 후퇴 */
export function attackerChoice(s: GameState, ctx: Ctx, ch: SideChoice): void {
  const p = s.pending;
  if (!p || p.stage !== 'attacker') throw new RuleError('공격측 결과 단계가 아님');
  const o = p.result.attacker.option;
  for (let guard = 0; guard < 5 && s.pending === p && p.stage === 'attacker'; guard++) {
    const ph = rsOf(s, p).phase;
    if (ph === 'loss') resultStep(s, ctx, { kind: 'loss', order: ch.lossOrder });
    else if (ph === 'option') resultStep(s, ctx, o ? { kind: 'option', asLoss: ch.optionAsLoss ?? o, order: ch.lossOrder } : { kind: 'ok' });
    else if (ph === 'retreat') resultStep(s, ctx, { kind: 'retreat', to: ch.retreatTo, askLoss: ch.askLoss });
  }
}

/** 결과 적용 중 남은 기록을 전투 창에 보여 줄 수 있게 모은다 */
function noteEffects(s: GameState, p: PendingCombat, from: number): void {
  p.effects = [...(p.effects ?? []), ...s.log.slice(from).map((l) => l.trim())];
}

function grantExploit(s: GameState, p: PendingCombat, e: number): void {
  for (const id of p.attackerIds) {
    const u = unitById(s, id);
    if (u.dead || u.mode === 'dg') continue; // 9.13b A
    if (!face(u).attackCapable) continue; // 9.13: 실제로 공격에 참여한 공격 가능 유닛만
    if (effectiveAR(u) >= e) { u.mode = 'exploit'; u.exploitAr = e; logp(s, `  ${u.name}: 돌파 마커 (e${e})`); }
  }
}

/** 한 번에 적용 (옛 기록·테스트·자동 진행): DG → 손실 → 옵션(기본: 무시 가능하면 무시, 아니면 전부 후퇴) → 후퇴 */
export function defenderChoice(s: GameState, ctx: Ctx, ch: SideChoice): void {
  const p = s.pending;
  if (!p || p.stage !== 'defender') throw new RuleError('방어측 결과 단계가 아님');
  for (let guard = 0; guard < 5 && s.pending === p && p.stage === 'defender'; guard++) {
    const ph = rsOf(s, p).phase;
    const o = p.result.defender.option;
    if (ph === 'loss') resultStep(s, ctx, { kind: 'loss', order: ch.lossOrder });
    else if (ph === 'option') {
      if (!o || !sideAlive(s, p, false).length) resultStep(s, ctx, { kind: 'ok' });
      else if (defenderOptionIgnorable(s, p) && !ch.applyIgnorableOption) resultStep(s, ctx, { kind: 'ignore' });
      else resultStep(s, ctx, { kind: 'option', asLoss: ch.optionAsLoss ?? 0, order: ch.lossOrder });
    } else if (ph === 'retreat') resultStep(s, ctx, { kind: 'retreat', to: ch.retreatTo, askLoss: ch.askLoss });
  }
}

/** 전투 후 전진 (9.12g). 오버런은 필수 */
export function advanceAfterCombat(s: GameState, ctx: Ctx, unitIds: string[]): void {
  const p = s.pending;
  if (!p || p.stage !== 'advance') throw new RuleError('전진 단계가 아님');
  const n0 = s.log.length;
  for (const id of unitIds) {
    if (!p.suppliedAttackers.includes(id)) throw new RuleError('전투 보급을 낸 공격 유닛만 전진 (9.12g A)');
    const u = unitById(s, id);
    if (u.dead) continue;
    if (face(u).ma <= 0 && u.faces.move.ma <= 0) continue;
    u.hex = p.defenderHex;
  }
  // 오버런 전진 (4.5a A): 들어간 헥스가 무효화되지 않은 적 ZOC면 트럭 유닛은 다시 멈춤(오버런만), 아니면 남은 MP로 계속
  if (p.overrun) {
    const zoc = enemyZoc(s, ctx.map, p.attackerSide);
    const neg = negatedHexes(s, p.attackerSide, new Set(unitIds));
    for (const id of unitIds) { const u = unitById(s, id); if (!u.dead) u.zocHalt = face(u).mobility === 'truck' && zoc.has(p.defenderHex) && !neg.has(p.defenderHex) ? true : undefined; }
  }
  if (unitIds.length) {
    logp(s, `전진: ${unitIds.map((id) => unitById(s, id).name).join(', ')} → ${p.defenderHex}${p.overrun ? ' (오버런 필수 전진, 8.0·9.12g D)' : ''}`);
    specializedCombat(s, ctx, p.defenderHex, p.attackerSide, true);
  } else logp(s, '전진 안 함');
  noteEffects(s, p, n0);
  p.stage = 'done';
  finishCombat(s);
}

/** 해안 강습 마무리 (18.6a E): 방어측을 몰아냈으면 남은 공격 유닛이 그 헥스로 상륙, 아니면 공격 유닛과 상륙정 모두 제거 */
function finishBeach(s: GameState, ctx: Ctx, p: PendingCombat, cleared: boolean): void {
  const n0 = s.log.length;
  const lc = s.ships.find((x) => x.id === p.beach!.lcId);
  const left = p.attackerIds.map((id) => unitById(s, id)).filter((u) => !u.dead);
  if (cleared && left.length) {
    for (const u of left) { u.hex = p.defenderHex; u.onShip = undefined; u.moved = true; }
    logp(s, `해안 강습 성공: ${left.map((u) => u.name).join(', ')} → ${p.defenderHex} 상륙 (18.6)`);
    specializedCombat(s, ctx, p.defenderHex, p.attackerSide, true);
    if (lc) { lc.cargoUnits = []; }
  } else {
    for (const u of left) { u.dead = true; u.hex = null; u.onShip = undefined; logp(s, `  ✖ ${u.name}`); }
    if (lc && !lc.dead) { lc.dead = true; lc.hex = null; lc.cargoUnits = []; for (const d of s.dumps) if (d.onUnitId === lc.id) d.tokens = 0; logp(s, `  ✖ ${lc.name}`); }
    logp(s, `해안 강습 실패: 방어측을 몰아내지 못해 공격 유닛과 상륙정 제거 (18.6a E)`);
    notify(s, `해안 강습 실패 — ${p.defenderHex}`, ['방어측을 몰아내지 못해 공격 유닛과 상륙정이 모두 제거됩니다 (18.6a E)'], 'warn');
  }
  noteEffects(s, p, n0);
  p.stage = 'done';
  finishCombat(s);
}

/**
 * 해안 강습 (18.6): 적 전투 유닛이 있는 해안 헥스로, 상륙정에 실린 유닛이 전투 페이즈에 공격.
 * A) 전투 모드, 한 상륙정(같은 헥스), 3 RE 이하  B) 전투 보급은 같은·인접 헥스 상륙정의 SP에서만
 * C) 공격측 옵션은 모두 손실  E) 몰아내지 못하면 전멸  F) 명목 헥스변 ×1/2 (방어측 선택)
 * 18.6b: 방어측이 ALT로 해결하기를 고르면 방어 유닛 제거 후 ALT 굴림, 상륙 후 이동 없음, 보급 지출 없음.
 */
export function beachAssault(s: GameState, ctx: Ctx, lcId: string, hex: HexId, o: { defenderAlt?: boolean; arAttacker?: string; askDefender?: boolean } = {}): void {
  if (s.pending) throw new RuleError('처리 중인 전투가 있음');
  if (currentStep(s.pos).id !== 'cb.combat') throw new RuleError('해안 강습은 아군 전투 페이즈의 전투 단계에만 (18.6a)');
  const lc = s.ships.find((x) => x.id === lcId);
  if (!lc || lc.kind !== 'landingCraft' || lc.dead || !lc.hex) throw new RuleError('상륙정 없음');
  if (lc.portDeployed) throw new RuleError('LST 항구는 강습 불가');
  if (lc.hex !== hex && !ctx.map.neighbors(lc.hex).includes(hex)) throw new RuleError('상륙정이 목표 해안 헥스에 있거나 인접해야 함');
  const h = ctx.map.hex(hex);
  if (!h || !ctx.map.isLand(hex) || !h.coastal) throw new RuleError('해안 육지 헥스만');
  const side = lc.side;
  const defenders = combatUnitsAt(s, hex, otherSide(side));
  const cleared = !defenders.length && !!s.barrageClearedHexes?.includes(hex);
  if (!defenders.length && !cleared) throw new RuleError('적 전투 유닛이 없으면 이동 페이즈의 ALT 상륙 (18.5)');
  // 18.6a G: 해안 강습은 이미 상륙한 유닛과 함께 할 수 없다 — 강습은 상륙정에 실린 유닛만 쓰고, 한 헥스는 한 단계에 한 번만 공격받으므로(9.1c) 따로 막을 것이 없다
  if (s.attackedHexes.includes(hex)) throw new RuleError('이 헥스는 이번 단계에 이미 공격받음 (9.1c)');
  const cargo = (lc.cargoUnits ?? []).map((id) => unitById(s, id)).filter((u) => !u.dead);
  if (!cargo.length) throw new RuleError('상륙정에 실린 유닛 없음');
  if (cleared) {
    // 18.6a H: 포격으로 방어 유닛이 모두 없어졌으면 ALT로 해결 (상륙 후 이동 없음)
    s.attackedHexes.push(hex);
    logp(s, `해안 강습 ${hex}: 포격으로 방어 유닛이 모두 없어져 ALT로 해결 (18.6a H)`);
    amphibiousLanding(s, ctx, lc.id, hex, { anyStep: true });
    for (const u of cargo) if (!u.dead) { u.mpSpent = Infinity; u.moved = true; u.attacked = true; }
    notify(s, `해안 강습을 ALT로 해결 — ${hex}`, ['포격으로 방어 유닛이 모두 없어짐 (18.6a H): ALT 굴림으로 상륙정·화물 손실만 판정, 상륙 후 이동 없음'], 'roll');
    return;
  }
  const re = cargo.reduce((a, u) => a + cargoRE(u), 0);
  if (re > 3) throw new RuleError(`해안 강습은 3 RE 이하 (18.6a A) — 지금 ${re} RE`);
  for (const u of cargo) {
    if (!isCombatUnit(u) || !face(u).attackCapable) throw new RuleError(`${u.name}: 공격 가능 전투 유닛만`);
    if (u.orientation !== 'combat' || (u.mode !== null && u.mode !== 'exploit')) throw new RuleError(`${u.name}: 전투 모드여야 함 (18.6a A)`);
  }
  const hexes = [hex];
  if (o.defenderAlt) {
    // 18.6b: 방어 유닛은 ALT 결과와 상관없이 제거, 상륙한 유닛은 그 헥스로 (상륙 후 이동 없음)
    for (const d of defenders) { d.dead = true; d.hex = null; logp(s, `  ✖ ${d.name} (해안 강습을 ALT로 해결, 18.6b)`); }
    s.attackedHexes.push(hex);
    // ALT 굴림은 이동 단계 함수를 그대로 쓰되, 상륙 후 이동은 없앤다
    amphibiousLanding(s, ctx, lc.id, hex, { anyStep: true });
    for (const u of cargo) if (!u.dead) { u.mpSpent = Infinity; u.moved = true; u.attacked = true; }
    notify(s, `해안 강습을 ALT로 해결 — ${hexes[0]}`, ['방어측 선택 (18.6b): 방어 유닛 제거, ALT 굴림으로 상륙정·화물 손실만 판정, 상륙 후 이동 없음'], 'roll');
    return;
  }
  // 공격 유닛을 상륙정 헥스(바다)에 둔 채로 전투 (결과 뒤 상륙 또는 전멸)
  for (const u of cargo) { u.hex = lc.hex; }
  if (lc.cargoTokens) { s.dumps.push({ id: `D${s.nextId++}`, side, hex: null, tokens: lc.cargoTokens, onUnitId: lc.id }); lc.cargoTokens = 0; }
  // 18.6a B: 전투 보급은 상륙정의 SP에서만 — 다른 저장소는 잠시 막는다
  const hiddenDumps = s.dumps.filter((d) => d.side === side && d.tokens > 0 && !(d.onUnitId && s.ships.some((x) => x.id === d.onUnitId && x.kind === 'landingCraft' && x.hex && hexDistance(x.hex, lc.hex!) <= 1)));
  const saved = hiddenDumps.map((d) => [d, d.tokens, d.unlimited] as const);
  for (const d of hiddenDumps) { d.tokens = 0; d.unlimited = false; }
  try {
    declareAttack(s, ctx, cargo.map((u) => u.id), hex, { arAttacker: o.arAttacker, askDefender: o.askDefender, beach: lc.id });
  } finally {
    for (const [d, t, u] of saved) { d.tokens = t; d.unlimited = u; }
  }
}

function finishCombat(s: GameState): void {
  // 화면의 전투 창이 끝난 결과를 보여 줄 수 있게 남김 (다음 전투 선언 때 지움)
  if (s.pending?.calc) s.lastCombat = JSON.parse(JSON.stringify({ ...s.pending, stage: 'done' })) as PendingCombat;
  s.pending = null;
  pruneDumps(s);
}

// ---------------- 오버런 (8.0) ----------------

export function overrun(s: GameState, ctx: Ctx, unitIds: string[], target: HexId, phase: 'movement' | 'reaction' | 'exploitation', askDefender = false, supplyPlan?: SupplyPlan, arAttacker?: string): void {
  const units = unitIds.map((id) => unitById(s, id));
  if (!units.length) throw new RuleError('유닛을 고르세요');
  const hex = units[0]!.hex!;
  for (const u of units) {
    if (u.hex !== hex) throw new RuleError('같은 헥스의 스택만');
    if (u.phaseStartHex !== units[0]!.phaseStartHex) throw new RuleError('페이즈 시작 때 함께 쌓여 있던 유닛만 오버런 (8.1)');
    if (!(u.mode === null || u.mode === 'exploit')) throw new RuleError(`${u.name}: Combat·Move·돌파 모드만 오버런 (8.1, 5.10b C)`);
    if (!isCombatUnit(u) || !face(u).attackCapable) throw new RuleError(`${u.name}: 공격 가능 유닛만 오버런 (8.1, 4.4) — HQ·포병·방어 전용 수치 유닛은 빼고 고르세요`);
    if (u.moved) throw new RuleError(`${u.name}: 이미 이동을 마침`);
    if (effectiveMA(u, phase) - u.mpSpent < 3) throw new RuleError(`${u.name}: 남은 MP 3 미만 (8.1a)`);
  }
  // 4.8a: 오버런 시 출발 헥스 10 RE 초과 금지
  const re = combatUnitsAt(s, hex, units[0]!.side).reduce((a, u) => a + currentRE(u), 0);
  if (re > 10) throw new RuleError('오버런 출발 헥스 10 RE 초과 (4.8a)');
  for (const u of units) { const n = ensureFuel(s, ctx, u); if (n) logp(s, n); } // 12.5b
  for (const u of units) u.mpSpent += 3; // 8.1a
  s.activeIds = units.map((u) => u.id);
  declareAttack(s, ctx, unitIds, target, { overrun: true, askDefender, supplyPlan, arAttacker }); // 9.6: 공격측이 AR 유닛을 먼저 밝힘
}

// ---------------- 정찰 (선택 규칙 21.1) ----------------

/** 21.1: 정찰 유닛 = 연대 이하에 정찰·오토바이·장갑차·기병·코만도 기호. 카운터 자료에 기호가 없어 이름으로 봄 (가정) — 다단계·사단·여단·포병 등은 아님 */
export function isReconUnit(u: Unit): boolean {
  if (!isCombatUnit(u) || u.steps > 1 || u.type === 'art' || u.type === 'hq') return false;
  if (/\b(Div|ID|XX|Bde|Arty|Mortar|Inf|Tk|AG)\b/.test(u.name)) return false;
  return /\b(Rec|Recon|Rcn|Aufk|Aufkl|Cav|Cdo|Commando|SAS|RM|Ranger|Arm Cars?|MC|Mcy|Kradsch\w*)\b/i.test(u.name);
}

/** 21.1 Recon: 움직이는 페이즈에 정찰 유닛이 인쇄 MA의 1/4과 1T를 써서 인접 헥스를 정찰 — 상대는 그 헥스의 총 스텝 수와 대전차(9.4e) 중·경 여부를 밝힘 */
export function recon(s: GameState, ctx: Ctx, unitId: string, hex: HexId, phase: 'movement' | 'reaction' | 'exploitation'): void {
  if (!coreOn(s, '21.1')) throw new RuleError('정찰은 선택 규칙 21.1을 켠 판에서만');
  const u = unitById(s, unitId);
  if (!u.hex || !isReconUnit(u)) throw new RuleError(`${u.name}: 정찰 유닛이 아님 — 연대 이하의 정찰·오토바이·장갑차·기병·코만도 (21.1)`);
  if (hexDistance(u.hex, hex) !== 1) throw new RuleError('인접 헥스만 정찰 (21.1)');
  const foes = s.units.filter((x) => x.hex === hex && !x.dead && x.side !== u.side);
  if (!foes.length) throw new RuleError(`${hex}: 적 유닛이 없음`);
  const cost = face(u).ma / 4;
  if (effectiveMA(u, phase) - u.mpSpent < cost) throw new RuleError(`${u.name}: 남은 MP가 인쇄 MA의 1/4(${cost}) 미만 (21.1)`);
  if (!payTokens(accessibleDumps(s, ctx, u.side, u.hex, u), 1)) throw new RuleError(`${u.name}: 정찰에 쓸 보급 1T가 닿지 않음 (21.1)`);
  u.mpSpent += cost;
  if (!s.activeIds.includes(u.id)) s.activeIds = [u.id];
  const steps = foes.reduce((a, x) => a + stepsLeft(x), 0);
  const at = foes.some((x) => x.at === 'heavy') ? '중(Heavy) 대전차 있음' : foes.some((x) => x.at === 'light') ? '경(Light) 대전차 있음' : '대전차 없음';
  logp(s, `정찰: ${u.name} → ${hex} (MP ${cost}·보급 1T, 21.1) — 총 ${steps}스텝 · ${at}`);
  notify(s, `🔍 ${hex} 정찰 (21.1)`, [`총 스텝 ${steps}`, at, `${u.name}: MP ${cost}·보급 1T 씀`]);
}

// ---------------- 특수 전투 (9.14) ----------------

/** 9.14c 이탈할 수 있는 헥스 (아군 전투 유닛이 있는 헥스, max 이내) — 가까운 순 */
export function displaceTargets(s: GameState, from: HexId, side: Side, max: number): HexId[] {
  const out = new Set<HexId>();
  for (const u of s.units) {
    if (u.side !== side || !onMap(u) || !isCombatUnit(u)) continue;
    const d = hexDistance(from, u.hex!);
    if (d > 0 && d <= max) out.add(u.hex!);
  }
  return [...out].sort((a, b) => hexDistance(from, a) - hexDistance(from, b) || a.localeCompare(b));
}

function pushDisplace(s: GameState, pd: NonNullable<GameState['pendingDisplace']>): void {
  if (s.pendingDisplace) (s.pendingDisplaceNext ??= []).push(pd); else s.pendingDisplace = pd;
}

/** 이탈 위치를 고름 (9.14c 수송 포인트, 9.14d 확장기지, 9.14f 항공기) */
export function chooseDisplace(s: GameState, hex: string): void {
  const pd = s.pendingDisplace;
  if (!pd) throw new RuleError('이탈시킬 것이 없음');
  const kind = pd.kind ?? 'transport';
  if (!pd.targets.includes(hex)) throw new RuleError(kind === 'aircraft' ? '항속 2배 안의 아군 기지 중에서 (9.14f)' : kind === 'extender' ? '특별 보급 범위 안의 일반 보급 헥스 중에서 (9.14d)' : '아군 전투 유닛이 있는 헥스 중에서 (9.14c)');
  const names: string[] = [];
  if (kind === 'aircraft') {
    for (const id of pd.aircraftIds ?? []) { const a = s.aircraft.find((x) => x.id === id); if (a && !a.dead) { a.base = hex; a.active = false; names.push(a.name); } }
    logp(s, `  항공 기지 노획 (9.14f) ${names.join(', ')} → ${hex.startsWith('off:') ? hex.slice(4) : hex} 비활성 — 소유자가 고름`);
  } else {
    for (const id of pd.unitIds) { const t = s.units.find((u) => u.id === id); if (t && !t.dead && t.hex === pd.from) { t.hex = hex; names.push(t.name); } }
    logp(s, kind === 'extender' ? `${names.join(', ')}: 확장기지 붕괴 → ${hex}로 옮겨 수송 포인트로 — 소유자가 고름 (9.14d)` : `수송 포인트 노획 (9.14c) ${names.join(', ')}: ${hex}로 이탈 — 소유자가 고름`);
  }
  s.pendingDisplace = s.pendingDisplaceNext?.shift() ?? null;
  if (s.pendingDisplaceNext && !s.pendingDisplaceNext.length) delete s.pendingDisplaceNext;
}

/** 옛 기록 리플레이·자동 진행: 가장 가까운 곳으로 (예전과 같음) */
export function autoDisplace(s: GameState): void {
  for (let i = 0; i < 50 && s.pendingDisplace; i++) chooseDisplace(s, s.pendingDisplace.targets[0]!);
}

function displaceHex(s: GameState, map: MapData, from: HexId, side: Side, max: number): HexId | null {
  // 가장 가까운 아군 전투 유닛 헥스 (max 이내), 없으면 null
  let best: HexId | null = null, bd = Infinity;
  for (const u of s.units) {
    if (u.side !== side || !onMap(u) || !isCombatUnit(u)) continue;
    const d = hexDistance(from, u.hex!);
    if (d > 0 && d <= max && d < bd) { bd = d; best = u.hex!; }
  }
  return best;
}

/**
 * 9.14c 수송 포인트 노획. 게임 규칙 훅(ctx.rules.transportCapture)이 있으면:
 *  - 노획할 수 없는 종류(Sicily II 1.6b: 정규 트럭만 노획, 노새·마차·편제 트럭은 '노획분'이 파괴)
 *  - 반올림 단위(1.6c: 1포인트, 2T 트럭이 있으면 0.5포인트). 적재 SP는 1T 단위로 노획
 * 어느 수송 유닛이 노획분을 채울지는 잃는 쪽이 고른다 → 자동으로 '노획 불가(파괴)'부터, 그다음 정규 트럭.
 */
/** 13.2i: 노획한 수송 포인트 — 이동 페이즈에 노획했으면 바로 움직일 수 있음(새 MP), 다른 페이즈면 다음 자기 이동 페이즈까지 못 움직임. 예비 등 표시는 뗌 (13.2g F) */
function freshCaptured(s: GameState, t: Unit): void {
  t.mode = null; t.released = false; t.transportUsed = undefined; t.zocHalt = undefined; t.fuel = 'none';
  t.mpSpent = 0;
  t.moved = currentStep(s.pos).groundMove !== 'movement';
}

function captureTransports(s: GameState, ctx: Ctx, group: Unit[], hex: HexId, side: Side, wagon: boolean): void {
  const en = otherSide(side);
  const rule = ctx.rules.transportCapture;
  const r = d6(s.rng);
  const pct = (wagon ? CAPTURE.wagons : CAPTURE.trucks)[r - 1]!;
  const pts = (u: Unit) => u.points ?? 1;
  const total = group.reduce((a, u) => a + pts(u), 0);
  const unit = rule?.roundUnit?.(group) ?? 1;
  let need = Math.round((total * pct) / 100 / unit) * unit;
  const lines: string[] = [`${wagon ? '마차·노새' : '트럭'} ${total}포인트, 주사위 ${r} → ${pct}% = ${need}포인트 (${unit === 1 ? '1포인트' : unit + '포인트'} 단위 반올림${rule ? ', 1.6c' : ''})`];
  // 적재 SP: 노획 %만큼 1T 단위로 노획 (1.6b, 1.6c)
  for (const t of group) {
    for (const d of s.dumps.filter((x) => x.onUnitId === t.id && x.tokens > 0)) {
      const cap = Math.round((d.tokens * pct) / 100);
      if (cap) { d.tokens -= cap; s.dumps.push({ id: `D${s.nextId++}`, side, hex, tokens: cap }); lines.push(`${t.name} 적재 보급 ${cap}T 노획`); }
    }
  }
  const canCap = (u: Unit) => (rule ? rule.capturable(u) : true);
  const order = [...group].sort((a, b) => Number(canCap(a)) - Number(canCap(b)) || pts(b) - pts(a));
  for (const t of order) {
    if (need <= 1e-9) break;
    const p = pts(t);
    if (!canCap(t)) {
      // 노획할 수 없는 수송 포인트는 '노획분'만큼만 파괴 (1.6b). 노획분이 카운터보다 작으면 나머지는 아래에서 이탈 (QA s8 L9: 전에는 통째로 파괴)
      if (p > need + 1e-9) {
        t.points = p - need;
        lines.push(`${t.name}: 노획할 수 없는 종류 → ${need}포인트 파괴, ${t.points}포인트 남음${rule ? ' (1.6b)' : ''}`);
        need = 0;
        continue;
      }
      need -= p; t.dead = true; t.hex = null;
      for (const d of s.dumps.filter((x) => x.onUnitId === t.id)) d.tokens = 0;
      lines.push(`${t.name}: 노획할 수 없는 종류 → 파괴 (${p}포인트${rule ? ', 1.6b' : ''})`);
      continue;
    }
    if (p <= need + 1e-9) {
      need -= p; t.side = side; t.organic = false; t.formation = undefined; freshCaptured(s, t);
      for (const d of s.dumps.filter((x) => x.onUnitId === t.id)) d.side = side;
      lines.push(`${t.name}: 노획 (${p}포인트)`);
    } else {
      // 일부만 노획: 포인트를 나눈다
      const copy: Unit = structuredClone(t);
      copy.id = `${t.id}_cap${s.nextId++}`; copy.side = side; copy.points = need; copy.organic = false; copy.formation = undefined; freshCaptured(s, copy);
      t.points = p - need;
      s.units.push(copy);
      lines.push(`${t.name}: ${need}포인트 노획, ${t.points}포인트 남음`);
      need = 0;
    }
  }
  // 남은 것은 이탈 (트럭 10헥스, 마차 5헥스) — 어디로 갈지는 소유자가 고름 (갈 곳이 둘 이상이면 고르기 대기)
  const left = group.filter((t) => !t.dead && t.side === en && t.hex === hex);
  const tg = displaceTargets(s, hex, en, wagon ? 5 : 10);
  void displaceHex;
  if (left.length && tg.length > 1) {
    pushDisplace(s, { kind: 'transport', from: hex, side: en, unitIds: left.map((t) => t.id), targets: tg, why: `${wagon ? '마차·노새' : '트럭'} ${wagon ? 5 : 10}헥스 안` });
    lines.push(`${left.map((t) => t.name).join(', ')}: 이탈 — ${en === 'axis' ? '추축' : '연합'}이 갈 곳을 고름 (${tg.length}곳)`);
  } else for (const t of left) {
    const to = tg[0];
    if (to) { t.hex = to; lines.push(`${t.name}: ${to}로 이탈`); }
    else { t.dead = true; t.hex = null; for (const d of s.dumps.filter((x) => x.onUnitId === t.id)) d.tokens = 0; lines.push(`${t.name}: 이탈할 곳 없음 → 제거`); }
  }
  for (const l of lines) logp(s, `수송 포인트 노획 (9.14c) ${l}`);
  notify(s, `수송 포인트 노획 (9.14c) — ${hex}`, lines, 'roll', [{ hex, place: `${hex}의 ${wagon ? '마차·노새' : '트럭'} ${total}포인트`, dice: [r], mod: `${pct}% 노획`, result: lines[0]!.split('= ')[1]!.split(' (')[0]!, detail: lines.slice(1).join(' · ') || undefined, severity: pct >= 75 ? 3 : pct >= 50 ? 2 : pct > 0 ? 1 : 0 }], true);
}

/** 공격 가능 유닛이 적 비전투 유닛 헥스에 들어갔을 때 (9.14b–h) */
export function specializedCombat(s: GameState, ctx: Ctx, hex: HexId, side: Side, viaAdvance: boolean): void {
  const { map } = ctx;
  const en = otherSide(side);
  // 9.14b 보급 저장소: 그 헥스 땅 위의 SP를 합쳐 노획표를 한 번 굴림 (규칙서 예: 땅의 9 SP에 한 번)
  const ground = s.dumps.filter((d) => d.side === en && d.tokens > 0 && !d.unlimited && dumpHex(s, d) === hex && !d.onUnitId);
  const total = ground.reduce((a, d) => a + d.tokens, 0);
  if (total > 0) {
    const pct = CAPTURE.dump[d6(s.rng) - 1]!;
    const cap = Math.round((total * pct) / 100);
    logp(s, `보급 저장소 노획 ${pct}% → ${cap}T 노획, 나머지 파괴 (9.14b, 합계 ${total}T)`);
    for (const d of ground) d.tokens = 0;
    if (cap) s.dumps.push({ id: `D${s.nextId++}`, side, hex, tokens: cap });
  }
  // 9.14d 확장기지: 노획표를 굴리지 않고 붕괴 — 특별 보급 범위 안의 일반 보급 헥스로 옮겨 수송 포인트로 (손실·노획 없음).
  // 옮길 곳이 없을 때만 그 자리에서 뒤집고 9.14c 노획 판정
  const exWait = new Set<string>();
  for (const ex of unitsAt(s, hex).filter((u) => u.side === en && u.kind === 'extender')) {
    const dests = extenderCollapseHexes(s, ctx, ex);
    ex.kind = 'transport';
    // 옮길 곳이 둘 이상이면 소유자가 고름 (9.14d '아무 헥스로나') — 그동안 노획 판정에서 뺌
    if (dests.length > 1) { exWait.add(ex.id); pushDisplace(s, { kind: 'extender', from: hex, side: en, unitIds: [ex.id], targets: dests, why: '특별 보급 범위 안의 일반 보급 헥스' }); logp(s, `${ex.name}: 확장기지 붕괴 — 옮길 곳은 소유자가 고름 (9.14d, ${dests.length}곳)`); }
    else if (dests[0]) { ex.hex = dests[0]; logp(s, `${ex.name}: 확장기지 붕괴 → ${dests[0]}로 옮겨 수송 포인트로 (9.14d)`); }
    else logp(s, `${ex.name}: 확장기지 붕괴 — 옮길 일반 보급 헥스가 없어 그 자리에서 뒤집고 노획 판정 (9.14d)`);
  }
  // 9.14c 수송 유닛 (옮겨 가지 못한 확장기지 포함, 옮길 곳을 고르는 중인 확장기지는 뺌)
  const trans = unitsAt(s, hex).filter((u) => u.side === en && u.kind === 'transport' && !exWait.has(u.id));
  // 9.14c: 트럭과 마차·노새를 따로 굴려 수송 포인트의 %를 노획, 나머지는 이탈
  for (const wagon of [false, true]) {
    const group = trans.filter((t) => (t.faces.move.ma <= 10) === wagon && !t.dead && t.hex === hex);
    if (group.length) captureTransports(s, ctx, group, hex, side, wagon);
  }
  // 18.4f B: LST 항구는 적 공격 가능 유닛이 들어오면 파괴 (노획 불가)
  for (const x of s.ships) if (x.portDeployed && !x.dead && x.hex === hex && x.side === en) { x.dead = true; x.hex = null; logp(s, `${x.name} LST 항구 파괴 (18.4f B)`); }
  // 9.14e 진지
  const hog = hedgehogAt(s, hex);
  if (hog && hog.side === en) {
    hog.side = side;
    // 21.11c Hog Reduction (선택 규칙): 노획한 진지 카운터는 한 레벨 낮아짐 (레벨 1이면 없어짐). 지도에 인쇄된 진지는 해당 없음
    if (coreOn(s, '21.11')) { hog.level -= 1; if (hog.level <= 0) s.hedgehogs = s.hedgehogs.filter((h) => h !== hog); logp(s, `진지 노획 (9.14e) — 한 레벨 낮아짐 → ${hog.level > 0 ? `레벨 ${hog.level}` : '없어짐'} (21.11c)`); }
    else logp(s, `진지 노획 (9.14e)`);
  }
  // 9.14f 항공 기지
  const ab = airbaseAt(s, hex);
  if (ab && ab.side === en) {
    ab.side = side;
    logp(s, `항공 기지 노획 (9.14f)`);
    for (const a of s.aircraft) {
      if (a.dead || a.base !== hex || a.side !== en) continue;
      const roll = roll2d6(s.rng).total + (a.active ? 2 : 0) + (viaAdvance ? 2 : 0);
      if (roll <= AIRBASE_CAPTURE_LOSS_MAX) { a.stepsLost = (a.stepsLost + 1) as 0 | 1 | 2; }
      if (a.stepsLost >= 2) { a.dead = true; a.base = null; logp(s, `  ${a.name} 격파`); continue; }
      // 항속 2배 안의 아군 기지 (지도·오프맵·항모) 중 소유자가 고른 곳으로, 비활성 (9.14f) — 하나뿐이면 바로
      const opts = captureDisplaceOptions(s, ctx, a, hex);
      a.active = false;
      if (opts.length > 1) { pushDisplace(s, { kind: 'aircraft', from: hex, side: en, unitIds: [], aircraftIds: [a.id], targets: opts, why: `${a.name} — 항속 2배(${a.range * 2}) 안의 아군 기지` }); logp(s, `  ${a.name}: 옮길 기지는 소유자가 고름 (${opts.length}곳)`); }
      else if (opts[0]) { a.base = opts[0]; logp(s, `  ${a.name} → ${opts[0].startsWith('off:') ? opts[0].slice(4) : opts[0]} 비활성`); }
      else { a.dead = true; a.base = null; logp(s, `  ${a.name}: 옮길 기지 없음 → 격파`); }
    }
  }
  // 9.14g 함선
  for (const sh of s.ships) if (sh.hex === hex && sh.side === en && !sh.dead) { sh.dead = true; sh.hex = null; logp(s, `${sh.name} 격파 (9.14g)`); }
  // 9.14h 항구
  if (map.hex(hex)?.features.port || map.hex(hex)?.features.ports) {
    const ps = s.ports[hex] ?? (s.ports[hex] = { owner: null, hits: 0, usedT: 0 });
    if (ps.owner !== side) { ps.owner = side; logp(s, `${hex} 항구 장악 (9.14h)`); }
  }
  // 13.3h 철도 통제
  s.control[hex] = side;
  pruneDumps(s);
}

/** 유닛 하나의 스텝 손실(외부용) */
export { loseStep };

// ---------------- 목표 헥스 먼저 고르는 전투 화면용 (9.1) ----------------

/** 이 유닛이 이 헥스를 (전투 단계에) 공격할 수 없는 이유. 공격할 수 있으면 null */
export function attackerIssue(s: GameState, ctx: Ctx, u: Unit, hex: HexId): string | null {
  const step = currentStep(s.pos);
  if (!onMap(u) || !isCombatUnit(u)) return '전투 유닛이 아님';
  if (hexDistance(u.hex!, hex) !== 1) return '인접하지 않음';
  if (u.kind === 'hq' || u.kind === 'artillery') return '사령부·포병은 공격 불가 (9.1e)';
  if (!face(u).attackCapable) return '괄호 전투력 — 방어만 (9.1e)';
  if (u.mode === 'strat') return '전략 이동 모드 (9.1e)';
  if (u.mode === 'reserve') return '해제되지 않은 예비 (9.1e)';
  if (u.attacked) return '이번 단계에 이미 공격함 (9.1c)';
  if (step.id === 'ex.combat' && !(u.released || u.mode === 'exploit')) return '돌파 페이즈: 해제된 예비·돌파 모드만 (11.0a)';
  if (!canEnterForCombat(ctx.map, u.hex!, hex, face(u).mobility, false, { weather: s.weather, side: u.side })) return '이동으로 들어갈 수 없는 헥스 (9.1f)';
  if (u.internal === 'exhausted' && !accessibleDumps(s, ctx, u.side, u.hex!, u).length) return '보급 없음·내부 비축 소진 (12.10c)';
  return null;
}

export interface AttackTarget {
  hex: HexId;
  /** 공격할 수 있는 아군 */
  eligible: Unit[];
  /** 인접했지만 공격할 수 없는 아군과 이유 */
  blocked: Array<{ unit: Unit; why: string }>;
}

/** 지금 공격할 수 있는 적 헥스 (9.1c: 이미 공격받은 헥스 제외) */
export function attackTargets(s: GameState, ctx: Ctx, side: Side): Map<HexId, AttackTarget> {
  const out = new Map<HexId, AttackTarget>();
  const step = currentStep(s.pos);
  if (step.id !== 'cb.combat' && step.id !== 'ex.combat') return out;
  const enemyHexes = new Set(s.units.filter((u) => u.side !== side && onMap(u) && isCombatUnit(u)).map((u) => u.hex!));
  const mine = s.units.filter((u) => u.side === side && onMap(u) && isCombatUnit(u));
  for (const hex of enemyHexes) {
    if (s.attackedHexes.includes(hex) || !ctx.map.hex(hex)) continue;
    const t: AttackTarget = { hex, eligible: [], blocked: [] };
    for (const u of mine) {
      if (hexDistance(u.hex!, hex) !== 1) continue;
      const why = attackerIssue(s, ctx, u, hex);
      if (why) t.blocked.push({ unit: u, why }); else t.eligible.push(u);
    }
    if (t.eligible.length) out.set(hex, t);
  }
  return out;
}

/** 공격 보급 미리보기 (12.4: 공격 스텝당 1T) */
export function attackSupplyNeed(s: GameState, ctx: Ctx, attackers: Unit[]): { tokens: number; internal: string[] } {
  // 실제 지불(payAttackSupply)과 같은 기본 순서로 — 같은 저장소를 나눠 쓰면 뒤 유닛이 모자랄 수 있음
  const r = defaultAttackPlan(s, ctx, attackers);
  const costOf = attackCostFn(s, attackers);
  return { tokens: attackers.reduce((a, u) => a + costOf(u), 0), internal: r.internal };
}

/** 승산 열·AR 차이·진지로 본 결과 확률 (9.8 기습 → 9.9 판정을 모두 펼쳐서) */
export function combatForecast(cat: TerrainCat, col: number, drm: number, hedgehog: number, overrun = false): {
  atkSurprise: number; defSurprise: number; defHit: number; atkHit: number; exploit: number;
} {
  const p2 = (n: number) => (6 - Math.abs(n - 7)) / 36; // 2d6 = n 의 확률
  const th = overrun ? SURPRISE.overrun : SURPRISE.regular;
  const maxCol = COMBAT_COLUMNS[cat].length - 1;
  let atkS = 0, defS = 0;
  const colP = new Map<number, number>();
  const add = (c: number, p: number) => colP.set(c, (colP.get(c) ?? 0) + p);
  for (let r = 2; r <= 12; r++) {
    const m = r + drm - (hedgehog ? 1 : 0), p = p2(r);
    if (m >= th.attacker) { atkS += p; for (let k = 1; k <= 6; k++) add(Math.min(maxCol, col + k), p / 6); }
    else if (m <= th.defender) { defS += p; for (let k = 1; k <= 6; k++) add(Math.max(0, col - k), p / 6); }
    else add(col, p);
  }
  let defHit = 0, atkHit = 0, exploit = 0;
  for (const [c, pc] of colP) {
    for (let r = 2; r <= 12; r++) {
      const row = Math.max(1, Math.min(15, r + drm - hedgehog)) - 1;
      const res = parseCombatResult(COMBAT_TABLE[row]![c]!);
      const p = pc * p2(r);
      if (res.defender.loss || res.defender.option) defHit += p;
      if (res.attacker.loss) atkHit += p;
      if (res.attacker.exploit) exploit += p;
    }
  }
  return { atkSurprise: atkS, defSurprise: defS, defHit, atkHit, exploit };
}
