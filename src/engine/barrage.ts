// 포격 (OCS 4.3 10.0): 포병·항공·함포, 포격표와 시설 포격표. 함선 대 함선 (18.3c), 해안포 (18.3g).

import { coreOn } from './options';
import type { HexId } from './hexgrid';
import { hexDistance } from './hexgrid';
import type { MapData, TerrainKey } from './mapdata';
import { airbaseAt, combatUnitsAt, dgHex, hedgehogAt, logp, trimActiveAir, RuleError, unitById, type GameRules, type GameState } from './game';
import { d6, dieIndex as rngIndex, roll2d6 } from './rng';
import { currentStep, actingSide } from './sequence';
import { applyStepLosses, hqThrowingTo, loseStep, payBarrageSupply, type Ctx, type SupplyPlan } from './supply';
import {
  BARRAGE_COLUMNS, BARRAGE_TABLE, densityShift, FACILITY_COLUMNS, FACILITY_TABLE, shipToShore,
} from '../rules/ocs43-charts';
import { currentRE, face, fmtTokens, isCombatUnit, isMultiShip, onMap, otherSide, stepsLeft, transportEquivalent, type Side, type Unit } from './units';

export type FireType = 'artillery' | 'air' | 'naval';

function colIndex(cols: Array<{ min: number; max: number }>, strength: number): number {
  const v = Math.floor(strength + 0.5); // 4.2
  return Math.max(0, cols.findIndex((c) => v >= c.min && v <= c.max));
}

/** 시설 포격 보급 (10.0c): 시설 포격표 열의 비용 */
export function facilityCost(strength: number): number { return FACILITY_COLUMNS[colIndex(FACILITY_COLUMNS, strength)]!.costT; }

export function barrageCost(strength: number): number {
  return BARRAGE_COLUMNS[colIndex(BARRAGE_COLUMNS, strength)]!.costT;
}

/** 올바른 관측자 (10.0b): 목표에 인접한 아군 전투 유닛. faction이 있으면 그 진영 유닛만 (예: Sicily II 1.8a — 쏘는 쪽과 같은 진영) */
export function hasSpotter(s: GameState, map: MapData, hex: HexId, side: Side, faction?: { of: (nationality: string | undefined) => string; is: string }): boolean {
  return map.neighbors(hex).some((n) => combatUnitsAt(s, n, side).some((u) => !faction || faction.of(u.nationality) === faction.is));
}

const FACTION_KO: Record<string, string> = { American: '미군', Commonwealth: '영연방', German: '독일', Italian: '이탈리아' };

/** 관측자가 없을 때 왜 없는지 — 인접한 아군이 다른 진영뿐이면 그렇다고 (Sicily II 1.8a), 아니면 인접 아군 없음. 관측자가 있으면 null */
export function noSpotterReason(s: GameState, map: MapData, hex: HexId, side: Side, faction?: { of: (nationality: string | undefined) => string; is: string }): string | null {
  if (hasSpotter(s, map, hex, side, faction)) return null;
  if (faction && hasSpotter(s, map, hex, side)) {
    const others = [...new Set(map.neighbors(hex).flatMap((n) => combatUnitsAt(s, n, side)).map((u) => faction.of(u.nationality)))];
    const ko = (f: string) => FACTION_KO[f] ?? f;
    return `인접 아군은 ${others.map(ko).join('·')} 진영뿐 — 관측자는 쏘는 쪽(${ko(faction.is)})과 같은 진영이어야 함 (1.8a)`;
  }
  return '목표에 인접한 아군 전투 유닛 없음 (10.0b)';
}

/** 게임 규칙에 진영(faction) 구분이 있으면 쏘는 쪽의 진영 (관측자도 같은 진영이어야 함, Sicily II 1.8a) */
export function spotterFaction(ctx: Ctx, nationality: string | undefined): { of: (n: string | undefined) => string; is: string } | undefined {
  const of = ctx.rules.factionOf;
  return of ? { of, is: of(nationality) } : undefined;
}

/** 밀도용 RE: 사단(다단계)·편제는 3 RE까지 (10.0a) */
function densityRE(units: Unit[]): number {
  const byGroup = new Map<string, number>();
  let loose = 0;
  for (const u of units) {
    const re = currentRE(u);
    const key = u.formation ?? (u.steps > 1 ? `ms:${u.id}` : null);
    if (key) byGroup.set(key, (byGroup.get(key) ?? 0) + re);
    else loose += re;
  }
  let total = loose;
  for (const v of byGroup.values()) total += Math.min(3, v);
  return total;
}

export interface BarrageOpts {
  /** 낸 보급 한 줄 (포격 창 '준비'에 보임) */
  supply?: string;
  fireType: FireType;
  spotted: boolean;
  /** 관측자가 없는 이유 (기록·전투 창용, noSpotterReason) */
  spotNote?: string | null;
  /** 항공기 모두 기지에서 10헥스 이내 (10.2b) */
  shortRange?: boolean;
  /** 항속의 1/2보다 멀리 날아간 기체가 있음 — 선택 규칙 21.4 B: 열 왼쪽 1 */
  longRange?: boolean;
  /** 전략 폭격기 포함 (14.1e) */
  strat?: boolean;
  /** 쏜 유닛·함선·항공기 이름 (화면 기록용) */
  firers?: string[];
  /** 칸 이동 없이 그 칸에서 (GameRules.barrageColumn의 noShifts) — 기록에는 why 한 줄 */
  noShifts?: string;
}

/** 포격표 판정과 적용 (10.0a) */
export function resolveUnitBarrage(s: GameState, map: MapData, hex: HexId, targetSide: Side, strength: number, o: BarrageOpts): string {
  if (Math.floor(strength + 0.5) < 1) throw new RuleError('포격력 1 이상이어야 함 (10.0)');
  const targets = combatUnitsAt(s, hex, targetSide);
  if (!targets.length) throw new RuleError('목표 헥스에 적 전투 유닛 없음');
  let col = colIndex(BARRAGE_COLUMNS, strength);
  const startCol = col;
  const notes: string[] = [];
  const hog = hedgehogAt(s, hex);
  const ns = o.noShifts !== undefined;
  if (hog && !ns) { col -= 1; notes.push('진지 L1'); }
  // 지형: 방어측이 가장 유리한 것을 고름
  const h = map.hex(hex)!;
  const cats = h.terrains.filter((t) => t !== 'sea').map((t) => map.terrain.hexTerrain[t as TerrainKey]?.combatLine ?? 'Open');
  if (h.features.settlement) cats.push(map.terrain.hexFeatures[h.features.settlement]?.combatLine ?? 'Close');
  if (ns) { /* 칸 이동 없음 */ }
  else if (cats.some((c) => c.startsWith('Ext'))) { col -= 2; notes.push('극근접 지형 L2'); }
  else if (cats.some((c) => c === 'Close' || c.startsWith('V'))) { col -= 1; notes.push('근접 지형 L1'); }
  const spotted = o.spotted && !o.strat;
  if (!spotted && !ns) { col -= 3; notes.push('관측 없음 L3'); }
  const spotWhy = !spotted ? (o.strat ? '전략 폭격기 포함 — 항상 관측 없음 (14.1e)' : o.spotNote ?? undefined) : undefined;
  if (ns) { if (o.noShifts) notes.push(o.noShifts); }
  else {
    if (targets.some((u) => u.mode === 'strat')) { col += 3; notes.push('전략 이동 모드 R3'); }
    if (o.fireType === 'air' && o.shortRange && !o.strat) { col += 1; notes.push('단거리 R1'); }
    if (o.fireType === 'air' && o.longRange) { col -= 1; notes.push('장거리 L1 (21.4)'); }
    const dsh = densityShift(densityRE(targets));
    if (dsh) { col += dsh; notes.push(`밀도 ${dsh > 0 ? 'R' : 'L'}${Math.abs(dsh)}`); }
  }
  col = Math.max(0, Math.min(BARRAGE_COLUMNS.length - 1, col));
  const r = roll2d6(s.rng);
  let res = BARRAGE_TABLE[r.total - 2]![col]!;
  if (o.fireType === 'naval') res = shipToShore(res);
  if (res === '[1/2]') {
    if ((hog && hog.level >= 3) || o.fireType !== 'artillery' || !spotted) res = 'DG';
    else res = '1/2';
  }
  let effect = res;
  const dgAll = () => { dgHex(s, hex, targetSide); };
  // 10.0a: 스텝 손실은 목표 쪽 플레이어가 유닛을 고름 — 고를 것이 있으면(유닛 둘 이상, 다 없어지지 않음) 손실 고르기 대기
  const takeLoss = (n: number, why: string): boolean => {
    const alive = targets.filter((u) => !u.dead);
    const steps = alive.reduce((a, u) => a + stepsLeft(u), 0);
    if (alive.length > 1 && steps > n && !s.pendingLoss) { s.pendingLoss = { hex, side: targetSide, n, why }; return true; }
    applyStepLosses(s, targets, n, false);
    return false;
  };
  let waits = false;
  if (res === 'DG') dgAll();
  else if (res === '1/2') {
    const die = d6(s.rng);
    if (die >= 4) { dgAll(); waits = takeLoss(1, '포격 1/2'); effect = `1/2 (주사위 ${die}: 1스텝 + DG)`; } else { effect = `1/2 (주사위 ${die}: DG만)`; dgAll(); }
  } else if (/^\d$/.test(res)) { dgAll(); waits = takeLoss(Number(res), `포격 ${res}`); effect = `${res}스텝 손실 + DG`; } // 차트: 숫자 = 그만큼 잃고 DG
  else if (res === 'DG') effect = 'DG — 헥스의 전투 유닛 모두';
  if (waits) effect += ' — 잃을 유닛은 목표 쪽이 고름 (10.0a)';
  // 18.6a H: 이 포격으로 방어 유닛이 모두 없어졌으면 기록 (그 헥스로의 해안 강습은 ALT로 해결)
  else if (!combatUnitsAt(s, hex, targetSide).length) (s.barrageClearedHexes ??= []).push(hex);
  const line = `포격 ${hex}: 포격력 ${+strength.toFixed(2)}, 열 ${colLabel(col)}${notes.length ? ' (' + notes.join(', ') + ')' : ''}, 굴림 ${r.total} → ${effect === '-' ? '효과 없음' : effect}${spotWhy ? ` · 관측 없음: ${spotWhy}` : ''}`;
  s.lastBarrage = { id: s.log.length, hex, side: otherSide(targetSide), fire: o.fireType === 'naval' ? 'naval' : o.fireType === 'air' ? 'air' : 'artillery', target: 'units', firers: o.firers ?? [], strength, startCol: colLabel(startCol), shifts: notes, col: colLabel(col), dice: [...r.dice], result: res, effect: effect === '-' ? '효과 없음' : effect, spotted, ...(spotWhy ? { spotWhy } : {}), ...(o.supply ? { supply: o.supply } : {}) };
  logp(s, line);
  return line;
}

/** 포격 손실 고르기 (10.0a): 목표 쪽이 스텝을 잃을 유닛을 손실 수만큼 (같은 유닛을 여러 번 골라도 됨) */
export function chooseBarrageLoss(s: GameState, unitIds: string[]): void {
  const pl = s.pendingLoss;
  if (!pl) throw new RuleError('고를 포격 손실이 없음');
  if (unitIds.length !== pl.n) throw new RuleError(`${pl.n}스텝 손실 — 잃을 유닛을 ${pl.n}번 고르세요 (지금 ${unitIds.length}번). 같은 유닛에서 두 스텝을 내려면 그 유닛을 두 번 고릅니다${(pl.kind ?? 'barrage') === 'barrage' ? ' (포격 손실은 소유자 마음대로 — 9.11c의 차례 규칙은 전투 손실에만)' : ''}`);
  const left = new Map<string, number>();
  for (const u of combatUnitsAt(s, pl.hex, pl.side)) if (!pl.unitIds || pl.unitIds.includes(u.id)) left.set(u.id, stepsLeft(u));
  for (const id of unitIds) {
    const n = left.get(id);
    if (n === undefined) throw new RuleError(pl.kind === 'attrition' ? '손실 판정을 받은 유닛만 (보급 부족 유닛 12.8b)' : pl.kind === 'retreat' ? '후퇴하던 DG 유닛만 (9.12e)' : '그 헥스의 포격받은 유닛만');
    if (n <= 0) throw new RuleError('남은 스텝보다 많이 고름');
    left.set(id, n - 1);
  }
  const names: string[] = [];
  for (const id of unitIds) { const u = s.units.find((x) => x.id === id)!; loseStep(s, u); names.push(u.name); }
  logp(s, pl.kind === 'attrition' ? `  ${pl.hex} 보급 부족 손실 ${pl.n}스텝: ${names.join(', ')} — 소유자가 고름 (12.8b)`
    : pl.kind === 'retreat' ? `  ${pl.hex} 후퇴 중 적 ZOC 손실 ${pl.n}스텝: ${names.join(', ')} — 소유자가 고름 (9.12e)`
    : `  포격 손실 ${pl.n}스텝 (${pl.why}): ${names.join(', ')} — 목표 쪽이 고름 (10.0a)`);
  if ((pl.kind ?? 'barrage') === 'barrage' && !combatUnitsAt(s, pl.hex, pl.side).length) (s.barrageClearedHexes ??= []).push(pl.hex);
  s.pendingLoss = s.pendingLossNext?.shift() ?? null;
  if (s.pendingLossNext && !s.pendingLossNext.length) delete s.pendingLossNext;
}

/** 옛 기록(손실 고르기 명령이 없던 때)의 리플레이용: 남은 손실 고르기를 예전 자동 규칙(약한 유닛부터)으로 적용 — 주사위 없음 */
export function autoResolveLosses(s: GameState): void {
  for (let i = 0; i < 50 && s.pendingLoss; i++) {
    const pl = s.pendingLoss;
    const list = combatUnitsAt(s, pl.hex, pl.side).filter((u) => !pl.unitIds || pl.unitIds.includes(u.id));
    applyStepLosses(s, list, pl.n, false);
    logp(s, `  ${pl.hex} 손실 ${pl.n}스텝 — 자동 (옛 기록)`);
    if ((pl.kind ?? 'barrage') === 'barrage' && !combatUnitsAt(s, pl.hex, pl.side).length) (s.barrageClearedHexes ??= []).push(pl.hex);
    s.pendingLoss = s.pendingLossNext?.shift() ?? null;
    if (s.pendingLossNext && !s.pendingLossNext.length) delete s.pendingLossNext;
  }
}

function colLabel(i: number): string {
  const c = BARRAGE_COLUMNS[i]!;
  if (c.min === -Infinity) return '1↓';
  if (c.max === Infinity) return `${c.min}+`;
  return c.min === c.max ? `${c.min}` : `${c.min}-${c.max}`;
}

export type FacilityTarget = 'port' | 'airbase' | 'trainbusting';

/** 시설 포격표 (10.0c) */
export function resolveFacilityBarrage(s: GameState, ctx: Ctx, hex: HexId, strength: number, target: FacilityTarget, bySide: Side, fire: 'artillery' | 'naval' | 'air' = 'artillery', firers: string[] = [], longRange = false): string {
  const startCol = colIndex(FACILITY_COLUMNS, strength);
  const col = Math.max(0, startCol - (longRange ? 1 : 0)); // 21.4 B: 장거리 기체가 낀 항공 포격은 열 왼쪽 1
  const roll = d6(s.rng);
  const res = FACILITY_TABLE[roll - 1]![col]!;
  let effect = '효과 없음';
  if (target === 'trainbusting') {
    if (res.train && !s.trainbusting.some((t) => t.hex === hex)) { s.trainbusting.push({ hex, bySide }); effect = '항공 저지 마커 (14.8a)'; }
  } else if (target === 'airbase') {
    const ab = airbaseAt(s, hex);
    if (!ab) throw new RuleError('항공 기지 없음');
    if (res.hits && !ab.strip) { ab.level = Math.max(1, ab.level - res.hits); effect = `기지 ${res.hits}레벨 감소 → ${ab.level}`; }
    if (res.planeCheck) {
      for (const a of s.aircraft) {
        if (a.dead || a.base !== hex || a.side === bySide) continue;
        const die = d6(s.rng);
        if (die >= res.planeCheck) { a.stepsLost = (a.stepsLost + 1) as 0 | 1 | 2; if (a.stepsLost >= 2) { a.dead = true; a.base = null; } effect += ` · ${a.name} ${a.dead ? '격파' : '1스텝 손실'} (주사위 ${die})`; }
      }
    }
  } else {
    const ps = s.ports[hex] ?? (s.ports[hex] = { owner: null, hits: 0, usedT: 0 });
    if (res.hits) { ps.hits = Math.min(4, ps.hits + res.hits); effect = `항구 피해 ${res.hits} → 누적 ${ps.hits} (19.0b)`; }
  }
  const lab = (i: number) => { const fc = FACILITY_COLUMNS[i]!; return fc.min === -Infinity ? `${fc.max}↓` : fc.max === Infinity ? `${fc.min}+` : fc.min === fc.max ? `${fc.min}` : `${fc.min}-${fc.max}`; };
  const fcl = lab(col);
  const line = `시설 포격 ${hex} (${target}): 포격력 ${+strength.toFixed(2)}${longRange ? `, 열 ${fcl} (장거리 L1, 21.4)` : ''}, 주사위 ${roll} → ${effect}`;
  s.lastBarrage = { id: s.log.length, hex, side: bySide, fire, target, firers, strength, startCol: lab(startCol), shifts: longRange ? ['장거리 L1 (21.4)'] : [], col: fcl, dice: [roll], result: effect, effect };
  logp(s, line);
  if (target === 'airbase' && res.hits) trimActiveAir(s, hex); // 레벨이 내려가 활성 한도를 넘은 만큼 비활성
  return line;
}

// ---------------- 포병 포격 (10.1) ----------------

export function artilleryBarrage(s: GameState, ctx: Ctx, firerIds: string[], hex: HexId, target: 'units' | FacilityTarget = 'units', plan?: SupplyPlan, shells = 0, partial?: number): void {
  const step = currentStep(s.pos);
  if (!['cb.barrage', 're.barrage', 'ex.barrage'].includes(step.id)) throw new RuleError('포병은 전투 페이즈·반응·돌파 페이즈의 포격 단계에만 (10.0e C·D·E)');
  if (target === 'trainbusting') throw new RuleError('항공 저지은 항공 임무만');
  const side = actingSide(s.pos)!;
  const firers = firerIds.map((id) => unitById(s, id));
  if (!firers.length) throw new RuleError('포병을 고르세요');
  if (ctx.rules.factionOf && new Set(firers.map((u) => ctx.rules.factionOf!(u.nationality))).size > 1) throw new RuleError('한 포격에는 같은 진영 유닛만 (Sicily II 1.8a)');
  { const why = ctx.rules.barrageBlocked?.(s, { side, firers, hex }); if (why) throw new RuleError(why); }
  if (s.barragedHexes.includes(hex)) throw new RuleError('이 헥스는 이번 페이즈에 이미 포격받음 (10.0e A)');
  // 타이틀의 칸 고정 (예: Case Blue 1.12h 도라) — 포격력 0인 유닛도 쏠 수 있음
  const fixed = target === 'units' ? ctx.rules.barrageColumn?.(s, { side, firers, hex, target }) ?? null : null;
  let strength = 0;
  for (const u of firers) {
    if (u.side !== side || !onMap(u)) throw new RuleError(`${u.name}: 이 단계에 쏠 수 없음`);
    const b = face(u).barrage ?? 0;
    if (b <= 0 && !fixed) throw new RuleError(`${u.name}: 포격력 없음`);
    if (u.fired) throw new RuleError(`${u.name}: 이번 페이즈에 이미 포격 (10.0e B)`);
    if (u.mode === 'reserve' || u.mode === 'strat') throw new RuleError(`${u.name}: 예비·전략 이동 모드은 포격 불가 (13.4a)`);
    if (step.id === 're.barrage' && !u.released && !reactiveArty(s)) throw new RuleError(`${u.name}: 반응 페이즈에는 해제된 예비만 (7.0a)`);
    if (step.id === 'ex.barrage' && !(u.released || u.mode === 'exploit')) throw new RuleError(`${u.name}: 돌파 페이즈에는 해제된 예비·돌파 모드 유닛만`);
    if (hexDistance(u.hex!, hex) > (u.range ?? 0)) throw new RuleError(`${u.name}: 사거리 ${u.range ?? 0} 밖`);
    strength += u.mode === 'dg' ? b / 2 : b; // 5.10b A
  }
  if (fixed) strength = fixed.strength;
  // 21.10a: Shells를 쓰면 포격력 일부만으로 쏠 수 있음 (예: 26 중 10)
  if (partial !== undefined && partial !== strength) {
    if (shells <= 0) throw new RuleError('포격력 일부만 쏘는 것은 보급 캐시(Shells)를 쓸 때만 (21.10a)');
    if (!(partial >= 1 && partial < strength)) throw new RuleError(`쏠 포격력은 1 이상 ${strength} 미만 (21.10a)`);
    logp(s, `포격력 ${strength} 중 ${partial}만 사격 (Shells, 21.10a)`);
    strength = partial;
  }
  const cost = target === 'units' ? barrageCost(strength) : FACILITY_COLUMNS[colIndex(FACILITY_COLUMNS, strength)]!.costT;
  // 타이틀이 포격 보급을 면제 (예: Sicily II 1.2d The Toe) — 보급을 내지 않고, 늘 관측 없음일 수 있음
  const free = target === 'units' ? ctx.rules.freeBarrage?.(s, side, firers, hex) ?? null : null;
  // 21.10a Shells: 사령부가 던지는 포격 보급을 보급 캐시 마커로 — 마커 하나에 2T (남는 것은 돌려주지 않음)
  let pay = free ? 0 : cost, shellNote = free ? `보급 없이 — ${free.why}` : '';
  if (free && shells > 0) throw new RuleError(`보급 캐시가 필요 없는 포격 — ${free.why}`);
  if (shells > 0) {
    if (!coreOn(s, '21.10')) throw new RuleError('보급 캐시는 선택 규칙 21.10을 켠 판에서만');
    if (target !== 'units') throw new RuleError('보급 캐시(Shells)는 유닛 포격에만 (21.10a)');
    if ((s.caches?.[side] ?? 0) < shells) throw new RuleError(`보급 캐시 마커가 ${s.caches?.[side] ?? 0}개뿐 (21.10)`);
    const hq = hqThrowingTo(s, ctx.map, side, firers.map((u) => u.hex!));
    if (!hq) throw new RuleError('보급 캐시(Shells)는 모든 포병에게 보급을 던질 수 있는 아군 사령부가 있어야 함 (21.10a)');
    pay = Math.max(0, cost - 2 * shells);
    s.caches![side] -= shells;
    shellNote = `보급 캐시 ${shells}개 (Shells, ${hq} — 21.10a) ${fmtTokens(Math.min(cost, 2 * shells))}`;
  }
  const supLine = pay > 0 ? payBarrageSupply(s, ctx, firers, pay, plan) + (shellNote ? ` + ${shellNote}` : '') : `포격 보급 ${fmtTokens(cost)}: ${shellNote}`;
  logp(s, supLine);
  for (const u of firers) u.fired = true;
  s.barragedHexes.push(hex);
  const forceNoSpot = !!free?.noSpotter;
  if (target === 'units') {
    resolveUnitBarrage(s, ctx.map, hex, otherSide(side), strength, { supply: supLine, fireType: 'artillery', spotted: !forceNoSpot && hasSpotter(s, ctx.map, hex, side, spotterFaction(ctx, firers[0]!.nationality)), spotNote: forceNoSpot ? free!.why : noSpotterReason(s, ctx.map, hex, side, spotterFaction(ctx, firers[0]!.nationality)), firers: firers.map((u) => u.name), ...(fixed?.noShifts ? { noShifts: fixed.why ?? '' } : {}) });
    // 타이틀의 결과 뒤 처리 (예: 도라 — 숫자 결과만큼 진지 레벨을 깎음)
    const res = s.lastBarrage?.result ?? '';
    const extra = ctx.rules.afterBarrage?.(s, ctx, { side, firers, hex, target: 'units', result: res, steps: /^\d$/.test(res) ? Number(res) : 0 });
    if (extra?.length) { for (const l of extra) logp(s, `  ${l}`); if (s.lastBarrage) s.lastBarrage.effect = [s.lastBarrage.effect, ...extra].join(' · '); }
  }
  else { resolveFacilityBarrage(s, ctx, hex, strength, target, side, 'artillery', firers.map((u) => u.name)); if (s.lastBarrage) s.lastBarrage.supply = supLine; }
}

// ---------------- 함포 (18.3) ----------------

export function navalBarrage(s: GameState, ctx: Ctx, shipIds: string[], hex: HexId, target: 'units' | FacilityTarget | { shipId: string }): void {
  const step = currentStep(s.pos);
  if (!['mv.barrage', 're.barrage', 'ex.barrage'].includes(step.id)) throw new RuleError('함포는 이동·반응·돌파 페이즈의 포격 단계에만 (10.0e)');
  const side = actingSide(s.pos)!;
  const ships = shipIds.map((id) => { const x = s.ships.find((y) => y.id === id); if (!x) throw new RuleError('함선 없음'); return x; });
  if (ctx.rules.factionOf && new Set(ships.map((x) => ctx.rules.factionOf!(x.nationality))).size > 1) throw new RuleError('한 함포 포격에는 같은 진영 함선만 (Sicily II 1.8a)');
  // 해안포도 여기서 함선처럼 (18.3g)
  let strength = 0;
  for (const sh of ships) {
    if (sh.side !== side || sh.dead || !sh.hex) throw new RuleError(`${sh.name}: 사용 불가`);
    if (sh.firedPhase) throw new RuleError(`${sh.name}: 이번 페이즈 이미 사격`);
    if (hexDistance(sh.hex, hex) > sh.range) throw new RuleError(`${sh.name}: 사거리 밖`);
    if (typeof target !== 'object' && sh.firedGroundTurn === s.pos.turn) throw new RuleError(`${sh.name}: 지상 목표는 게임 턴당 1번 (18.3a B)`);
    strength += sh.damaged ? sh.barrageDamaged : sh.barrage;
  }
  for (const sh of ships) { sh.firedPhase = true; if (typeof target !== 'object') sh.firedGroundTurn = s.pos.turn; }
  if (typeof target === 'object') {
    const t = s.ships.find((x) => x.id === target.shipId);
    if (!t || t.side === side || t.hex !== hex) throw new RuleError('목표 함선 없음');
    // 18.2d: 사거리 안에 항모가 아닌 적 수상함이 하나라도 있으면 함포로 항모를 노릴 수 없음
    if (t.kind === 'carrier') {
      const screen = s.ships.find((x) => x.side === t.side && x.kind !== 'carrier' && !x.dead && x.hex && !x.hex.startsWith('box:') && ships.some((f) => hexDistance(f.hex!, x.hex!) <= f.range));
      if (screen) throw new RuleError(`사거리 안에 항모가 아닌 적 수상함(${screen.name})이 있어 항모를 노릴 수 없음 (18.2d)`);
    }
    antiShip(s, t, strength / Math.max(1, t.protection), 0, { side, firers: ships.map((x) => x.name) });
    return;
  }
  if (target === 'units') {
    if (s.barragedHexes.includes(hex)) throw new RuleError('이 헥스는 이번 페이즈에 이미 포격받음 (10.0e A)');
    s.barragedHexes.push(hex);
    resolveUnitBarrage(s, ctx.map, hex, otherSide(side), strength, { fireType: 'naval', spotted: hasSpotter(s, ctx.map, hex, side, spotterFaction(ctx, ships[0]!.nationality)), spotNote: noSpotterReason(s, ctx.map, hex, side, spotterFaction(ctx, ships[0]!.nationality)), firers: ships.map((x) => x.name) });
  } else {
    if (s.barragedHexes.includes(hex)) throw new RuleError('이 헥스는 이번 페이즈에 이미 포격받음 (10.0e A)');
    s.barragedHexes.push(hex);
    resolveFacilityBarrage(s, ctx, hex, strength, target, side, 'naval', ships.map((x) => x.name));
  }
}

/** 주사위로 0..n-1 하나 (n ≤ 36, 고르게 — 넘치면 다시 굴림) */
function dieIndex(s: GameState, n: number): number { return rngIndex(s.rng, n); }

/** 보급 토큰을 1 SP(4T)씩 나눔 — 끝은 남은 만큼 */
const spChunks = (t: number): number[] => { const out: number[] = []; for (let left = t; left > 0; left -= 4) out.push(Math.min(4, left)); return out; };

/** 18.3d: 상륙정이 포인트를 잃어 짐이 용량을 넘으면, 넘는 만큼 짐을 무작위로 잃음 (유닛 하나 또는 보급 1 SP씩) */
function loseCargo(s: GameState, lc: GameState['ships'][number]): void {
  const cap = lc.capacity ?? 0;
  const used = (): number => (lc.cargoUnits ?? []).reduce((a, id) => { const u = s.units.find((v) => v.id === id); return a + (u && !u.dead ? transportEquivalent(u) : 0); }, 0) + (lc.cargoTokens ?? 0) / 4;
  const lost: string[] = [];
  while (used() > cap + 1e-9) {
    const items: Array<{ unit?: Unit; tokens?: number }> = [
      ...(lc.cargoUnits ?? []).map((id) => s.units.find((v) => v.id === id)).filter((u): u is Unit => !!u && !u.dead).map((unit) => ({ unit })),
      ...spChunks(lc.cargoTokens ?? 0).map((tokens) => ({ tokens })),
    ];
    if (!items.length) break;
    const it = items[dieIndex(s, items.length)]!;
    if (it.unit) { it.unit.dead = true; it.unit.hex = null; it.unit.onShip = undefined; lc.cargoUnits = (lc.cargoUnits ?? []).filter((id) => id !== it.unit!.id); lost.push(it.unit.name); }
    else { lc.cargoTokens = (lc.cargoTokens ?? 0) - it.tokens!; lost.push(`보급 ${fmtTokens(it.tokens!)}`); }
  }
  if (lost.length) logp(s, `  ${lc.name}에 실린 짐 상실 (무작위, 18.3d): ${lost.join(', ')}`);
  if (!cap && lc.dukwUnitId) { const d = s.units.find((v) => v.id === lc.dukwUnitId); if (d && !d.dead) { d.dead = true; d.hex = null; d.onShip = undefined; logp(s, `  ${d.name}: DUKW 상실 (18.4e)`); } }
}

/** 대함 포격 (18.3c, d): 열 이동은 항공 거리만 */
export function antiShip(s: GameState, target: GameState['ships'][number], strength: number, shift: number, show?: { side: Side; firers: string[] }): void {
  const at = target.hex ?? '';
  // 18.3d: 상륙정을 쏘면 대상은 그 헥스의 (같은 편) 상륙정 중 무작위
  if (target.kind === 'landingCraft' && target.hex) {
    const lcs = s.ships.filter((x) => x.kind === 'landingCraft' && !x.dead && x.hex === target.hex && x.side === target.side);
    if (lcs.length > 1) { const pick = lcs[dieIndex(s, lcs.length)]!; logp(s, `  상륙정 목표는 무작위 (18.3d): ${lcs.length}개 중 ${pick.name}`); target = pick; }
  }
  const col0 = Math.max(0, Math.min(BARRAGE_COLUMNS.length - 1, colIndex(BARRAGE_COLUMNS, strength)));
  let col = Math.max(0, Math.min(BARRAGE_COLUMNS.length - 1, col0 + shift));
  const r = roll2d6(s.rng);
  const res = BARRAGE_TABLE[r.total - 2]![col]!;
  // 18.3d: 피격 = 손상면(두 번째는 격침) + DG 결과. DG 결과는 첫 번째면 마커만, 두 번째면 마커를 떼고 피격 하나
  //   그래서 DG 상태에서 맞은 피격은 피격 + (DG+DG → 피격) = 두 번 피격이 된다
  //   상륙정(18.3d B): 피격마다 1포인트를 잃고, 그 헥스의 모든 상륙정에 DG 결과 — 이미 DG인 상륙정은 그것으로 피격
  //   가정: 퍼진 DG로 생긴 피격은 다시 퍼뜨리지 않음 (글자 그대로면 연쇄가 끝없이 이어져 헥스의 상륙정이 모두 사라짐)
  type Sh = GameState['ships'][number];
  let hits = 0;
  const hurt: string[] = [];
  const hit = (x: Sh, spread = true): void => {
    if (x.dead) return;
    if (x === target) hits++; else hurt.push(x.name);
    if (x.kind === 'landingCraft') {
      const at = x.hex;
      x.capacity = Math.max(0, (x.capacity ?? 1) - 1);
      loseCargo(s, x);
      if (!x.capacity) { x.dead = true; x.hex = null; }
      if (spread) for (const y of s.ships.filter((z) => z.kind === 'landingCraft' && !z.dead && z.hex === at && z.side === x.side)) dg(y, false);
      return;
    }
    if (x.damaged) { x.dead = true; x.hex = null; }
    else { x.damaged = true; if (!isMultiShip(x)) x.slow = true; } // 18.1f: 여러 척 카운터는 손상돼도 정상 속도
    if (!x.dead) dg(x, spread);
  };
  const dg = (x: Sh, spread = true): void => {
    if (x.dead) return;
    if (x.dg) { x.dg = false; hit(x, spread); } else x.dg = true;
  };
  const wasDg = !!target.dg;
  if (res === 'DG' || res === '[1/2]') dg(target);
  else if (res === '1/2') { if (d6(s.rng) >= 4) hit(target); else dg(target); }
  else if (/^\d$/.test(res)) { for (let i = 0; i < Number(res); i++) hit(target); }
  const eff = hits ? `${hits} 피격${wasDg ? ' (DG 상태라 DG가 피격으로)' : ''}` : target.dg ? 'DG' : '효과 없음';
  logp(s, `대함 포격 → ${target.name}: 포격력 ${+strength.toFixed(2)}, 굴림 ${r.total} → ${eff}${target.dead ? ' (격침)' : ''} (18.3)`);
  // 함포 대함 사격도 포격 창이 포격력 → 굴림 → 결과로 보여 주게 (항공 대함은 항공 임무 창이 보여 줌)
  if (show) s.lastBarrage = { id: s.log.length, hex: at, side: show.side, fire: 'naval', target: 'ship', firers: show.firers, strength, startCol: colLabel(col0), shifts: [], col: colLabel(col), dice: [...r.dice], result: res, effect: `${target.name}: ${eff}${target.dead ? ' (격침)' : ''}` };
  if (target.kind === 'landingCraft' && hits) logp(s, `  같은 헥스의 상륙정 모두 DG (18.3d B)${hurt.length ? ` — 이미 DG라 피격: ${hurt.join(', ')}` : ''}`);
}

/** 포격 대상이 될 수 있는 적 전투 유닛이 있나 */
export function barrageTargets(s: GameState, hex: HexId, side: Side): Unit[] {
  return s.units.filter((u) => u.hex === hex && onMap(u) && isCombatUnit(u) && u.side !== side);
}

// ---------------- 목표 헥스 먼저 고르는 포격 화면용 ----------------

/** 21.9 Reactive Artillery (선택 규칙): 전투·이동 모드 포병(진지 안 포함)은 예비가 아니어도 자기 반응 페이즈에 포격 — 이동은 여전히 안 됨 (21.9b).
 *  예비·전략 이동 모드는 위에서 이미 거름 */
function reactiveArty(s: GameState): boolean { return coreOn(s, '21.9'); }

/** 이 포병이 이 헥스를 지금 쏠 수 없는 이유 (쏠 수 있으면 null) — artilleryBarrage와 같은 검사 */
export function artilleryIssue(s: GameState, u: Unit, hex: HexId, rules?: GameRules): string | null {
  const step = currentStep(s.pos);
  if (!['cb.barrage', 're.barrage', 'ex.barrage'].includes(step.id)) return '포병은 전투·반응·돌파 페이즈의 포격 단계에만 (10.0e)';
  if (u.side !== actingSide(s.pos) || !onMap(u)) return '이 단계에 쏠 수 없음';
  if ((face(u).barrage ?? 0) <= 0 && !rules?.barrageColumn?.(s, { side: u.side, firers: [u], hex, target: 'units' })) return '포격력 없음';
  if (u.fired) return '이번 페이즈에 이미 포격 (10.0e B)';
  if (u.mode === 'reserve' || u.mode === 'strat') return '예비·전략 이동 모드 (13.4a)';
  if (step.id === 're.barrage' && !u.released && !reactiveArty(s)) return '반응 페이즈에는 해제된 예비만 (7.0a)';
  if (step.id === 'ex.barrage' && !(u.released || u.mode === 'exploit')) return '돌파 페이즈에는 해제된 예비·돌파 모드만';
  if (hexDistance(u.hex!, hex) > (u.range ?? 0)) return `사거리 ${u.range ?? 0} 밖`;
  return null;
}

/** 이 함선이 이 헥스의 지상 목표를 지금 쏠 수 없는 이유 */
export function shipIssue(s: GameState, sh: GameState['ships'][number], hex: HexId): string | null {
  const step = currentStep(s.pos);
  if (!['mv.barrage', 're.barrage', 'ex.barrage'].includes(step.id)) return '함포는 이동·반응·돌파 페이즈의 포격 단계에만 (10.0e)';
  if (sh.side !== actingSide(s.pos) || sh.dead || !sh.hex || sh.hex.includes(':')) return '사용 불가';
  if ((sh.damaged ? sh.barrageDamaged : sh.barrage) <= 0) return '포격력 없음';
  if (sh.firedPhase) return '이번 페이즈 이미 사격';
  if (hexDistance(sh.hex, hex) > sh.range) return '사거리 밖';
  if (sh.firedGroundTurn === s.pos.turn) return '지상 목표는 게임 턴당 1번 (18.3a B)';
  return null;
}

export interface BarrageTarget { hex: HexId; arts: Unit[]; ships: GameState['ships'][number][] }

/** 지금 포병·함포로 포격할 수 있는 적 헥스 (10.0e A: 이번 페이즈에 포격받은 헥스 제외) */
export function barrageTargetHexes(s: GameState, side: Side, rules?: GameRules): Map<HexId, BarrageTarget> {
  const out = new Map<HexId, BarrageTarget>();
  const arts = s.units.filter((u) => u.side === side && onMap(u) && ((face(u).barrage ?? 0) > 0 || (!!rules?.barrageColumn && u.kind === 'artillery')));
  const ships = s.ships.filter((x) => x.side === side && !x.dead && x.hex && !x.hex.includes(':') && x.barrage > 0);
  const enemy = new Set(s.units.filter((u) => u.side !== side && onMap(u) && isCombatUnit(u)).map((u) => u.hex!));
  for (const hex of enemy) {
    if (s.barragedHexes.includes(hex)) continue;
    const t: BarrageTarget = { hex, arts: arts.filter((u) => !artilleryIssue(s, u, hex, rules)), ships: ships.filter((x) => !shipIssue(s, x, hex)) };
    if (t.arts.length || t.ships.length) out.set(hex, t);
  }
  // 18.3c: 적 함선만 있는 헥스(바다 등)도 함포 대함 사격 목표 — 지상 목표 턴 제한(18.3a B)은 대함에 해당 없음
  for (const x of s.ships) {
    if (x.side === side || x.dead || !x.hex || x.hex.includes(':') || out.has(x.hex)) continue;
    const by = ships.filter((f) => !f.firedPhase && hexDistance(f.hex!, x.hex!) <= f.range);
    if (by.length && ['mv.barrage', 're.barrage', 'ex.barrage'].includes(currentStep(s.pos).id)) out.set(x.hex, { hex: x.hex, arts: [], ships: by });
  }
  return out;
}
