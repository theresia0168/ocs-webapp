// Sicily II 시나리오 5 (규칙서 6.0): 상륙정과 공수 수송기가 이미 도착한 채로 시작한다.
// 시나리오 생성(scenarios/sicily2-build.ts)이 '상륙 대기'·'공수 강하 대기'를 s.sicily에 남기고,
// 첫 이동 페이즈에 전투기 소탕·함선 이동을 마친 뒤 ALT 상륙(18.5)과 공수 강하(요격 14.5·대공 14.4 → 3.3e 산개·성공 굴림)로 판정한다.
// 엔진 훅으로 꽂힌다: titleCommand('landPending'·'dropPending'·'landAll'·'dropAll'·'allPending'), titleTodos(할 일 패널), titleTrays(대기 칸), blockAdvance(판정 전 진행 금지).

import * as A from '../../engine/air';
import * as C from '../../engine/combat';
import { enemyNonCombatAt, logp, notify, RuleError, unitById, type GameRules, type GameState, type NoticeStep, type TitleTodo } from '../../engine/game';
import { hexDistance, type HexId } from '../../engine/hexgrid';
import * as L from '../../engine/logistics';
import { currentStep, phasingSide } from '../../engine/sequence';
import type { Ctx } from '../../engine/supply';
import { airFace, face, fmtTokens } from '../../engine/units';
import { sicily, sicilyPeek, type PendingDrop, type PendingLanding } from './state';

const pendingL = (s: GameState): PendingLanding[] => sicilyPeek(s).pendingLandings ?? [];
const pendingD = (s: GameState): PendingDrop[] => sicilyPeek(s).pendingDrops ?? [];
/** 코어 LST 항구(logistics.ts)와 같은 페이즈 키 — 전환한 페이즈에는 항구가 작동하지 않음 (18.4f E) */
const phaseKey = (s: GameState) => `${s.pos.turn}:${s.pos.playerTurn}:${currentStep(s.pos).phase}`;

/** 같은 페이즈에 상륙 ALT를 통과한 LST들 (아직 항구로 바꾸지 않음) */
function sameRollLsts(s: GameState) {
  const m = sicilyPeek(s).lstSameRoll ?? {};
  const k = phaseKey(s);
  return s.ships.filter((x) => m[x.id] === k && !x.dead && !x.portDeployed && x.hex);
}

/** 18.4f: 상륙 때 굴린 ALT로 LST를 항구로 전환 (다시 굴리지 않음). 남은 SP는 같은 굴림으로 내려 그 헥스 저장소로 */
export function lstPortSameRoll(s: GameState, ctx: Ctx, lcId: string): void {
  const lc = sameRollLsts(s).find((x) => x.id === lcId);
  if (!lc) throw new RuleError('이번 이동 페이즈에 상륙 ALT를 통과한 LST가 아님 — 다른 때는 일반 LST 항구 전환(새 ALT 굴림, 18.4f)');
  const hex = lc.hex!;
  const h = ctx.map.hex(hex);
  if (h?.features.port || h?.features.ports || s.ships.some((x) => x !== lc && x.portDeployed && !x.dead && x.hex === hex)) throw new RuleError('다른 항구가 있는 헥스에서는 전환 불가 (18.4f F)');
  delete sicily(s).lstSameRoll![lc.id];
  const t = lc.cargoTokens ?? 0;
  if (t > 0) { s.dumps.push({ id: `D${s.nextId++}`, side: lc.side, hex, tokens: t }); lc.cargoTokens = 0; logp(s, `  ${lc.name}의 보급 ${fmtTokens(t)}을 ${hex}에 내림 (18.4f — 같은 ALT 굴림)`); }
  lc.portDeployed = true; lc.deployedAt = phaseKey(s);
  logp(s, `${lc.name}: ${hex}에 LST 항구 — 상륙 ALT 굴림을 그대로 씀 (18.4f, 1 SP 항구 · 이 페이즈에는 작동 안 함)`);
  notify(s, `LST 항구 전환 — ${hex}`, ['상륙 때 굴린 ALT를 그대로 써서 다시 굴리지 않습니다 (18.4f).', '1 SP 항구가 되어 보급원이 됩니다 (18.4f D).', '이 페이즈에는 해상 수송·다른 ALT에 쓸 수 없음 (E)']);
}

/** 대기 중인 상륙을 ALT로 판정 (18.5). s는 복사본 */
export function resolveLanding(s: GameState, ctx: Ctx, hex: HexId): void {
  if (sicilyPeek(s).s5?.shipsDone === false) throw new RuleError('먼저 함선 이동(과 전투기 소탕)을 마치세요 — 그 뒤에 ALT 굴림 (규칙서 6.0 시나리오 5)');
  const list = sicily(s).pendingLandings ?? [];
  const i = list.findIndex((x) => x.hex === hex);
  if (i < 0) throw new RuleError('대기 중인 상륙이 없음');
  if (currentStep(s.pos).id !== 'mv.move') throw new RuleError('ALT 상륙은 이동 페이즈에만 (18.5d)');
  const pl = list[i]!;
  list.splice(i, 1);
  // 짐을 실은 상륙정 하나로 판정 (상륙정이 없으면 DUKW만의 상륙 — 임시 상륙정)
  let lc = s.ships.find((x) => x.id === pl.lcIds[0]);
  let temp = false;
  if (!lc) {
    temp = true;
    lc = { id: `tmpLC${s.nextId++}`, side: pl.side, name: 'DUKW 상륙', kind: 'landingCraft', barrage: 0, barrageDamaged: 0, range: 0, flak: 0, protection: 1, slow: true, damaged: false, dg: false, hex, mpSpent: 0, firedGroundTurn: null, firedPhase: false, capacity: 0, dead: false } as GameState['ships'][number];
    s.ships.push(lc);
  }
  // 18.4e: DUKW는 같은 ALT 굴림으로 트럭(수송 포인트)이 되어 SP를 해안으로 나름 — 실을 수 있는 만큼 DUKW에, 나머지는 상륙정에
  const dukws = pl.unitIds.map((id) => unitById(s, id)).filter((u) => /DUKW/.test(u.name));
  let left = pl.tokens;
  const onDukw = new Map<string, number>();
  for (const d of dukws) { const t = Math.min(left, Math.round((d.points ?? 1) * 4)); if (t > 0) { onDukw.set(d.id, t); left -= t; } }
  // 배치표의 DUKW는 같은 줄의 코만도·레인저·해병과 SP를 싣는다 — 그 묶음의 '상륙정'은 DUKW (QA s8 L2).
  // 사단 묶음과 따로 굴려, DUKW 묶음의 혼합·실패가 사단을 실은 상륙정 포인트를 깎지 않게 (18.5f B·C)
  const small = (id: string) => /\b(Cdo|Rngr|Ranger|SAS|SRS|RM)\b/.test(unitById(s, id).name);
  const dukwLoad = !temp && dukws.length ? pl.unitIds.filter((id) => dukws.some((d) => d.id === id) || small(id)) : [];
  const lcLoad = pl.unitIds.filter((id) => !dukwLoad.includes(id));
  lc.hex = hex; lc.cargoUnits = dukwLoad.length && lcLoad.length ? lcLoad : [...pl.unitIds]; lc.cargoTokens = left;
  const logStart = s.log.length;
  const alt = L.amphibiousLanding(s, ctx, lc.id, hex);
  if (dukwLoad.length && lcLoad.length) {
    const tmp = { id: `tmpLC${s.nextId++}`, side: pl.side, name: 'DUKW', kind: 'landingCraft', barrage: 0, barrageDamaged: 0, range: 0, flak: 0, protection: 1, slow: true, damaged: false, dg: false, hex, mpSpent: 0, firedGroundTurn: null, firedPhase: false, capacity: 0, dead: false, cargoUnits: dukwLoad, cargoTokens: 0 } as GameState['ships'][number];
    s.ships.push(tmp);
    const a2 = L.amphibiousLanding(s, ctx, tmp.id, hex);
    s.ships = s.ships.filter((x) => x !== tmp);
    alt.rolls.push(...a2.rolls);
  }
  // 18.4e A: DUKW는 상륙정처럼 ALT 결과를 따름 — 실패·혼합 묶음에 든 DUKW는 실린 보급과 함께 잃음 (ALT 표: LC destroyed)
  for (const r of alt.rolls) if (r.res !== 'ok') for (const id of r.unitIds) {
    const d = unitById(s, id);
    if (/DUKW/.test(d.name) && !d.dead) { d.dead = true; d.hex = null; logp(s, `  ✖ ${d.name} (DUKW) — ALT ${r.res === 'fail' ? '실패' : '혼합'}, 상륙정처럼 파괴 (18.4e A)`); }
  }
  for (const [id, t] of onDukw) {
    const d = unitById(s, id);
    if (d.dead) {
      // DUKW는 그 묶음의 상륙정 — 상륙정은 파괴돼도 화물(SP 포함)은 실패에서만 절반을 잃음 (ALT 표, 사용자 판정 2026-12-02)
      const fail = alt.rolls.some((r) => r.res === 'fail' && r.unitIds.includes(id));
      const lost = fail ? Math.floor(t / 2) : 0;
      if (lost) { alt.lostT += lost; logp(s, `  ${d.name}에 실린 보급 ${lost}T 상실 (실패 — 화물 절반, 18.5f C)`); }
      if (t - lost > 0) { s.dumps.push({ id: `D${s.nextId++}`, side: pl.side, hex, tokens: t - lost }); alt.beachT += t - lost; logp(s, `  ${d.name} 파괴 — 살아남은 보급 ${t - lost}T는 ${hex}에 저장소로 남음`); }
      continue;
    }
    s.dumps.push({ id: `D${s.nextId++}`, side: pl.side, hex: null, tokens: t, onUnitId: d.id });
    logp(s, `  ${d.name}: 트럭으로 바뀌어 보급 ${t}T를 해안에 (18.4e)`);
  }
  // 같은 상륙의 다른 상륙정: 파괴된 묶음 수만큼 (전부 파괴면 전부)
  const others = pl.lcIds.slice(1).map((id) => s.ships.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x && !x.dead);
  const killN = lc.dead ? others.length : Math.round((others.length * alt.lost) / Math.max(1, alt.loads));
  for (const o of others.slice(0, killN)) { o.dead = true; o.hex = null; logp(s, `  ${o.name} 파괴 (ALT)`); }
  // 18.4f: LST는 짐을 내린 그 ALT 굴림으로 항구 전환할 수 있다 — 살아남은 LST를 기억해 두고 다시 굴리지 않게
  for (const x of [lc, ...others]) if (!x.dead && /LST/.test(x.name)) { x.hex = hex; (sicily(s).lstSameRoll ??= {})[x.id] = phaseKey(s); }
  // 성공한 상륙의 SP는 해안 헥스의 상륙정에 남음 (18.5e)
  if (temp) { for (const d of s.dumps) if (d.onUnitId === lc.id) { d.onUnitId = undefined; d.hex = hex; } s.ships = s.ships.filter((x) => x !== lc); }
  // 9.14f: 상륙한 공격 가능 유닛이 적 비전투 유닛·저장소·항공 기지·항구가 있는 헥스에 들어가면 노획 (코어 'land'와 같음)
  if (s.units.some((u) => u.hex === hex && u.side === pl.side && !u.dead && face(u).attackCapable) && enemyNonCombatAt(s, ctx.map, hex, pl.side)) C.specializedCombat(s, ctx, hex, pl.side, false);
  const lines = s.log.slice(logStart).filter((l) => l.startsWith('ALT') || l.includes('✖') || l.includes('보급'));
  const RES_KO = { ok: '성공', mixed: '혼합 — 상륙정 파괴, 유닛 DG', fail: '실패 — 상륙정과 화물(유닛·SP) 절반 파괴, 유닛 DG' } as const;
  const TER_KO: Record<string, string> = { open: '개활지', village: '마을', lowhills: '낮은 구릉', hills: '구릉', rough: '험지·산지', city: '도시', port: '항구' };
  const steps: NoticeStep[] = alt.rolls.map((r, k) => ({
    hex, unitIds: r.unitIds, place: `${hex} 상륙 (ALT${alt.rolls.length > 1 ? ` ${k + 1}/${alt.rolls.length}` : ''}) · ${r.units.join(', ') || '보급만'}`,
    dice: r.dice, mod: `${r.drm ? `수정 ${r.drm > 0 ? '+' : ''}${r.drm}${r.mods ? ` (${r.mods})` : ''} = ${r.total}` : `= ${r.total}`} · ALT 표 ${TER_KO[r.terrain] ?? r.terrain}`,
    result: RES_KO[r.res], detail: [r.killed.length ? `제거: ${r.killed.join(', ')}` : '', k === alt.rolls.length - 1 && (alt.keptT || alt.lostT || alt.beachT) ? `보급: ${[alt.keptT ? `상륙정에 남음 ${alt.keptT}T` : '', alt.beachT ? `해안 저장소 ${alt.beachT}T` : '', alt.lostT ? `상실 ${alt.lostT}T` : ''].filter(Boolean).join(', ')}` : ''].filter(Boolean).join(' · ') || undefined,
    severity: r.res === 'ok' ? 0 : r.res === 'mixed' ? 2 : 3,
  }));
  notify(s, `ALT 상륙 판정 — ${hex}`, lines, 'roll', steps);
}

/**
 * 이미 놓인 공수 임무를 판정 (요격 14.5·대공 14.4 → 산개·성공 굴림). s는 복사본.
 * 요격할 수 있는 방어측 전투기가 있으면 방어측이 고를 때까지 멈춘다 (interceptor 없이 부르면): 강하는 대기 목록에 남고 s.titleWait.
 * interceptor: 고른 전투기 id, null = 요격 안 함, 'auto' = 가장 센 전투기 (자동 진행용)
 */
export function resolveDrop(s: GameState, ctx: Ctx, hex: HexId, interceptor?: string | null | 'auto'): boolean {
  const list = sicily(s).pendingDrops ?? [];
  const i = list.findIndex((x) => x.hex === hex);
  if (i < 0) throw new RuleError('대기 중인 공수 강하가 없음');
  if (currentStep(s.pos).id !== 'mv.move') throw new RuleError('유닛 공수는 이동 페이즈에만 (14.10b)');
  const pd = list[i]!;
  const planes = pd.aircraftIds.map((id) => s.aircraft.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a && !a.dead);
  const en = pd.side === 'axis' ? 'allied' : 'axis';
  if (interceptor === undefined && planes.length) {
    const cand = A.interceptCandidates(s, ctx, pd.side, hex, 'drop');
    if (cand.length) {
      sicily(s).dropIntercept = { hex, candidates: cand.map((a) => a.id) };
      s.titleWait = { side: en, text: `공수 강하 ${hex}: 방어측(${en === 'axis' ? '추축' : '연합'})의 요격 결정을 먼저 기다리세요 (14.5)` };
      logp(s, `공수 강하 ${hex}: 방어측(${en === 'axis' ? '추축' : '연합'}) 결정 대기 — 경계 영공 안, 전투기 ${cand.length}기로 가로챌 수 있음 (14.5)`);
      return false;
    }
  }
  // 방어측이 고른 요격기: 라운드마다 고르는 공중전 (14.3e) — 끝나면 afterTitleAirCombat → finishDrop
  const icptA = interceptor && interceptor !== 'auto' ? s.aircraft.find((a) => a.id === interceptor) ?? null : null;
  if (icptA && planes.length) {
    A.startTitleIntercept(s, ctx, pd.side, icptA, planes, hex, 'drop', DROP_COMBAT, { hex });
    return !s.airCombat && !pendingD(s).some((x) => x.hex === hex) ? true : false;
  }
  finishDrop(s, ctx, hex, [], interceptor === null ? null : 'auto');
  return true;
}

/** 공중전 뒤(또는 요격 없이) 강하 마무리: 대공(14.4) → 이탈·감소한 수송량만큼 화물 귀환·상실 → 산개·성공 굴림 */
function finishDrop(s: GameState, ctx: Ctx, hex: HexId, abortedIds: string[], interceptor: 'auto' | null): void {
  const list = sicily(s).pendingDrops ?? [];
  const i = list.findIndex((x) => x.hex === hex);
  if (i < 0) return;
  const pd = list[i]!;
  list.splice(i, 1);
  const all = pd.aircraftIds.map((id) => s.aircraft.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a);
  let units = pd.unitIds.map((id) => unitById(s, id));
  // 요격(14.5)·대공(14.4): 이탈한 수송기의 화물은 기지로 돌아가고, 대공으로 줄어든 수송량만큼 화물을 잃는다 (14.4g, 화물 쪽으로 반올림)
  const cap = (l: typeof all) => l.reduce((x, a) => x + (a.dead ? 0 : airFace(a).capacityT ?? 0), 0);
  const cap0 = all.reduce((x, a) => x + (airFace(a).capacityT ?? 0), 0);
  const aborted: typeof all = all.filter((a) => abortedIds.includes(a.id) && !a.dead);
  const flying = all.filter((a) => !a.dead && !abortedIds.includes(a.id));
  const logStart = s.log.length;
  const alive = flying.length ? A.defendMission(s, ctx, pd.side, flying, hex, 'drop', interceptor, (a) => { aborted.push(a); }) : [];
  if (cap0 > 0 && all.length) {
    const n = units.length;
    const back = Math.floor((n * cap(aborted)) / cap0);
    const lost = Math.floor((n * Math.max(0, cap0 - cap(aborted) - cap(alive))) / cap0);
    const home = aborted[0]?.base ? (ctx.rules.airBaseBox?.[aborted[0].base] ?? aborted[0].base) : null;
    for (const u of units.slice(n - back)) { u.hex = home; logp(s, `  ${u.name}: 수송기 이탈 → ${home ?? '기지'}로 돌아감 (14.5)`); }
    units = units.slice(0, n - back);
    for (const u of units.slice(units.length - lost)) { u.dead = true; u.hex = null; logp(s, `  ✖ ${u.name}: 대공으로 수송량 감소 → 화물 상실 (14.4g)`); }
    units = units.slice(0, units.length - lost);
    const lines = s.log.slice(logStart);
    if (lines.length) notify(s, `공수 강하 ${hex}: 요격·대공`, lines, 'roll');
  }
  A.dropUnitsAt(s, ctx, pd.side, hex, units, (u) => /Gldr/.test(u.name));
  // 14.1c: 임무를 마친 수송기는 기지로 돌아가 비활성
  for (const id of pd.aircraftIds) { const a = s.aircraft.find((x) => x.id === id); if (a) { a.flown = true; if (!a.dead) a.active = false; } }
}

/** 공수 강하 요격 공중전의 표지 (AirCombatState.mission.title) */
export const DROP_COMBAT = 'sicily2.drop';

/** 엔진 훅: 공수 강하 요격 공중전이 끝나면 강하를 마무리 */
export const afterTitleAirCombat: NonNullable<GameRules['afterTitleAirCombat']> = (s, ctx, title, data, _survivors, aborted) => {
  if (title !== DROP_COMBAT) return;
  finishDrop(s, ctx, (data as { hex: string }).hex, aborted, null);
};

/** 방어측 요격 결정 (14.5): 고른 전투기(없으면 요격 안 함)로 기다리던 강하를 판정 */
export function chooseDropIntercept(s: GameState, ctx: Ctx, fighterId: string | null): void {
  const w = sicily(s).dropIntercept;
  if (!w) throw new RuleError('요격 결정을 기다리는 공수 강하가 없음');
  if (fighterId) {
    if (!w.candidates.includes(fighterId)) throw new RuleError('경계 영공이 목표에 닿는 활성 전투기만 요격할 수 있음 (14.5)');
    const a = s.aircraft.find((x) => x.id === fighterId);
    if (!a || a.dead || !a.active) throw new RuleError('활성 전투기가 아님');
  }
  sicily(s).dropIntercept = undefined;
  s.titleWait = null;
  if (!fighterId) logp(s, `  방어측: 요격하지 않음 (14.5)`);
  resolveDrop(s, ctx, w.hex, fighterId);
}

/** 남은 상륙·공수 대기를 모두 차례로 판정하고, 알림을 하나로 묶는다 (시작 항구 피해처럼 한 곳씩 보여 줌) */
export function resolveAll(s: GameState, ctx: Ctx, only?: 'land' | 'drop'): void {
  const n0 = s.notices?.length ?? 0;
  const ls = only === 'drop' ? [] : pendingL(s).map((p) => p.hex), ds = only === 'land' ? [] : pendingD(s).map((p) => p.hex);
  if (!ls.length && !ds.length) throw new RuleError(only === 'land' ? '판정할 상륙 대기가 없음' : only === 'drop' ? '판정할 공수 강하 대기가 없음' : '판정할 상륙·공수 대기가 없음');
  for (const h of ls) resolveLanding(s, ctx, h);
  for (const h of ds) if (!resolveDrop(s, ctx, h)) break; // 방어측 요격 결정이 필요하면 거기서 멈춤
  const added = (s.notices ?? []).slice(n0);
  if (added.length > 1) {
    s.notices = [...(s.notices ?? []).slice(0, n0), {
      title: only === 'land' ? 'ALT 상륙 판정 (규칙서 6.0, 18.5)' : only === 'drop' ? '공수 강하 판정 (규칙서 6.0, 3.3e)' : `상륙·공수 판정 (규칙서 6.0, 18.5, 3.3e)`, tone: 'roll',
      lines: added.flatMap((x) => [`— ${x.title}`, ...x.lines]),
      steps: added.flatMap((x) => x.steps ?? []),
    }];
  }
}

export const scenario5Commands: Record<string, (s: GameState, ctx: Ctx, args: unknown[]) => void> = {
  landPending: (s, ctx, [hex]) => resolveLanding(s, ctx, String(hex)),
  dropPending: (s, ctx, [hex]) => { resolveDrop(s, ctx, String(hex)); },
  dropIntercept: (s, ctx, [fighterId]) => chooseDropIntercept(s, ctx, fighterId ? String(fighterId) : null),
  allPending: (s, ctx) => resolveAll(s, ctx),
  s5ShipsDone: (s) => { const x = sicily(s).s5; if (!x) throw new RuleError('시나리오 5 시작 순서가 아님'); x.shipsDone = true; logp(s, '시나리오 5: 함선 이동·전투기 소탕 마침 → ALT 상륙 판정 (규칙서 6.0)'); },
  landAll: (s, ctx) => resolveAll(s, ctx, 'land'),
  lstPortLanded: (s, ctx, [lcId]) => lstPortSameRoll(s, ctx, String(lcId)),
  dropAll: (s, ctx) => resolveAll(s, ctx, 'drop'),
};

/** 판정하지 않으면 그 유닛과 SP가 지도에 올라오지 못하므로 다음 단계로 못 넘어감 */
export const scenario5Block: NonNullable<GameRules['blockAdvance']> = (s) => {
  const nl = pendingL(s).length, nd = pendingD(s).length;
  if (currentStep(s.pos).id !== 'mv.move' || (!nl && !nd)) return null;
  return `시나리오 5: 상륙 대기 ${nl}곳·공수 강하 대기 ${nd}곳을 먼저 판정하세요 (헥스·유닛 탭의 할 일 — 판정하지 않으면 그 유닛과 SP가 지도에 올라오지 못함)`;
};

/** 상륙 헥스의 사거리 안 연합 함포 합 (ALT 보정과 같은 셈 — index.ts altModifiers) */
function navalBp(s: GameState, hex: HexId): number {
  return s.ships.filter((x) => x.side === 'allied' && !x.dead && x.hex && !x.hex.startsWith('box:') && hexDistance(x.hex, hex) <= x.range).reduce((a, x) => a + (x.damaged ? x.barrageDamaged : x.barrage), 0);
}

/** 시나리오 5 시작 순서 안내 (할 일 패널 맨 위). 배치부터 첫 연합 이동 단계가 끝날 때까지 */
function roadmap(s: GameState): TitleTodo[] {
  const x = sicilyPeek(s);
  if (!x.s5) return [];
  const sp = s.setupPhase;
  const inSetup = !!sp && sp.idx < sp.order.length;
  const first = s.pos.turn === (s.scenario?.startTurn ?? 1) && phasingSide(s.pos) === 'allied' && s.pos.playerTurn === 1;
  const id = currentStep(s.pos).id;
  if (!sp && !(first && id === 'mv.move')) return [];
  const axisIdx = sp ? sp.order.indexOf('axis') : -1;
  const axisDone = !inSetup || (sp!.idx > axisIdx);
  const actDone = !sp && !(s.airActivation && !s.airActivation.done);
  const ls = (x.pendingLandings ?? []).length, ds = (x.pendingDrops ?? []).length;
  const st: Array<{ text: string; done: boolean; opt?: boolean }> = [
    { text: `추축 배치: 항공기를 기지에${x.axisDeploy ? ', 4.4 편제 헥스 기록' : ''}`, done: axisDone },
    { text: '연합 배치: 남은 항공기를 기지에', done: !inSetup },
    { text: '활성 추축 항공 정하기 (주사위 — 시나리오 특별 규칙)', done: actDone },
    { text: '함선 이동 (전투기 소탕은 선택)', done: x.s5.shipsDone },
    { text: `ALT 상륙 판정${ls ? ` ${ls}곳` : ''}`, done: x.s5.shipsDone && !ls },
    { text: `공수 강하 판정${ds ? ` ${ds}곳` : ''}`, done: x.s5.shipsDone && !ds },
    { text: '상륙 후 이동(MA 1/2)과 나머지 이동 → 다음 단계', done: false },
  ];
  const now = st.findIndex((y) => !y.done);
  return [{ text: '시나리오 5 시작 순서 (규칙서 6.0)', buttons: [], steps: st.map((y, i) => ({ text: y.text, opt: y.opt, state: y.done ? 'done' : i === now ? 'now' : 'todo' })) }];
}

export const scenario5Todos: NonNullable<GameRules['titleTodos']> = (s, ctx) => {
  const w = sicilyPeek(s).dropIntercept;
  if (w && s.titleWait) {
    const fighters = w.candidates.map((id) => s.aircraft.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a && !a.dead && a.active);
    return [{
      side: s.titleWait.side,
      text: `▶ ${s.titleWait.side === 'axis' ? '추축' : '연합'} 결정: 공수 강하 ${w.hex}를 요격할 전투기를 고르세요 (14.5). 요격 뒤 대공(14.4)·산개·성공 굴림`,
      intercept: { target: w.hex, candidates: fighters.map((a) => a.id) },
      buttons: [
        ...fighters.map((a) => ({ label: `${a.name} (공중전 ${airFace(a).airCombat})로 요격`, cmd: 'dropIntercept', args: [a.id], aircraft: a.id })),
        { label: '요격 안 함', cmd: 'dropIntercept', args: [''] },
      ],
    }];
  }
  const ls = pendingL(s), ds = pendingD(s);
  const road = [...roadmap(s)];
  // 18.4f: 상륙 ALT를 통과한 LST — 같은 굴림으로 항구 전환 (이동 페이즈 안에서만)
  const lsts = currentStep(s.pos).id === 'mv.move' && !s.setupPhase ? sameRollLsts(s) : [];
  if (lsts.length) road.push({
    side: lsts[0]!.side,
    text: `LST ${lsts.length}척이 상륙 ALT를 통과 — 원하면 같은 굴림으로 1 SP 항구로 전환 (18.4f, 다시 굴리지 않음)`,
    note: '이 이동 페이즈가 끝나면 이 기회는 사라지고, 나중 전환은 새 ALT 굴림이 필요합니다. 실린 SP는 그 헥스에 내립니다',
    buttons: lsts.map((x) => ({ label: `${x.name} @${x.hex} → LST 항구${x.cargoTokens ? ` (보급 ${fmtTokens(x.cargoTokens)} 내림)` : ''}`, cmd: 'lstPortLanded', args: [x.id], hexes: [x.hex!] })),
  });
  if ((!ls.length && !ds.length) || currentStep(s.pos).id !== 'mv.move' || s.setupPhase) return road;
  // 규칙서 6.0 시나리오 5: 전투기 소탕·다른 함선 이동을 마친 뒤 ALT 상륙, 추축 F형 전투기를 소탕한 뒤 공수 강하 — 시작하자마자 판정할 필요는 없음
  const threats = ds.map((p) => ({ p, cand: A.interceptCandidates(s, ctx, p.side, p.hex, 'drop') }));
  const allCand = [...new Set(threats.flatMap((x) => x.cand.map((a) => a.id)))];
  const basesOf = (l: { base?: string | null }[]) => [...new Set(l.map((a) => a.base).filter(Boolean))].join('·');
  const threatLine = threats.map(({ p, cand }) => `${p.hex}: ${cand.length ? `요격 가능 추축 전투기 ${cand.length}기 (기지 ${basesOf(cand)})` : '요격 가능 전투기 없음'}`).join(' / ');
  const dropWarn = (n: number) => (n ? ` — ⚠ 요격 가능 ${n}기 남음` : '');
  const out: TitleTodo[] = [...road];
  const shipsDone = sicilyPeek(s).s5?.shipsDone !== false;
  if (!shipsDone) {
    const fire = ls.map((p) => ({ hex: p.hex, bp: navalBp(s, p.hex) }));
    const ok = fire.filter((f) => f.bp >= 25).length;
    const at = new Map<string, number>();
    for (const x of s.ships) if (x.side === 'allied' && !x.dead && x.kind !== 'landingCraft' && x.hex && !x.hex.startsWith('box:') && x.arrivesTurn === undefined) at.set(x.hex, (at.get(x.hex) ?? 0) + 1);
    const where = [...at].map(([h, n]) => `${h}에 ${n}척`).join(', ');
    out.push({
      side: 'allied',
      text: `▶ 4. 함선 이동: 전함·순양함·구축함을 상륙 해안 가까이 옮기세요 (지금 ${where || '지도 위 함선 없음'}). 상륙 헥스의 사거리 안 함포가 25 이상이면 ALT +1 — 지금 ${ok}/${fire.length}곳`,
      buttons: [{ label: '함선 이동·소탕 마침 → ALT 판정으로 ▶', title: '규칙서 6.0: 전투기 소탕과 다른 함선 이동을 마친 뒤에 ALT 굴림', cmd: 's5ShipsDone', args: [] }],
      note: `상륙 헥스별 사거리 안 함포: ${fire.map((f) => `${f.hex} ${f.bp}${f.bp >= 25 ? ' ✓' : ''}`).join(', ')}. 규칙서 6.0: 상륙정은 이미 이동을 마쳤고, 전투기 소탕과 다른 함선 이동을 마친 뒤에 ALT 굴림과 상륙 후 이동을 합니다. 전투기 소탕(14.6)은 선택 — 공수 강하 전에 추축 F형 전투기를 소탕해 두라고 적혀 있습니다. 지금 ${threatLine}`,
      intercept: allCand.length ? { target: threats.find((x) => x.cand.length)!.p.hex, candidates: allCand } : undefined,
    });
    return out;
  }
  if (ls.length) out.push({
    text: `▶ 5. ALT 상륙 ${ls.length}곳 판정 (18.5)`,
    note: '규칙서 6.0: 전투기 소탕과 다른 함선 이동을 마친 뒤에 ALT 굴림과 상륙 후 이동을 합니다',
    buttons: [{ label: `ALT 상륙 ${ls.length}곳 판정 ▶`, title: '3 RE마다 2d6. 한 곳씩 화면을 옮기며 보여 줍니다', cmd: 'landAll', args: [], hexes: ls.map((p) => p.hex) }],
    more: ls.length > 1 ? { label: '한 곳씩', buttons: ls.map((p) => ({ label: `${p.hex} (${p.unitIds.length}유닛${p.tokens ? `, ${fmtTokens(p.tokens)}` : ''})`, cmd: 'landPending', args: [p.hex] })) } : undefined,
  });
  if (ds.length) out.push({
    text: `▶ 6. 공수 강하 ${ds.length}곳 판정 (화물과 함께 이미 놓여 있음): 요격(14.5) → 대공(14.4) → 산개·성공 굴림(3.3e)`,
    buttons: [{ label: `공수 강하 ${ds.length}곳 판정 ▶${dropWarn(allCand.length)}`, cmd: 'dropAll', args: [], hexes: ds.map((p) => p.hex) }],
    more: ds.length > 1 ? { label: '한 곳씩', buttons: threats.map(({ p, cand }) => ({ label: `${p.hex} (${p.unitIds.length}유닛)${dropWarn(cand.length)}`, cmd: 'dropPending', args: [p.hex] })) } : undefined,
    note: `규칙서 6.0: 이 강하를 판정하기 전에 추축 F형 전투기를 소탕해 둘 필요가 있다고 적혀 있습니다 (전투기 소탕 14.6, 하든 안 하든 플레이어 선택). 지금 ${threatLine}${allCand.length ? ' — 지도에 강조' : ''}. 이동 페이즈를 마치기 전에 판정해야 합니다`,
    // 지도에 강하 목표와 요격 가능한 추축 전투기의 기지·경계 영공 강조
    intercept: allCand.length ? { target: threats.find((x) => x.cand.length)!.p.hex, candidates: allCand } : undefined,
  });
  return out;
};

/** 지도 아래 대기 칸: 판정 전의 상륙 화물·공수 유닛 (SP 양은 그 진영에게만) */
export const scenario5Trays: NonNullable<GameRules['titleTrays']> = (s, viewer) => [
  ...pendingL(s).map((p) => ({ place: `pland:${p.hex}`, title: `상륙 대기 ${p.hex}${p.tokens && (!viewer || viewer === p.side) ? ` · ${fmtTokens(p.tokens)}` : ''}`, side: p.side, unitIds: p.unitIds })),
  ...pendingD(s).map((p) => ({ place: `pdrop:${p.hex}`, title: `공수 강하 대기 ${p.hex}`, side: p.side, unitIds: p.unitIds })),
];
