// 실제 Sicily II 카운터로 가상 전투를 100번 끝까지 진행하며 전투 절차(9.0)의 불변식을 검사한다.
// 공격측·방어측·지형·AR·보급·진지·옵션 선택·후퇴 도착지·전진을 무작위로 (시드 고정) 바꿔 가며.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MapData, type HexRecord, type TerrainFile } from '../../src/engine/mapdata';
import { autoSetupAll, beginGame, RuleError, type GameState } from '../../src/engine/state';
import { applyCommand, cmd } from '../../src/engine/commands';
import { PLAYER_TURN } from '../../src/engine/sequence';
import type { Ctx } from '../../src/engine/supply';
import { SICILY2_RULES } from '../../src/rules/sicily2';
import { hexDistance } from '../../src/engine/hexgrid';
import { combatUnitsAt } from '../../src/engine/game';
import type { Side } from '../../src/engine/units';
import { effectiveAR, face, isCombatUnit, stepsLeft } from '../../src/engine/units';
import { COMBAT_COLUMNS, COMBAT_TABLE, SURPRISE } from '../../src/rules/ocs43-charts';
import { attackSupplyNeed, oddsColumn, retreatOptions } from '../../src/engine/combat';

const read = <T,>(p: string): T => JSON.parse(readFileSync(p, 'utf-8')) as T;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const other = (s: Side): Side => (s === 'allied' ? 'axis' : 'allied');

/** 시드 고정 난수 (테스트 쪽 선택용 — 엔진 주사위는 엔진 rng) */
function rng(seed: number) {
  let a = seed >>> 0;
  const f = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { f, int: (n: number) => Math.floor(f() * n), pick: <T,>(xs: T[]): T => xs[Math.floor(f() * xs.length)]!, chance: (p: number) => f() < p };
}

it('실제 유닛으로 가상 전투 100회: 판정·손실 분배·후퇴·전진·돌파·보급 불변식', async () => {
  const { buildSicily2Scenario } = await import('../../src/scenarios/sicily2-build');
  const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), read<TerrainFile>('data/sicily2/terrain_types.json'), read<any>('data/sicily2/map_meta.json'));
  const ctx: Ctx = { map, rules: SICILY2_RULES };
  const base: GameState = autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read<any>('data/sicily2/scenarios/sicily2-6b.json'), read<any>('data/sicily2/counters.json'), map, { seed: 11 })));
  const pool = (side: Side, atk: boolean) => base.units.filter((u) => u.side === side && isCombatUnit(u) && (!atk || (u.kind === 'combat' && (u.faces.combat ?? u.faces.move).attackCapable)));
  // 플레이 구역 안의 육지 헥스 (주변 육지가 넉넉한 곳)
  const landHexes = [...map.hexes.keys()].filter((h) => map.isLand(h) && !SICILY2_RULES.forbiddenHex?.('allied', h, base) && map.neighbors(h).filter((n) => map.isLand(n)).length >= 4);

  const bad: string[] = [];
  const note: string[] = [];
  const stats = { done: 0, refused: new Map<string, number>(), canceled: 0, results: new Map<string, number>(), atkSurprise: 0, defSurprise: 0, withheld: 0, hog: 0, advance: 0, exploit: 0, retreatA: 0, retreatD: 0, zocLoss: 0, dg2: 0, ignored: 0 };

  /** 한 번의 전투를 끝까지. 같은 seed면 같은 결과여야 함 (결정성 검사용으로 최종 상태 반환) */
  function trial(seed: number, check: boolean): GameState | null {
    const R = rng(seed);
    const s = clone(base);
    s.rng.seed = seed * 7919 + 13;
    s.aircraft = []; s.ships = []; s.dumps = []; s.hedgehogs = []; s.pending = null; s.attackedHexes = [];
    const aSide: Side = seed % 2 ? 'allied' : 'axis', dSide = other(aSide);
    s.pos = { ...s.pos, playerTurn: s.pos.firstPlayer === aSide ? 1 : 2, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'cb.combat') };
    const H = R.pick(landHexes);
    const nbs = map.neighbors(H).filter((n) => map.isLand(n));
    const nAH = R.pick([1, 1, 2, 2, 3]);
    const aHexes: string[] = [];
    while (aHexes.length < nAH) { const n = R.pick(nbs); if (!aHexes.includes(n)) aHexes.push(n); }
    const aIds = new Set<string>(), dIds = new Set<string>();
    const ap = pool(aSide, true), dp = pool(dSide, false);
    for (const h of aHexes) for (let k = R.int(2) + 1; k-- > 0;) aIds.add(R.pick(ap).id);
    for (let k = R.pick([1, 1, 2, 3]); k-- > 0;) dIds.add(R.pick(dp).id);
    const aHexOf = new Map<string, string>();
    [...aIds].forEach((id, i) => aHexOf.set(id, aHexes[i % aHexes.length]!));
    for (const u of s.units) {
      if (aIds.has(u.id) || dIds.has(u.id)) {
        u.dead = false; delete (u as any).arrivesTurn; u.attacked = false; u.moved = false; u.outOfSupply = false; u.internal = 'ok';
        u.hex = aIds.has(u.id) ? aHexOf.get(u.id)! : H;
        u.orientation = u.faces.combat ? 'combat' : 'move';
        u.stepsLost = u.steps > 1 && R.chance(0.5) ? 1 : 0;
        u.mode = aIds.has(u.id) ? null : R.pick([null, null, null, 'dg', 'reserve'] as const);
      } else u.dead = true;
    }
    for (const h of aHexes) s.dumps.push({ id: `da${h}`, side: aSide, hex: h, tokens: R.pick([0, 4, 8, 20]) } as any);
    s.dumps.push({ id: 'dd', side: dSide, hex: H, tokens: R.pick([0, 1, 2, 8]) } as any);
    if (R.chance(0.15)) { s.hedgehogs.push({ hex: H, side: dSide, level: R.int(2) + 1, changedTurn: 0 } as any); stats.hog++; }

    const U = (st: GameState, id: string) => st.units.find((u) => u.id === id)!;
    const attackers = [...aIds].map((id) => U(s, id));
    const tok = (st: GameState, side: Side) => st.dumps.filter((d) => d.side === side).reduce((a, d) => a + d.tokens, 0);
    const arA = R.chance(0.5) ? R.pick(attackers).id : undefined;
    let st: GameState;
    try { st = applyCommand(ctx, s, cmd('attack', [...aIds], H, { askDefender: true, arAttacker: arA })); }
    catch (e) { if (!(e instanceof RuleError)) throw e; const k = e.message.replace(/^[^:]*: /, '').slice(0, 40); stats.refused.set(k, (stats.refused.get(k) ?? 0) + 1); return null; }
    const pc = st.pending ?? st.lastCombat;
    if (!pc || (!pc.calc && pc.stage !== 'defSupply')) { stats.canceled++; if (check) note.push(`#${seed}: 선언 직후 ${pc?.stage ?? '취소'} — ${st.log.slice(-2).join(' | ')}`); return null; } // 게임 규칙의 선언 직후 처리 (2.6b 충성도 등)
    const id0 = `#${seed} ${aSide}→${H}`;
    const err = (m: string) => { if (check) bad.push(`${id0}: ${m}`); };
    {
      // 12.4: 공격 스텝당 1T. 저장소가 모자라 내부 비축을 쓴 유닛이 있으면 그만큼 덜 냄 (12.10)
      const paid = tok(s, aSide) - tok(st, aSide);
      const need = attackSupplyNeed(s, ctx, pc.attackerIds.map((i) => U(s, i))); // 선언 직후 처리(2.6b 항복 등)로 빠진 유닛은 내지 않음
      const usedInternal = [...aIds].some((i) => U(st, i).internal !== 'ok');
      if (check && (usedInternal ? paid > need.tokens + 20 : paid !== need.tokens)) err(`공격 보급 ${paid}T 냄, 필요 ${need.tokens}T (12.4)`);
      // 미리보기(attackSupplyNeed)가 말한 내부 비축 사용 유닛 = 실제로 내부 비축을 쓴 유닛
      const realInternal = pc.attackerIds.filter((i) => U(st, i).internal !== U(s, i).internal).map((i) => U(s, i).name).sort();
      if (check && JSON.stringify(realInternal) !== JSON.stringify([...need.internal].sort())) err(`공격 보급 미리보기의 내부 비축 [${need.internal.join(',')}] ≠ 실제 [${realInternal.join(',')}]`);
    }
    // 방어측 보급·AR
    let pay = R.chance(0.75);
    const defs = [...dIds].map((id) => U(st, id)).filter((u) => !u.dead);
    const arD = defs.length && R.chance(0.5) ? R.pick(defs).id : undefined;
    const defTokBefore = tok(st, dSide);
    const pre = st.pending?.pre ?? { defCost: 0, defAvailT: 0, defInternal: [] };
    if (check && st.pending?.stage === 'defSupply' && pre.defCost !== (defs.reduce((a, u) => a + (u.steps > 1 ? Math.max(0, u.re - u.stepsLost) : u.re), 0) <= 1 ? 1 : 2)) err(`방어 보급 비용 ${pre.defCost} (12.4: 1 RE 이하 1T, 아니면 2T)`);
    const s1 = st; // 판정 직전 (손실·후퇴 비교 기준)
    if (st.pending?.stage === 'defSupply') st = applyCommand(ctx, st, cmd('defSupply', pay, arD));
    else pay = false; // 낼 보급이 없어 자동으로 '보급 없음' (autoResolveTrivial)
    if (!pay) stats.withheld++;
    const p = clone(st.pending ?? st.lastCombat!);
    if (!p.calc) { if (check) bad.push(`#${seed}: 판정 내역 없음 (${p.stage})`); return null; }
    const c = p.calc;
    if (check && !pay && tok(st, dSide) !== defTokBefore && s1.pending?.stage === 'defSupply') err('보급을 안 냈는데 방어측 SP가 줄었음 (9.5 B)');
    if (check && pay && pre.defAvailT >= pre.defCost && defTokBefore - tok(st, dSide) !== pre.defCost) err(`방어 보급 ${defTokBefore - tok(st, dSide)}T 냄, 필요 ${pre.defCost}T`);
    if (check && !c.supplied === pay && pre.defAvailT >= pre.defCost) err(`보급 여부 기록이 다름 (낸다=${pay}, 기록=${c.supplied})`);
    // --- 판정 (9.6~9.9)
    if (check) {
      const AU = U(st, c.arA.id), DU = U(st, c.arD.id);
      if (!p.attackerIds.includes(c.arA.id)) err('공격 AR 유닛이 공격 참여 유닛이 아님 (9.6)');
      if (!p.defenderIds.includes(c.arD.id)) err('방어 AR 유닛이 방어 유닛이 아님 (9.6)');
      if (arA && p.attackerIds.includes(arA) && c.arA.id !== arA) err('고른 공격 AR 유닛이 쓰이지 않음');
      if (arD && s1.pending?.stage === 'defSupply' && c.arD.id !== arD) err('고른 방어 AR 유닛이 쓰이지 않음');
      if ((!arA || !p.attackerIds.includes(arA)) && c.arA.ar !== Math.max(...p.attackerIds.map((i) => effectiveAR(U(s, i))))) err('기본 공격 AR = 최고 AR이 아님');
      if (c.drm !== c.arA.ar - c.arD.ar) err(`DRM ${c.drm} ≠ ${c.arA.ar} − ${c.arD.ar}`);
      if (c.arA.ar !== effectiveAR(U(s, c.arA.id)) && AU) err('공격 AR 값이 유닛 AR과 다름');
      if (DU && c.arD.ar !== effectiveAR(U(s, c.arD.id))) err('방어 AR 값이 유닛 AR과 다름 (DG면 −1, 9.6a)');
      const sum = (d: number[]) => d.reduce((a, b) => a + b, 0);
      if (c.sMod !== sum(c.sDice) + c.drm - (c.hog ? 1 : 0)) err(`기습 수정값 ${c.sMod} ≠ ${sum(c.sDice)}+${c.drm}${c.hog ? '−1' : ''} (9.8)`);
      const th = SURPRISE.regular;
      const want = c.sMod >= th.attacker ? 'atk' : c.sMod <= th.defender ? 'def' : null;
      if (c.surprise !== want) err(`기습 판정 ${c.surprise} ≠ ${want} (수정값 ${c.sMod})`);
      if (want && (c.shift < 1 || c.shift > 6)) err(`기습 열 이동 ${c.shift} (1~6이어야)`);
      if (!want && c.shift) err('기습이 없는데 열 이동');
      const cols = COMBAT_COLUMNS[c.cat as keyof typeof COMBAT_COLUMNS];
      const base0 = oddsColumn(c.att, c.def, c.cat as any);
      if (base0.label !== c.odds) err(`승산 표기 ${c.odds} ≠ ${base0.label}`);
      const col = Math.max(0, Math.min(cols.length - 1, base0.col + (want === 'atk' ? c.shift : want === 'def' ? -c.shift : 0)));
      const v = cols[col]!;
      const lbl = v >= 1 ? `${Math.round(v)}:1` : `1:${Math.round(1 / v)}`;
      if (lbl !== c.colLabel) err(`최종 열 ${c.colLabel} ≠ ${lbl}`);
      if (c.cMod !== sum(c.cDice) + c.drm - c.hog) err(`전투 수정값 ${c.cMod} ≠ ${sum(c.cDice)}+${c.drm}−${c.hog} (9.9)`);
      const row = Math.max(1, Math.min(15, c.cMod)) - 1;
      if (COMBAT_TABLE[row]![col] !== p.result.text) err(`결과 ${p.result.text} ≠ 표 ${COMBAT_TABLE[row]![col]} (행 ${row + 1}, ${lbl})`);
      if (c.hog !== (st.hedgehogs.find((h) => h.hex === H)?.level ?? 0)) err('진지 레벨 기록이 다름');
      if (!p.attackerIds.every((i) => U(st, i).attacked)) err('공격 유닛 attacked 표시 없음 (9.1c)');
      if (!st.attackedHexes.includes(H)) err('공격받은 헥스 기록 없음 (9.1c)');
      if (want === 'atk') stats.atkSurprise++; if (want === 'def') stats.defSurprise++;
      stats.results.set(p.result.text, (stats.results.get(p.result.text) ?? 0) + 1);
    }

    // 손실 검사: 9.11b(넘치는 손실 무시), 9.11c(AR 유닛 먼저, 모두 하나씩 잃은 뒤 둘째)
    const lostOf = (before: GameState, after: GameState, ids: string[]) => new Map(ids.map((i) => [i, U(after, i).stepsLost - U(before, i).stepsLost]));
    const checkLoss = (tag: string, before: GameState, after: GameState, ids: string[], arId: string, n: number, extraOk: boolean) => {
      const alive = ids.filter((i) => !U(before, i).dead);
      const avail = alive.reduce((a, i) => a + stepsLeft(U(before, i)), 0);
      const want = Math.min(n, avail);
      const lost = lostOf(before, after, alive);
      const tot = [...lost.values()].reduce((a, b) => a + b, 0);
      if (extraOk ? tot < want : tot !== want) err(`${tag}: 스텝 손실 ${tot}, 결과로는 ${want} (9.11b)`);
      if (extraOk || want === 0) return;
      if (alive.includes(arId) && (lost.get(arId) ?? 0) < 1) err(`${tag}: AR 유닛(${U(before, arId).name}, 손실 전 ${U(before, arId).stepsLost}스텝 잃은 상태)이 첫 스텝을 잃지 않음 (9.11c)`);
      for (const x of alive) for (const y of alive) if ((lost.get(x) ?? 0) >= (lost.get(y) ?? 0) + 2 && !U(after, y).dead) err(`${tag}: ${U(after, x).name} ${lost.get(x)}스텝 vs ${U(after, y).name} ${lost.get(y)}스텝 — 모두 하나씩 잃기 전에 둘째 (9.11c)`);
    };

    // --- 공격측 결과 (9.10b: 공격측 먼저)
    const r = p.result;
    const aBefore = s1;
    const oA = r.attacker.option;
    const aManual = st.pending?.stage === 'attacker';
    const asA = aManual ? R.int(oA + 1) : oA; // 자동 처리는 옵션이 없을 때만
    const order = [...p.attackerIds].sort(() => R.f() - 0.5);
    const startHex = new Map(p.attackerIds.map((i) => [i, U(s1, i).hex]));
    const sA0 = st;
    if (aManual) st = applyCommand(ctx, st, cmd('attackerChoice', { optionAsLoss: asA, lossOrder: order }));
    const logA = st.log.slice(aBefore.log.length).join('\n');
    const zocA = /9\.12e|후퇴 불가/.test(logA);
    if (zocA) stats.zocLoss++;
    // 손실은 L + 옵션 중 손실 (후퇴 중 ZOC 손실·후퇴 불가는 더 많을 수 있음)
    if (check) {
      // 하드 손실 → 옵션 손실 순서이므로 둘을 합쳐 분배를 본다 (같은 AR 먼저 규칙)
      checkLoss('공격측', aBefore, st, p.attackerIds, p.arAttacker, r.attacker.loss + asA, zocA);
      const ret = oA - asA;
      const q = st.pending ?? st.lastCombat!;
      if (ret > 0 && p.attackerIds.some((i) => !U(st, i).dead) && !/후퇴 불가/.test(logA)) {
        stats.retreatA++;
        if (!q.attackerRetreated) err('공격측이 후퇴했는데 attackerRetreated가 아님');
        for (const i of p.attackerIds) { const u = U(st, i); if (!u.dead && hexDistance(startHex.get(i)!, u.hex!) !== ret) err(`공격측 ${u.name} 후퇴 거리 ${hexDistance(startHex.get(i)!, u.hex!)} ≠ ${ret} (9.12)`); }
      }
      if (ret === 0 && q.attackerRetreated) err('공격측이 후퇴하지 않았는데 후퇴로 기록');
      // 돌파 (9.10d, 9.13b)
      const elig = p.attackHexes.length <= 1 || (p.attackHexes.length === 2 && hexDistance(p.attackHexes[0]!, p.attackHexes[1]!) === 1);
      if (elig !== p.exploitEligible) err(`돌파 자격 ${p.exploitEligible} ≠ ${elig} (공격 헥스 ${p.attackHexes.join(',')}, 9.13b C)`);
      for (const i of p.attackerIds) {
        const u = U(st, i), was = U(aBefore, i);
        const should = !!r.attacker.exploit && elig && !q.attackerRetreated && asA === oA && !u.dead && was.mode !== 'dg' && face(was).attackCapable && effectiveAR(was) >= r.attacker.exploit;
        if (should !== (u.mode === 'exploit')) err(`${u.name}: 돌파 마커 ${u.mode === 'exploit'} (기대 ${should}, e${r.attacker.exploit ?? 0}, AR ${effectiveAR(was)}, 9.13)`);
        if (u.mode === 'exploit') stats.exploit++;
      }
    }
    // --- 방어측 결과
    const dManual = st.pending?.stage === 'defender';
    const dBefore = dManual ? st : s1;
    void sA0;
    const oD = r.defender.option;
    const atkGone = !p.attackerIds.some((i) => !U(st, i).dead);
    const ignorable = (st.pending ?? st.lastCombat!).attackerRetreated || atkGone;
    const applyFull = dManual && ignorable && oD > 0 && R.chance(0.3);
    const asD = dManual ? R.int(oD + 1) : 0;
    const defAlive = p.defenderIds.filter((i) => !U(dBefore, i).dead && U(dBefore, i).hex === H);
    let retreatTo: string | undefined;
    const effO = ignorable && !applyFull ? 0 : oD;
    if (ignorable && !applyFull && oD) stats.ignored++;
    if (dManual && effO - asD > 0 && defAlive.length && R.chance(0.5)) {
      // 손실을 먼저 낸 뒤의 생존 유닛 기준이라 정확히 같지 않을 수 있으나, 엔진은 맞지 않으면 자동 경로로
      const opts = retreatOptions(st, map, defAlive.map((i) => U(st, i)), H, effO - asD, p.enemyHexesAtStart);
      if (opts.length) retreatTo = R.pick(opts).dest;
    }
    const dOrder = [...p.defenderIds].sort(() => R.f() - 0.5);
    if (dManual) st = applyCommand(ctx, st, cmd('defenderChoice', { optionAsLoss: asD, retreatTo, applyIgnorableOption: applyFull, lossOrder: dOrder }));
    const logD = st.log.slice(dBefore.log.length).join('\n');
    const zocD = /9\.12e|후퇴할 곳 없음/.test(logD);
    if (zocD) stats.zocLoss++;
    if (check) {
      const useAs = effO ? Math.min(asD, effO) : 0;
      checkLoss('방어측', dBefore, st, defAlive, p.arDefender, r.defender.loss + useAs, zocD);
      const ret = effO - useAs;
      const left = defAlive.map((i) => U(st, i)).filter((u) => !u.dead);
      if (r.defender.dg) for (const u of left) if (u.mode !== 'dg') err(`방어측 ${u.name}: DG 결과인데 DG 아님 (9.12a)`);
      if (ret > 0 && left.length && !/후퇴할 곳 없음/.test(logD)) {
        stats.retreatD++;
        for (const u of left) {
          const d = hexDistance(H, u.hex!);
          if (d !== ret) err(`방어측 ${u.name} 후퇴 거리 ${d} ≠ ${ret} (9.12)`);
          if (combatUnitsAt(st, u.hex!, aSide).length) err(`방어측 ${u.name}: 적 전투 유닛이 있는 ${u.hex}로 후퇴 (9.12f)`);
          if (ret >= 2 && u.mode !== 'dg') err(`방어측 ${u.name}: 2헥스 후퇴인데 DG 아님 (9.12a)`);
          if (ret >= 2) stats.dg2++;
        }
        if (retreatTo && left.some((u) => u.hex !== retreatTo)) err(`고른 후퇴 도착지 ${retreatTo}로 가지 않음 (${left.map((u) => u.hex).join(',')})`);
      }
      if (ret === 0 && left.some((u) => u.hex !== H)) err('후퇴가 없는데 방어 유닛이 움직임');
      // 전진 가능 (9.12g)
      const empty = combatUnitsAt(st, H, dSide).length === 0;
      const canAdv = empty && !p.attackerRetreated && !(st.pending ?? st.lastCombat)!.attackerRetreated && p.suppliedAttackers.some((i) => !U(st, i).dead);
      if (canAdv !== (st.pending?.stage === 'advance')) err(`전진 단계 ${st.pending?.stage ?? '없음'} (기대 ${canAdv ? 'advance' : '끝'}, 9.12g)`);
    }
    if (st.pending?.stage === 'advance') {
      const can = st.pending.suppliedAttackers.filter((i) => !U(st, i).dead);
      const go = can.filter(() => R.chance(0.6));
      st = applyCommand(ctx, st, cmd('advance', go));
      if (go.length) stats.advance++;
      if (check) for (const i of go) { const u = U(st, i); if (!u.dead && u.hex !== H && (u.faces.move.ma > 0 || (u.faces.combat?.ma ?? 0) > 0)) err(`${u.name} 전진했는데 ${u.hex}에 있음`); }
      if (check) for (const i of can.filter((x) => !go.includes(x))) if (U(st, i).hex === H) err(`${U(st, i).name}: 고르지 않았는데 전진`);
    }
    if (check) {
      if (st.pending) err(`전투가 끝나지 않음 (${st.pending.stage})`);
      if (st.lastCombat?.id !== p.id) err('lastCombat 기록 없음');
    }
    return st;
  }

  let seed = 1;
  while (stats.done < 100 && seed < 2000) {
    const out = trial(seed, true);
    if (out) {
      stats.done++;
      // 결정성: 같은 시드로 다시 하면 같은 최종 상태
      const again = trial(seed, false)!;
      if (JSON.stringify(again.units) !== JSON.stringify(out.units) || again.log.join('\n') !== out.log.join('\n')) bad.push(`#${seed}: 같은 시드인데 결과가 다름 (결정성)`);
    }
    seed++;
  }
  console.log(JSON.stringify({ ...stats, tried: seed - 1, refused: Object.fromEntries(stats.refused), results: Object.fromEntries([...stats.results].sort((a, b) => b[1] - a[1])) }, null, 1));
  console.log(note.slice(0, 10).join(' / '));
  console.log(bad.length ? `위반 ${bad.length}건:\n` + [...new Set(bad)].slice(0, 80).join('\n') : '위반 없음');
  expect(stats.done).toBe(100);
  expect(bad).toEqual([]);
}, 600000);
