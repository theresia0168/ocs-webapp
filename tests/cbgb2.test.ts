// Case Blue + GBII: 데이터가 엔진에 올라가는지, 시나리오가 끝까지 진행되는지 점검
import { airSetsOfLabel } from '../src/scenarios/cbgb2';
import { cbPaxAvailable, cbRailBound, cbTakePax } from '../src/rules/cbgb2/state';
import { holder } from '../src/rules/cbgb2/control';
import { applyCommand, cmd } from '../src/engine/commands';
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { hexDistance, setAxialCoords } from '../src/engine/hexgrid';
import { MapData, type HexRecord, type TerrainFile } from '../src/engine/mapdata';
import { reachable, search, stepCost } from '../src/engine/movement';
import { advanceStep, autoSetupAll, beginGame, moveForbidden, type GameState } from '../src/engine/state';
import { autoLoss as baseAutoLoss } from './sicily2-helpers';
import { inTraceSupply, payDefenseSupply, railCargoNet, railRoute, supplyCoverage, type Ctx } from '../src/engine/supply';
import { canAttack, currentRE, isCombatUnit, effectiveAR, effectiveMA, onMap } from '../src/engine/units';
import { cbOutsideArea } from '../src/rules/cbgb2/area';
import { defenderChoice } from '../src/engine/combat';
import { overstacked, reduceHedgehog, seaShip } from '../src/engine/logistics';
import { actingSide as actingSideOf, currentStep, nextPos, phasingSide } from '../src/engine/sequence';
import { CBGB2_RULES, CRETE_JU52, EQ_OOA, TANK_HOLD_EQ, INSTRUCTORS_REMOVED, cbGermanGauge, cbSpecialTraceArea, gaugeMarks, gaugeAfterMove, gaugeOnStart, gaugeUsable, convertGauge, fixGauge, gaugeConvertProblem, autoWinReason, FROST_CMD, frostSwaps, RAILGUN_CMD, DORA_CMD, DORA_TURNS, doraProblem, cbDate, CB_PORTS, cbHalfHex, artyRebuildProblem, truckLossProblem, freeSetupLeft, freeSetupProblem, freeSetupMust, freeRuleFromLabel, tk24Problem, tk24EastTrigger, TK24_ENTRY, TK24_UNITS, strategicTotals, partisanRailProblem, cbSupplyEntryHexes, cbEntryEdges, SOUTH_EDGE_STARS_J, NIKOLAYEV, NIKOLAYEV_ENTRIES, TRAINS, SCHERER, schererProblem, schererWaiting, BRYANSK, RONA_BNS, ronaLeft, DEFENSE_LINE_HEXES, isDefenseLine, CORNER, cornerProblem, rostovRiverOpen, kerchFrozen, isCoast, seaborneCap, seaborneCargo, seaborneLandProblem, seaborneLeft, abnExchange, KOR_BNS, korAvailable, korProblem, fortresses, fortressOf, fortressProblem, partisanBns, partisanRailCuts, partisansLeft, partisanZone, raidStrength, afterSeaShip, routeBody, seaUsedT, OOA_NOTES, ooaNotesDue, GUARDS_CORPS, GUARDS_EXCHANGE_UNITS, exchangePair, guardsPool, guardsAirPool, guardsAirProblem, skiBnProblem, skiBdeProblem, skiLimit, skiOnMap, cbEconomyMods, baskunchakLine, SOUTH_BOX, southBoxInPlay, southBoxStars, seaRouteBlocked, portSourceBlocked, entryLines, alertCap, alertProblem, freeAnchor, rivalsMissionBlocked, rivalsOnCombat, rivalViolations, axisHqServes, isNkvdBorder, nkvdAttritionAr, nkvdDefenderAr, cbEntryPoints, eastEdgeRail, railLinked, volgaNorthHexes, STALINGRAD_WORKERS, stalingradWorkerProblem, WORKER_LIMIT, workerHexOk, workerProblem, hedgehogLimit, secondReplProblem, moscowRebuildBlocked, withholdArrivals, placeVpCount, sovietDropBlocked, inMmdArea, isMmd, sovietArtilleryBlocked, GUDERIAN_MULT, noRetreatLifted, RED_AIR_RANGE, checkTankCorps, compact, isTankCorps, SOUTH_EDGE_STARS_K, MAIKOP, OIL_GROZNY, OIL_MAIKOP, ROSTOV, SMOLENSK, STALINGRAD, countSvp, objectiveHolder, objectivesOf, usesStrategic, KHARKOV, SEVASTOPOL, GROZNY, KRASNODAR, TUAPSE, STALIN_RAIL_COST, GB_VP_CITIES, axisVpCities, updateControl, moscowAxisHexes, moscowFallen, KREMLIN, MOSCOW, CB_FEATURES, winter41Initial, cbCheapDivision, cheapProblem, massiveProblem, cbMarkers, cbRebuild, cbReplGoesTo, cbReplRoll, cbMainEffort, cbRailCap, cbSupplyRoll, cbSupplyStatus, cbWeather, cbWeatherParse, cbWeatherText, installCbWeatherTerrain } from '../src/rules/cbgb2';
import { buildCbgb2Scenario, CBGB2_SCENARIOS, CB_ARRIVAL_BOX, cbTurn, FREE_STACKS } from '../src/scenarios/cbgb2';
import { ARRIVAL_BOX, ARRIVAL_DECLINE_CMD, arrivalSupplyProblem, arrivalMust, arrivalsTodo, arrivalTargets, arrivalUsed, arrivalWaiting, isArrivalPick } from '../src/rules/cbgb2/arrivals';
import { cbLimitedEntries } from '../src/rules/cbgb2/entry';
import { cbTakeRollSteps } from '../src/rules/cbgb2/feature';
import { emergencyCredit, emergencyPool, emergencyTodo } from '../src/rules/cbgb2/emergency';
import { cbFullCampaign, cbMainEffortNext, cbMainEffortOf, MAIN_EFFORT_CMD, mainEffortTodo } from '../src/rules/cbgb2/supplyTable';
import { TITLES } from '../src/titles';

const read = <T,>(p: string): T => JSON.parse(readFileSync(p, 'utf-8')) as T;
const D = 'data/cbgb2/';
const hexes = read<HexRecord[]>(D + 'hexes.json');
const map = new MapData(hexes, read<any>(D + 'hexsides.json'), read<TerrainFile>(D + 'terrain_types.json'), read<any>(D + 'map_meta.json'));
const counters = read<any>(D + 'counters.json');
const index = read<Array<{ id: string; startTurn: number; startDate: string }>>(D + 'scenarios/index.json');
const ctx: Ctx = { map, rules: CBGB2_RULES };
afterAll(() => setAxialCoords(null)); // 다른 테스트 파일(Sicily II 열.행 산술)에 영향이 없게

describe('독일 경보 대대 배치 (2.6e)', () => {
  const ready = () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    for (let n = 0; n < 60 && !(phasingSide(s.pos) === 'axis' && currentStep(s.pos).id === 'reinforcement'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    // 굴림 결과를 직접 넣는다 (대규모 공세 첫 턴, 3개)
    cbMarkers(s).massive!.alert = { turn: s.pos.turn, left: 3, anchors: [], placed: [], kg: true };
    return s;
  };
  it('독일 HQ·기지·마을에서 3헥스 안에, 한 곳에 하나씩, 굴린 수까지. 첫 턴에는 Alarm KG HQ 하나', () => {
    const s = ready();
    expect(currentStep(s.pos).id).toBe('reinforcement');
    expect(alertCap(s)).toBe(7); // GBII만 쓰는 판
    const feat = CB_FEATURES.find((f) => f.name.startsWith('2.6e'))!;
    const hq = s.units.find((u) => u.side === 'axis' && u.kind === 'hq' && onMap(u))!;
    expect(alertProblem(s, map, hq.hex!)).toBeNull();
    expect(feat.hexActions!(s, map, hq.hex!).map((a) => a.id)).toEqual(['alert-bn']);
    feat.actions!['alert-bn']!(s, ctx, hq.hex!);
    const bn = s.units.filter((u) => u.id.startsWith('alert-'));
    expect(bn.length).toBe(1);
    expect(bn[0]).toMatchObject({ hex: hq.hex, side: 'axis', name: 'Ge Alert Bn', dead: false });
    expect(cbMarkers(s).massive!.alert).toMatchObject({ left: 2, placed: [hq.hex] });
    // 스스로 치우기: 그 헥스에 버튼이 뜨고, 치우면 지도에서 사라져 한도에서 빠진다 (다시 놓을 수 있다)
    {
      const t = structuredClone(s);
      expect(feat.hexActions!(t, map, hq.hex!).map((a) => a.id)).toContain('alert-remove');
      feat.actions!['alert-remove']!(t, ctx, hq.hex!);
      expect(t.units.some((u) => u.id.startsWith('alert-'))).toBe(false);
      expect(feat.hexActions!(t, map, hq.hex!).map((a) => a.id)).not.toContain('alert-remove');
      expect(() => feat.actions!['alert-remove']!(t, ctx, hq.hex!)).toThrow(/경보 대대가 없음/);
    }
    // Alarm KG HQ: 새로 놓은 헥스에서만, 한 번
    expect(feat.hexActions!(s, map, hq.hex!).map((a) => a.id)).toContain('alarm-kg');
    feat.actions!['alarm-kg']!(s, ctx, hq.hex!);
    expect(s.units.filter((u) => u.id.startsWith('alarmkg-')).length).toBe(1);
    expect(() => feat.actions!['alarm-kg']!(s, ctx, hq.hex!)).toThrow(/2\.6e/);
    // 아무 '곳'도 3헥스 안에 없는 헥스는 불가
    const lonely = hexes.find((h) => h.id.startsWith('GB ') && !freeAnchor(s, map, h.id, []))!;
    expect(alertProblem(s, map, lonely.id)).toMatch(/3헥스 안이 아니거나/);
    // 굴린 수를 다 쓰면 끝
    cbMarkers(s).massive!.alert!.left = 0;
    expect(alertProblem(s, map, hq.hex!)).toMatch(/다 놓았음/);
    // 다음 턴에는 못 놓는다
    cbMarkers(s).massive!.alert!.left = 2;
    s.pos = { ...s.pos, turn: s.pos.turn + 1 };
    expect(alertProblem(s, map, hq.hex!)).toMatch(/굴림이 없음/);
  });
  it("한 '곳'은 한 번만: 같은 곳을 다 쓰면 그 둘레에 더 놓을 수 없다", () => {
    const s = ready();
    // 다른 곳과 멀리 떨어진 독일 HQ를 찾는다: 그 HQ의 헥스에서 쓸 수 있는 곳을 모두 쓴 뒤에는 불가
    const hq = s.units.filter((u) => u.side === 'axis' && u.kind === 'hq' && onMap(u));
    const used: string[] = [];
    const h0 = hq[0]!.hex!;
    for (let i = 0; i < 40; i++) { const a = freeAnchor(s, map, h0, used); if (!a) break; used.push(a); }
    expect(used.length).toBeGreaterThan(0);
    expect(new Set(used).size).toBe(used.length);
    expect(freeAnchor(s, map, h0, used)).toBeNull();
  });
});

describe('헝가리 대 루마니아 (2.6b)', () => {
  it('지상 이동: 상대 나라의 유닛·항공기가 있는 헥스에는 들어가지 못한다 — 독일 유닛, 자기 나라 헥스는 상관없음', () => {
    const s = build('cbgb2-gbii-7-1');
    const mk = (id: string, nationality: string, hex: string) => ({ ...structuredClone(s.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat')!), id, nationality, hex, dead: false });
    const h1 = 'GB A5.05', h2 = 'GB A6.05', h3 = 'GB A7.05';
    const hu = mk('HU1', 'Hungarian', h1), ru = mk('RU1', 'Rumanian', h2), ge = mk('GE1', 'German', h3);
    s.units.push(hu, ru, ge);
    s.aircraft.push({ ...structuredClone(s.aircraft.find((a) => a.side === 'axis')!), id: 'RUA', nationality: 'Rumanian', base: 'GB A8.05', dead: false, arrivesTurn: undefined } as any);
    const f = (u: any, hex: string) => CBGB2_RULES.unitForbiddenHex!(s, u, hex);
    expect(f(hu, h2)).toBe(true); // 루마니아 유닛의 헥스
    expect(f(ru, h1)).toBe(true);
    expect(f(hu, 'GB A8.05')).toBe(true); // 루마니아 항공기의 기지
    expect(f(hu, h3)).toBe(false); // 독일 유닛과는 쌓인다
    expect(f(hu, h1)).toBe(false);
    expect(f(ge, h1)).toBe(false);
    expect(f(ge, h2)).toBe(false);
  });
  const pair = (s: GameState) => {
    const hu = s.units.find((u) => u.nationality === 'Hungarian' && u.kind === 'combat')!, ru = s.units.find((u) => u.nationality === 'Rumanian' && u.kind === 'combat')!;
    const ge = s.units.find((u) => u.side === 'axis' && u.nationality === 'German' && u.kind === 'combat' && onMap(u))!;
    for (const u of [hu, ru]) { u.dead = false; u.arrivesTurn = undefined; }
    return { hu, ru, ge };
  };
  it('같은 헥스를 함께 공격할 수 없다 — 독일과 섞는 것은 된다', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const { hu, ru, ge } = pair(s);
    const info = (attackers: typeof s.units) => ({ hex: 'EatG C20.20', overrun: false, attackers, defenders: [] });
    expect(() => rivalsOnCombat(s, info([hu, ru, ge]))).toThrow(/2\.6b/);
    expect(rivalsOnCombat(s, info([hu, ge]))).toBeNull();
    expect(rivalsOnCombat(s, info([ru, ge]))).toBeNull();
  });
  it('같은 임무·같은 기지 불가', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const ha = s.aircraft.find((a) => a.nationality === 'Hungarian')!, ra = s.aircraft.find((a) => a.nationality === 'Rumanian')!, ga = s.aircraft.find((a) => a.nationality === 'German')!;
    const m = (aircraft: typeof s.aircraft, type: string, target: string) => ({ side: 'axis' as const, phase: 'movement' as const, type, dist: aircraft.map(() => 1), aircraft, target });
    expect(rivalsMissionBlocked(s, m([ha, ra], 'barrage', 'EatG C20.20'))).toMatch(/같은 임무.*2\.6b/);
    expect(rivalsMissionBlocked(s, m([ha, ga], 'barrage', 'EatG C20.20'))).toBeNull();
    ra.base = 'EatG A10.10'; ra.dead = false; ra.arrivesTurn = undefined;
    expect(rivalsMissionBlocked(s, m([ha], 'transfer', 'EatG A10.10'))).toMatch(/같은 항공 기지.*2\.6b/);
    expect(rivalsMissionBlocked(s, m([ga], 'transfer', 'EatG A10.10'))).toBeNull();
    expect(CBGB2_RULES.missionBlocked!(s, m([ha, ra], 'barrage', 'EatG C20.20'))).toMatch(/2\.6b/);
  });
  it('자동 배치: 어느 시나리오에서도 헝가리·루마니아 항공기가 서로의 기지에 놓이지 않는다', () => {
    for (const id of ['cbgb2-cb-7-10-7-11-7-12', 'cbgb2-cb-7-13-7-14-7-15', 'cbgb2-cb-7-3-7-4']) {
      const s = autoSetupAll(ctx, beginGame(ctx, build(id)));
      expect(rivalViolations(s), id).toEqual([]);
    }
  });
  it('함께 쌓이면 단계가 바뀔 때 경고한다 (같은 자리는 한 턴에 한 번, 자동 제거는 없음)', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const { hu, ru } = pair(s);
    for (const u of s.units) if (u !== hu && u !== ru && (u.nationality === 'Hungarian' || u.nationality === 'Rumanian')) u.hex = null; // 다른 유닛은 치운다
    for (const a of s.aircraft) if (a.nationality === 'Hungarian' || a.nationality === 'Rumanian') a.base = null;
    hu.hex = 'EatG A20.20'; ru.hex = 'EatG A21.20';
    expect(rivalViolations(s)).toEqual([]);
    ru.hex = 'EatG A20.20';
    expect(rivalViolations(s)).toEqual([{ where: 'EatG A20.20', kind: 'stack' }]);
    const n0 = s.notices?.length ?? 0;
    CBGB2_RULES.skipStep!(s);
    expect((s.notices?.length ?? 0) - n0).toBe(1);
    expect(s.notices!.at(-1)!.title).toMatch(/2\.6b/);
    CBGB2_RULES.skipStep!(s);
    expect((s.notices?.length ?? 0) - n0).toBe(1); // 같은 턴에는 다시 알리지 않는다
    expect(hu.dead || ru.dead).toBe(false);
  });
});

describe('추축 소국 HQ (2.6a)', () => {
  const U = (side: string, nationality: string) => ({ side, nationality }) as never;
  it('헝가리·루마니아·이탈리아 HQ는 자기 나라와 독일 유닛만, 독일 HQ는 그 세 나라 유닛을 맡지 못한다', () => {
    for (const n of ['Hungarian', 'Rumanian', 'Italian']) {
      expect(axisHqServes(U('axis', n), U('axis', n)), n).toBe(true);
      expect(axisHqServes(U('axis', n), U('axis', 'German')), n).toBe(true);
      expect(axisHqServes(U('axis', n), U('axis', 'Slovak')), n).toBe(false);
      expect(axisHqServes(U('axis', 'German'), U('axis', n)), n).toBe(false);
    }
    expect(axisHqServes(U('axis', 'Hungarian'), U('axis', 'Rumanian'))).toBe(false);
    // 예외: 추축 보급 페이즈에 Sausage 마커가 놓여 있는 동안에는 독일 HQ가 모든 추축 유닛을 맡는다 (소국 HQ의 제한은 그대로)
    {
      const s = build('cbgb2-gbii-7-1');
      let p = { ...s.pos, playerTurn: s.pos.firstPlayer === 'axis' ? 1 : 2, stepIndex: 0 } as GameState['pos'];
      for (let i = 0; i < 60 && currentStep(p).id !== 'supply'; i++) p = nextPos(p);
      s.pos = p;
      expect(axisHqServes(U('axis', 'German'), U('axis', 'Rumanian'), s)).toBe(false);
      cbMarkers(s).placed.push({ kind: 'sausage', side: 'axis', hex: 'GB C28.32', turn: s.pos.turn, pt: s.pos.playerTurn } as never);
      expect(axisHqServes(U('axis', 'German'), U('axis', 'Rumanian'), s)).toBe(true);
      expect(axisHqServes(U('axis', 'German'), U('axis', 'Italian'), s)).toBe(true);
      expect(axisHqServes(U('axis', 'Hungarian'), U('axis', 'Rumanian'), s)).toBe(false);
      // 그 보급 페이즈가 지나면 다시 제한
      expect(axisHqServes(U('axis', 'German'), U('axis', 'Rumanian'), { ...s, pos: nextPos(s.pos) })).toBe(false);
    }
    expect(axisHqServes(U('axis', 'German'), U('axis', 'German'))).toBe(true);
    for (const n of ['Slovak', 'Croat', 'Spanish', 'French', 'Belgian', 'Estonian']) expect(axisHqServes(U('axis', 'German'), U('axis', n)), n).toBe(true);
    expect(axisHqServes(U('allied', 'Soviet'), U('allied', 'Czech'))).toBe(true); // 소련 HQ는 제한 없음
  });
  it('보급선: 루마니아 유닛은 독일 HQ의 보급 범위만으로는 보급되지 않는다 (같은 자리의 독일 유닛은 됨)', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const cov = supplyCoverage(s, ctx, 'axis');
    // 독일 HQ의 보급 범위 안이지만 보급원에서 직접 닿지는 않는 헥스
    const pick = cov.hqs.filter((h) => h.hq.nationality === 'German').flatMap((h) => [...h.area].map((hex) => ({ hex, hq: h.hq })))
      .find((x) => !cov.draw.has(x.hex) && !cov.sources.has(x.hex) && cov.hqs.filter((h) => h.area.has(x.hex)).every((h) => h.hq.nationality === 'German'));
    if (!pick) return; // 이 배치에 그런 헥스가 없으면 건너뜀
    const ge = s.units.find((u) => u.side === 'axis' && u.nationality === 'German' && u.kind === 'combat' && onMap(u))!;
    const ru = s.units.find((u) => u.side === 'axis' && u.nationality === 'Rumanian' && u.kind === 'combat')!;
    ge.hex = pick.hex; ru.hex = pick.hex; ru.dead = false; ru.arrivesTurn = undefined;
    expect(inTraceSupply(s, ctx, ge, cov)).toBe(true);
    expect(inTraceSupply(s, ctx, ru, cov)).toBe(false);
  });
});

describe('NKVD 국경 연대 (3.5i)', () => {
  const setup = () => {
    const s = build('cbgb2-gbii-7-1');
    // 카운터에서 국경 연대의 꼴을 빌려 지도 위 소련 유닛 하나를 국경 연대로 만든다
    const sov = s.units.filter((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat' && u.steps === 1);
    const bdr = sov[0]!, mate = sov.find((u) => u !== bdr && effectiveAR(u) !== 4)!;
    bdr.name = 'Sv 10 NKVD Bdr Rgt'; bdr.ar = 4;
    for (const u of s.units) if (u.hex === bdr.hex && u !== bdr) u.hex = null;
    mate.hex = bdr.hex;
    return { s, bdr, mate };
  };
  it("이름에 'NKVD Bdr'이 붙은 유닛만: 다른 NKVD 유닛은 아니다", () => {
    expect(isNkvdBorder({ name: 'Sv 10 NKVD Bdr Rgt' })).toBe(true);
    expect(isNkvdBorder({ name: 'Sv 10 NKVD Div' })).toBe(false);
    expect(isNkvdBorder({ name: 'Sv 116 NKVD RR Sec Rgt' })).toBe(false);
    expect(counters.units.filter((c: { name: string }) => isNkvdBorder(c)).length).toBeGreaterThan(20);
  });
  it('방어 때 국경 연대의 AR을 스택에 적용하고, 혼자면 AR 0. 국경 연대가 없으면 간섭하지 않는다', () => {
    const { s, bdr, mate } = setup();
    expect(nkvdDefenderAr(s, [mate, bdr])).toMatchObject({ unitId: bdr.id, ar: 4, lossLast: true, optionsAsLosses: true });
    expect(nkvdDefenderAr(s, [bdr])).toMatchObject({ unitId: bdr.id, ar: 0 });
    expect(nkvdDefenderAr(s, [mate])).toBeNull();
    const ge = s.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat')!;
    ge.name = 'Ge NKVD Bdr 흉내';
    expect(nkvdDefenderAr(s, [ge])).toBeNull(); // 소련 유닛만
  });
  it('소모 판정: 국경 연대가 내는 AR은 0, 다른 유닛은 카운터 AR', () => {
    const { bdr, mate } = setup();
    expect(nkvdAttritionAr(bdr)).toBe(0);
    expect(CBGB2_RULES.attritionAr!(mate)).toBe(mate.ar);
    expect(Math.max(...[bdr, mate].map((u) => CBGB2_RULES.attritionAr!(u)))).toBe(mate.ar); // 스택이면 다른 유닛의 AR
  });
  it('전투 결과: 방어측 옵션은 공격측이 물러났어도 손실로 받고, 국경 연대는 마지막에 잃는다', () => {
    const { s, bdr, mate } = setup();
    const ge = s.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat')!;
    const pend = (rule: boolean) => ({
      kind: 'combat', id: 1, overrun: false, attackerSide: 'axis', defenderHex: bdr.hex, attackerIds: [ge.id], defenderIds: [bdr.id, mate.id],
      enemyHexesAtStart: [ge.hex], attackHexes: [ge.hex], arAttacker: ge.id, arDefender: bdr.id,
      result: { attacker: { loss: 0, option: 0 }, defender: { loss: 0, option: 1 }, text: 'Ao1/Do1' }, stage: 'defender', attackerRetreated: true,
      suppliedAttackers: [ge.id], exploitEligible: [], summary: [], effects: [],
      ...(rule ? { defenderRule: { rule: '3.5i', lossLast: true, optionsAsLosses: true } } : {}),
    });
    // 규칙 없이: 공격측이 물러났으니 옵션을 무시 — 아무도 잃지 않는다
    const a = structuredClone(s);
    a.pending = pend(false) as never;
    defenderChoice(a, ctx, {});
    expect(a.units.find((u) => u.id === bdr.id)!.dead || a.units.find((u) => u.id === mate.id)!.dead).toBe(false);
    // 3.5i: 옵션 1을 손실로 — 국경 연대가 아니라 함께 있던 유닛이 먼저 잃는다
    const b = structuredClone(s);
    b.pending = pend(true) as never;
    defenderChoice(b, ctx, {});
    expect(b.units.find((u) => u.id === mate.id)!.dead).toBe(true);
    expect(b.units.find((u) => u.id === bdr.id)!.dead).toBe(false);
    expect(b.log.join(' / ')).toMatch(/옵션 1스텝 손실 — 3\.5i/);
  });
});

describe('소련 부교 유닛 (3.5h)', () => {
  // 도로·철도가 건너지 않는 하천 헥스변만 (도로가 있으면 다리로 건너 하천 비용이 원래 없다)
  const sides = read<{ hexsides: Array<{ hexes: [string, string]; river?: string; road?: boolean; track?: boolean; railroad?: boolean }> }>(D + 'hexsides.json').hexsides.filter((x) => !x.road && !x.track && !x.railroad);
  it("카운터 'Sv Pontoon'에 부교 표시가 붙고, 부교는 어떤 하천이든 추가 이동 비용을 없앤다 (볼가급 포함)", () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const pont = s.units.filter((u) => u.pontoon);
    expect(pont.length).toBeGreaterThan(0);
    expect(pont.every((u) => u.side === 'allied' && /Pontoon/.test(u.name))).toBe(true);
    for (const kind of ['volga', 'major', 'minor']) {
      const e = sides.find((x) => x.river === kind && map.isLand(x.hexes[0]) && map.isLand(x.hexes[1]) && stepCost(map, x.hexes[0], x.hexes[1], 'leg', { bridged: 'full' }))!;
      expect(e, kind).toBeTruthy();
      const num = (c: number | 'ALL') => (c === 'ALL' ? 99 : c);
      const full = num(stepCost(map, e.hexes[0], e.hexes[1], 'leg', { bridged: 'full' })!.cost);
      const none = stepCost(map, e.hexes[0], e.hexes[1], 'leg', {});
      // 추가 비용이 없어야 하니, 다리 없이 건널 때보다 싸다 (다리 없이는 못 건너는 하천도 부교로는 건넌다)
      if (none) expect(full, kind).toBeLessThan(num(none.cost));
      else expect(full, kind).toBeGreaterThan(0);
    }
  });
  it('이동 탐색: 전투 모드의 부교가 있는 헥스에서 볼가급 하천을 건너는 비용이 줄고, 이동 모드의 부교는 효과가 없다', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const e = sides.find((x) => x.river === 'volga' && map.isLand(x.hexes[0]) && map.isLand(x.hexes[1]) && !s.units.some((u) => u.hex === x.hexes[0] || u.hex === x.hexes[1]))!;
    const [a, b] = e.hexes;
    for (const u of s.units) if (u.side === 'axis' && u.hex && (hexDistance(u.hex, a) <= 3 || hexDistance(u.hex, b) <= 3)) u.hex = null; // ZOC를 치운다
    const mover = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat' && !u.pontoon && (u.faces.combat ?? u.faces.move).mobility === 'leg')!;
    const pont = s.units.find((u) => u.pontoon)!;
    mover.hex = a; pont.dead = false; pont.arrivesTurn = undefined; pont.hex = null;
    const cost = () => search(s, map, { side: 'allied', starts: [a], maxMP: 60, mobility: 'leg', zocMode: 'ignore' } as never).get(b)?.spent;
    const without = cost();
    pont.hex = a; pont.orientation = 'combat'; pont.mode = null;
    const withPont = cost();
    expect(withPont).toBeDefined();
    if (without !== undefined) expect(withPont!).toBeLessThan(without);
    pont.orientation = 'move';
    expect(cost()).toBe(without);
  });
});

describe('항구 (1.7)', () => {
  it('지도에서 읽은 항구 28곳이 지도 헥스에 있고 엔진이 항구로 본다. 용량: 로스토프 4 SP, 얄타 1 SP, 알루슈타 1T, 세바스토폴은 피해 표', () => {
    expect(CB_PORTS.length).toBe(28);
    for (const p of CB_PORTS) { expect(map.hex(p.hex), p.name).toBeTruthy(); expect(map.isLand(p.hex), p.name).toBe(true); }
    const s = build('cbgb2-cb-7-3-7-4');
    expect(map.hex('CB G29.33')!.features.port).toBeTruthy();
    expect(Object.keys(s.ports).length).toBe(28);
    const cap = (h: string, hits = 0) => CBGB2_RULES.portCapacityT(map, h, hits);
    expect(cap('CB G29.33')).toBe(16);
    expect(cap('CB G29.33', 1)).toBe(12);
    expect(cap('CB F24.01')).toBe(4);
    expect(cap('CB F29.04')).toBe(1);
    expect([0, 1, 2, 3, 4, 5].map((h) => cap('CB F17.04', h))).toEqual([32, 24, 20, 12, 8, 8]);
    expect(cap('GB A1.01')).toBe(0);
    // GBII만 쓰는 판에는 항구가 없다
    expect(Object.keys(build('cbgb2-gbii-7-1').ports).length).toBe(0);
  });
  it('보급원 제한: 카스피해는 소련만, 지도 F 흑해는 독일이 세바스토폴을 가진 뒤, 지도 J 흑해는 세바스토폴·노보로시스크·투압세, 아조프해는 케르치 해협 양쪽', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    updateControl(s);
    const c = cbMarkers(s).control!;
    const set = (hexes: readonly string[], side: 'axis' | 'allied') => { for (const h of hexes) c[h] = side; };
    const KS = ['CB F54.10', 'CB F55.10', 'CB F56.10', 'CB F54.09', 'CB F56.09', 'CB F57.10']; // 케르치 해협의 줄무늬 헥스
    set(SEVASTOPOL, 'allied'); set(['CB J4.33', 'CB J18.23', ...KS], 'allied');
    expect(portSourceBlocked(s, 'CB H59.18', 'axis')).toMatch(/1\.7 4/);
    expect(portSourceBlocked(s, 'CB H59.18', 'allied')).toBeNull();
    expect(portSourceBlocked(s, 'CB F24.01', 'axis')).toMatch(/1\.7 1/);
    expect(portSourceBlocked(s, 'CB F24.01', 'allied')).toBeNull();
    expect(portSourceBlocked(s, 'CB G21.34', 'axis')).toMatch(/1\.7 2/);
    expect(portSourceBlocked(s, 'CB G21.34', 'allied')).toBeNull(); // 소련이 해협 양쪽을 가짐
    set(SEVASTOPOL, 'axis');
    expect(portSourceBlocked(s, 'CB F24.01', 'axis')).toBeNull();
    expect(portSourceBlocked(s, 'CB J25.16', 'axis')).toMatch(/1\.7 3/);
    set(['CB J4.33', 'CB J18.23'], 'axis');
    expect(portSourceBlocked(s, 'CB J25.16', 'axis')).toBeNull();
    set([KS[0]!], 'axis'); // 해협을 나눠 가지면 아무도 아조프해 항구를 못 쓴다
    expect(portSourceBlocked(s, 'CB G21.34', 'axis')).toMatch(/1\.7 2/);
    expect(portSourceBlocked(s, 'CB G21.34', 'allied')).toMatch(/1\.7 2/);
    set(KS, 'axis');
    expect(portSourceBlocked(s, 'CB G21.34', 'axis')).toBeNull();
    expect(portSourceBlocked(s, 'GB A1.01', 'axis')).toBeNull(); // 항구가 아닌 헥스
    // 보급원 목록: 독일이 가진 로스토프 항구는 해협을 가졌을 때만 보급원
    s.ports['CB G21.34']!.owner = 'axis';
    expect(CBGB2_RULES.supplySources(s, map, 'axis')).toContain('CB G21.34');
    set([KS[3]!], 'allied');
    expect(CBGB2_RULES.supplySources(s, map, 'axis')).not.toContain('CB G21.34');
  });
});

describe('해상 강습 (3.2)', () => {
  const feat = () => CB_FEATURES.find((f) => f.name.startsWith('3.2'))!;
  const NOVO = 'CB J4.33';
  const atMove = () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    for (let n = 0; n < 80 && !(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'mv.move'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    updateControl(s);
    cbMarkers(s).control![NOVO] = 'allied';
    return s;
  };
  /** 지도 J의 빈 해안 헥스 (항구 아님) */
  const beach = (s: GameState) => [...map.hexes.values()].find((h) => h.zone === 'CB J' && isCoast(map, h.id) && !CB_PORTS.some((p) => p.hex === h.id) && !s.units.some((u) => u.hex === h.id))!.id;
  it('흑해 항구에서 싣고 빈 해안에 내린다: 자동 성공, 상륙 뒤 이동 없음, 해상 수송량을 쓰지 않음, 게임에 네 번', () => {
    const s = atMove();
    expect(cbMarkers(build('cbgb2-gbii-7-1')).seaborne).toBeUndefined(); // GBII만 쓰는 판에는 없다
    expect(seaborneLeft(s)).toBe(4);
    expect(seaborneCap(s)).toBe(6);
    expect(isCoast(map, NOVO)).toBe(true);
    // 해안 = 바다·호수 헥스와 닿은 육지 헥스 (+ 물이 섞인 육지 헥스·항구). 바다 헥스 자체와 내륙은 아님
    const seaHex = [...map.hexes.values()].find((h) => h.zone === 'CB J' && h.terrains.includes('sea'))!;
    expect(isCoast(map, seaHex.id)).toBe(false);
    for (const n of map.neighbors(seaHex.id)) if (map.hex(n) && !map.hex(n)!.terrains.includes('sea') && !map.hex(n)!.terrains.includes('lake')) expect(isCoast(map, n), n).toBe(true);
    for (const p of CB_PORTS) expect(isCoast(map, p.hex), p.name).toBe(true);
    expect(isCoast(map, 'CB K30.05')).toBe(false);
    const u = s.units.find((x) => x.side === 'allied' && onMap(x) && x.kind === 'combat' && x.re <= 1)!;
    for (const x of s.units) if (x.hex === NOVO) x.hex = null;
    u.hex = NOVO; u.moved = false; u.mpSpent = 0;
    s.dumps.push({ id: 'D-t', side: 'allied', hex: NOVO, tokens: 8 });
    const to = beach(s);
    expect(seaborneLandProblem(s, map, to)).toMatch(/실어 둔 짐이 없음/);
    expect(feat().hexActions!(s, map, NOVO).map((a) => a.id)).toEqual(['seaborne-load:0', 'seaborne-sp']);
    feat().actions!['seaborne-load:0']!(s, ctx, NOVO);
    feat().actions!['seaborne-sp']!(s, ctx, NOVO);
    expect(seaborneCargo(s).units.map((x) => x.id)).toEqual([u.id]);
    expect(seaborneCargo(s).tokens).toEqual({ [NOVO]: 4 });
    expect(feat().hexActions!(s, map, to).map((a) => a.id)).toEqual(['seaborne-clear', 'seaborne-land']);
    expect(seaborneLandProblem(s, map, NOVO)).toBeTruthy(); // 소련 항구에는 평소 수송으로
    const atNovo = () => s.dumps.filter((d) => d.side === 'allied' && d.hex === NOVO && !d.onUnitId).reduce((n, d) => n + d.tokens, 0);
    const sp0 = atNovo();
    const cap0 = s.seaCapUsed.allied;
    feat().actions!['seaborne-land']!(s, ctx, to);
    expect([u.hex, u.moved]).toEqual([to, true]);
    expect(s.dumps.find((d) => d.hex === to)!.tokens).toBe(4);
    expect(atNovo()).toBe(sp0 - 4);
    expect(s.seaCapUsed.allied).toBe(cap0);
    expect(seaborneLeft(s)).toBe(3);
    expect(seaborneCargo(s).units).toEqual([]);
    // 네 번을 다 쓰면 다음 턴에는 버튼이 없다
    cbMarkers(s).seaborne!.used = 4;
    s.pos.turn += 1;
    expect(feat().hexActions!(s, map, NOVO)).toEqual([]);
  });
  it('케르치 해협 결빙 (남부 강한 결빙): 아조프해 항구는 보급원·해상 수송 모두 불가, 아조프해 쪽·해협 헥스 상륙 불가', () => {
    const s = atMove();
    const KS = ['CB F54.10', 'CB F55.10', 'CB F56.10', 'CB F54.09', 'CB F56.09', 'CB F57.10'];
    for (const h of KS) cbMarkers(s).control![h] = 'allied';
    s.weather = cbWeatherText({ north: 0, south: 4, limited: false });
    expect(kerchFrozen(s)).toBe(false);
    expect(portSourceBlocked(s, 'CB G29.33', 'allied')).toBeNull();
    s.weather = cbWeatherText({ north: 0, south: 5, limited: false });
    expect(kerchFrozen(s)).toBe(true);
    expect(portSourceBlocked(s, 'CB G29.33', 'allied')).toMatch(/얼어/);
    expect(seaRouteBlocked(s, 'allied', 'CB J4.33', 'CB G29.33')).toMatch(/얼어/);
    expect(seaRouteBlocked(s, 'allied', 'CB J4.33', 'CB J18.23')).toBeNull(); // 흑해끼리는 그대로
    for (const u of s.units) if (u.hex && KS.includes(u.hex)) u.hex = null;
    expect(seaborneLandProblem(s, map, KS[0]!)).toMatch(/얼어 있어/);
    const g = [...map.hexes.values()].find((h) => h.zone === 'CB G' && isCoast(map, h.id) && !s.units.some((u) => u.hex === h.id))!.id;
    expect(seaborneLandProblem(s, map, g)).toMatch(/얼어 있어/);
  });
  it('용량: 노보로시스크를 잃으면 3 RE. 지도 F는 17행 이북·지도 G는 케르치 해협에 소련 전투 유닛이 있어야', () => {
    const s = atMove();
    cbMarkers(s).control![NOVO] = 'axis';
    expect(seaborneCap(s)).toBe(3);
    const g = [...map.hexes.values()].find((h) => h.zone === 'CB G' && isCoast(map, h.id) && !s.units.some((u) => u.hex === h.id) && !CB_PORTS.some((p) => p.hex === h.id))!.id;
    for (const x of s.units) if (x.hex && ['CB F54.10', 'CB F55.10', 'CB F56.10', 'CB F54.09', 'CB F56.09', 'CB F57.10'].includes(x.hex)) x.hex = null;
    expect(seaborneLandProblem(s, map, g)).toMatch(/케르치 해협 헥스에서 10헥스 안/);
    expect(seaborneLandProblem(s, map, 'GB A1.01')).toMatch(/지도 F·G·J/);
    const inland = [...map.hexes.values()].find((h) => h.zone === 'CB J' && map.isLand(h.id) && !isCoast(map, h.id))!.id;
    expect(seaborneLandProblem(s, map, inland)).toMatch(/해안 헥스에만/);
  });
});

describe('요새 (2.4)', () => {
  const feat = () => CB_FEATURES.find((f) => f.name.startsWith('2.4'))!;
  it('보급선이 끊긴 추축 유닛이 있는 도시에서만 선언. 요새 안의 방어 전투 보급은 공짜, 보급선이 이어지면 요새가 없어진다', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    const city = STALINGRAD[0]!;
    expect(map.hex(city)!.features.settlement).toMatch(/City/);
    // 스탈린그라드에 추축 유닛을 고립시켜 둔다 (소련 뒤쪽 — 보급선 없음)
    const ge = s.units.filter((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat' && u.steps >= 2).slice(0, 2);
    for (const u of s.units) if (u.hex === city) u.hex = null;
    for (const u of ge) { u.hex = city; u.orientation = 'combat'; u.mode = null; u.internal = 'ok'; }
    s.dumps = s.dumps.filter((d) => d.side !== 'axis');
    expect(inTraceSupply(s, ctx, ge[0]!)).toBe(false);
    expect(fortressProblem(s, ctx, 'CB K30.05')).toMatch(/대도시·소도시/);
    expect(feat().hexActions!(s, map, city).map((a) => a.id)).toEqual(['fortress']);
    // 선언 전: 보급이 없으니 내부 비축을 쓴다
    const before = payDefenseSupply(structuredClone(s), ctx, structuredClone(ge), false);
    expect(before.note).toMatch(/내부 비축/);
    feat().actions!.fortress!(s, ctx, city);
    expect(fortresses(s)).toEqual([city]);
    expect(fortressOf(s, city)).toBe(city);
    expect(feat().hexActions!(s, map, city).map((a) => a.id)).toEqual(['fortress-end']);
    const after = payDefenseSupply(s, ctx, ge, false);
    expect(after).toEqual({ supplied: true, note: expect.stringMatching(/방어 전투 보급 공짜 \(2\.4 4\)/) });
    expect(ge.every((u) => u.internal === 'ok')).toBe(true);
    // 소련 방어에는 해당 없음
    const sv = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat')!;
    expect(CBGB2_RULES.freeDefenseSupply!(s, ctx, [sv])).toBeNull();
    // 보급선이 다시 이어지면 (늘 보급으로 치면) 요새가 없어진다
    const linked = { ...ctx, rules: { ...ctx.rules, alwaysSupplied: () => true } };
    expect(CBGB2_RULES.freeDefenseSupply!(s, linked, ge)).toBeNull();
    expect(fortresses(s)).toEqual([]);
  });
  it('Kor 대대: 요새가 있으면 보급선이 끊긴 독일 HQ마다 하나, 끊긴 HQ에 준 수만큼 이어진 HQ에도', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    expect(korAvailable(s)).toEqual(KOR_BNS);
    const hqs = s.units.filter((u) => u.side === 'axis' && onMap(u) && u.kind === 'hq' && u.name.startsWith('Ge ')).slice(0, 3);
    expect(hqs.length).toBe(3);
    const [a, b, c] = hqs as [typeof hqs[0], typeof hqs[0], typeof hqs[0]];
    // a는 보급선이 끊긴 것으로, b·c는 이어진 것으로 친다
    const tctx = { ...ctx, rules: { ...ctx.rules, alwaysSupplied: (_s: GameState, _m: MapData, u: { id: string }) => u.id !== a.id } };
    a.hex = STALINGRAD[0]!;
    s.dumps = s.dumps.filter((d) => d.side !== 'axis');
    expect(korProblem(s, tctx, a.hex)).toMatch(/요새가 선언돼/);
    cbMarkers(s).fortresses = [STALINGRAD[0]!];
    expect(korProblem(s, tctx, b.hex!)).toMatch(/끊긴 HQ에 준 수만큼/);
    expect(feat().hexActions!(s, map, a.hex).map((x) => x.id)).toContain('fortress-kor');
    feat().actions!['fortress-kor']!(s, tctx, a.hex);
    expect(s.units.filter((u) => u.id.startsWith('kor-')).map((u) => [u.name, u.hex])).toEqual([[KOR_BNS[0], a.hex]]);
    expect(korProblem(s, tctx, a.hex)).toMatch(/HQ마다 하나/);
    expect(korAvailable(s).length).toBe(4);
    feat().actions!['fortress-kor']!(s, tctx, b.hex!); // 끊긴 HQ에 하나 줬으니 이어진 HQ에도 하나
    expect(korProblem(s, tctx, c.hex!)).toMatch(/끊긴 HQ에 준 수만큼/);
  });
  it('전투기 하나 공짜 정비 (2.4 3): 요새 안의 기지에서 전투기 하나만 정비할 때', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    const base = STALINGRAD[0]!;
    const f = s.aircraft.find((x) => x.side === 'axis' && !x.dead && x.airType === 'F')!;
    const t = s.aircraft.find((x) => x.side === 'axis' && !x.dead && x.airType !== 'F' && !x.full.airCombatParen === false)!;
    expect(CBGB2_RULES.freeRefit!(s, ctx, 'axis', base, [f])).toBeNull(); // 요새가 없으면 평소대로
    cbMarkers(s).fortresses = [base];
    expect(CBGB2_RULES.freeRefit!(s, ctx, 'axis', base, [f])).toMatch(/전투기 하나 공짜 정비/);
    expect(CBGB2_RULES.freeRefit!(s, ctx, 'axis', base, [f, f])).toBeNull();
    if (t) expect(CBGB2_RULES.freeRefit!(s, ctx, 'axis', base, [t])).toBeNull();
    expect(CBGB2_RULES.freeRefit!(s, ctx, 'allied', base, [f])).toBeNull();
    expect(CBGB2_RULES.freeRefit!(s, ctx, 'axis', 'GB A1.01', [f])).toBeNull(); // 요새 밖
  });
  it('보급선이 이어진 도시에는 선언할 수 없다. 해제 버튼', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    const linked = { ...ctx, rules: { ...ctx.rules, alwaysSupplied: () => true } };
    const u = s.units.find((x) => x.side === 'axis' && onMap(x) && x.kind === 'combat')!;
    u.hex = STALINGRAD[0]!;
    expect(fortressProblem(s, linked, STALINGRAD[0]!)).toMatch(/보급선이 끊긴 추축 유닛/);
    cbMarkers(s).fortresses = [STALINGRAD[0]!];
    feat().actions!['fortress-end']!(s, ctx, STALINGRAD[0]!);
    expect(fortresses(s)).toEqual([]);
  });
});

describe('파르티잔 (4.4)', () => {
  const feat = () => CB_FEATURES.find((f) => f.name.startsWith('4.4'))!;
  const atMove = (y: number, m: number, d: number) => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    s.pos.turn = cbTurn(y, m, d);
    s = advanceStep(ctx, autoLoss(ctx, s));
    for (let n = 0; n < 80 && !(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'mv.move'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    expect(currentStep(s.pos).id).toBe('mv.move');
    return s;
  };
  it('달마다의 수: 1941년 10월에는 없고, 달이 바뀌면 새로 받는다 — 남은 것은 Pax로', () => {
    const s0 = build('cbgb2-gbii-7-1');
    expect(cbMarkers(s0).partisans!.table['1941-12']).toBe(1);
    expect(partisansLeft(s0)).toBe(0);
    const s = atMove(1942, 3, 1);
    expect(partisansLeft(s)).toBe(2);
    // 다음 달 첫 소련 증원 페이즈: 남은 2 → Pax 2, 새로 2
    const pax = s.repls.allied.pax;
    let t = structuredClone(s);
    t.pos.turn = cbTurn(1942, 4, 1);
    t = advanceStep(ctx, autoLoss(ctx, t));
    for (let n = 0; n < 80 && !(phasingSide(t.pos) === 'allied' && currentStep(t.pos).id === 'reinforcement'); n++) t = advanceStep(ctx, autoLoss(ctx, t));
    feat().onStepEnter!(t);
    expect(partisansLeft(t)).toBe(2);
    expect(t.repls.allied.pax).toBeGreaterThanOrEqual(pax + 2);
    // Case Blue 지도만 쓰는 판에는 없다
    expect(cbMarkers(build('cbgb2-cb-6-1')).partisans).toBeUndefined();
  });
  it('철도 차단·항공 기지 습격·대대 전환: 소련 이동 페이즈에, 늪·울창한 숲에서 10헥스 안에서만', () => {
    const s = atMove(1942, 7, 1);
    expect(partisansLeft(s)).toBe(6);
    const rail = [...map.hexes.values()].find((h) => h.zone?.startsWith('GB') && partisanZone(map, h.id) && map.neighbors(h.id).some((n) => map.side(h.id, n)?.railroad))!.id;
    expect(feat().hexActions!(s, map, rail).map((a) => a.id)).toContain('partisan-rail');
    feat().actions!['partisan-rail']!(s, ctx, rail);
    expect(partisanRailCuts(s)).toEqual([rail]);
    expect(partisansLeft(s)).toBe(5);
    expect(() => feat().actions!['partisan-rail']!(structuredClone(s), ctx, rail)).toThrow(/이미 이번 달/);
    expect(feat().hexActions!(s, map, rail).map((a) => a.id)).toContain('partisan-cut-info');
    // 차단한 헥스에서 타는 추축 철도 수송은 두 배, 소련의 철도 수송에는 영향 없음
    expect(CBGB2_RULES.railInterdicted!(s, 'axis')).toEqual([rail]);
    expect(CBGB2_RULES.railInterdicted!(s, 'allied')).toEqual([]);
    for (const u of s.units) if (u.hex === rail) u.hex = null;
    s.control[rail] = 'axis';
    expect(railRoute(s, ctx, 'axis', rail, rail)).toEqual({ factor: 2, multi: false, tz: true });
    expect(railRoute(structuredClone({ ...s, control: { ...s.control, [rail]: 'allied' } }), ctx, 'allied', rail, rail)!.factor).toBe(1);
    // 구역 밖 (Case Blue 지도 남쪽 끝)
    expect(partisanZone(map, 'CB K30.05')).toBe(false);
    expect(() => feat().actions!['partisan-rail']!(structuredClone(s), ctx, 'CB K30.05')).toThrow(/10헥스 안/);
    // 습격: 추축 기지, 포격력 13 − 그 헥스 추축 전투력
    const ab = s.airbases.find((b) => b.side === 'axis' && partisanZone(map, b.hex))!;
    expect(ab).toBeTruthy();
    for (const u of s.units) if (u.side === 'axis' && u.hex === ab.hex) u.hex = null;
    expect(raidStrength(s, ab.hex)).toBe(13);
    feat().actions!['partisan-raid']!(s, ctx, ab.hex);
    expect(partisansLeft(s)).toBe(4);
    // 대대: 근위·공수 유닛이 있는 헥스에만
    const gd = s.units.find((u) => u.side === 'allied' && onMap(u) && / Gd /.test(u.name) && partisanZone(map, u.hex!))!;
    expect(gd).toBeTruthy();
    feat().actions!['partisan-bn']!(s, ctx, gd.hex!);
    expect(partisanBns(s).length).toBe(1);
    expect(partisansLeft(s)).toBe(3);
    const plain = s.units.find((u) => u.side === 'allied' && onMap(u) && partisanZone(map, u.hex!) && !s.units.some((x) => x.hex === u.hex && /(^|[ .])(Gd|Abn)( |$)/.test(x.name)))!;
    expect(() => feat().actions!['partisan-bn']!(structuredClone(s), ctx, plain.hex!)).toThrow(/공수 또는 근위/);
  });
});

describe('도착표의 제거·이전 알림 (1.4c)', () => {
  it('자료: 400개 가까운 항목, 날짜는 달력의 턴 날짜', () => {
    expect(OOA_NOTES.length).toBeGreaterThan(380);
    for (const [, day] of OOA_NOTES) expect(day).toBeGreaterThan(19410900);
    expect(OOA_NOTES.filter((n) => n[2] === 'transfer').every((n) => !!n[3] && !!n[4])).toBe(true);
  });
  it('GBII만 쓰는 판: GBII의 제거와, GBII를 떠나는 이전(제거)·GBII로 오는 이전(증원)만 알린다', () => {
    const s = build('cbgb2-gbii-7-1');
    expect(ooaNotesDue(s, 'axis')).toEqual([]); // 시작 턴의 것은 알리지 않는다
    s.pos.turn = cbTurn(1941, 10, 12); // 추축: EatG 제거(무관)·CB→EatG 이전(무관)
    expect(ooaNotesDue(s, 'axis').filter((l) => !/^선택 증원/.test(l))).toEqual([]); // 그날의 GBII 선택 증원(스페인 250 사단)만 따로 나온다
    s.pos.turn = cbTurn(1941, 10, 8); // 추축: EatG → GBII 이전 = 증원
    const due = ooaNotesDue(s, 'axis');
    expect(due.length).toBe(1);
    expect(due[0]).toMatch(/^이전으로 증원 \[EatG → GBII\]: 9 Pz Div/);
    expect(ooaNotesDue(s, 'allied').every((l) => !/9 Pz Div/.test(l))).toBe(true);
    // 알림 줄과 로그
    const lines = CB_FEATURES.find((f) => f.name.startsWith('1.4c'))!.beforeArrivals!(s, 'axis');
    expect(lines[0]).toMatch(/^▶ 도착표의 제거·이전 \(1\.4c\) 1건/);
    expect(lines.length).toBe(2);
    expect(lines[1]).toMatch(/^· 이전으로 증원/);
  });
  it('세 지도 세트를 다 쓰는 판: 이전은 효과가 없고 제거만 알린다', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    s.pos.turn = cbTurn(1942, 8, 15);
    const due = ooaNotesDue(s, 'axis');
    expect(due.some((l) => /^제거/.test(l))).toBe(true);
    expect(due.every((l) => !/^이전/.test(l))).toBe(true);
  });
});

describe('근위 군단 교환 (3.5b)', () => {
  const feat = () => CB_FEATURES.find((f) => f.name.startsWith('3.5b'))!;
  it('표의 새 유닛은 모두 카운터에 있고, 합본 시나리오에 옛 군단과 함께 나온다', () => {
    const names = new Set<string>(counters.units.map((c: { name: string }) => c.name));
    for (const x of GUARDS_CORPS) for (const n of x.units) expect(names.has(n), n).toBe(true);
    for (const x of GUARDS_CORPS) expect([...names].some((n) => x.old.test(n)), x.name).toBe(true);
  });
  it('증원 페이즈 시작에 옛 군단의 자리에 놓인다: 표시를 물려받고, 남는 카운터는 같이 쌓이고, 옛 군단은 제거. 한 번만', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    const x = GUARDS_CORPS.find((c) => c.name.startsWith('1 근위 전차'))!;
    const tpl = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat')!;
    const mk = (name: string, patch: Partial<typeof tpl>) => { const u = { ...structuredClone(tpl), id: `t-${name}`, name, ...patch }; s.units.push(u); return u; };
    // 판에 있던 같은 이름의 유닛은 치우고 시험용으로 다시 만든다
    s.units = s.units.filter((u) => !x.units.includes(u.name) && !x.old.test(u.name));
    const fresh = x.units.map((n) => mk(n, { hex: null, arrivesTurn: s.pos.turn }));
    const o1 = mk('Sv 26.Tk 19 Tk Bde', { hex: 'EatG B10.10', mode: 'dg', internal: 'low' });
    const o2 = mk('Sv 26.Tk 157 Tk Bde', { hex: null, dead: true });
    const lines = feat().beforeArrivals!(s, 'allied');
    expect(lines.join(' ')).toMatch(/1 근위 전차 군단 교환/);
    expect([fresh[0]!.hex, fresh[0]!.mode, fresh[0]!.internal, fresh[0]!.arrivesTurn, fresh[0]!.dead]).toEqual(['EatG B10.10', 'dg', 'low', undefined, false]);
    expect([fresh[1]!.dead, fresh[1]!.hex]).toEqual([true, null]); // 옛 유닛이 데드 파일 → 새 유닛도 데드 파일 (재건 가능)
    expect(fresh[1]!.noRebuild).toBeFalsy();
    expect([fresh[2]!.hex, fresh[3]!.hex]).toEqual(['EatG B10.10', 'EatG B10.10']); // 남는 카운터는 같이 쌓는다
    for (const o of [o1, o2]) expect([o.dead, o.hex, o.noRebuild]).toEqual([true, null, true]);
    expect(feat().beforeArrivals!(s, 'allied')).toEqual([]);
    expect(feat().beforeArrivals!(structuredClone(s), 'axis')).toEqual([]);
  });
  it('옛 군단이 이 판에 없으면 새 유닛은 보통 증원으로 남는다', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    const x = GUARDS_CORPS.find((c) => c.name.startsWith('5 근위 전차'))!;
    const tpl = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat')!;
    s.units = s.units.filter((u) => !x.units.includes(u.name) && !x.old.test(u.name));
    const g = { ...structuredClone(tpl), id: 't-g', name: x.units[0]!, hex: null, arrivesTurn: s.pos.turn };
    s.units.push(g);
    expect(feat().beforeArrivals!(s, 'allied').join(' ')).toMatch(/보통 증원/);
    expect(g.arrivesTurn).toBe(s.pos.turn);
  });
});

describe('근위 교환 (3.5a)', () => {
  const feat = () => CB_FEATURES.find((f) => f.name.startsWith('3.5a'))!;
  it('도착표의 교환 유닛은 증원으로 들어오지 않고 풀로 간다. 증원 페이즈에 같은 종류·AR 2 차이 안의 유닛과 그 자리에서 바꾼다', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    expect(GUARDS_EXCHANGE_UNITS.length).toBeGreaterThan(80);
    const gd = s.units.find((u) => u.arrivesTurn !== undefined && GUARDS_EXCHANGE_UNITS.includes(u.name) && / RD$/.test(u.name))!;
    expect(gd).toBeTruthy();
    s.pos.turn = gd.arrivesTurn!;
    s = advanceStep(ctx, autoLoss(ctx, s));
    for (let n = 0; n < 80 && !(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'reinforcement'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    expect(currentStep(s.pos).id).toBe('reinforcement');
    const pool = guardsPool(s);
    expect(pool.map((u) => u.id)).toContain(gd.id);
    const g = s.units.find((u) => u.id === gd.id)!;
    expect([g.dead, g.hex, g.arrivesTurn, g.noRebuild]).toEqual([true, null, undefined, true]);
    // 풀의 다른 유닛은 치우고 이 유닛만 남긴다
    cbMarkers(s).guardsPool = [g.id];
    const old = s.units.find((u) => u.side === 'allied' && onMap(u) && / RD$/.test(u.name) && !/ Gd /.test(u.name) && u.ar >= g.ar - 2 && u.steps >= 2)!;
    expect(old).toBeTruthy();
    const hex = old.hex!;
    for (const u of s.units) if (u !== old && u.hex === hex && u.side === 'allied' && / RD$/.test(u.name)) u.hex = null;
    old.stepsLost = 1; old.mode = 'dg'; old.internal = 'low';
    // AR이 너무 낮은 유닛뿐인 헥스에는 버튼이 없다
    const weak = s.units.find((u) => u.side === 'allied' && onMap(u) && / RD$/.test(u.name) && u.ar < g.ar - 2 && u.hex !== hex);
    if (weak && !s.units.some((u) => u !== weak && u.hex === weak.hex && / RD$/.test(u.name))) expect(feat().hexActions!(s, map, weak.hex!)).toEqual([]);
    expect(feat().hexActions!(s, map, hex).map((a) => a.id)).toEqual(['gd-exchange']);
    expect(exchangePair(s, hex)!.map((u) => u.id)).toEqual([g.id, old.id]);
    feat().actions!['gd-exchange']!(s, ctx, hex);
    expect([g.dead, g.hex, g.stepsLost, g.mode, g.internal, g.noRebuild]).toEqual([false, hex, 1, 'dg', 'low', undefined]);
    expect([old.dead, old.hex, old.noRebuild]).toEqual([true, null, undefined]);
    expect(guardsPool(s)).toEqual([]);
    expect(feat().hexActions!(s, map, hex)).toEqual([]);
  });
  it('예외: 공수 군단은 종류·AR 조건 없이 근위 사단으로 — 여단이 모자라면 그만큼 스텝을 잃고 온다', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    for (let n = 0; n < 80 && !(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'reinforcement'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    const gd = s.units.find((u) => GUARDS_EXCHANGE_UNITS.includes(u.name) && / RD$/.test(u.name) && u.steps >= 3)!;
    expect(gd).toBeTruthy();
    gd.arrivesTurn = undefined; gd.dead = true; gd.hex = null; gd.noRebuild = true;
    cbMarkers(s).guardsPool = [gd.id];
    const tpl = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat')!;
    s.units = s.units.filter((u) => !/^Sv 4 Abn Corps /.test(u.name));
    const hex = tpl.hex!;
    const mk = (name: string, patch: Partial<typeof tpl> = {}) => { const u = { ...structuredClone(tpl), id: `t-${name}`, name, hex, ar: 0, ...patch }; s.units.push(u); return u; };
    const b1 = mk('Sv 4 Abn Corps 7 Bde'), b2 = mk('Sv 4 Abn Corps 8 Bde');
    const b3 = mk('Sv 4 Abn Corps 214 Bde', { hex: 'GB A10.10' }); // 다른 곳에 살아 있으면 안 된다
    expect(abnExchange(s, hex)).toBeNull();
    b3.dead = true; b3.hex = null;
    const x = abnExchange(s, hex)!;
    expect([x[0].id, x[1].length, x[2]]).toEqual([gd.id, 2, 1]);
    const feat = CB_FEATURES.find((f) => f.name.startsWith('3.5a'))!;
    expect(feat.hexActions!(s, map, hex).map((a) => a.id)).toContain('gd-exchange-abn');
    feat.actions!['gd-exchange-abn']!(s, ctx, hex);
    expect([gd.dead, gd.hex, gd.stepsLost, gd.noRebuild]).toEqual([false, hex, 1, undefined]);
    expect([b1.dead, b2.dead]).toEqual([true, true]);
    expect(guardsPool(s)).toEqual([]);
  });
  it('전차 여단은 전차 여단과만 바꾼다', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    const tk = s.units.find((u) => u.arrivesTurn !== undefined && GUARDS_EXCHANGE_UNITS.includes(u.name) && /Tk Bde/.test(u.name))!;
    expect(tk).toBeTruthy();
    cbMarkers(s).guardsPool = [tk.id];
    const rd = s.units.find((u) => u.side === 'allied' && onMap(u) && / RD$/.test(u.name) && !/ Gd /.test(u.name))!;
    for (const u of s.units) if (u.hex === rd.hex && /(Tk|Tank) Bde/.test(u.name)) u.hex = null;
    expect(exchangePair(s, rd.hex!)).toBeNull();
    const bde = s.units.find((u) => u.side === 'allied' && onMap(u) && /(Tk|Tank) Bde/.test(u.name) && !/Gd /.test(u.name) && u.ar >= tk.ar - 2);
    if (bde) expect(exchangePair(s, bde.hex!)![0].id).toBe(tk.id);
  });
});

describe('근위 항공기 전환 (3.4e)', () => {
  const feat = () => CB_FEATURES.find((f) => f.name.startsWith('3.4e'))!;
  const atReinf = (y: number, m: number, d: number) => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    s.pos.turn = cbTurn(y, m, d);
    s = advanceStep(ctx, autoLoss(ctx, s));
    for (let n = 0; n < 80 && !(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'reinforcement'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    expect(currentStep(s.pos).id).toBe('reinforcement');
    return s;
  };
  it('도착표의 날부터 풀에 나온다: 1941년 12월 8일 LaGG.3 하나, 1942년 3월 8일 Yak.7b 둘', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    expect(guardsAirPool(s)).toEqual({});
    s.pos.turn = cbTurn(1941, 12, 8);
    expect(guardsAirPool(s)).toEqual({ 'Sv Gd LaGG.3': 1 });
    s.pos.turn = cbTurn(1942, 3, 8);
    expect(guardsAirPool(s)).toEqual({ 'Sv Gd LaGG.3': 1, 'Sv Gd Yak.7b': 2 });
    // Case Blue 지도만 쓰는 판에는 없다 (모두 GBII 몫)
    const c = build('cbgb2-cb-6-1');
    c.pos.turn = cbTurn(1943, 3, 1);
    expect(guardsAirPool(c)).toEqual({});
  });
  it('소련 증원 페이즈에 기지의 전투기 하나를 근위로: 뺀 항공기는 데드 파일, 근위는 완편·비활성. 괄호 공대공(폭격기)은 못 바꾸고, 격추되면 풀로 돌아온다', () => {
    const s = atReinf(1941, 12, 8);
    const name = 'Sv Gd LaGG.3';
    const f = s.aircraft.find((a) => a.side === 'allied' && !a.dead && !!a.base && !a.base.startsWith('off:') && !a.full.airCombatParen && s.airbases.some((b) => b.hex === a.base && b.side === 'allied'))!;
    expect(f).toBeTruthy();
    const base = f.base!;
    // 그 기지의 다른 항공기는 치워서 고를 대상을 하나로
    for (const a of s.aircraft) if (a !== f && a.base === base) a.base = null;
    f.stepsLost = 1;
    expect(feat().hexActions!(s, map, base).map((a) => a.id)).toEqual([`gdair:${name}`]);
    expect(feat().hexActions!(s, map, 'GB A1.01')).toEqual([]);
    feat().actions![`gdair:${name}`]!(s, ctx, base);
    expect(f.dead).toBe(true);
    const g = s.aircraft.find((a) => a.id.startsWith('gdair-'))!;
    expect([g.name, g.base, g.active, g.stepsLost]).toEqual([name, base, false, 0]);
    expect(guardsAirPool(s)).toEqual({});
    expect(guardsAirProblem(s, base, name)).toMatch(/장수가 없음/);
    // 격추되면 데드 파일에 남지 않고 풀로
    g.dead = true;
    feat().onStepEnter!(s);
    expect(s.aircraft.some((a) => a.id.startsWith('gdair-'))).toBe(false);
    expect(guardsAirPool(s)).toEqual({ [name]: 1 });
    // 괄호 공대공뿐인 기지에서는 못 바꾼다
    const b = s.aircraft.find((a) => a.side === 'allied' && !a.dead && a.full.airCombatParen)!;
    b.base = base;
    expect(guardsAirProblem(s, base, name)).toMatch(/바꿀 항공기가 없음/);
  });
});

describe('스키 부대 (3.5j)', () => {
  const feat = CB_FEATURES.find((f) => f.name.startsWith('3.5j'))!;
  const act = (s: GameState, id: string, hex: string) => { feat.actions![id]!(s, ctx, hex); return s; };
  const toStep = (s0: GameState, step: (id: string) => boolean) => {
    let s = s0;
    for (let n = 0; n < 80 && !(phasingSide(s.pos) === 'allied' && step(currentStep(s.pos).id)); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    return s;
  };
  it('스키 대대: 1941/42 겨울 소련 이동 페이즈에 보병 사단의 스텝 하나로 둘, 한도 16(GBII), 다시 흡수', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    expect(skiLimit(s, 'bn')).toBe(16);
    s.pos.turn = cbTurn(1941, 12, 1);
    s = toStep(advanceStep(ctx, autoLoss(ctx, s)), (id) => id === 'mv.move');
    expect(skiBnProblem(structuredClone(s), 'GB A1.01')).toMatch(/보병 사단이 있는 헥스/);
    const div = s.units.find((u) => u.side === 'allied' && onMap(u) && / RD$/.test(u.name) && u.steps - u.stepsLost >= 2 && u.ar >= 2)!;
    expect(div).toBeTruthy();
    const before = div.stepsLost;
    s = act(s, 'ski-bn', div.hex!);
    const d2 = s.units.find((u) => u.id === div.id)!;
    expect(d2.stepsLost).toBe(before + 1);
    expect(skiOnMap(s, 'bn')).toBe(2);
    expect(s.units.filter((u) => u.id.startsWith('skibn-')).every((u) => u.noRebuild && u.hex === div.hex)).toBe(true);
    // 잃은 대대는 한도를 줄인다
    const t = structuredClone(s);
    t.units.find((u) => u.id.startsWith('skibn-'))!.dead = true;
    expect(skiLimit(t, 'bn')).toBe(15);
    // 흡수: 대대 둘이 사라지고 스텝이 돌아온다
    s = act(s, 'ski-absorb', div.hex!);
    expect(skiOnMap(s, 'bn')).toBe(0);
    expect(s.units.find((u) => u.id === div.id)!.stepsLost).toBe(before);
    expect(skiLimit(s, 'bn')).toBe(16);
  });
  it('스키 대대는 1942년 4월 12일 소련 증원 페이즈에 해산 — 하나에 Pax 1. 여단은 1942/43 겨울에 Pax 1로', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    const tpl = cbMarkers(s).ski!;
    const hq = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'hq')!;
    s.units.push({ ...structuredClone(tpl.bn!), id: 'skibn-t1', hex: hq.hex, dead: false }, { ...structuredClone(tpl.bn!), id: 'skibn-t2', hex: hq.hex, dead: false });
    s.pos.turn = cbTurn(1942, 4, 12);
    const pax = s.repls.allied.pax;
    s = toStep(advanceStep(ctx, autoLoss(ctx, s)), (id) => id === 'reinforcement');
    expect(skiOnMap(s, 'bn')).toBe(0);
    expect(s.repls.allied.pax).toBeGreaterThanOrEqual(pax + 2);
    expect(skiBdeProblem(s, hq.hex!)).toMatch(/겨울에만/);
    // 1942년 11월: 여단
    s.pos.turn = cbTurn(1942, 11, 1);
    s = toStep(advanceStep(ctx, autoLoss(ctx, s)), (id) => id === 'reinforcement');
    const hq2 = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'hq')!;
    s.repls.allied.pax = 1;
    expect(skiLimit(s, 'bde')).toBe(20);
    s = act(s, 'ski-bde', hq2.hex!);
    expect(skiOnMap(s, 'bde')).toBe(1);
    expect(s.repls.allied.pax).toBe(0);
    expect(skiBdeProblem(s, hq2.hex!)).toMatch(/Pax 보충이 없음/);
  });
  it('Case Blue 지도만 쓰는 판에는 스키 부대가 없다', () => {
    const s = build('cbgb2-cb-6-1');
    expect(skiLimit(s, 'bn')).toBe(0);
    expect(skiLimit(s, 'bde')).toBe(0);
  });
});

describe('경제 (1.9) — 보급 상태 수정', () => {
  it('유전: 세 헥스를 모두 차지하고 석유 개발 여단이 유전 헥스에 있을 때 독일 +1씩, 그로즈니는 소련 −1', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    updateControl(s);
    const c = cbMarkers(s).control!;
    expect(cbEconomyMods(s, map, 'axis')).toEqual([]);
    for (const h of [...OIL_MAIKOP, ...OIL_GROZNY]) c[h] = 'axis';
    expect(cbEconomyMods(s, map, 'axis')).toEqual([]); // 여단이 없으면 효과 없음
    const u = s.units.find((x) => x.side === 'axis' && onMap(x) && x.kind === 'combat')!;
    u.name = 'Ge Krasnodar Oil Exploitation Bde'; u.hex = OIL_MAIKOP[0]!;
    expect(cbEconomyMods(s, map, 'axis').map((m) => m.mod)).toEqual([1, 1]); // 여단 하나가 두 유전에 다 통한다
    expect(cbEconomyMods(s, map, 'allied')).toEqual([{ name: '그로즈니 유전 상실', mod: -1 }]);
    c[OIL_GROZNY[0]!] = 'allied';
    expect(cbEconomyMods(s, map, 'axis').map((m) => m.name)).toEqual(['마이코프 유전']);
    expect(cbEconomyMods(s, map, 'allied')).toEqual([]);
  });
  it('아스트라한·바스쿤차크 철도 −2 (둘 다여도 한 번), GBII만 쓰는 판에는 적용 안 함', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    updateControl(s);
    const line = baskunchakLine(map);
    expect(line).toContain('EatG E14.10');
    cbMarkers(s).control!['CB H59.18'] = 'axis';
    expect(cbEconomyMods(s, map, 'allied')).toEqual([{ name: '아스트라한 상실', mod: -2 }]);
    const u = s.units.find((x) => x.side === 'axis' && onMap(x) && x.kind === 'combat')!;
    u.hex = line[line.length - 1]!;
    expect(cbEconomyMods(s, map, 'allied')).toEqual([{ name: '바스쿤차크 철도 차단', mod: -2 }]);
    const g = build('cbgb2-gbii-7-1');
    updateControl(g);
    cbMarkers(g).control!['CB H59.18'] = 'axis';
    expect(cbEconomyMods(g, map, 'allied')).toEqual([]);
  });
  it('독일 흑해 해상 수송량 1은 세바스토폴을 가진 뒤에만', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    updateControl(s);
    const c = cbMarkers(s).control!;
    for (const h of SEVASTOPOL) c[h] = 'allied';
    expect(CBGB2_RULES.seaCap(s, 'axis')).toBe(0);
    for (const h of SEVASTOPOL) c[h] = 'axis';
    expect(CBGB2_RULES.seaCap(s, 'axis')).toBe(1);
  });
});

describe('남쪽 끝 박스 (3.3)', () => {
  const toSovietMove = (id: string) => {
    let s = autoSetupAll(ctx, beginGame(ctx, build(id)));
    for (let n = 0; n < 80 && !(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'mv.move'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    expect(currentStep(s.pos).id).toBe('mv.move');
    return s;
  };
  const B = CBGB2_RULES.boxes!;
  it('소련 유닛이 별 헥스에서 박스로 들어가고, 같은 턴에는 다시 못 나온다. 다음 턴에 별 헥스로 나온다', () => {
    const s = toSovietMove('cbgb2-cb-7-3-7-4');
    expect(southBoxInPlay(s)).toBe(true);
    const u = s.units.find((x) => x.side === 'allied' && onMap(x) && x.kind === 'combat')!;
    const star = southBoxStars(s)[0]!;
    u.hex = 'CB K30.05'; u.moved = false;
    expect(() => B.enter(structuredClone(s), ctx, [u.id], [], SOUTH_BOX)).toThrow(/별 표시 헥스에서만/);
    u.hex = star;
    B.enter(s, ctx, [u.id], [], SOUTH_BOX);
    expect(u.hex).toBe(SOUTH_BOX);
    expect(CBGB2_RULES.alwaysSupplied!(s, map, u)).toBe(true);
    u.moved = false;
    expect(B.exitTargets(s, ctx, [u.id], [])).toEqual(southBoxStars(s));
    expect(() => B.exit(structuredClone(s), ctx, [u.id], [], star)).toThrow(/한 턴에/);
    s.pos.turn += 1;
    expect(() => B.exit(structuredClone(s), ctx, [u.id], [], 'CB K30.05')).toThrow(/별 표시 헥스로만/);
    B.exit(s, ctx, [u.id], [], star);
    expect(u.hex).toBe(star);
    u.moved = false;
    expect(() => B.enter(structuredClone(s), ctx, [u.id], [], SOUTH_BOX)).toThrow(/한 턴에/);
  });
  it('추축 유닛은 못 들어가고, 추축 유닛이 있는 별 헥스로는 못 나온다. 소련의 아군 박스(해상 수송 가능)', () => {
    const s = toSovietMove('cbgb2-cb-7-3-7-4');
    const star = SOUTH_EDGE_STARS_K[0]!;
    const ax = s.units.find((x) => x.side === 'axis' && onMap(x) && x.kind === 'combat')!;
    ax.hex = star; ax.moved = false;
    expect(() => B.enter(structuredClone(s), ctx, [ax.id], [], SOUTH_BOX)).toThrow(/소련 유닛만/);
    expect(southBoxStars(s)).not.toContain(star);
    expect(CBGB2_RULES.unlimitedSupplyBox!(s, SOUTH_BOX, 'allied')).toBe(true);
    expect(CBGB2_RULES.unlimitedSupplyBox!(s, SOUTH_BOX, 'axis')).toBe(false);
    expect(CBGB2_RULES.placeNames![SOUTH_BOX]).toMatch(/남쪽 끝/);
  });
  it('별 헥스가 구역 밖인 판(GBII만)에는 박스가 없다', () => {
    const s = build('cbgb2-gbii-7-1');
    expect(southBoxInPlay(s)).toBe(false);
    expect(CBGB2_RULES.unlimitedSupplyBox!(s, SOUTH_BOX, 'allied')).toBe(false);
    expect(B.exitTargets(s, ctx, ['x'], [])).toBeNull();
  });
});

describe('해상 수송 (19.0, 항구 1.7)', () => {
  it('소련 이동 단계에 흑해 항구 사이로 유닛을 나른다 — 카스피해·아조프해(해협 없이)는 거부', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    for (let n = 0; n < 80 && !(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'mv.move'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    expect(currentStep(s.pos).id).toBe('mv.move');
    expect(CBGB2_RULES.seaCap(s, 'allied')).toBe(5); // 1942년 소련 해상 수송량: 흑해 2 + 카스피해 3 (바다별로 따로 셈)
    const u = s.units.find((x) => x.side === 'allied' && onMap(x) && x.kind === 'combat' && x.re <= 1 && x.steps === 1)!;
    u.hex = 'CB J4.33'; u.orientation = 'move'; u.mode = null; u.mpSpent = 0; u.moved = false; // 노보로시스크
    const go = (to: string) => { const t = structuredClone(s); seaShip(t, ctx, [u.id], 0, 'CB J4.33', to); return t; };
    const ok = go('CB J18.23'); // 투압세
    expect(ok.units.find((x) => x.id === u.id)!.hex).toBe('CB J18.23');
    expect(ok.seaCapUsed.allied).toBeGreaterThan(0);
    expect(() => go('CB H59.18')).toThrow(/다른 바다/); // 아스트라한 (카스피해)
    cbMarkers(s).control!['CB F54.10'] = 'axis'; // 해협 헥스 하나가 독일 손에
    expect(() => go('CB G29.33')).toThrow(/케르치 해협/); // 로스토프 (아조프해)
    expect(seaRouteBlocked(s, 'allied', 'CB K54.03', 'CB H59.18')).toBeNull(); // 카스피해끼리
    expect(seaRouteBlocked(s, 'allied', 'box:South Edge', 'CB J4.33')).toBeNull(); // 박스는 간섭하지 않음
  });
});

describe('시작 상태의 스택 초과 (4.8a)', () => {
  it('어느 시나리오도 스택 초과로 시작하지 않는다 — 모듈이 한 헥스에 쌓아 둔 배치 묶음은 자유 배치 박스로', () => {
    // 여기에 걸리면 시나리오 변환이 유닛이 아닌 카운터를 유닛으로 올렸거나(Replacement Pax의 예) 배치 묶음이 한 헥스에 쌓인 것
    const found: Record<string, string> = {};
    for (const id of Object.keys(CBGB2_SCENARIOS)) {
      const ov = overstacked(build(id));
      if (ov.length) found[id] = ov.map((o) => `${o.hex} ${o.re}`).sort().join(', ');
    }
    expect(found).toEqual({});
  });
  it("7.7 + 7.8: 'near Voro'의 전차 여단 11개는 GB F8.03에 쌓이지 않고 소련 자유 배치 박스에서 시작한다", () => {
    const s = build('cbgb2-cb-7-7-7-8');
    expect(FREE_STACKS['cbgb2-cb-7-7-7-8']![0]!.book).toBe(true);
    expect(s.units.filter((u) => u.hex === 'GB F8.03' && u.side === 'allied').length).toBe(0);
    const box = s.units.filter((u) => u.hex === 'box:소련 자유 배치');
    for (const n of ['Sv 201 Tk Bde', 'Sv 116 Tk Bde', 'Sv 14 Tk Bde', 'Sv 17.Tk 66 Tk Bde', 'Sv 25.Tk 111 Tk Bde']) expect(box.some((u) => u.name === n), n).toBe(true);
    expect(s.log.join(' ')).toMatch(/near Voro/);
  });
});

describe('구역의 위·아래 테두리는 일자 (종이 지도의 테두리)', () => {
  it('지도 E를 쓰고 그 위 지도 D는 안 쓰는 구역 (GBII 5.3): 맨 윗줄 xx.35(위쪽 지도 D의 xx.01)가 들어오고, 그 사이에 낀 헥스는 반쪽으로 들어온다', () => {
    const s = [...Object.keys(CBGB2_SCENARIOS)].map((id) => build(id)).find((x) => { const z = (x.scenario as { area?: { zones?: string[] } } | undefined)?.area?.zones; return !!z && z.includes('GB E') && !z.includes('GB D'); })!;
    expect(s).toBeTruthy(); // GBII 5.3 (지도 B·E)
    const area = CBGB2_RULES.playArea!(s, map)! as ReadonlySet<string> & { half?: ReadonlySet<string> };
    expect(area.has('GB D1.01')).toBe(true); // = E1.35 (온전한 헥스)
    expect(area.half!.has('GB D1.01')).toBe(false);
    expect(area.has('GB D2.01')).toBe(true); // 사이에 낀 헥스 — 테두리 선이 한가운데를 지난다
    expect(area.half!.has('GB D2.01')).toBe(true);
    expect(cbHalfHex('GB D2.01', s)).toBe(true);
    expect(area.has('GB D1.02')).toBe(false); // 그 위는 구역 밖
    expect(area.has('GB D2.02')).toBe(false);
    // 반쪽 헥스들의 중심은 모두 같은 높이 (일자 테두리 위)
    const ys = [...area.half!].map((h) => map.hex(h)!).filter((h) => h.zone === 'GB D').map((h) => h.px.y);
    expect(ys.length).toBeGreaterThan(8);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(6);
  });
  it('GBII 5.1 (지도 C): 위쪽 테두리 — 홀수 열은 C xx.35가 온전히, 짝수 열은 B xx.01이 빠짐없이 반쪽으로 (경계에 이가 빠진 곳이 없다)', () => {
    const s = build('cbgb2-gbii-5-1');
    const area = CBGB2_RULES.playArea!(s, map)! as ReadonlySet<string> & { half?: ReadonlySet<string> };
    // 홀수 열의 맨 윗줄은 데이터에 'GB C열.35' 또는 위쪽 지도의 이름 'GB B열.01'로 들어 있다 (열마다 다름) — 어느 이름이든 온전히 구역 안
    for (let c = 1; c <= 61; c += 2) {
      const own = `GB C${c}.35`, id = map.hex(own) ? own : `GB B${c}.01`;
      expect(area.has(id), id).toBe(true);
      expect(area.half!.has(id), id).toBe(false);
      if (map.hex(own)) expect(area.has(`GB B${c}.01`), `B${c}.01`).toBe(false); // 그 위 줄은 구역 밖
      else expect(area.has(`GB B${c}.02`), `B${c}.02`).toBe(false);
    }
    for (let c = 2; c <= 62; c += 2) { expect(area.half!.has(`GB B${c}.01`), `B${c}.01`).toBe(true); expect(area.has(`GB B${c}.02`), `B${c}.02`).toBe(false); }
  });
  it('구역을 쓰는 모든 시나리오: 반쪽 헥스는 구역 안이고, 한 지도의 반쪽 헥스는 위·아래 한 줄씩뿐', () => {
    for (const id of Object.keys(CBGB2_SCENARIOS)) {
      const s = build(id);
      const area = CBGB2_RULES.playArea!(s, map) as (ReadonlySet<string> & { half?: ReadonlySet<string> }) | null;
      if (!area?.half) continue;
      for (const h of area.half) expect(area.has(h), `${id} ${h}`).toBe(true);
      expect(area.half.size, id).toBeLessThan(area.size / 10);
    }
  });
});

describe('보충표의 포병 여단 재건 (1.13)', () => {
  it('보충표에서 받은 재건으로 데드 파일의 포병·카츄샤 여단을 HQ 근처에 완편으로 되살린다 — 그 증원 페이즈에만', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    for (let n = 0; n < 80 && !(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'reinforcement'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    expect(currentStep(s.pos).id).toBe('reinforcement');
    const feat = CB_FEATURES.find((f) => f.name.startsWith('1.13'))!;
    const hq = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'hq' && u.orientation === 'combat' && u.mode === null && !s.units.some((x) => x.side === 'axis' && x.hex && hexDistance(x.hex, u.hex!) <= 2))!;
    expect(hq).toBeTruthy();
    const art = s.units.find((u) => u.side === 'allied' && u.kind === 'artillery' && /(Arty|Katyusha|Katy) Bde/.test(u.name))!;
    expect(art).toBeTruthy();
    for (const u of s.units) if (u.side === 'allied' && u.dead && u.kind === 'artillery') u.noRebuild = true; // 후보는 하나만
    art.dead = true; art.hex = null; art.stepsLost = 0; art.noRebuild = undefined;
    expect(artyRebuildProblem(s, map, hq.hex!)).toMatch(/받은 포병 재건이 없음/);
    cbMarkers(s).artyRepl = { turn: s.pos.turn, left: 1 };
    expect(artyRebuildProblem(s, map, hq.hex!)).toBeNull();
    expect(artyRebuildProblem(s, map, 'CB K30.05')).toBeTruthy(); // HQ가 멀다
    expect(feat.hexActions!(s, map, hq.hex!).map((a) => a.id)).toContain('arty-rebuild:0');
    feat.actions!['arty-rebuild:0']!(s, ctx, hq.hex!);
    expect([art.dead, art.hex, art.stepsLost]).toEqual([false, hq.hex, 0]);
    expect(cbMarkers(s).artyRepl!.left).toBe(0);
    expect(artyRebuildProblem(s, map, hq.hex!)).toMatch(/받은 포병 재건이 없음/);
    // 다음 턴에는 못 쓴다
    cbMarkers(s).artyRepl = { turn: s.pos.turn - 1, left: 2 };
    expect(artyRebuildProblem(s, map, hq.hex!)).toMatch(/받은 포병 재건이 없음/);
  });
});

describe('증원 진입 도시 (1.8b 1·9)', () => {
  it('모스크바는 동쪽으로 나가는 철도가 이어져 있으면 열리고, 그 철도가 끊기면 닫힌다', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    const mos = () => cbEntryPoints(s, map, 'allied').find((p) => p.rule === '1.8b 1')!;
    expect(mos()).toMatchObject({ name: '모스크바', open: true });
    expect(mos().hexes.length).toBe(7);
    expect(cbSupplyEntryHexes(s, map, 'allied')).toEqual(expect.arrayContaining(mos().hexes));
    // 독일이 모스크바 헥스 하나를 가지면 닫힌다
    const ge = s.units.find((u) => u.side === 'axis' && u.kind === 'combat' && onMap(u))!;
    ge.hex = mos().hexes[0]!;
    cbMarkers(s).control = { ...(cbMarkers(s).control ?? {}), [ge.hex]: 'axis' };
    expect(mos().open).toBe(false);
    // GBII만 쓰는 판에는 아스트라한이 나오지 않는다
    expect(cbEntryPoints(s, map, 'allied').some((p) => p.rule === '1.8b 9')).toBe(false);
  });
});

describe('증원 진입 도시 (1.8b 3·10)', () => {
  it('세바스토폴은 소련이 가지고 있으면 제한 진입점으로, 로스토프는 마하치칼라까지 철도가 이어질 때 열린다', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const pts = cbEntryPoints(s, map, 'allied');
    const sev = pts.find((p) => p.rule === '1.8b 3'), ros = pts.find((p) => p.rule === '1.8b 10');
    expect(sev).toBeTruthy(); expect(ros).toBeTruthy();
    expect(sev!.open).toBe(holder(s, sev!.hexes[0]!) === 'allied' && holder(s, sev!.hexes[1]!) === 'allied');
    if (sev!.open) expect(sev!.why).toMatch(/6 RE/);
    // 로스토프: 소련이 가지고 있고 철도가 이어져야 — 독일이 가진 판에서는 닫힘
    if (holder(s, ros!.hexes[0]!) !== 'allied') expect(ros!.open).toBe(false);
    // GBII만 쓰는 판에는 나오지 않는다
    const g = build('cbgb2-gbii-7-1');
    expect(cbEntryPoints(g, map, 'allied').some((p) => p.rule === '1.8b 3' || p.rule === '1.8b 10')).toBe(false);
  });
});

describe('규칙 번호 이름표', () => {
  it('Case Blue + GBII 판의 규칙 번호 툴팁에는 이 타이틀의 이름이 뜬다 — 기능이 내건 절 번호는 모두 이름이 있다', async () => {
    const { ruleTitle } = await import('../src/ui/ruleTitles');
    const names = CBGB2_RULES.ruleNames!;
    expect(ruleTitle('1.13', names)).toBe('규칙 1.13 — 보충표 (CB+GBII)');
    expect(ruleTitle('1.8a', names)).toMatch(/추축 증원 진입 헥스 \(CB\+GBII\)/);
    expect(ruleTitle('4.5', names)).toMatch(/스탈린과 정부 \(CB\+GBII\) \/ .*\(OCS\)/); // 코어에도 있는 번호는 둘 다
    for (const f of CB_FEATURES) {
      for (const m of f.name.matchAll(/(?:^| · )(\d\.\d{1,2}[a-z]?) /g)) expect(names.names[m[1]!], `${f.name}: ${m[1]}`).toBeTruthy();
    }
  });
});

describe('보충표의 독일 트럭 소모 (1.13)', () => {
  it('정규 트럭이 있는 헥스의 버튼으로 1포인트씩 없앤다 — 편제 트럭은 제외, 다 없애면 버튼이 사라진다', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-5-2')));
    const feat = CB_FEATURES.find((f) => f.name.startsWith('1.13'))!;
    const truck = s.units.find((u) => u.side === 'axis' && u.kind === 'transport' && !u.organic && onMap(u) && u.faces.move.mobility === 'truck' && !/Wagon/i.test(u.name))!;
    expect(truck).toBeTruthy();
    const hex = truck.hex!;
    for (const u of s.units) if (u !== truck && u.hex === hex && u.kind === 'transport') u.hex = null; // 이 헥스의 트럭은 하나만
    truck.points = 2;
    s.dumps.push({ id: 'Dtest', side: 'axis', hex: null, tokens: 4, onUnitId: truck.id });
    expect(truckLossProblem(s, hex)).toMatch(/트럭 소모가 없음/);
    expect(feat.hexActions!(s, map, hex).map((a) => a.id)).not.toContain('truck-loss');
    cbMarkers(s).truckLoss = 2;
    expect(feat.hexActions!(s, map, hex).map((a) => a.id)).toContain('truck-loss');
    feat.actions!['truck-loss']!(s, ctx, hex);
    expect([truck.points, truck.dead, cbMarkers(s).truckLoss]).toEqual([1, false, 1]);
    feat.actions!['truck-loss']!(s, ctx, hex);
    expect([truck.dead, truck.hex, cbMarkers(s).truckLoss]).toEqual([true, null, undefined]);
    // 실었던 짐은 그 헥스에 내려놓는다
    expect(s.dumps.find((d) => d.id === 'Dtest')).toMatchObject({ hex, onUnitId: undefined });
    expect(() => feat.actions!['truck-loss']!(s, ctx, hex)).toThrow(/트럭 소모가 없음/);
    // 편제 트럭만 있는 헥스에는 버튼이 없다
    const org = s.units.find((u) => u.side === 'axis' && u.kind === 'transport' && u.organic && onMap(u));
    if (org) { cbMarkers(s).truckLoss = 1; expect(truckLossProblem(s, org.hex!) === null).toBe(s.units.some((u) => u !== org && u.hex === org.hex && u.side === 'axis' && u.kind === 'transport' && !u.organic && !u.dead)); }
  });
});

describe('증원 페이즈의 굴림은 굴림마다 따로 보여 준다', () => {
  it('보급표·보충표·세트 배정이 각각 제 이름과 제 주사위를 가진 단계로 나온다', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const n = CBGB2_RULES.beforeArrivals!(s, 'allied')!;
    expect(n.title).toMatch(/받은 것과 할 일/);
    // 받은 것(표의 결과)이 맨 앞, 할 일(▶)은 그 바로 뒤에 모여 있다
    expect(n.lines[0]).toMatch(/^보급 → \d+ SP$/);
    expect(n.lines.at(-1)).toMatch(/^※/); // 굴림의 근거는 맨 뒤 참고로
    // 할 일 묶음은 한데 모여 있다 (딸린 줄 '· '은 그 할 일을 따라간다)
    const firstTodo = n.lines.findIndex((l) => l.startsWith('▶')), lastTodo = n.lines.map((l) => l.startsWith('▶')).lastIndexOf(true);
    if (firstTodo >= 0) expect(n.lines.slice(firstTodo, lastTodo + 1).every((l) => l.startsWith('▶') || l.startsWith('· '))).toBe(true);
    const roll = s.notices!.at(-1)!;
    expect(roll.title).toMatch(/증원 페이즈 굴림/);
    const steps = roll.steps ?? [];
    const supply = steps.find((x) => /보급표 \(1\.5\)/.test(x.place)), repl = steps.find((x) => /보충표 \(1\.13\)/.test(x.place));
    expect(supply?.dice.length).toBe(2);
    expect(supply?.result).toMatch(/SP/);
    expect(repl?.dice.length).toBe(2);
    // 지도 세트를 다 쓰지 않는 판: 받은 포인트가 있으면 세트 배정 굴림이 따로 (포인트마다 주사위 하나)
    const assign = steps.find((x) => /지도 세트 배정/.test(x.place));
    if (assign) expect(assign.dice.length).toBeGreaterThanOrEqual(1);
    expect(steps.every((x) => x.dice.length > 0 && x.place && x.result)).toBe(true);
    // 다음에 부를 때 앞의 굴림이 섞여 나오지 않는다
    CBGB2_RULES.beforeArrivals!(s, 'axis');
    expect((s.notices!.at(-1)!.steps ?? []).some((x) => /소련/.test(x.place) && s.notices!.at(-1) !== roll)).toBe(false);
  });
});

describe('보충표의 트럭 증원 (1.13)', () => {
  it('보충표에서 트럭이 나오면 그 포인트의 트럭 유닛이 증원 박스에 놓인다', () => {
    const feat = CB_FEATURES.find((f) => f.name.startsWith('1.13'))!;
    let hit: GameState | null = null;
    // 굴림은 난수라, 소련 보충표에서 트럭이 나올 때까지 씨앗을 바꿔 가며 굴린다 (10 이상이면 트럭)
    for (let seed = 1; seed < 80 && !hit; seed++) {
      const s = build('cbgb2-cb-7-3-7-4');
      s.rng = { ...s.rng, seed } as typeof s.rng;
      const lines = feat.beforeArrivals!(s, 'allied');
      if (lines.some((l) => /트럭 \d+포인트 증원 — '증원 배치' 창/.test(l))) hit = s;
    }
    expect(hit).toBeTruthy();
    const trucks = hit!.units.filter((u) => u.id.startsWith('repltruck-'));
    expect(trucks.length).toBe(1);
    expect([trucks[0]!.kind, trucks[0]!.side, trucks[0]!.hex, trucks[0]!.dead]).toEqual(['transport', 'allied', 'box:소련 증원', false]);
    expect(trucks[0]!.points).toBeGreaterThanOrEqual(1);
  });
});

describe("'Replacement Pax' 카운터는 유닛이 아니라 보충", () => {
  it('어느 시나리오에도 Pax 카운터가 유닛으로 올라가지 않는다. 7.3+7.4의 세바스토폴 Pax 10개는 소련 보충 풀로 — 스택 초과 없음', () => {
    for (const id of Object.keys(CBGB2_SCENARIOS)) expect(build(id).units.filter((u) => /Replacement Pax/.test(u.name)).length, id).toBe(0);
    const s = build('cbgb2-cb-7-3-7-4');
    expect(s.repls.allied.pax).toBe(10);
    const re = s.units.filter((u) => u.hex === 'CB F17.04' && !u.dead).reduce((a, u) => a + u.re, 0);
    expect(re).toBeLessThanOrEqual(10);
  });
  it('도착표에 따라 나중에 올 추축 Pax는 그 턴의 증원 페이즈에 보충 풀로 들어온다', () => {
    const s = build('cbgb2-gbii-7-1');
    const table = cbMarkers(s).paxArrivals!;
    const total = Object.values(table).reduce((a, by) => a + (by.axis ?? 0), 0);
    expect(total).toBe(47);
    const first = Math.min(...Object.keys(table).map(Number));
    const feat = CB_FEATURES.find((f) => f.name === '도착표의 Pax 보충')!;
    const pax0 = s.repls.axis.pax;
    s.pos.turn = first - 1;
    expect(feat.beforeArrivals!(s, 'axis')).toEqual([]);
    s.pos.turn = first;
    const n = table[first]!.axis!;
    expect(feat.beforeArrivals!(s, 'allied')).toEqual([]);
    expect(feat.beforeArrivals!(s, 'axis').join(' ')).toMatch(new RegExp(`Pax ${n} `));
    expect(s.repls.axis.pax).toBe(pax0 + n);
    expect(feat.beforeArrivals!(s, 'axis')).toEqual([]); // 한 번만
  });
});

describe('노획 열차 (2.6f)', () => {
  it('철도가 지나는 헥스로만 움직인다 — 다른 유닛은 상관없음', () => {
    const s = build('cbgb2-gbii-7-1');
    const rail = (h: string) => map.neighbors(h).some((n) => map.side(h, n)?.railroad);
    const on = hexes.find((h) => h.id.startsWith('GB ') && rail(h.id))!.id, off = hexes.find((h) => h.id.startsWith('GB ') && map.isLand(h.id) && !rail(h.id))!.id;
    const train = { id: 'T1', name: 'Ge Bryansk Train', side: 'axis' } as any, truck = { id: 'T2', name: 'Ge 4.Pz truck', side: 'axis' } as any;
    expect(CBGB2_RULES.unitForbiddenHex!(s, train, on)).toBe(false);
    expect(CBGB2_RULES.unitForbiddenHex!(s, train, off)).toBe(true);
    expect(CBGB2_RULES.unitForbiddenHex!(s, truck, off)).toBe(false);
  });
  const feat = () => CB_FEATURES.find((f) => f.name.startsWith('2.6f'))!;
  const trains = (s: GameState) => s.units.filter((u) => / Train$/.test(u.name) && !u.dead && !!u.hex);
  it('독일 유닛이 처음 들어간 헥스에 생긴다 — 한 번만. 소련 유닛이 들어오면 파괴, 1942년 2월 1일 모두 제거', () => {
    const s = build('cbgb2-gbii-7-1');
    s.units = s.units.filter((u) => !/ Train$/.test(u.name));
    cbMarkers(s).trains!.made = [];
    const t = TRAINS[0]!; // 브랸스크
    for (const u of s.units) if (u.hex === t.hex) u.hex = null;
    feat().onStepEnter!(s);
    expect(trains(s)).toEqual([]);
    const ge = s.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat' && u.nationality === 'German')!;
    ge.hex = t.hex;
    feat().onStepEnter!(s);
    expect(trains(s).map((u) => [u.name, u.hex, u.points, u.kind])).toEqual([[t.name, t.hex, 0.5, 'transport']]);
    feat().onStepEnter!(s);
    expect(trains(s).length).toBe(1); // 한 번만
    // 지도 밖(이 판은 GBII만)의 크라스노그라드·멜리토폴 열차는 생기지 않는다
    expect(cbMarkers(s).trains!.made).toEqual([t.name]);
    // 소련 유닛이 그 헥스에 들어오면 파괴 — 다시 생기지 않는다
    const tr = trains(s)[0]!;
    ge.hex = null;
    const sv = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat')!;
    sv.hex = t.hex;
    feat().onStepEnter!(s);
    expect([tr.dead, tr.hex]).toEqual([true, null]);
    sv.hex = null; ge.hex = t.hex;
    feat().onStepEnter!(s);
    expect(trains(s)).toEqual([]);
    // 1942년 2월 1일: 남은 열차 제거
    const s2 = build('cbgb2-gbii-7-1');
    s2.units = s2.units.filter((u) => !/ Train$/.test(u.name));
    cbMarkers(s2).trains!.made = [];
    const g2 = s2.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat' && u.nationality === 'German')!;
    for (const u of s2.units) if (u.hex === t.hex) u.hex = null;
    g2.hex = t.hex;
    feat().onStepEnter!(s2);
    expect(trains(s2).length).toBe(1);
    s2.pos.turn = cbTurn(1942, 2, 1);
    feat().onStepEnter!(s2);
    expect(trains(s2)).toEqual([]);
    expect(cbMarkers(s2).trains!.done).toBe(true);
  });
  it('1942년 2월 1일 뒤에 시작하는 판에는 열차가 없다', () => {
    expect(cbMarkers(build('cbgb2-cb-7-3-7-4')).trains).toBeUndefined();
    expect(cbMarkers(build('cbgb2-gbii-7-1')).trains).toBeTruthy();
  });
});

describe('KG Scherer (2.6h)', () => {
  const feat = () => CB_FEATURES.find((f) => f.name.startsWith('2.6h'))!;
  it('도착하면 보통 증원으로 들어오지 않고 빼 둔다. 보급선이 끊긴 추축 유닛이 있는 도시·마을에 한 번 놓는다', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    const k = s.units.find((u) => u.name === SCHERER)!;
    expect(k.arrivesTurn).toBe(cbTurn(1941, 11, 1));
    expect(feat().beforeArrivals!(s, 'axis')).toEqual([]); // 아직 날이 아님
    s.pos.turn = cbTurn(1941, 11, 1);
    expect(feat().beforeArrivals!(s, 'allied')).toEqual([]);
    expect(feat().beforeArrivals!(s, 'axis').join(' ')).toMatch(/KG Scherer를 쓸 수 있음/);
    expect([k.arrivesTurn, k.dead, k.hex, k.noRebuild]).toEqual([undefined, true, null, true]);
    expect(schererWaiting(s)!.id).toBe(k.id);
    // 스탈린그라드 같은 소련 뒤쪽의 도시에 추축 유닛을 고립시켜 둔다 (GBII 지도의 도시: 브랸스크)
    const town = BRYANSK;
    for (const u of s.units) if (u.hex === town) u.hex = null;
    const ge = s.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat')!;
    ge.hex = town;
    const cut = { ...ctx, rules: { ...ctx.rules, alwaysSupplied: undefined, supplySources: () => [] } };
    const linked = { ...ctx, rules: { ...ctx.rules, alwaysSupplied: () => true } };
    expect(schererProblem(s, linked, town)).toMatch(/보급선을 끊은 곳에만/);
    expect(schererProblem(s, cut, 'GB A1.01')).toMatch(/도시·마을/);
    expect(feat().hexActions!(s, map, town).map((a) => a.id)).toEqual(['scherer']);
    feat().actions!.scherer!(s, cut, town);
    expect([k.dead, k.hex, k.noRebuild, k.faces.move.ma]).toEqual([false, town, true, 0]);
    expect(schererWaiting(s)).toBeUndefined();
    expect(feat().hexActions!(s, map, town)).toEqual([]);
    // 없어져도 다시 놓을 수 없다
    k.dead = true; k.hex = null;
    expect(feat().beforeArrivals!(s, 'axis')).toEqual([]);
  });
});

describe('RONA (2.6g)', () => {
  const feat = () => CB_FEATURES.find((f) => f.name.startsWith('2.6g'))!;
  it('추축이 브랸스크를 차지한 다음 달부터 달의 첫 턴마다 하나씩 편성된다 — 넷까지', () => {
    const s = build('cbgb2-gbii-7-1');
    updateControl(s);
    const c = cbMarkers(s).control!;
    expect(ronaLeft(s)).toEqual(RONA_BNS);
    // 소련이 갖고 있는 동안에는 아무 일도 없다
    c[BRYANSK] = 'allied';
    s.pos.turn = cbTurn(1941, 11, 1);
    expect(feat().beforeArrivals!(s, 'axis')).toEqual([]);
    // 11월 중순에 차지 → 그 달에는 없고, 12월 1일에 첫 대대
    c[BRYANSK] = 'axis';
    s.pos.turn = cbTurn(1941, 11, 15);
    expect(feat().beforeArrivals!(s, 'axis')).toEqual([]);
    s.pos.turn = cbTurn(1941, 12, 1);
    expect(feat().beforeArrivals!(s, 'allied')).toEqual([]);
    expect(feat().beforeArrivals!(s, 'axis').join(' ')).toMatch(/I RONA Sec Bn/);
    expect(feat().beforeArrivals!(s, 'axis')).toEqual([]); // 한 달에 하나
    s.pos.turn = cbTurn(1941, 12, 5);
    expect(feat().beforeArrivals!(s, 'axis')).toEqual([]); // 달의 첫 턴에만
    for (const [y, m] of [[1942, 1], [1942, 2], [1942, 3], [1942, 4]] as const) { s.pos.turn = cbTurn(y, m, 1); feat().beforeArrivals!(s, 'axis'); }
    const rona = s.units.filter((u) => u.id.startsWith('rona-'));
    expect(rona.map((u) => u.name)).toEqual(RONA_BNS);
    expect(rona.every((u) => u.hex === BRYANSK && u.side === 'axis')).toBe(true);
    expect(ronaLeft(s)).toEqual([]);
  });
  it('이미 지도에 있는 대대는 다시 편성하지 않는다. RONA 유닛 5헥스 안에는 파르티잔 공격 불가', () => {
    const s = build('cbgb2-cb-7-3-7-4'); // 넷이 모두 지도에 있는 판
    expect(ronaLeft(s)).toEqual([]);
    let t = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    t.pos.turn = cbTurn(1942, 7, 1);
    t = advanceStep(ctx, autoLoss(ctx, t));
    for (let n = 0; n < 80 && !(phasingSide(t.pos) === 'allied' && currentStep(t.pos).id === 'mv.move'); n++) { t = advanceStep(ctx, autoLoss(ctx, t)); if (t.setupPhase) t = autoSetupAll(ctx, t); }
    const pf = CB_FEATURES.find((f) => f.name.startsWith('4.4'))!;
    const rail = [...map.hexes.values()].find((h) => h.zone?.startsWith('GB') && partisanZone(map, h.id) && map.neighbors(h.id).some((n) => map.side(h.id, n)?.railroad))!.id;
    expect(pf.hexActions!(t, map, rail).map((a) => a.id)).toContain('partisan-rail');
    const ge = t.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat')!;
    ge.name = 'Ge I RONA Sec Bn'; ge.hex = rail;
    expect(() => pf.actions!['partisan-rail']!(structuredClone(t), ctx, rail)).toThrow(/RONA/);
    expect(pf.hexActions!(t, map, rail).map((a) => a.id)).not.toContain('partisan-rail');
  });
});

describe('소련 방어선 (4.3)', () => {
  it('인쇄된 진지 59곳은 모두 지도 헥스이고 GBII 7.1의 진지 카운터 자리와 같다', () => {
    expect(DEFENSE_LINE_HEXES.length).toBe(59);
    for (const h of DEFENSE_LINE_HEXES) expect(map.hex(h), h).toBeTruthy();
    const s = build('cbgb2-gbii-7-1');
    const placed = new Set(s.hedgehogs.map((h) => h.hex));
    for (const h of DEFENSE_LINE_HEXES) expect(placed.has(h), h).toBe(true);
    expect(isDefenseLine('GB A1.01')).toBe(false);
    expect(CBGB2_RULES.hedgehogFloor!(s, DEFENSE_LINE_HEXES[0]!)).toBe(1);
    expect(CBGB2_RULES.hedgehogFloor!(s, 'GB A1.01')).toBe(0);
  });
  it('인쇄된 진지는 낮춰 없앨 수 없다 — 레벨 2로 올린 것을 1로 낮추는 것은 되고, 보통 진지는 그대로 없앨 수 있다', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    for (let n = 0; n < 80 && !(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'mv.move'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    expect(currentStep(s.pos).id).toBe('mv.move');
    const line = DEFENSE_LINE_HEXES[0]!;
    const plain = s.hedgehogs.find((h) => !isDefenseLine(h.hex) && h.side === 'allied')!.hex; // 카운터로만 놓인 보통 진지
    const workers = s.units.filter((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat' && u.re >= 1 && u.steps >= 2).slice(0, 3);
    const put = (u: typeof workers[0], hex: string) => { for (const x of s.units) if (x.hex === hex && x.side === 'axis') x.hex = null; u.hex = hex; u.orientation = 'combat'; u.mode = null; u.mpSpent = 0; u.moved = false; u.constructed = false; };
    for (const h of s.hedgehogs) { h.side = 'allied'; h.changedTurn = undefined; }
    // 인쇄된 진지: 레벨 1에서는 낮출 수 없다 (공사 조건은 모두 갖춘 상태 — 거부 이유가 4.3이어야 한다)
    put(workers[0]!, line);
    expect(() => reduceHedgehog(structuredClone(s), ctx, line, [workers[0]!.id])).toThrow(/파괴할 수 없는 진지/);
    // 레벨 2로 올라가 있으면 1까지는 낮출 수 있다
    const t = structuredClone(s);
    t.hedgehogs.find((h) => h.hex === line)!.level = 2;
    reduceHedgehog(t, ctx, line, [workers[0]!.id]);
    expect(t.hedgehogs.find((h) => h.hex === line)!.level).toBe(1);
    // 보통 진지는 낮추면 없어진다
    put(workers[1]!, plain);
    reduceHedgehog(s, ctx, plain, [workers[1]!.id]);
    expect(s.hedgehogs.some((h) => h.hex === plain)).toBe(false);
    expect(s.hedgehogs.some((h) => h.hex === line)).toBe(true);
  });
});

describe('니콜라예프 오프맵 항공 기지 (2.2a)', () => {
  it('추축만 쓰는 오프맵 기지. 거리는 EatG B1.25·CB F25.35에서 세고, 두 헥스가 구역 밖인 판에서는 닿지 않는다', () => {
    expect(CBGB2_RULES.offMapBases).toEqual({ axis: [NIKOLAYEV], allied: ['South Edge'] });
    expect(CBGB2_RULES.offMapRefitLimit![NIKOLAYEV]).toBe(12);
    for (const h of NIKOLAYEV_ENTRIES) expect(map.hex(h), h).toBeTruthy();
    build('cbgb2-cb-7-3-7-4'); // 합본: 두 기준 헥스가 모두 구역 안
    const r = CBGB2_RULES.offMapBaseRange!;
    expect(r(map, NIKOLAYEV, 'EatG B1.25')).toBe(0);
    expect(r(map, NIKOLAYEV, 'CB F25.35')).toBe(0);
    expect(r(map, NIKOLAYEV, 'CB F25.30')).toBe(5);
    expect(r(map, 'Elsewhere', 'CB F25.30')).toBe(Infinity);
    build('cbgb2-gbii-7-1'); // GBII만: 닿지 않는다
    expect(r(map, NIKOLAYEV, 'GB A1.01')).toBe(Infinity);
    expect(CBGB2_RULES.placeNames![`off:${NIKOLAYEV}`]).toMatch(/니콜라예프/);
  });
  it('남쪽 끝 박스의 항공 기지 (3.3): 소련 전용, 거리는 원 안의 별 헥스(J47.01·J51.01·K50.01·K55.01)에서 — 박스가 구역 밖인 판에서는 닿지 않는다', () => {
    build('cbgb2-cb-7-3-7-4');
    const r = CBGB2_RULES.offMapBaseRange!;
    expect(r(map, 'South Edge', 'CB K55.01')).toBe(0);
    expect(r(map, 'South Edge', 'CB K50.06')).toBe(5);
    expect(r(map, 'South Edge', 'CB K11.01')).toBeGreaterThan(10); // 별만 있는(지상 전용) 헥스는 기준이 아니다 — 가장 가까운 원 안의 별(J51.01)에서 센다
    expect(CBGB2_RULES.offMapRefitLimit!['South Edge']).toBe(12);
    expect(CBGB2_RULES.placeNames!['off:South Edge']).toMatch(/항공 기지/);
    build('cbgb2-gbii-7-1');
    expect(r(map, 'South Edge', 'GB A1.01')).toBe(Infinity);
    const b = read<{ offMapAirfields: Record<string, number[]> }>(D + 'map_boxes.json');
    expect(b.offMapAirfields['South Edge']!.length).toBe(4);
  });
  it('화면 칸 자료: map_boxes.json에 니콜라예프 칸이 지도 그림 안에 있다', () => {
    const b = read<{ offMapAirfields: Record<string, number[]> }>(D + 'map_boxes.json');
    const meta = read<{ image: { width: number; height: number } }>(D + 'map_meta.json');
    const [x0, y0, x1, y1] = b.offMapAirfields[NIKOLAYEV]!;
    expect(x0! < x1! && y0! < y1!).toBe(true);
    expect(x1!).toBeLessThanOrEqual(meta.image.width);
    expect(y1!).toBeLessThanOrEqual(meta.image.height);
  });
});

describe('니콜라예프의 구석 (2.2b)', () => {
  const feat = () => CB_FEATURES.find((f) => f.name.startsWith('2.2'))!;
  it('추축 이동 단계에 F22.35와 EatG B1.26 사이를 MP 없이 건넌다 — 소련은 못 쓰고, 건너편에 소련 유닛이 있으면 불가', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    for (let n = 0; n < 80 && !(phasingSide(s.pos) === 'axis' && currentStep(s.pos).id === 'mv.move'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    expect(currentStep(s.pos).id).toBe('mv.move');
    const [a, b] = CORNER;
    for (const h of CORNER) expect(map.hex(h), h).toBeTruthy();
    for (const u of s.units) if (u.hex === a || u.hex === b) u.hex = null;
    const ge = s.units.filter((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat').slice(0, 2);
    for (const u of ge) { u.hex = a; u.moved = false; u.mpSpent = 0; }
    expect(feat().hexActions!(s, map, a).map((x) => x.id)).toEqual(['corner:all', 'corner:0', 'corner:1']);
    expect(feat().hexActions!(s, map, 'CB F21.35')).toEqual([]);
    feat().actions!['corner:0']!(s, ctx, a);
    expect([ge[0]!.hex, ge[0]!.mpSpent, ge[0]!.moved, ge[1]!.hex]).toEqual([b, 0, false, a]);
    feat().actions!['corner:all']!(s, ctx, b); // 되돌아온다
    expect(ge[0]!.hex).toBe(a);
    const sv = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat')!;
    sv.hex = b;
    expect(cornerProblem(s, a)).toMatch(/소련 유닛/);
    expect(feat().hexActions!(s, map, a)).toEqual([]);
    // GBII만 쓰는 판에는 없다
    expect(cornerProblem(build('cbgb2-gbii-7-1'), a)).toMatch(/플레이 구역/);
  });
});

describe('로스토프 항구의 강 물길 (1.1i)', () => {
  it('돈 강 하구의 물길이 적 전투 유닛에 모두 막히면 로스토프 항구를 쓸 수 없다', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    updateControl(s);
    const R = 'CB G29.33';
    // 하구 둘레(지도 G 24–31열, 28–35행)를 비운다
    const delta = (h: string | null) => { const m = h ? /^CB G(\d+)\.(\d+)$/.exec(h) : null; return !!m && +m[1]! >= 23 && +m[1]! <= 31 && +m[2]! >= 28; };
    for (const u of s.units) if (delta(u.hex)) u.hex = null;
    expect(rostovRiverOpen(s, 'allied')).toBe(true);
    expect(rostovRiverOpen(s, 'axis')).toBe(true);
    // 로스토프 바로 아래 물길(G29.32~G29.33, G28.32~G29.32 …)에 닿는 헥스에 독일 유닛: 소련에게는 모든 물길이 막힌다
    const ge = s.units.filter((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat').slice(0, 2);
    ge[0]!.hex = 'CB G29.32'; ge[1]!.hex = 'CB G30.32';
    expect(rostovRiverOpen(s, 'allied')).toBe(false);
    expect(rostovRiverOpen(s, 'axis')).toBe(true); // 독일에게는 자기 유닛이 막지 않는다
    for (const h of ['CB F54.10', 'CB F55.10', 'CB F56.10', 'CB F54.09', 'CB F56.09', 'CB F57.10']) cbMarkers(s).control![h] = 'allied';
    expect(portSourceBlocked(s, R, 'allied')).toMatch(/1\.1i/);
    expect(seaRouteBlocked(s, 'allied', 'CB G21.34', R)).toMatch(/1\.1i/);
    expect(portSourceBlocked(s, 'CB G21.34', 'allied')).toBeNull(); // 타간로크는 해당 없음
  });
});

describe('바다별 해상 수송량과 남쪽 끝 박스 항구 (1.12a, 3.3)', () => {
  it('흑해와 카스피해를 따로 센다: 소련 1942년 흑해 2 SP·카스피해 3 SP, 독일은 카스피해 불가', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    updateControl(s);
    const NOVO = 'CB J4.33', TUAP = 'CB J18.23', MAKH = 'CB K54.03', ASTR = 'CB H59.18';
    expect(routeBody(NOVO, TUAP)).toBe('black');
    expect(routeBody(MAKH, ASTR)).toBe('caspian');
    expect(routeBody(SOUTH_BOX, MAKH)).toBe('caspian');
    expect(routeBody(SOUTH_BOX, NOVO)).toBe('black');
    expect(seaRouteBlocked(s, 'allied', NOVO, TUAP, 8)).toBeNull();
    expect(seaRouteBlocked(s, 'allied', NOVO, TUAP, 9)).toMatch(/흑해 해상 수송량 부족/);
    expect(seaRouteBlocked(s, 'allied', MAKH, ASTR, 12)).toBeNull();
    expect(seaRouteBlocked(s, 'allied', MAKH, ASTR, 13)).toMatch(/카스피해 해상 수송량 부족/);
    expect(seaRouteBlocked(s, 'axis', MAKH, ASTR, 1)).toMatch(/카스피해 해상 수송량 부족/);
    // 흑해에서 쓴 것은 카스피해 한도를 줄이지 않는다
    afterSeaShip(s, 'allied', NOVO, TUAP, 8);
    expect(seaUsedT(s, 'allied', 'black')).toBe(8);
    expect(seaRouteBlocked(s, 'allied', NOVO, TUAP, 1)).toMatch(/흑해/);
    expect(seaRouteBlocked(s, 'allied', MAKH, ASTR, 12)).toBeNull();
    // 다음 턴에는 다시 찬다
    s.pos.turn += 1;
    expect(seaUsedT(s, 'allied', 'black')).toBe(0);
  });
  it('남쪽 끝 박스의 항구는 바다마다 3 SP: 카스피해로 3 SP를 보낸 뒤에는 더 못 보내지만 흑해 쪽 항구는 따로', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    updateControl(s);
    const MAKH = 'CB K54.03', NOVO = 'CB J4.33';
    expect(seaRouteBlocked(s, 'allied', SOUTH_BOX, MAKH, 8)).toBeNull();
    afterSeaShip(s, 'allied', SOUTH_BOX, MAKH, 8);
    expect(seaRouteBlocked(s, 'allied', SOUTH_BOX, MAKH, 4)).toBeNull();
    afterSeaShip(s, 'allied', SOUTH_BOX, MAKH, 4);
    cbMarkers(s).sea!.used['allied:caspian'] = 0; // 수송량은 남았다고 치고 항구 용량만 본다
    expect(seaRouteBlocked(s, 'allied', MAKH, SOUTH_BOX, 1)).toMatch(/남쪽 끝 박스의 카스피해 항구 용량 부족/);
    expect(seaRouteBlocked(s, 'allied', SOUTH_BOX, NOVO, 8)).toBeNull();
  });
});

describe('소련의 북쪽·남쪽 가장자리 보급원 (1.6a)', () => {
  it('북쪽 가장자리의 철도·도로 헥스는 소련 보급원 — 일멘호 서쪽은 아니고, 가까운 독일 보병 사단보다 동쪽만', () => {
    const s = build('cbgb2-gbii-7-1');
    const north = (st: GameState) => CBGB2_RULES.supplySources(st, map, 'allied').filter((h) => /^GB [AD]\d+\.35$/.test(h));
    const n0 = north(s);
    expect(n0).toContain('GB A54.35');
    const colOf = (h: string) => Number(/^GB A(\d+)\./.exec(h)?.[1] ?? 99);
    expect(n0.every((h) => colOf(h) > 19)).toBe(true); // 일멘호(14–19열) 동쪽만
    expect(CBGB2_RULES.supplySources(s, map, 'axis').some((h) => /\.35$/.test(h) && n0.includes(h))).toBe(false); // 독일 보급원은 아님
    // 보급 중인 독일 보병 사단을 북쪽 가장자리 근처 A45.33에 두면, 그보다 서쪽의 북쪽 보급원은 사라진다
    const div = s.units.find((u) => u.side === 'axis' && /\bID\b/.test(u.name) && onMap(u))!;
    div.hex = 'GB A45.33'; div.outOfSupply = false;
    const n1 = north(s);
    expect(n1).toContain('GB A54.35');
    expect(n1.some((h) => colOf(h) <= 45)).toBe(false);
    expect(n1.length).toBeLessThan(n0.length);
    // 보급 부족인 사단은 세지 않는다
    div.outOfSupply = true;
    expect(north(s).length).toBe(n0.length);
    // 가장자리에서 먼 사단도 세지 않는다
    div.outOfSupply = false; div.hex = 'GB A45.20';
    expect(north(s).length).toBe(n0.length);
  });
});

describe('특수 보급원 (1.6a·b)', () => {
  it('남쪽 끝의 별 표시 헥스는 소련 보급원 (독일 전투 유닛이 차지하면 아님), Case Blue만 쓰는 판의 G21.35는 독일 보급원', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const sv = CBGB2_RULES.supplySources(s, map, 'allied');
    for (const h of SOUTH_EDGE_STARS_K) expect(sv, h).toContain(h);
    expect(CBGB2_RULES.supplySources(s, map, 'axis')).not.toContain('CB G21.35'); // 합본에서는 아님
    s.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat')!.hex = SOUTH_EDGE_STARS_K[0]!;
    expect(CBGB2_RULES.supplySources(s, map, 'allied')).not.toContain(SOUTH_EDGE_STARS_K[0]);
    const only = build('cbgb2-cb-7-9');
    expect(CBGB2_RULES.supplySources(only, map, 'axis')).toContain('CB G21.35');
    // GBII만 쓰는 판에는 별 표시 헥스가 없다
    expect(CBGB2_RULES.supplySources(build('cbgb2-gbii-7-1'), map, 'allied').some((h) => h.startsWith('CB '))).toBe(false);
  });
});

describe('증원 진입 도시의 복선 연결 (1.8a·b)', () => {
  // 지도의 철도 헥스변이 군데군데 빠져 있어, 실제 지도 대신 작은 구간에서 판정을 확인한다
  it('복선만으로 이어졌는가: 복선 구간은 통과, 단선이 끼면 복선 연결이 아님, 적이 길을 막으면 끊김', () => {
    const s = build('cbgb2-gbii-7-1');
    updateControl(s);
    // B1.25 → B2.24 → B3.25 → B4.24 는 복선 (판별 결과)
    expect(railLinked(s, map, 'axis', ['GB B4.24'], ['GB B1.25'], true)).toBe(true);
    expect(railLinked(s, map, 'axis', ['GB B4.24'], ['GB B1.25'], false)).toBe(true);
    // A1.09 ~ A2.09 는 단선: 철도로는 이어지지만 복선으로는 아님
    expect(railLinked(s, map, 'axis', ['GB A2.09'], ['GB A1.09'], false)).toBe(true);
    expect(railLinked(s, map, 'axis', ['GB A2.09'], ['GB A1.09'], true)).toBe(false);
    // 적 전투 유닛이 길 위에 있으면 끊긴다
    const sv = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat')!;
    sv.hex = 'GB B2.24';
    expect(railLinked(s, map, 'axis', ['GB B4.24'], ['GB B1.25'], true)).toBe(false);
  });
  it('진입 도시 목록: 판에 있는 도시만, 가진 쪽만 열릴 수 있고 이유가 붙는다', () => {
    const s = build('cbgb2-gbii-7-1');
    updateControl(s);
    const ax = cbEntryPoints(s, map, 'axis');
    expect(ax.map((p) => p.name)).toEqual(['스몰렌스크', '코노토프', '쿠르스크', '벨리키예 루키']); // 하리코프·로스토프는 GBII 판에 없음
    for (const p of ax) expect(p.why.length).toBeGreaterThan(0);
    // 소련이 가진 도시는 독일에게 닫힘
    cbMarkers(s).control!['GB C40.10'] = 'allied';
    expect(cbEntryPoints(s, map, 'axis').find((p) => p.name === '쿠르스크')).toMatchObject({ open: false, why: '독일이 가지고 있지 않음' });
    const sv = cbEntryPoints(s, map, 'allied');
    expect(sv.map((p) => p.name)).toEqual(['모스크바', '보로네시']);
    expect(eastEdgeRail(map, 'GB').every((h) => /^GB [DEF]26\./.test(h))).toBe(true);
    expect(eastEdgeRail(map, 'GB').length).toBeGreaterThan(3);
    // Case Blue 지도만 쓰는 판에는 GBII·EatG 도시가 나오지 않는다
    const only = build('cbgb2-cb-7-9');
    updateControl(only);
    expect(cbEntryPoints(only, map, 'axis')).toEqual([]); // 1.8a 9: 도시가 아니라 철도 수송량·F13.34·G21.35
    expect(entryLines(only, map, 'axis').join(' ')).toMatch(/1\.8a 9.*F13\.34·G21\.35/);
    expect(cbEntryPoints(only, map, 'allied').map((p) => p.name)).toEqual(['아스트라한', '살스크', '엘리스타', '세바스토폴', '로스토프']);
    // 합본에는 하리코프·로스토프도 나온다
    const c = build('cbgb2-cb-7-3-7-4');
    updateControl(c);
    expect(cbEntryPoints(c, map, 'axis').map((p) => p.name)).toContain('하리코프');
    expect(cbEntryPoints(c, map, 'allied').map((p) => p.name)).toEqual(['모스크바', '스탈린그라드', '아스트라한', '하리코프', '살스크', '엘리스타', '프롤로보', '세바스토폴', '로스토프', '보로네시']);
    expect(entryLines(c, map, 'allied').join(' ')).toMatch(/엘리스타 열림\(턴당 3 RE까지\)/);
    // 독일 유닛이 차지하면 닫힘
    c.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat')!.hex = 'CB H16.19';
    expect(cbEntryPoints(c, map, 'allied').find((p) => p.name === '엘리스타')).toMatchObject({ open: false, why: '독일 유닛이 차지함' });
  });
});

describe('지도 가장자리의 반쪽 헥스 (4.3 B)', () => {
  it('반쪽 헥스는 지도에 있고 이웃과 이어지지만, 지도 끝의 보급원 판정에서는 없는 것으로 친다', () => {
    const half = hexes.filter((h) => (h as { partial?: boolean }).partial);
    expect(half.length).toBeGreaterThan(300);
    const h0 = map.hex('GB A0.20')!;
    expect((h0 as { partial?: boolean }).partial).toBe(true);
    expect(h0.neighbors).toContain('GB A1.20');
    expect(map.hex('GB A1.20')!.neighbors).toContain('GB A0.20');
    expect(hexDistance('GB A0.20', 'GB A1.20')).toBe(1);
    // 서쪽 끝 보급원은 여전히 1열의 철도 헥스 (0열이 생겼어도)
    const s = build('cbgb2-gbii-7-1');
    const src = CBGB2_RULES.supplySources(s, map, 'axis');
    expect(src).toContain('GB B1.25');
    expect(src.some((id) => (map.hex(id) as { partial?: boolean }).partial)).toBe(false);
    expect(CBGB2_RULES.supplySources(s, map, 'allied').some((id) => (map.hex(id) as { partial?: boolean }).partial)).toBe(false);
  });
});

describe('철도의 단선·복선 (13.3)', () => {
  it('복선 헥스변에는 multiTrack이 붙는다: 스몰렌스크·코노토프로 나가는 복선(1.8a)은 복선, 벨리키예 루키 쪽 A1.09는 단선', () => {
    expect(map.side('GB B1.25', 'GB B2.24')).toMatchObject({ railroad: true, multiTrack: true });
    expect(map.side('GB C1.11', 'GB C2.10')).toMatchObject({ railroad: true, multiTrack: true });
    const single = map.side('GB A1.09', 'GB A2.09')!;
    expect(single.railroad).toBe(true);
    expect(single.multiTrack).toBeUndefined();
    const sides = read<{ hexsides: Array<{ railroad?: boolean; multiTrack?: boolean }> }>(D + 'hexsides.json').hexsides;
    const multi = sides.filter((x) => x.multiTrack);
    expect(multi.every((x) => x.railroad)).toBe(true); // 철도가 아닌 헥스변에는 없다
    expect(multi.length).toBeGreaterThan(400);
    expect(multi.length).toBeLessThan(sides.filter((x) => x.railroad).length / 2); // 대부분은 단선
  });
});

describe('Case Blue + GBII 지도', () => {
  it('헥스 id·이웃·축좌표 거리', () => {
    expect(hexes.length).toBeGreaterThan(26900);
    const a = map.hex('GB C23.35')!, b = map.hex('GB C23.34')!;
    expect(a && b).toBeTruthy();
    expect(a.neighbors).toContain('GB C23.34');
    expect(hexDistance('GB C23.35', 'GB C23.34')).toBe(1);
    expect(hexDistance('GB C23.35', 'GB C23.25')).toBe(10);
    // 구역 경계를 넘어도 거리가 이어진다 (GB B의 맨 아래 행 ↔ GB C의 맨 위 행)
    const seam = hexes.find((h) => h.zone === 'GB B' && h.neighbors.some((n) => n.startsWith('GB C')))!;
    expect(hexDistance(seam.id, seam.neighbors.find((n) => n.startsWith('GB C'))!)).toBe(1);
    // 이웃은 서로 대칭
    let asym = 0;
    for (const h of hexes) for (const n of h.neighbors) if (!map.hex(n)!.neighbors.includes(h.id)) asym++;
    expect(asym).toBe(0);
  });

  it('픽셀 → 헥스', () => {
    const h = map.hex('EatG C37.11')!;
    expect(map.hexAtPixel(h.px.x + 20, h.px.y - 15)).toBe('EatG C37.11');
  });

  it('지형 효과표: 하천 종류와 숲', () => {
    const sides = read<any>(D + 'hexsides.json').hexsides as Array<{ hexes: [string, string]; river?: string; road?: boolean; railroad?: boolean }>;
    const major = sides.find((s) => s.river === 'major' && !s.road && !s.railroad)!;
    const minor = sides.find((s) => s.river === 'minor' && !s.road && !s.railroad)!;
    expect(stepCost(map, major.hexes[0], major.hexes[1], 'truck')).toBeNull(); // 대하천: 차량 통과 불가
    const mc = stepCost(map, minor.hexes[0], minor.hexes[1], 'truck');
    if (mc && mc.kind === 'off' && mc.cost !== 'ALL') expect(mc.cost).toBeGreaterThanOrEqual(6); // 소하천 +5
    const lw = hexes.find((h) => h.terrains.length === 1 && h.terrains[0] === 'lightwoods')!;
    expect(map.terrain.hexTerrain[lw.terrains[0]!]!.move.truck).toBe(3);
  });

  it('타이틀 세 개가 시나리오를 나눠 가진다', () => {
    const mine = TITLES.filter((t) => t.data === D);
    expect(mine.map((t) => t.id)).toEqual(['gb2', 'caseblue', 'cbgb2']);
    const all = index.map((e) => e.id);
    for (const id of all) expect(mine.filter((t) => t.scenarioFilter!(id)).length, id).toBe(1);
    expect(Object.keys(CBGB2_SCENARIOS).sort()).toEqual([...all].sort());
  });

  it('턴 번호', () => {
    expect(cbTurn(1941, 9, 1)).toBe(1);
    expect(cbTurn(1941, 10, 1)).toBe(10);
    expect(cbTurn(1943, 5, 29)).toBe(187);
    for (const e of index) expect(CBGB2_SCENARIOS[e.id]!.startTurn, e.id).toBe(e.startTurn);
  });
});

describe('Case Blue 날씨표 (1.3)', () => {
  it('표 값: 날짜·주사위 → 북부·남부 지면, 비행', () => {
    // Jan 12-19: Mod Frze 1-2, Dp Frze 3-6 / 제한 비행 1-3
    expect(cbWeather(1, 15, 2, 3)).toEqual({ north: 4, south: 3, limited: true });
    expect(cbWeather(1, 15, 3, 4)).toEqual({ north: 5, south: 4, limited: false });
    // Mar 12-19: Lt Mud 1, Mud 2-3, Lt Frze 4-6
    expect([1, 2, 3, 4, 5, 6].map((d) => cbWeather(3, 12, d, 6).north)).toEqual([1, 2, 2, 3, 3, 3]);
    // 5–9월과 10월 1–8일은 자동 건조, 제한 비행은 1뿐
    for (const m of [5, 6, 7, 8, 9]) for (const d of [1, 2, 3, 4, 5, 6]) expect(cbWeather(m, 15, d, 2)).toEqual({ north: 0, south: 0, limited: false });
    expect(cbWeather(10, 5, 6, 1).limited).toBe(true);
    // Oct 22-29: Dry 1-2, Lt Mud 3-5, Mud 6 → 남부는 Dry, Dry, Lt Mud
    expect(cbWeather(10, 26, 4, 3)).toEqual({ north: 1, south: 0, limited: false });
    expect(cbWeather(10, 26, 6, 2)).toEqual({ north: 2, south: 1, limited: true });
    // Nov 19-29: Lt Frze 1-4, Mod Frze 5, Dp Frze 6 / 제한 1-4
    expect(cbWeather(11, 19, 6, 5)).toEqual({ north: 5, south: 4, limited: false });
    // Feb 22-26, Dec 22-29
    expect(cbWeather(2, 26, 6, 4)).toEqual({ north: 4, south: 3, limited: true });
    expect(cbWeather(12, 29, 1, 5)).toEqual({ north: 5, south: 4, limited: false });
  });

  it('모든 턴 날짜가 표에 있고 문자열로 오갈 수 있다', () => {
    for (let t = 1; t <= 187; t++) {
      const name = CBGB2_RULES.turnName!(t);
      const m = /(\d+)년 (\d+)월 (\d+)일/.exec(name)!;
      const w = cbWeather(Number(m[2]), Number(m[3]), 3, 3);
      expect(cbWeatherParse(cbWeatherText(w))).toEqual(w);
    }
  });

  it('제한 비행이면 이동 페이즈에만 비행', () => {
    const lim = cbWeatherText({ north: 2, south: 1, limited: true }), ok = cbWeatherText({ north: 0, south: 0, limited: false });
    expect(CBGB2_RULES.flightAllowed!(lim, 'movement')).toBe(true);
    expect(CBGB2_RULES.flightAllowed!(lim, 'reaction')).toBe(false);
    expect(CBGB2_RULES.flightAllowed!(lim, 'exploitation')).toBe(false);
    expect(CBGB2_RULES.flightAllowed!(ok, 'exploitation')).toBe(true);
  });
});

describe('Case Blue 보급표 (1.5)·철도 수송량 (1.12a)', () => {
  it('표의 예시: 1942년 7월, EatG + CB, 주공 EatG → 보급 상태 7, 주사위 9 → 12 SP', () => {
    expect(cbMainEffort('axis', 1942, 7)).toBe('EatG');
    expect(cbSupplyStatus('axis', ['EatG', 'CB'], 1942, 7, 1)).toBe(7);
    expect(cbSupplyRoll('axis', 9, 7)).toBe(12);
  });

  it('보급 상태와 표 값', () => {
    // GBII만, 1941년 10월: 독일 6 + 주공 2 = 8 / 소련 5 + 2 = 7
    expect(cbSupplyStatus('axis', ['GBII'], 1941, 10, 1)).toBe(8);
    expect(cbSupplyStatus('allied', ['GBII'], 1941, 10, 1)).toBe(7);
    // 1942년 7월 GBII만: 주공이 EatG라 보너스 없음
    expect(cbSupplyStatus('axis', ['GBII'], 1942, 7, 1)).toBe(5);
    expect(cbSupplyStatus('allied', ['GBII'], 1942, 6, 1)).toBe(7); // 소련 1942년 6월 주공은 GBII
    // 전체: 1943년 1월 독일 4+4+2+2 = 12, 소련 5+5+2+2 = 14 (표는 12 이상 칸)
    expect(cbSupplyStatus('axis', ['GBII', 'EatG', 'CB'], 1943, 1, 1)).toBe(12);
    expect(cbSupplyStatus('allied', ['GBII', 'EatG', 'CB'], 1943, 1, 1)).toBe(14);
    // 스탈린그라드 수송 −1: EatG가 없는 게임의 1942년 11월 19일 – 1943년 1월 29일
    expect(cbSupplyStatus('allied', ['GBII'], 1942, 11, 15)).toBe(5);
    expect(cbSupplyStatus('allied', ['GBII'], 1942, 11, 19)).toBe(4);
    expect(cbSupplyStatus('allied', ['GBII'], 1943, 2, 1)).toBe(5);
    // 표 모서리
    expect(cbSupplyRoll('axis', 2, 0)).toBe(1);
    expect(cbSupplyRoll('axis', 12, 20)).toBe(28);
    expect(cbSupplyRoll('allied', 7, 7)).toBe(14);
    expect(cbSupplyRoll('allied', 12, 12)).toBe(30);
    expect(cbSupplyRoll('allied', 4, 1)).toBe(2);
  });

  it('철도 수송량', () => {
    expect(cbRailCap('axis', ['GBII'], 1941, 10)).toBe(9);   // 4 + 주공 5
    expect(cbRailCap('axis', ['GBII'], 1941, 12)).toBe(3);   // 0 + 3
    expect(cbRailCap('axis', ['GBII'], 1942, 7)).toBe(5);    // 주공은 EatG
    expect(cbRailCap('axis', ['GBII', 'EatG', 'CB'], 1942, 7)).toBe(15); // 5+4+2+4
    expect(cbRailCap('allied', ['GBII'], 1941, 10)).toBe(15); // 9 + 6
    expect(cbRailCap('allied', ['GBII', 'EatG', 'CB'], 1942, 8)).toBe(26); // 10+6+2+8
  });

  it('증원 페이즈에 보급표를 굴리면 받은 SP를 놓을 곳을 고른다 — 가장자리 진입 헥스와 열린 진입 도시 (GBII 7.1)', () => {
    let s = beginGame(ctx, build('cbgb2-gbii-7-1'));
    s = autoSetupAll(ctx, s);
    const before = { axis: 0, allied: 0 };
    for (const d of s.dumps) if (d.hex && map.hex(d.hex)) before[d.side] += d.tokens;
    expect(CBGB2_RULES.railCap(s, 'axis')).toBe(9);
    let steps = 0;
    const turn = s.pos.turn;
    while (s.pos.turn === turn && steps < 200 && s.log.filter((l) => l.includes('보급표 (1.5)')).length < 2) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); steps++; }
    const rolls = s.log.filter((l) => l.includes('보급표 (1.5)'));
    expect(rolls.length).toBe(2);
    for (const l of rolls) {
      const m = /상태 (\d+), 2d6 (\d+) → (\d+) SP$/.exec(l)!;
      expect(m, l).toBeTruthy();
      expect(Number(m[1])).toBe(l.includes('추축') ? 8 : 7);
      expect(Number(m[3])).toBe(cbSupplyRoll(l.includes('추축') ? 'axis' : 'allied', Number(m[2]), Number(m[1])));
    }
    // 두 번째 굴림(둘째 플레이어의 증원 페이즈) 직후: 받은 SP가 놓을 곳을 기다린다 — 고르기 전에는 다음 단계로 못 간다
    const side = phasingSide(s.pos)!;
    const it = s.supplyToPlace?.find((x) => x.side === side);
    if (it) {
      expect(it.hexes.length).toBeGreaterThan(1);
      expect(it.hexes).toEqual(cbSupplyEntryHexes(s, map, side));
      // 1.8a 8·1.8b 12: 가장자리는 추축 서쪽·소련 동쪽의 철도·도로 헥스 — 소련의 북쪽·남쪽 가장자리 보급원은 진입 헥스가 아니다
      const edges = cbEntryEdges(map, s);
      const xs = [...CBGB2_RULES.playArea!(s, map)!].map((h) => map.hex(h)!.px.x), mid = (Math.min(...xs) + Math.max(...xs)) / 2;
      expect(edges.axis.length).toBeGreaterThan(0); expect(edges.allied.length).toBeGreaterThan(0);
      expect(edges.axis.every((h) => map.hex(h)!.px.x < mid)).toBe(true);
      expect(edges.allied.every((h) => map.hex(h)!.px.x > mid)).toBe(true);
      const roadOrRail = (h: string) => map.neighbors(h).some((n) => { const x = map.side(h, n); return !!(x?.railroad || x?.road || x?.track); });
      expect([...edges.axis, ...edges.allied].every(roadOrRail)).toBe(true);
      // 알림은 놓을 곳을 도시 이름과 가장자리 헥스로 나눠 보여 준다
      const note = s.notices?.flatMap((n) => n.lines) ?? [];
      expect(note.some((l) => /^· 놓을 곳 \d+곳 가운데 고름$/.test(l))).toBe(true);
      expect(note.some((l) => /^· 지도 가장자리: /.test(l))).toBe(true);
      expect(it.hexes.every((h) => map.hex(h)!.zone!.startsWith('GB') && !s.units.some((u) => u.side !== side && u.hex === h && !u.dead))).toBe(true);
      expect(() => advanceStep(ctx, s)).toThrow(/놓을 곳을 먼저/);
      // 고른 곳에 나눠 놓는다
      const [a, b] = [it.hexes[0]!, it.hexes.at(-1)!];
      const at = (h: string) => s.dumps.filter((d) => d.hex === h && d.side === side).reduce((n, d) => n + d.tokens, 0);
      const total = it.tokens, a0 = at(a), b0 = at(b);
      s = applyCommand(ctx, s, cmd('placeArrivedSupply', it.id, a, 1));
      s = applyCommand(ctx, s, cmd('placeArrivedSupply', it.id, b));
      expect([at(a) - a0, at(b) - b0]).toEqual([1, total - 1]);
      expect(s.supplyToPlace?.some((x) => x.side === side) ?? false).toBe(false);
    }
    expect(it || rolls[1]!.endsWith('→ 0 SP')).toBeTruthy();
  }, 120000);

  it('보충표 (1.13): 표 값과 연도 수정', () => {
    expect(cbReplRoll('axis', 8, 1942)).toMatchObject({ fighter: 1, otherAir: 0, pax: 2, eq: 1 });
    expect(cbReplRoll('axis', 8, 1941)).toMatchObject({ fighter: 1, pax: 2, eq: 0 }); // −1 → 7
    expect(cbReplRoll('axis', 2, 1941)).toMatchObject({ truck: -2 });               // 1
    expect(cbReplRoll('axis', 12, 1943)).toMatchObject({ fighter: 2, otherAir: 2, pax: 3, eq: 2, truck: 1, emergency: 2 });
    expect(cbReplRoll('allied', 10, 1942)).toMatchObject({ fighter: 2, otherAir: 1, pax: 5, eq: 2, truck: 1, arty: 1, emergency: 1 });
    expect(cbReplRoll('allied', 5, 1941)).toMatchObject({ pax: 0 });                 // 4 이하
    expect(cbReplRoll('allied', 11, 1943)).toMatchObject({ fighter: 3, pax: 6, eq: 3, truck: 2 });
    expect(cbReplGoesTo(3, ['GBII'], 'EatG')).toBe('GBII');
    expect(cbReplGoesTo(5, ['GBII'], 'GBII')).toBe('EatG');
    expect(cbReplGoesTo(6, ['GBII'], 'GBII')).toBe('GBII');
    expect(cbReplGoesTo(6, ['CB'], 'EatG')).toBe('CB');
  });

  it('보충 굴림이 풀에 들어간다', () => {
    const s = beginGame(ctx, build('cbgb2-cb-7-5-7-6')); // 세 세트 전부, 1942년
    const n = CBGB2_RULES.beforeArrivals!(s, 'allied')!;
    const line = n.lines.find((l) => l.includes('보충표 2d6'))!;
    const dice = Number(/2d6 = (\d+)/.exec(line)![1]);
    const exp = cbReplRoll('allied', dice, 1942);
    expect(s.repls.allied).toMatchObject({ pax: exp.pax, eq: exp.eq, air: exp.fighter + exp.otherAir });
    expect(CBGB2_RULES.replGroups.allied).toEqual([]);
  });

  it('시나리오가 턴당 SP를 정했으면 굴리지 않는다 (GBII 5.1), 5.2는 절반', () => {
    const s51 = build('cbgb2-gbii-5-1');
    expect(CBGB2_RULES.beforeArrivals!(s51, 'axis')).toBeNull(); // 증원·보충 없음, 턴당 3 SP
    const s52 = beginGame(ctx, build('cbgb2-gbii-5-2'));
    expect(CBGB2_RULES.railCap(s52, 'axis')).toBe(4); // 9의 절반 내림
    const n = CBGB2_RULES.beforeArrivals!(s52, 'axis')!;
    expect(n.lines.some((l) => /×0\.5/.test(l))).toBe(true);
  });
});

describe('공용 재건표 (1.2d)', () => {
  const byName = new Map<string, any>((counters.units as any[]).map((c) => [c.name, c]));
  const rb = (name: string) => {
    const c = byName.get(name);
    expect(c, name).toBeTruthy();
    return cbRebuild({ name: c.name, kind: c.kind, nationality: c.nationality, combatClass: c.combatClass, faces: c.faces });
  };
  it('병과별 비용', () => {
    expect(rb('Sv 260 RD')).toMatchObject({ eq: 0, pax: 2 });              // Infantry Div Step
    expect(rb('Ge 1 Geb Div')).toMatchObject({ eq: 0, pax: 2 });           // 산악 = 보병
    expect(rb('Sv 4 Cav Div')).toMatchObject({ eq: 0, pax: 2 });
    expect(rb('Ge 1.Pz I/1 Pz Bn')).toMatchObject({ eq: 1, pax: 0 });      // Panzer Bn
    expect(rb('Sv 1.Tk 1 Gd Tk Bde')).toMatchObject({ eq: 1, pax: 0 });    // Tank Bde (Soviet)
    expect(rb('Ge 521 PJ Bn')).toMatchObject({ eq: 1, pax: 0 });
    expect(rb('Ge 177 AG Bn')).toMatchObject({ eq: 1, pax: 0 });
    expect(rb('Ge 400 Arty Bn')).toMatchObject({ eq: 1, pax: 0 });
    expect(rb('Ge 1 Werfer Rgt')).toMatchObject({ eq: 2, pax: 0 });
    expect(rb('Ge KG Nehring')).toMatchObject({ eq: 0, pax: 1 });         // Nehring Inf KG
    expect(rb('Sv 10 Army')).toMatchObject({ eq: 1, pax: 1 });             // HQ
    expect(rb('Sv 1 UR Bde')).toMatchObject({ eq: 0, pax: 1 });
    expect(rb('Sv 71 Naval Bde')).toMatchObject({ eq: 0, pax: 2 });
    expect(rb('Ge 22 Flak Bn')).toMatchObject({ eq: 1, pax: 0 });
    expect(rb('Ge 620 Ost Bn')).toMatchObject({ pax: 1, two: true });
    expect(rb('Ge 582 Koruck Bn')).toMatchObject({ eq: 0, pax: 1 });
    expect(rb('Ge I/1 RR Bn')).toMatchObject({ eq: 0, pax: 1 });
    expect(rb('Sv 1 Abn Corps 1 Bde')).toMatchObject({ eq: 0, pax: 3 });
    expect(rb('Ge 3.Mtr 53 Krd Bn')).toMatchObject({ eq: 1, pax: 0 });     // MC Bn (Track)
  });
  it('재건 불가·풀로 돌아가는 유닛', () => {
    expect(rb('Sv 2 NKVD Bdr Rgt').none).toBe('no');
    expect(rb('Ge 100 Flm Pz Bn').none).toBe('no');
    expect(rb('Ge Bryansk Train').none).toBe('no');
    expect(rb('Ge 17 Lehr AG Co').none).toBe('no');
    expect(rb('Ge Alert Bn').none).toBe('pool');
    expect(rb('Sv Separate Ski Bn').none).toBe('pool');
    const s = build('cbgb2-gbii-7-1');
    expect(s.units.filter((u) => /Bdr Rgt/.test(u.name)).every((u) => u.noRebuild)).toBe(true);
    expect(s.units.find((u) => u.name === 'Sv 260 RD')!.noRebuild).toBeFalsy();
  });
  it('Eq 1 + Pax 1 유닛(사령부)은 둘 다 내고, 모자라면 아무것도 안 쓴다', async () => {
    const { rebuildUnit } = await import('../src/engine/reinforce');
    let s = beginGame(ctx, build('cbgb2-gbii-5-1'));
    s = autoSetupAll(ctx, s);
    let n = 0;
    const { currentStep, phasingSide } = await import('../src/engine/sequence');
    while (currentStep(s.pos).id !== 'reinforcement' && n < 40) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); n++; }
    const side = phasingSide(s.pos)!;
    const hqs = s.units.filter((u) => u.side === side && u.kind === 'hq' && onMap(u));
    const hq = hqs[0]!, dead = { ...hqs[1]!, id: 'deadHq', name: hqs[1]!.name + ' (dead)', dead: true, hex: null };
    hq.orientation = 'combat'; hq.mode = null;
    s.units.push(dead as any);
    // 13.5: 보충은 지도 위 카운터 — 재건할 헥스에 놓인 카운터를 쓴다
    const { placeRepl, replCountersAt, replEntryHexes } = await import('../src/engine/reinforce');
    const entry = replEntryHexes(s, ctx, side);
    // 놓을 수 있는 곳: 증원 진입 헥스(1.8)만 — 사령부 헥스에 바로 놓는 21.7은 선택 규칙(6.1c)이라 기본으로는 아니다
    expect([...entry].sort()).toEqual([...cbSupplyEntryHexes(s, map, side)].sort());
    expect((await import('../src/engine/options')).featureOn(s, CBGB2_RULES, 'revisedRebuilds')).toBe(false); // 6.1c(21.7)는 게임 시작 때 고르는 선택 규칙 — 기본 꺼짐
    expect(entry.length).toBeGreaterThan(0);
    // 진입 헥스에 놓은 보충이 사령부 헥스까지 왔다고 치고 (이동 모드), 그 헥스에서 재건
    const hex = hq.hex!;
    const at = entry[0]!;
    const bring = (kind: 'pax' | 'eq') => { placeRepl(s, ctx, kind, at); const u = s.units.filter((x) => x.kind === 'repl' && x.hex === at).at(-1)!; u.hex = hex; };
    s.repls[side] = { pax: 0, eq: 1, air: 0, choice: 0 };
    expect(() => placeRepl(s, ctx, 'eq', entry.includes(hex) ? 'GB C30.20' : hex)).toThrow(/증원 진입점/);
    bring('eq');
    expect(s.repls[side].eq).toBe(0);
    const eq = replCountersAt(s, side, hex).eq[0]!;
    expect(eq.images?.[0]).toMatch(/EQ/); // 타이틀의 보충 카운터 그림
    expect(() => rebuildUnit(s, ctx, 'deadHq', hex)).toThrow(/보충 카운터 Eq 1 \+ Pax 1 필요/);
    expect(replCountersAt(s, side, hex).eq.length).toBe(1); // 모자라면 아무것도 안 쓴다
    s.repls[side].pax = 1;
    bring('pax');
    rebuildUnit(s, ctx, 'deadHq', hex);
    expect(replCountersAt(s, side, hex)).toEqual({ pax: [], eq: [] });
    expect(s.units.find((u) => u.id === 'deadHq')!.dead).toBe(false);
  }, 60000);

  it('Pax 하나를 쓰는 타이틀 규칙은 그 헥스의 Pax 보충 카운터를 먼저, 없으면 아직 놓지 않은 보충에서', () => {
    const s = build('cbgb2-gbii-7-1');
    const hex = s.units.find((u) => u.side === 'allied' && onMap(u))!.hex!;
    s.repls.allied.pax = 0;
    expect(cbPaxAvailable(s, 'allied', hex)).toBe(false);
    expect(cbTakePax(s, 'allied', hex)).toBeNull();
    s.repls.allied.pax = 1;
    s.units.push({ ...structuredClone(s.units.find((u) => u.side === 'allied' && onMap(u))!), id: 'Rtest', kind: 'repl', type: 'pax', hex, orientation: 'move', mode: null, dead: false } as any);
    expect(cbPaxAvailable(s, 'allied', hex)).toBe(true);
    expect(cbTakePax(s, 'allied', hex)).toMatch(/카운터/);
    expect(s.units.some((u) => u.id === 'Rtest')).toBe(false);
    expect(s.repls.allied.pax).toBe(1); // 카운터를 먼저 썼다
    expect(cbTakePax(s, 'allied', hex)).toMatch(/놓지 않은/);
    expect(s.repls.allied.pax).toBe(0);
  });

  it('모든 카운터에 값이 나온다', () => {
    const tally: Record<string, number> = {};
    for (const c of counters.units as any[]) {
      if (c.kind === 'transport') continue;
      const r = cbRebuild({ name: c.name, kind: c.kind, nationality: c.nationality, combatClass: c.combatClass, faces: c.faces });
      const k = r.none ?? `${r.eq}/${r.pax}`;
      tally[k] = (tally[k] ?? 0) + 1;
      expect(r.none || r.eq + r.pax > 0, c.name).toBeTruthy();
    }
    console.log('재건표 분포', tally);
  });
});

describe('Tree Bark Soup (1.10)·Sausages (1.11)', () => {
  const toSupply = async (id: string, want: 'axis' | 'allied') => {
    const { currentStep, phasingSide } = await import('../src/engine/sequence');
    let s = beginGame(ctx, build(id));
    s = autoSetupAll(ctx, s);
    let n = 0;
    while (!(currentStep(s.pos).id === 'supply' && phasingSide(s.pos) === want) && n < 60) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); n++; }
    expect(currentStep(s.pos).id).toBe('supply');
    return s;
  };

  it('시나리오의 마커 수 (GBII 5.1: 소련 Soup 5, 추축 Sausage 10)', () => {
    const cb = cbMarkers(build('cbgb2-gbii-5-1'));
    expect(cb.soup).toEqual({ axis: 0, allied: 5 });
    expect(cb.sausages).toBe(10);
  });

  it('Soup: 울창한 숲에만, 5헥스 안 도보 유닛이 보급, 마커는 상대에게', async () => {
    let s = await toSupply('cbgb2-gbii-5-1', 'allied');
    const sv = s.units.filter((u) => u.side === 'allied' && onMap(u) && u.faces.move.mobility === 'leg');
    // 소련 도보 유닛 5헥스 안의 울창한 숲 (적이 없고 인접하지도 않은 곳)
    let spot: string | null = null, unit = sv[0]!;
    for (const u of sv) {
      for (const h of hexes) {
        if (!h.terrains.includes('heavywoods') || h.zone !== 'GB C' || hexDistance(h.id, u.hex!) > 5) continue;
        if (CBGB2_RULES.hexActions!(s, map, h.id).some((a) => a.id === 'soup' && !a.disabled)) { spot = h.id; unit = u; break; }
      }
      if (spot) break;
    }
    expect(spot).toBeTruthy();
    expect(CBGB2_RULES.alwaysSupplied!(s, map, unit)).toBe(false);
    const open = hexes.find((h) => h.zone === 'GB C' && h.terrains.length === 1 && h.terrains[0] === 'open')!;
    expect(() => CBGB2_RULES.doHexAction!(s, ctx, 'soup', open.id)).toThrow(/울창한 숲/);
    s = CBGB2_RULES.doHexAction!(s, ctx, 'soup', spot!);
    expect(s.mapMarkers).toEqual([{ hex: spot, side: 'allied', turn: s.pos.turn, playerTurn: s.pos.playerTurn, label: 'Soup', image: 'Tree_Bark_Soup_Sv.png' }]);
    expect(CBGB2_RULES.alwaysSupplied!(s, map, unit)).toBe(true);
    expect(cbMarkers(s).soup).toEqual({ axis: 1, allied: 4 });
    // 적 ZOC 없는 경로가 있어야 한다: 마커에서 2헥스 떨어진 고리를 모두 적으로 채우면 4헥스 밖 유닛은 닿지 못한다
    {
      const blocked = structuredClone(s);
      const enemy = blocked.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat' && u.faces.combat?.attackCapable)!;
      const far = blocked.units.find((u) => u.id === unit.id)!;
      far.hex = hexes.find((h) => hexDistance(h.id, spot!) === 4)!.id;
      expect(hexDistance(spot!, far.hex)).toBeLessThanOrEqual(5);
      for (const [i, h] of hexes.filter((x) => hexDistance(x.id, spot!) === 2).entries()) blocked.units.push({ ...structuredClone(enemy), id: 'wall' + i, hex: h.id, mode: null, dead: false } as any);
      expect(CBGB2_RULES.alwaysSupplied!(blocked, map, far)).toBe(false);
    }
    // 보급 페이즈를 나가면 효과가 끝난다
    s = advanceStep(ctx, autoLoss(ctx, s));
    expect(CBGB2_RULES.alwaysSupplied!(s, map, unit)).toBe(false);
  }, 60000);

  it('Sausage: 추축만, 도시에만, 놓은 도시가 그 보급 페이즈의 보급원', async () => {
    let s = await toSupply('cbgb2-gbii-5-1', 'axis');
    const city = hexes.find((h) => h.zone?.startsWith('GB') && (h.features.settlement === 'minorCity' || h.features.settlement === 'majorCity') && !s.units.some((u) => u.side === 'allied' && u.hex === h.id))!;
    expect(CBGB2_RULES.supplySources(s, map, 'axis')).not.toContain(city.id);
    s = CBGB2_RULES.doHexAction!(s, ctx, 'sausage', city.id);
    expect(CBGB2_RULES.supplySources(s, map, 'axis')).toContain(city.id);
    expect(cbMarkers(s).sausages).toBe(9);
    expect(() => CBGB2_RULES.doHexAction!(s, ctx, 'sausage', city.id)).toThrow(/이미/);
    // 1.11a: 2T 반입 굴림 — 1–3 제거, 4–6 되돌려 받음. 마커마다 한 번
    expect(CBGB2_RULES.hexActions!(s, map, city.id).some((a) => a.id === 'sausage2t' && !a.disabled)).toBe(true);
    s = CBGB2_RULES.doHexAction!(s, ctx, 'sausage2t', city.id);
    const die = Number(/굴림 \(1\.11a\) .+?: (\d)/.exec(s.log.filter((l) => /2T 반입 굴림/.test(l)).pop()!)![1]);
    expect(cbMarkers(s).sausages).toBe(die >= 4 ? 10 : 9);
    expect(CBGB2_RULES.supplySources(s, map, 'axis')).toContain(city.id);
    expect(() => CBGB2_RULES.doHexAction!(s, ctx, 'sausage2t', city.id)).toThrow(/이미 굴렸음/);
    s = advanceStep(ctx, autoLoss(ctx, s));
    expect(CBGB2_RULES.supplySources(s, map, 'axis')).not.toContain(city.id);
  }, 60000);
});

describe('싼 소련 보병 (1.13a)', () => {
  it('대상은 12-2-2·11-1-1·10-0-1 소총 사단', () => {
    const us = (counters.units as any[]).filter((c) => cbCheapDivision(c));
    expect(us.length).toBeGreaterThan(300);
    expect(us.every((c) => / RD$| RD /.test(c.name) && c.nationality === 'Soviet')).toBe(true);
    expect(cbCheapDivision((counters.units as any[]).find((c) => c.name === 'Sv 1 RD'))).toBe(false); // 13-3-3
  });
  it('Pax를 받은 턴에 Pax 1로 무작위 사단을 완편 재건, 턴에 한 번', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-training-chir-river-battles')));
    let n = 0;
    while (!(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'reinforcement') && n < 80) { s = advanceStep(ctx, autoLoss(ctx, s)); n++; }
    const hq = s.units.find((u) => u.side === 'allied' && u.kind === 'hq' && onMap(u))!;
    hq.orientation = 'combat'; hq.mode = null;
    const far = hexes.find((h) => hexDistance(h.id, hq.hex!) > 30)!.id;
    const defs = (counters.units as any[]).filter((c) => cbCheapDivision(c)).slice(0, 3);
    for (const [i, c] of defs.entries()) s.units.push({ ...structuredClone(s.units.find((u) => u.side === 'allied' && u.kind === 'combat')!), ...c, id: 'cheap' + i, dead: true, hex: null, stepsLost: c.steps, noRebuild: false } as any);
    s.repls.allied = { pax: 1, eq: 0, air: 0, choice: 0 };
    cbMarkers(s).cheap = { paxTurn: -1, usedTurn: -1 };
    expect(cheapProblem(s, map, hq.hex!)).toMatch(/Pax를 받지/);
    expect(CBGB2_RULES.hexActions!(s, map, hq.hex!)).toEqual([]);
    cbMarkers(s).cheap = { paxTurn: s.pos.turn, usedTurn: -1 };
    expect(CBGB2_RULES.hexActions!(s, map, far)).toEqual([]); // HQ가 멀다
    const zoc = cheapProblem(s, map, hq.hex!);
    if (zoc) { expect(zoc).toMatch(/ZOC/); return; }
    expect(CBGB2_RULES.hexActions!(s, map, hq.hex!)[0]).toMatchObject({ id: 'cheap', label: '싼 보병 사단 재건 (Pax 1, 후보 3개)' });
    s = CBGB2_RULES.doHexAction!(s, ctx, 'cheap', hq.hex!);
    const back = s.units.filter((u) => u.id.startsWith('cheap') && !u.dead);
    expect(back.length).toBe(1);
    expect(back[0]).toMatchObject({ hex: hq.hex, stepsLost: 0 });
    expect(s.repls.allied.pax).toBe(0);
    s.repls.allied.pax = 1;
    expect(() => CBGB2_RULES.doHexAction!(s, ctx, 'cheap', hq.hex!)).toThrow(/턴에 한 번/);
  }, 60000);
});

describe('이름 있는 곳 (places)', () => {
  it('모스크바: 크렘린과 둘레 여섯 헥스가 대도시 — 스탈린이 크렘린에서 시작', () => {
    const s = build('cbgb2-gbii-7-1'); // 지도를 타이틀에 묶으면서 덧씌운다
    expect(MOSCOW.length).toBe(7);
    expect(MOSCOW).toContain(KREMLIN);
    for (const h of MOSCOW) {
      expect(map.hex(h)?.features.settlement, h).toBe('majorCity');
      expect(h === KREMLIN || hexDistance(h, KREMLIN) === 1, h).toBe(true);
    }
    expect(s.units.find((u) => /^(Sv )?Stalin$/.test(u.name))?.hex ?? KREMLIN).toBe(KREMLIN);
  });
});

describe('Case Blue 시나리오 책 값 (CB_Scenario_1·2.pdf)', () => {
  const sc = (id: string) => CBGB2_SCENARIOS[id]!;
  it('마지막 턴·첫 플레이어·배치 순서', () => {
    expect(sc('cbgb2-cb-6-1')).toMatchObject({ lastTurn: cbTurn(1942, 10, 29), firstPlayer: 'axis', setupOrder: ['axis', 'allied'], area: { zones: ['CB K'] } });
    expect(sc('cbgb2-cb-6-2')).toMatchObject({ lastTurn: cbTurn(1942, 5, 29), firstPlayer: 'allied', setupOrder: ['axis', 'allied'], area: { zones: ['EatG A'] }, railCap: { allied: 4 } });
    expect(sc('cbgb2-cb-7-9')).toMatchObject({ lastTurn: cbTurn(1942, 10, 19), firstPlayer: 'axis', setupOrder: ['axis', 'allied'] });
    expect(sc('cbgb2-cb-7-1-7-2')).toMatchObject({ firstPlayer: 'axis', setupOrder: ['allied', 'axis'], lastTurn: cbTurn(1943, 5, 29) });
    expect(sc('cbgb2-cb-7-3-7-4')).toMatchObject({ firstPlayer: 'allied', setupOrder: ['allied', 'axis'] });
    expect(sc('cbgb2-cb-7-5-7-6')).toMatchObject({ firstPlayer: 'axis', setupOrder: ['axis', 'allied'] });
    expect(sc('cbgb2-cb-7-7-7-8')).toMatchObject({ firstPlayer: 'axis', setupOrder: ['axis', 'allied'] });
    expect(sc('cbgb2-cb-7-10-7-11-7-12')).toMatchObject({ firstPlayer: 'allied', setupOrder: ['axis', 'allied'], lastTurn: cbTurn(1943, 3, 22) });
    expect(sc('cbgb2-cb-7-13-7-14-7-15')).toMatchObject({ firstPlayer: 'allied', setupOrder: ['axis', 'allied'], lastTurn: cbTurn(1943, 5, 29) });
  });
  it('진영별 정보: 예비 마커, 6.1의 보급표 칸·보충 수정, 7.9의 주공 없음', () => {
    expect(sc('cbgb2-cb-6-1')).toMatchObject({ reserveMarkers: { axis: 3, allied: 2 }, supplyStatus: 1, replMod: { axis: -2, allied: -2 }, railCap: { axis: 1, allied: 1 } });
    expect(sc('cbgb2-cb-6-2')).toMatchObject({ reserveMarkers: { allied: 2, axis: 4 }, railCap: { allied: 4, axis: 3 }, noRepl: true });
    expect(sc('cbgb2-cb-7-9')).toMatchObject({ reserveMarkers: { allied: 4, axis: 10 }, mapSets: ['CB'], noMainEffort: true });
    expect(sc('cbgb2-cb-7-10-7-11-7-12').reserveMarkers).toEqual({ allied: 28, axis: 54 });
    expect(sc('cbgb2-cb-7-3-7-4').reserveMarkers).toEqual({ allied: 16, axis: 48 });
    // 6.1: 지도 세트가 없어도 '1 이하' 칸으로 보급표를 굴리고, 보충표는 −2로 굴린다
    const s = beginGame(ctx, build('cbgb2-cb-6-1'));
    const n = CBGB2_RULES.beforeArrivals!(s, 'axis')!;
    const sup = n.lines.find((l) => l.includes('보급표 2d6'))!;
    expect(sup).toMatch(/보급 상태 1 \(시나리오가 정한 칸\)/);
    const dice = Number(/2d6 = (\d+)/.exec(sup)![1]);
    expect(n.lines).toContain(`보급 → ${cbSupplyRoll('axis', dice, 1)} SP`);
    expect(n.lines.find((l) => l.includes('보충표 2d6'))).toMatch(/−2\(시나리오\)/);
    expect(n.lines.some((l) => /트럭 소모/.test(l))).toBe(false);
    expect(CBGB2_RULES.railCap(s, 'allied')).toBe(1);
    // 7.9: 주공 보너스가 없다
    expect(cbSupplyStatus('axis', ['CB'], 1942, 7, 26, true)).toBe(cbSupplyStatus('axis', ['CB'], 1942, 7, 26));
    expect(cbSupplyStatus('axis', ['EatG'], 1942, 7, 26, true)).toBe(cbSupplyStatus('axis', ['EatG'], 1942, 7, 26) - 2);
    expect(cbRailCap('axis', ['EatG'], 1942, 7, true)).toBeLessThan(cbRailCap('axis', ['EatG'], 1942, 7));
  });
  it('6.1 승리 판정: 독일은 여섯 목표를 보급선 있는 유닛으로, 소련은 목표 하나 + 그로즈니', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-6-1')));
    for (const h of GROZNY) expect(map.hex(h)!.features.settlement, h).toBe('minorCity');
    const goals = sc('cbgb2-cb-6-1').hexVictory!.axisAll;
    expect(goals).toEqual(expect.arrayContaining([...GROZNY]));
    updateControl(s);
    let v = CBGB2_RULES.victory!.evaluate(s, ctx);
    expect(v.verdict).toBe('소련 승리'); // 시작: 소련 수비대가 목표(그로즈니)에 있고 그로즈니를 가짐
    expect(v.lines[0]).toMatch(/0\/6/);
    // 목표에서 소련 공격 가능 유닛이 모두 떠나면 (독일도 없으니) 무승부
    const away = hexes.find((h) => h.zone === 'CB K' && !goals.includes(h.id) && h.terrains.includes('open') && hexDistance(h.id, goals[0]!) > 8)!.id;
    const sv = s.units.filter((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat' && u.faces.combat?.attackCapable);
    for (const x of s.units) if (x.side === 'allied' && goals.includes(x.hex ?? '')) x.hex = away;
    expect(CBGB2_RULES.victory!.evaluate(s, ctx).verdict).toBe('무승부');
    // 소련 공격 가능 유닛을 목표 하나에 → 그로즈니를 가진 채면 소련 승리
    sv[0]!.hex = goals[0]!;
    updateControl(s);
    v = CBGB2_RULES.victory!.evaluate(s, ctx);
    expect(v.verdict).toBe('소련 승리');
    // 독일이 그로즈니 한 헥스를 차지하면 소련은 그로즈니를 못 가진 것 → 무승부
    const ge = s.units.filter((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat' && u.faces.combat?.attackCapable);
    ge[0]!.hex = GROZNY[0]!;
    updateControl(s);
    v = CBGB2_RULES.victory!.evaluate(s, ctx);
    expect(v.verdict).toBe('무승부');
    expect(v.lines[1]).toMatch(/그로즈니 소련이 못 가짐/);
  }, 60000);
  it('7.9 승리 판정: 독일이 그로즈니·크라스노다르·투압세를 모두 가지면 독일 승리', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-9')));
    expect(KRASNODAR.map((h) => map.hex(h)!.features.settlement)).toEqual(['majorCity', 'minorCity', 'minorCity']);
    expect(map.hex(TUAPSE[0]!)).toBeTruthy();
    for (const h of KRASNODAR) expect(KRASNODAR.some((o) => o !== h && hexDistance(o, h) === 1), h).toBe(true);
    updateControl(s);
    let v = CBGB2_RULES.victory!.evaluate(s, ctx);
    expect(v.verdict).toBe('소련 승리'); // 1942년 7월 26일: 셋 다 아직 소련 것
    expect(v.lines[0]).toMatch(/0\/3/);
    const ge = s.units.filter((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat');
    const all = [...GROZNY, ...KRASNODAR, ...TUAPSE];
    for (const x of s.units) if (x.side === 'allied' && all.includes(x.hex ?? '')) x.hex = null;
    all.slice(0, -1).forEach((h, i) => { ge[i]!.hex = h; });
    updateControl(s);
    v = CBGB2_RULES.victory!.evaluate(s, ctx);
    expect(v.verdict).toBe('소련 승리');
    expect(v.lines[0]).toMatch(/2\/3.*못 가진 곳 투압세/);
    ge[all.length - 1]!.hex = TUAPSE[0]!;
    updateControl(s);
    expect(CBGB2_RULES.victory!.evaluate(s, ctx).verdict).toBe('독일 승리');
  }, 60000);
  it('시나리오 책의 보급원: 6.1 추축은 K1.24·K15.35뿐, 7.9 추축은 북쪽 가장자리 세 헥스를 더함', () => {
    const a = build('cbgb2-cb-6-1');
    expect(CBGB2_RULES.supplySources(a, map, 'axis').sort()).toEqual(['CB H15.01', 'CB K1.24']);
    expect(CBGB2_RULES.forbiddenHex!('axis', 'CB H15.01', a)).toBe(false); // 이음매 헥스도 구역 안
    expect(CBGB2_RULES.supplySources(a, map, 'allied').sort()).toEqual([...SOUTH_EDGE_STARS_K, 'CB H45.01', 'CB K46.28', 'CB K47.23', 'CB K54.03'].sort()); // 별 표시 여섯 + K45.35 + 카스피해 항구 셋
    for (const h of SOUTH_EDGE_STARS_K) expect(map.hex(h), h).toBeTruthy();
    // 지도 J의 별 헥스 둘(원 안의 별)도 지도에 있고, 합본에서는 박스 출입 헥스·소련 보급원이다
    for (const h of SOUTH_EDGE_STARS_J) expect(map.hex(h), h).toBeTruthy();
    const full = build('cbgb2-cb-7-3-7-4');
    for (const h of SOUTH_EDGE_STARS_J) { for (const u of full.units) if (u.hex === h && u.side === 'axis') u.hex = null; }
    expect(southBoxStars(full)).toEqual(expect.arrayContaining([...SOUTH_EDGE_STARS_J]));
    expect(CBGB2_RULES.supplySources(full, map, 'allied')).toEqual(expect.arrayContaining([...SOUTH_EDGE_STARS_J]));
    expect(CBGB2_RULES.offMapBaseRange!(map, 'South Edge', 'CB J47.01')).toBe(0);
    const b = build('cbgb2-cb-7-9');
    const src = CBGB2_RULES.supplySources(b, map, 'axis');
    // 책: 지도 범위는 Case Blue 전체 — GBII·EatG 지도의 헥스는 구역 밖이고 보급원도 아니다
    // (맨 윗줄 xx.35는 위쪽 EatG 지도의 xx.01로 이름 붙어 있을 수 있다 — 이름이 아니라 구역으로 본다)
    expect(src.every((h) => !CBGB2_RULES.forbiddenHex!('axis', h, b))).toBe(true);
    expect(CBGB2_RULES.supplySources(b, map, 'allied').every((h) => !CBGB2_RULES.forbiddenHex!('allied', h, b))).toBe(true);
    expect(CBGB2_RULES.forbiddenHex!('axis', 'GB B12.23', b)).toBe(true);
    for (const h of ['CB G21.35', 'CB G40.35', 'CB G45.35']) expect(src, h).toContain(h);
    expect(CBGB2_RULES.supplySources(b, map, 'allied')).not.toContain('CB G21.35');
    // 적 전투 유닛이 차지한 추가 보급원은 못 쓴다
    const sv = b.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat')!;
    sv.hex = 'CB G21.35';
    expect(CBGB2_RULES.supplySources(b, map, 'axis')).not.toContain('CB G21.35');
  });
  it('책으로 확인한 시나리오에는 가정 표시가 없고, 확인 못 한 것(Crimea·연습·변형)에는 남아 있다', () => {
    for (const id of ['cbgb2-cb-6-1', 'cbgb2-cb-6-2', 'cbgb2-cb-7-9', 'cbgb2-cb-7-1-7-2', 'cbgb2-cb-7-3-7-4', 'cbgb2-cb-7-5-7-6', 'cbgb2-cb-7-7-7-8', 'cbgb2-cb-7-10-7-11-7-12', 'cbgb2-cb-7-13-7-14-7-15']) {
      expect(sc(id).special!.some((x) => /가정값/.test(x)), id).toBe(false);
      expect(sc(id).special![0], id).toMatch(/시나리오 책에서 확인/);
      expect(sc(id).victory.some((x) => /자료 없음/.test(x)), id).toBe(false);
    }
    for (const id of ['cbgb2-crimea1', 'cbgb2-cb-training-chir-river-battles', 'cbgb2-42-full-on-moscow-variant-20230911']) expect(sc(id).special!.some((x) => /가정값/.test(x)), id).toBe(true);
  });
});

describe('스탈린 피난의 전략 승리 점수 (4.5)', () => {
  it('피난할 때마다 독일의 전략 승리 점수 합계에 1씩 더해진다 — 포획은 점수가 없다', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const base = strategicTotals(s);
    cbMarkers(s).stalin = { ...(cbMarkers(s).stalin ?? { hex: 'GB E2.27' }), evacuations: 2 };
    const t = strategicTotals(s);
    expect([t.axis - base.axis, t.allied - base.allied]).toEqual([2, 0]);
    expect(t.lines.some((l) => /스탈린 피난 2회: 독일 \+2/.test(l))).toBe(true);
    cbMarkers(s).stalin!.captured = true;
    expect(strategicTotals(s).axis).toBe(t.axis);
  });
});

describe('스탈린과 정부 (4.5)', () => {
  it('재건 때 사령부 노릇: 지도 위의 스탈린 헥스를 소련 재건의 HQ 자리로 낸다 — 포획·추축은 아님, 보충표의 포병 재건도 스탈린 곁에서 된다', () => {
    const s = build('cbgb2-gbii-7-1');
    const hq = (side: 'axis' | 'allied') => CBGB2_RULES.rebuildHqHexes!(s, side, s.units[0]!);
    expect(cbMarkers(s).stalin?.hex).toBe(KREMLIN);
    expect(hq('allied')).toEqual([{ hex: KREMLIN, name: '스탈린 (4.5)' }]);
    expect(hq('axis')).toEqual([]);
    // 소련 HQ를 모두 치워도 스탈린에서 2헥스 안이면 포병 재건의 HQ 조건은 통과한다 (3헥스는 안 됨)
    for (const u of s.units) if (u.side === 'allied' && u.kind === 'hq') u.hex = null;
    const two = hexes.find((h) => h.id.startsWith('GB ') && hexDistance(h.id, KREMLIN) === 2)!.id, three = hexes.find((h) => h.id.startsWith('GB ') && hexDistance(h.id, KREMLIN) === 3)!.id;
    expect(artyRebuildProblem(s, map, two) ?? '').not.toMatch(/HQ/);
    cbMarkers(s).artyRepl = { turn: s.pos.turn, left: 1 };
    const dead = s.units.find((u) => u.side === 'allied' && u.kind === 'artillery' && onMap(u))!; dead.dead = true; dead.hex = null;
    const p2 = artyRebuildProblem(s, map, two), p3 = artyRebuildProblem(s, map, three);
    if (p3 && /HQ/.test(p3)) expect(p2 ?? '').not.toMatch(/HQ/);
    cbMarkers(s).stalin!.captured = true;
    expect(hq('allied')).toEqual([]);
    const p2c = artyRebuildProblem(s, map, two);
    if (p3 && /HQ/.test(p3)) expect(p2c).toMatch(/HQ/);
  });
  const toSovietMove = (id: string) => {
    let s = autoSetupAll(ctx, beginGame(ctx, build(id))), n = 0;
    while (!(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'mv.move') && n < 80) { s = advanceStep(ctx, autoLoss(ctx, s)); n++; }
    return s;
  };
  it('크렘린에서 시작하고 지도 마커로 보인다', () => {
    const s = build('cbgb2-gbii-7-1');
    expect(cbMarkers(s).stalin).toEqual({ hex: KREMLIN });
    expect(s.mapMarkers).toContainEqual({ hex: KREMLIN, image: 'GB2_10_22_S3-R03-C06.png', side: 'allied', label: 'Stalin' });
    expect(cbMarkers(build('cbgb2-gbii-5-1')).stalin).toBeUndefined(); // 모스크바가 없는 작은 시나리오
  });
  it('피난: 소련 이동 단계에 도시 헥스로, 철도 수송량 5 SP, 독일 전략 점수 +1', () => {
    let s = toSovietMove('cbgb2-gbii-7-4');
    const tula = GB_VP_CITIES.find((c) => c.name === 'Ryazan')!.hexes[0]!;
    const open = hexes.find((h) => h.zone === 'GB E' && !h.features.settlement && h.terrains.includes('open'))!.id;
    expect(CBGB2_RULES.hexActions!(s, map, open).some((a) => a.id === 'stalin')).toBe(false);
    expect(CBGB2_RULES.hexActions!(s, map, KREMLIN).some((a) => a.id === 'stalin')).toBe(false);
    expect(() => CBGB2_RULES.doHexAction!(s, ctx, 'stalin', open)).toThrow(/도시 헥스로만/);
    expect(CBGB2_RULES.hexActions!(s, map, tula).find((a) => a.id === 'stalin')).toMatchObject({ disabled: undefined });
    // 철도가 끊기면 못 간다: 도착 도시를 추축이 차지한 것으로 두면 철도망에서 빠진다
    {
      const cut = structuredClone(s);
      cut.control[tula] = 'axis';
      expect(CBGB2_RULES.hexActions!(cut, map, tula).find((a) => a.id === 'stalin')!.disabled).toMatch(/철도로 이어지지 않음/);
      expect(() => CBGB2_RULES.doHexAction!(cut, ctx, 'stalin', tula)).toThrow(/철도로 이어지지 않음/);
    }
    const cap = CBGB2_RULES.railCap(s, 'allied');
    s.railCapUsed.allied = cap - 4;
    expect(() => CBGB2_RULES.doHexAction!(s, ctx, 'stalin', tula)).toThrow(/철도 수송량 부족/);
    s.railCapUsed.allied = 0;
    s = CBGB2_RULES.doHexAction!(s, ctx, 'stalin', tula);
    expect(cbMarkers(s).stalin).toEqual({ hex: tula, evacuations: 1 });
    expect(s.railCapUsed.allied).toBe(STALIN_RAIL_COST);
    expect(s.mapMarkers!.filter((m) => m.label === 'Stalin')).toEqual([{ hex: tula, image: 'GB2_10_22_S3-R03-C06.png', side: 'allied', label: 'Stalin' }]);
    expect(s.log.some((l) => /스탈린과 정부 피난/.test(l))).toBe(true);
    // 이 판이 쓰지 않는 지도의 도시에는 피난 버튼이 없고 명령도 거부된다 (GBII 7.4는 GBII 지도만)
    {
      const far = hexes.find((h) => h.id.startsWith('CB ') && h.features.settlement === 'majorCity')!.id;
      expect(CBGB2_RULES.hexActions!(s, map, far).some((a) => a.id === 'stalin')).toBe(false);
      expect(() => CBGB2_RULES.doHexAction!(s, ctx, 'stalin', far)).toThrow(/쓰지 않는 지도/);
    }
    // 지도 밖으로: 스탈린의 헥스에 버튼, 보급원까지 철도가 이어져야 하고, 나가면 지도에서 사라져 사령부 노릇도 못 한다
    const at = cbMarkers(s).stalin!.hex;
    expect(CBGB2_RULES.hexActions!(s, map, at).some((a) => a.id === 'stalin-off')).toBe(true);
    s.railCapUsed.allied = 0;
    {
      const cut = structuredClone(s);
      for (const n of map.neighbors(at)) cut.control[n] = 'axis'; // 둘레가 모두 적의 것이면 철도가 끊긴다
      expect(() => CBGB2_RULES.doHexAction!(cut, ctx, 'stalin-off', at)).toThrow(/철도로 이어지지 않음/);
    }
    const ev = cbMarkers(s).stalin!.evacuations!;
    s = CBGB2_RULES.doHexAction!(s, ctx, 'stalin-off', at);
    expect(cbMarkers(s).stalin).toMatchObject({ offMap: true, evacuations: ev + 1 });
    expect((s.mapMarkers ?? []).some((m) => m.label === 'Stalin')).toBe(false);
    expect(CBGB2_RULES.rebuildHqHexes!(s, 'allied', s.units[0]!)).toEqual([]);
    expect(CBGB2_RULES.hexActions!(s, map, at).some((a) => /^stalin/.test(a.id))).toBe(false);
  }, 60000);
  it('포획: 독일 공격 가능 유닛이 그 헥스에 들어가면', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-4')));
    const feat = CB_FEATURES.find((f) => f.name.startsWith('4.5'))!;
    expect(feat.beforeArrivals!(s, 'axis')).toEqual([]);
    for (const x of s.units) if (x.side === 'allied' && x.hex === KREMLIN) x.hex = MOSCOW[1]!;
    s.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat' && u.faces.combat?.attackCapable)!.hex = KREMLIN;
    expect(feat.beforeArrivals!(s, 'axis')[0]).toMatch(/스탈린 포획/);
    expect(cbMarkers(s).stalin!.captured).toBe(true);
    expect(s.mapMarkers!.some((m) => m.label === 'Stalin')).toBe(false);
    expect(feat.beforeArrivals!(s, 'axis')).toEqual([]);
  }, 60000);
});

describe('합본 시나리오의 구역별 승리 조건 (7.10–7.14)', () => {
  it('7.13–7.15: GBII 세 도시와 EatG 하리코프·로스토프의 주인을 지금 상태로 보인다', () => {
    const s = build('cbgb2-cb-7-13-7-14-7-15');
    updateControl(s);
    const c = cbMarkers(s).control!;
    for (const h of ['GB A38.05', 'GB B34.25', 'GB A4.11']) c[h] = 'axis';
    for (const h of [...KHARKOV, ...ROSTOV]) c[h] = 'allied';
    let lines = CBGB2_RULES.victory!.evaluate(s, { map, rules: CBGB2_RULES }).lines.join('\n');
    expect(lines).toMatch(/GBII: 르제프 독일, 뱌지마 독일, 벨리키예 루키 독일 → 독일 승리/);
    expect(lines).toMatch(/EatG \(7\.14\): 하리코프 소련, 로스토프 소련 → 소련 승리/);
    c['GB A4.11'] = 'allied'; c[ROSTOV[0]!] = 'axis';
    lines = CBGB2_RULES.victory!.evaluate(s, { map, rules: CBGB2_RULES }).lines.join('\n');
    expect(lines).toMatch(/벨리키예 루키 소련 → 무승부/);
    expect(lines).toMatch(/로스토프 나뉨 → 독일 승리/);
  });
  it('7.10–7.12: EatG는 주인만 보이고(독일 조건은 직접), 구역 조건이 없는 판에는 줄이 없다', () => {
    const s = build('cbgb2-cb-7-10-7-11-7-12');
    updateControl(s);
    expect(cbMarkers(s).control!['GB A4.11']).toBeDefined(); // 승리 점수 도시가 아닌 목표도 추적
    const lines = CBGB2_RULES.victory!.evaluate(s, { map, rules: CBGB2_RULES }).lines.join('\n');
    expect(lines).toMatch(/EatG \(7\.11\): 하리코프 (독일|소련|나뉨), 로스토프 (독일|소련|나뉨) \(/);
    expect(lines).toMatch(/GBII: .*→ (독일 승리|소련 승리|무승부)/);
    const t = build('cbgb2-cb-7-3-7-4');
    expect(CBGB2_RULES.victory!.evaluate(t, { map, rules: CBGB2_RULES }).lines.join('\n')).not.toMatch(/구역별/);
  });
});

describe('소련 포병 (3.5e)', () => {
  it('서로 다른 헥스의 소련 포병은 한 포격에 합칠 수 없고, 같은 헥스·독일 포병은 된다', () => {
    const s = build('cbgb2-gbii-7-1');
    const sv = s.units.filter((u) => u.side === 'allied' && onMap(u) && u.kind === 'artillery');
    expect(sv.length).toBeGreaterThan(1);
    const a = sv[0]!, b = sv.find((u) => u.hex !== a.hex)!;
    const target = 'GB C1.01';
    expect(sovietArtilleryBlocked(s, { side: 'allied', firers: [a, b], hex: target })).toMatch(/3\.5e/);
    expect(sovietArtilleryBlocked(s, { side: 'allied', firers: [a], hex: target })).toBeNull();
    // 선택 규칙 6.3a Red God of War를 켠 판: 제한 없음 (다른 선택 규칙만 켠 판은 그대로)
    expect(sovietArtilleryBlocked({ ...s, optionals: ['6.3a'] }, { side: 'allied', firers: [a, b], hex: target })).toBeNull();
    expect(sovietArtilleryBlocked({ ...s, optionals: ['6.3c'] }, { side: 'allied', firers: [a, b], hex: target })).toMatch(/3\.5e/);
    b.hex = a.hex;
    expect(sovietArtilleryBlocked(s, { side: 'allied', firers: [a, b], hex: target })).toBeNull();
    const ge = s.units.filter((u) => u.side === 'axis' && onMap(u) && u.kind === 'artillery');
    const g1 = ge[0]!, g2 = ge.find((u) => u.hex !== g1.hex)!;
    expect(CBGB2_RULES.barrageBlocked!(s, { side: 'axis', firers: [g1, g2], hex: target })).toBeNull();
  });
});

describe('시작 날짜 (4.1)', () => {
  const printed = (u: GameState['units'][number]) => (u.orientation === 'combat' && u.faces.combat ? u.faces.combat : u.faces.move).ma;
  it('10월 1일 턴: 지도 C에서 시작한 독일 유닛은 MA 133%, 증원과 소련은 그대로', () => {
    const s = build('cbgb2-gbii-7-1');
    const c = s.units.filter((u) => u.side === 'axis' && onMap(u) && u.hex!.startsWith('GB C') && printed(u) > 0 && !u.mode);
    expect(c.length).toBeGreaterThan(10);
    for (const u of c) {
      expect(u.maRule?.mult, u.name).toBe(GUDERIAN_MULT);
      if (u.kind !== 'transport') expect(effectiveMA(u, 'movement'), u.name).toBe(Math.round(printed(u) * 4 / 3));
    }
    const six = c.find((u) => printed(u) === 6 && u.kind !== 'transport');
    if (six) { six.released = true; expect(effectiveMA(six, 'exploitation')).toBe(8); expect(effectiveMA(six, 'reaction')).toBe(4); }
    expect(s.units.some((u) => u.side === 'allied' && u.maRule)).toBe(false);
    expect(s.units.some((u) => u.arrivesTurn !== undefined && u.maRule?.mult)).toBe(false);
    expect(s.units.some((u) => u.side === 'axis' && onMap(u) && !u.hex!.startsWith('GB C') && u.maRule?.mult)).toBe(false);
  });
  it('10월 1일 턴: 지도 A·B의 독일 예비 모드 유닛은 이동 페이즈에 못 움직이고, 반응·돌파는 평소대로', () => {
    const s = build('cbgb2-gbii-7-1');
    const ab = s.units.find((u) => u.side === 'axis' && onMap(u) && /^GB [AB]/.test(u.hex!) && u.kind === 'combat' && printed(u) > 0)!;
    ab.mode = 'reserve';
    expect(effectiveMA(ab, 'movement')).toBe(0);
    ab.released = true;
    expect(effectiveMA(ab, 'exploitation')).toBe(printed(ab));
    ab.released = false; ab.mode = null;
    expect(effectiveMA(ab, 'movement')).toBe(printed(ab));
    // 지도 C의 예비 모드는 ¼ (133%에서)
    const c = s.units.find((u) => u.side === 'axis' && onMap(u) && u.hex!.startsWith('GB C') && u.kind === 'combat' && printed(u) > 0)!;
    c.mode = 'reserve';
    expect(effectiveMA(c, 'movement')).toBe(Math.round(printed(c) * 4 / 3) / 4);
  });
  it('턴이 바뀌면 조정이 걷히고, 10월 1일에 시작하지 않는 판에는 없다', () => {
    const s = build('cbgb2-gbii-7-1');
    s.pos = { ...s.pos, turn: s.pos.turn + 1 };
    CBGB2_RULES.skipStep!(s);
    expect(s.units.some((u) => u.maRule)).toBe(false);
    expect(cbMarkers(s).startDates?.done).toBe(true);
    const k = build('cbgb2-cb-6-1');
    expect(k.units.some((u) => u.maRule)).toBe(false);
    expect(cbMarkers(k).startDates).toBeUndefined();
  });
});

describe('스탈린의 후퇴 금지 (4.2)', () => {
  const west = 'GB B50.20', east = 'GB B56.20';
  it('1941년 10월: 소련 공격 가능 유닛은 철도로 동쪽에 못 내린다 — 서쪽·공격 불가 유닛·SP는 괜찮다', () => {
    const s = build('cbgb2-gbii-7-1');
    expect(map.hex(east)!.px.x).toBeGreaterThan(map.hex(west)!.px.x);
    expect(noRetreatLifted(s)).toBe(false);
    const atk = s.units.find((u) => u.side === 'allied' && u.kind === 'combat' && u.faces.combat?.attackCapable)!;
    const def = s.units.find((u) => u.side === 'allied' && u.kind === 'combat' && u.faces.combat && !u.faces.combat.attackCapable)!;
    const q = (units: any[], from: string, to: string, side: 'axis' | 'allied' = 'allied') => CBGB2_RULES.railBlocked!(s, { map, side, units, from, to });
    expect(q([atk], west, east)).toMatch(/후퇴 금지 \(4\.2\)/);
    expect(q([atk], east, west)).toBeNull();
    expect(q([def], west, east)).toBeNull();
    expect(q([], west, east)).toBeNull(); // SP만
    expect(q([atk], west, east, 'axis')).toBeNull();
  });
  it('독일 전투 유닛이 지도 A·B의 41열 동쪽에 들어가면 풀리고, 그 뒤로는 계속 풀린 채', () => {
    const s = build('cbgb2-gbii-7-1');
    const atk = s.units.find((u) => u.side === 'allied' && u.kind === 'combat' && u.faces.combat?.attackCapable)!;
    const ge = s.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat' && !KHARKOV.includes(u.hex!) && !['EatG A28.07', 'EatG A35.07'].includes(u.hex!))!;
    const old = ge.hex;
    ge.hex = 'GB C45.20'; // 지도 C는 세지 않는다
    expect(noRetreatLifted(s)).toBe(false);
    ge.hex = 'GB B41.20';
    expect(noRetreatLifted(s)).toBe(true);
    ge.hex = old;
    expect(noRetreatLifted(s)).toBe(true);
    expect(CBGB2_RULES.railBlocked!(s, { map, side: 'allied', units: [atk], from: west, to: east })).toBeNull();
  });
  it('1941년 11월 1일부터는 없다', () => {
    expect(noRetreatLifted(build('cbgb2-gbii-7-2'))).toBe(true); // 11월 15일 시작
    const s = build('cbgb2-gbii-7-1');
    s.pos.turn = cbTurn(1941, 10, 29);
    expect(noRetreatLifted(s)).toBe(false);
    s.pos.turn = cbTurn(1941, 11, 1);
    expect(noRetreatLifted(s)).toBe(true);
  });
});

describe('6.2 Kharkov 1942 — 24 전차 군단', () => {
  const feat = () => CB_FEATURES.find((f) => f.name.startsWith('6.2 24 전차'))!;
  it('첫 턴 뒤의 소련 증원 페이즈에 A52.01로 들여오면 승리 점수 −2', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-6-2')));
    expect(cbMarkers(s).tk24?.tpl.length).toBe(3);
    expect(tk24Problem(s, map, TK24_ENTRY, 'buy')).toBeTruthy(); // 첫 턴에는 안 된다
    for (let n = 0; n < 200 && !(s.pos.turn > s.scenario!.startTurn && phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'reinforcement'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    expect(currentStep(s.pos).id).toBe('reinforcement');
    for (const u of s.units) if (u.side === 'axis' && u.hex === TK24_ENTRY) u.hex = null;
    expect(tk24Problem(s, map, TK24_ENTRY, 'buy')).toBeNull();
    expect(tk24Problem(s, map, 'EatG A51.01', 'buy')).toMatch(/A52\.01에만/);
    expect(feat().hexActions!(s, map, TK24_ENTRY).map((a) => a.id)).toContain('tk24-buy');
    const base = placeVpCount(s, ctx).vp.allied;
    feat().actions!['tk24-buy']!(s, ctx, TK24_ENTRY);
    const corps = s.units.filter((u) => u.id.startsWith('tk24-'));
    expect(corps.map((u) => u.name).sort()).toEqual([...TK24_UNITS].sort());
    expect(corps.every((u) => u.hex === TK24_ENTRY && u.fuel === 'none' && !u.dead)).toBe(true);
    const c = placeVpCount(s, ctx);
    expect(c.lines.some((l) => /소련 −2 VP: 24 전차 군단/.test(l))).toBe(true);
    expect(c.vp.allied).toBeLessThanOrEqual(base - 2 + 2); // 군단이 차지한 곳의 점수는 따로 — 여기서는 −2가 들어갔는지만
    expect(tk24Problem(s, map, TK24_ENTRY, 'buy')).toMatch(/이미 들어옴/);
    expect(feat().hexActions!(s, map, TK24_ENTRY)).toEqual([]);
  });
  it('조건이 되면 A40 동쪽의 아군 헥스에 연료가 채워진 채로, 1 SP 실은 트럭과 함께 — 승리 점수 비용 없음', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-6-2')));
    const sv = s.units.find((u) => u.side === 'allied' && onMap(u) && Number(/^EatG A(\d+)\./.exec(u.hex!)?.[1] ?? 0) > 40)!;
    expect(sv).toBeTruthy();
    expect(tk24Problem(s, map, 'EatG A30.10', 'free')).toMatch(/A40\.xx 동쪽/);
    expect(tk24Problem(s, map, sv.hex!, 'free')).toBeNull();
    expect(tk24EastTrigger(s)).toBe(false);
    const ge = s.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat')!;
    ge.hex = 'EatG A50.10';
    expect(tk24EastTrigger(s)).toBe(true);
    feat().actions!['tk24-free']!(s, ctx, sv.hex!);
    const made = s.units.filter((u) => u.id.startsWith('tk24-'));
    expect(made.length).toBe(4);
    expect(made.filter((u) => u.kind !== 'transport').every((u) => u.fuel === 'cleanup' && u.hex === sv.hex)).toBe(true);
    const truck = made.find((u) => u.kind === 'transport')!;
    expect(s.dumps.find((d) => d.onUnitId === truck.id)?.tokens).toBe(4);
    expect(cbMarkers(s).tk24!.used).toBe('free');
    expect(placeVpCount(s, ctx).lines.some((l) => /24 전차 군단/.test(l))).toBe(false);
  });
});

describe('6.2 Kharkov 1942 — 한 번이라도 점령한 하리코프 헥스', () => {
  it('소련 유닛이 하리코프 헥스에 들어가면 헥스마다 +1, 떠나도 남는다', () => {
    const s = build('cbgb2-cb-6-2');
    const feat = CB_FEATURES.find((f) => f.name.startsWith('시나리오 승리 점수'))!;
    feat.onStepEnter!(s);
    expect(cbMarkers(s).takenVp ?? []).toEqual([]);
    const base = placeVpCount(s, ctx).vp.allied;
    const sv = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat')!;
    const home = sv.hex;
    for (const u of s.units) if (u.hex === KHARKOV[0]) u.hex = null;
    sv.hex = KHARKOV[0]!;
    feat.onStepEnter!(s);
    expect(cbMarkers(s).takenVp).toEqual([KHARKOV[0]]);
    sv.hex = home; // 떠나도 점수는 남는다
    feat.onStepEnter!(s);
    const c = placeVpCount(s, ctx);
    expect(c.vp.allied - base).toBe(1);
    expect(c.lines.some((l) => /점령한 하리코프·폴타바·드네프로페트롭스크 헥스 1\//.test(l))).toBe(true);
    // 폴타바·드네프로페트롭스크의 헥스도 같은 목록에 있다 (전에는 직접 세라고만 안내)
    expect((s.scenario as any).placeVp.taken!.hexes).toEqual(expect.arrayContaining(['EatG A11.19', 'EatG A10.18', 'EatG A13.02', 'EatG A13.03', 'EatG A12.02', 'EatG A14.02', 'EatG A14.01']));
    // 드네프로페트롭스크의 다섯 헥스는 도시이고 늪이 아니다 (지도 그림으로 확인: 붉은 대도시 둘, 회색 소도시 셋)
    expect(['EatG A13.02', 'EatG A13.03'].map((h) => map.hex(h)!.features.settlement)).toEqual(['majorCity', 'majorCity']);
    for (const h of ['EatG A12.02', 'EatG A14.02', 'EatG A14.01']) { expect(map.hex(h)!.features.settlement, h).toBe('minorCity'); expect(map.hex(h)!.terrains.includes('swamp'), h).toBe(false); }
    expect((s.scenario as any).placeVp.manual.some((m: string) => /폴타바/.test(m))).toBe(false);
    expect(s.log.some((l) => /드네프로페트롭스크 헥스 .* 점령 — \+1 VP/.test(l))).toBe(true);
    // 공격하다 잃은 추축 RE: 선언 때 적어 두고, 잃은 만큼 더해 3 RE마다 독일 −1
    {
      const t = build('cbgb2-cb-6-2');
      const base = placeVpCount(t, ctx).vp.axis;
      const atk = t.units.filter((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat' && u.steps > 1 && u.stepsLost === 0 && u.re >= 3).slice(0, 2);
      expect(atk.length).toBe(2);
      CBGB2_RULES.onCombatDeclared!(t, { hex: 'EatG A30.18', overrun: false, attackers: atk, defenders: [] });
      expect(placeVpCount(t, ctx).vp.axis).toBe(base); // 아직 잃은 것이 없다
      atk[0]!.stepsLost = 2; // 2 RE
      atk[1]!.stepsLost = 1; // 1 RE → 합 3
      const c2 = placeVpCount(t, ctx);
      expect(c2.vp.axis).toBe(base - 1);
      expect(c2.lines.some((l) => /공격하다 잃은 3 RE/.test(l))).toBe(true);
      feat.onStepEnter!(t); // 단계가 바뀌면 합계로 굳는다
      expect(cbMarkers(t).attackLoss).toMatchObject({ re: 3, open: [] });
      atk[0]!.stepsLost = 3; // 그 뒤의 손실(공격이 아님)은 세지 않는다
      expect(placeVpCount(t, ctx).vp.axis).toBe(base - 1);
      // 소련의 공격은 세지 않는다
      const sv2 = t.units.filter((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat').slice(0, 1);
      CBGB2_RULES.onCombatDeclared!(t, { hex: 'EatG A30.18', overrun: false, attackers: sv2, defenders: [] });
      expect(cbMarkers(t).attackLoss!.open).toEqual([]);
      expect(t.scenario && (t.scenario as any).placeVp.manual.some((m: string) => /공격하다 잃은/.test(m))).toBe(false);
    }
    // 둘러싸기: 차지하지 못한 목표의 이웃 육지 헥스가 모두 보급선 있는 소련 유닛이거나 그 ZOC면 1 VP
    {
      const t = build('cbgb2-cb-6-2');
      const target = 'EatG A28.24'; // 데르가치
      for (const u of t.units) if (u.hex === target) u.hex = null;
      const before = placeVpCount(t, ctx);
      const objectives = new Set<string>((t.scenario as any).placeVp.sides.allied.flatMap((p: { hexes: string[] }) => p.hexes));
      const supplied = t.units.filter((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat' && !objectives.has(u.hex!) && inTraceSupply(t, ctx, u)); // 목표에 서 있는 유닛은 빼고 (옮기면 그 점수가 줄어든다)
      const nb = map.neighbors(target).filter((h) => map.isLand(h));
      expect(supplied.length).toBeGreaterThan(nb.length);
      const src = supplied[0]!.hex!; // 보급선이 닿는 곳의 유닛을 이웃 헥스로 옮기면 보급선이 달라질 수 있어, 결과는 양쪽 다 허용하되 늘어나기만 한다
      for (const u of t.units) if (u.side === 'axis' && nb.includes(u.hex as never)) u.hex = null;
      nb.forEach((h, i) => { supplied[i]!.hex = h; });
      const after = placeVpCount(t, ctx);
      expect(after.vp.allied).toBeGreaterThanOrEqual(before.vp.allied);
      const stillSupplied = nb.every((h) => t.units.some((u) => u.side === 'allied' && u.hex === h && inTraceSupply(t, ctx, u)));
      if (stillSupplied) expect(after.lines.join(' ')).toMatch(/데르가치 1/);
      expect(src).toBeTruthy();
      expect((t.scenario as any).placeVp.manual.some((m: string) => /둘러싸면/.test(m))).toBe(false);
    }
    // 자동 승리: 소련이 하리코프의 모든 헥스를 차지하거나, 나가는 철도를 보급선 있는 유닛으로 모두 막으면
    {
      const t = build('cbgb2-cb-6-2');
      expect(autoWinReason(t, ctx)).toBeNull(); // 시작 때는 독일이 하리코프를 쥐고 철도가 열려 있다
      expect(CBGB2_RULES.victory!.evaluate(t, ctx).verdict).toMatch(/부분 합계/);
      for (const h of KHARKOV) t.control[h] = 'allied';
      for (const u of t.units) if (u.side === 'axis' && KHARKOV.includes(u.hex as never)) u.hex = null;
      expect(autoWinReason(t, ctx)).toMatch(/모든 헥스를 차지/);
      const v = CBGB2_RULES.victory!.evaluate(t, ctx);
      expect(v.verdict).toBe('소련 자동 승리');
      expect(v.winner).toBe('allied');
      expect((t.scenario as any).placeVp.manual.some((m: string) => /자동 승리/.test(m))).toBe(false);
    }
    // 다른 시나리오에서는 아무 일도 없다
    const o = build('cbgb2-gbii-5-1');
    feat.onStepEnter!(o);
    expect(cbMarkers(o).takenVp).toBeUndefined();
  });
});

describe('6.2 Kharkov 1942의 승리 점수 (차지한 곳 부분 합계)', () => {
  it('보급선 있는 유닛이 차지하면 전액, 보급선 없이 차지하면 낮은 점수, 못 세는 항목은 글로', () => {
    const s = build('cbgb2-cb-6-2');
    const r0 = CBGB2_RULES.victory!.evaluate(s, ctx);
    expect(r0.verdict).toMatch(/부분 합계/);
    expect(r0.winner).toBeUndefined();
    expect(r0.lines.join(' / ')).toMatch(/공격하다 잃은 0 RE/);
    expect(usesStrategic(s)).toBe(false);
    // 독일 유닛을 이쥼에: 보급선이 있으면 5, 없으면 2
    const before = placeVpCount(s, ctx).vp.axis;
    for (const u of s.units) if (u.hex === 'EatG A38.10') u.hex = null;
    const ge = s.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat')!;
    ge.hex = 'EatG A38.10';
    const gain = placeVpCount(s, ctx).vp.axis - before;
    expect(gain).toBe(inTraceSupply(s, ctx, ge) ? 5 : 2);
    // 소련 유닛을 로조바야에: 2 또는 1
    const vpHexes = new Set(['EatG A34.30', 'EatG A28.24', 'EatG A33.20', 'EatG A30.18', 'EatG A27.20', 'EatG A34.14', 'EatG A20.14', 'EatG A28.07', 'EatG A35.07', ...KHARKOV]);
    const b2 = placeVpCount(s, ctx).vp.allied;
    for (const u of s.units) if (u.hex === 'EatG A28.07') u.hex = null;
    const b3 = placeVpCount(s, ctx).vp.allied;
    const sv = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat' && !vpHexes.has(u.hex!))!;
    sv.hex = 'EatG A28.07';
    expect(placeVpCount(s, ctx).vp.allied - b3).toBe(inTraceSupply(s, ctx, sv) ? 2 : 1);
    expect(b2).toBeGreaterThanOrEqual(b3);
  });
});

describe('소련 공수 제한 (3.4f)', () => {
  it('보급 중인 소련 HQ에서 10헥스 안에만 — 멀거나 HQ에 보급선이 없으면 거부, 독일은 무관', () => {
    const s = build('cbgb2-gbii-7-1');
    const hqs = s.units.filter((u) => u.side === 'allied' && u.kind === 'hq' && onMap(u));
    // 보급 중인 HQ 하나를 확실히 만든다: 소련 보급원 헥스에 놓는다
    const hq = hqs[0]!;
    hq.hex = CBGB2_RULES.supplySources(s, map, 'allied')[0]!;
    expect(inTraceSupply(s, ctx, hq)).toBe(true);
    const near = hexes.find((h) => hexDistance(h.id, hq.hex!) === 10 && hqs.every((u) => u === hq || hexDistance(h.id, u.hex!) > 10))!.id;
    expect(sovietDropBlocked(s, ctx, 'allied', near)).toBeNull();
    expect(CBGB2_RULES.airDrop!.targetBlocked!(s, 'allied', near)).toBeNull();
    const far = hexes.find((h) => h.id.startsWith('GB ') && hqs.every((u) => hexDistance(h.id, u.hex!) > 10))!.id;
    expect(sovietDropBlocked(s, ctx, 'allied', far)).toMatch(/소련 HQ가 없음 \(3\.4f\)/);
    expect(sovietDropBlocked(s, ctx, 'axis', far)).toBeNull();
    // 근처의 HQ가 모두 보급선 밖이면 거부: 그 HQ만 남기고 멀리 떨어진 독일 후방으로 옮긴다
    const ge = s.units.filter((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat');
    const deep = hexes.find((h) => h.id.startsWith('GB A1.') && hqs.every((u) => hexDistance(h.id, u.hex!) > 12) && !ge.some((u) => u.hex === h.id));
    if (deep) {
      hq.hex = deep.id;
      if (!inTraceSupply(s, ctx, hq)) expect(sovietDropBlocked(s, ctx, 'allied', deep.id)).toMatch(/보급선이 없음 \(3\.4f\)/);
    }
  });
});

describe('모스크바 군관구 항공기 (3.4c·d)', () => {
  const q = (s: GameState, aircraft: GameState['aircraft'], type: string, target: string | null) =>
    CBGB2_RULES.missionBlocked!(s, { side: 'allied', phase: 'movement', type, dist: aircraft.map(() => 1), aircraft, target });
  it('MMD 항공기는 모스크바에서 5헥스 안에서만 임무·기지 이동', () => {
    const s = build('cbgb2-gbii-7-1');
    const mmd = s.aircraft.filter((a) => isMmd(a.name));
    expect(mmd.length).toBeGreaterThan(0);
    expect(s.aircraft.some((a) => a.side === 'axis' && isMmd(a.name))).toBe(false);
    const a = mmd[0]!;
    const near = hexes.find((h) => h.id.startsWith("GB ") && hexDistance(h.id, KREMLIN) === 5)!.id;
    const far = hexes.find((h) => h.id.startsWith("GB ") && MOSCOW.every((m) => hexDistance(h.id, m) === 6 || hexDistance(h.id, m) > 6) && hexDistance(h.id, KREMLIN) < 12)!.id;
    expect(inMmdArea(near)).toBe(true);
    expect(inMmdArea(far)).toBe(false);
    expect(q(s, [a], 'sweep', near)).toBeNull();
    expect(q(s, [a], 'sweep', far)).toMatch(/3\.4c/);
    expect(q(s, [a], 'transfer', far)).toMatch(/기지에만.*3\.4c/);
    expect(q(s, [a], 'sweep', null)).toBeNull(); // 목표를 고르기 전
    // 선택 규칙 6.3c Release of the MMD를 켠 판: 제한 없음
    s.optionals = ['6.3c'];
    expect(q(s, [a], 'sweep', far)).toBeNull();
    expect(q(s, [a], 'transfer', far)).toBeNull();
    expect(CBGB2_RULES.optionalRules!.filter((r) => r.group === 'title').map((r) => r.id)).toEqual(['6.2a', '6.2d', '1.12b', '6.2c', '6.2e', '6.2f', '6.3a', '6.3b', '6.3c', '6.3d']);
    // 선택 규칙 6.2f: 제한 비행 때는 힙 샷 불가 (켠 판만, 비행 정상이면 가능, 다른 임무는 상관없음)
    const hs = (opts: string[], weather: string, type = 'hipshoot') => CBGB2_RULES.missionBlocked!({ ...s, optionals: opts, weather }, { side: 'axis', phase: 'movement', type, dist: [1], aircraft: [s.aircraft.find((x) => x.side === 'axis')!], target: near });
    expect(hs(['6.2f'], '북부 건조 · 남부 건조 · 비행 제한')).toMatch(/6\.2f/);
    expect(hs(['6.2f'], '북부 건조 · 남부 건조 · 비행 정상')).toBeNull();
    expect(hs([], '북부 건조 · 남부 건조 · 비행 제한')).toBeNull();
    expect(hs(['6.2f'], '북부 건조 · 남부 건조 · 비행 제한', 'barrage')).toBeNull();
  });
  it('시작 배치·증원 도착: MMD 항공기는 모스크바 구역 안 기지에만 놓인다 (자동 배치 포함)', () => {
    let s = build('cbgb2-gbii-7-1');
    s = beginGame(ctx, s);
    s = autoSetupAll(ctx, s);
    const mmd = s.aircraft.filter((a) => isMmd(a.name) && !a.dead);
    expect(mmd.length).toBeGreaterThan(10);
    for (const a of mmd) expect(inMmdArea(a.base), `${a.name} ${a.base}`).toBe(true);
    // 직접 놓을 때도 구역 밖 기지는 거부
    const t = build('cbgb2-gbii-7-1');
    const g = t.setupGroups!['air-mmd']!;
    const ok = CBGB2_RULES.setupBases!(t, ctx, g.where, t.airbases.filter((b) => b.side === 'allied').map((b) => b.hex), [])!;
    expect(ok.length).toBeGreaterThan(0);
    expect(ok.every((h) => inMmdArea(h))).toBe(true);
    expect(CBGB2_RULES.setupBases!(t, ctx, 'any', ['GB A38.05'], [])).toEqual(['GB A38.05']); // MMD가 아닌 묶음: 지도 위 기지 그대로 (오프맵 기지는 뒤에)
  });
  it('구역 안 기지의 다른 소련 항공기도 같은 제한 (3.4d) — 구역 밖으로 기지 이동은 가능, 구역 밖 기지의 항공기와 독일은 무관', () => {
    const s = build('cbgb2-gbii-7-1');
    const other = s.aircraft.find((a) => a.side === 'allied' && !isMmd(a.name))!;
    const far = hexes.find((h) => h.id.startsWith("GB ") && !inMmdArea(h.id) && hexDistance(h.id, KREMLIN) < 12)!.id;
    other.base = KREMLIN;
    expect(q(s, [other], 'barrage', far)).toMatch(/3\.4d/);
    expect(q(s, [other], 'transfer', far)).toBeNull();
    other.base = far;
    expect(q(s, [other], 'barrage', far)).toBeNull();
    const ge = s.aircraft.find((a) => a.side === 'axis')!;
    expect(CBGB2_RULES.missionBlocked!(s, { side: 'axis', phase: 'movement', type: 'barrage', dist: [1], aircraft: [ge], target: far })).toBeNull();
  });
});

describe('소련 공군의 제한 (3.4b)', () => {
  const at = (y: number, m: number, d: number) => ({ pos: { turn: cbTurn(y, m, d) } }) as any;
  const blocked = (s: any, side: 'axis' | 'allied', phase: 'movement' | 'reaction' | 'exploitation', type: string, dist: number[]) => CBGB2_RULES.missionBlocked!(s, { side, phase, type, dist });
  it('반응 페이즈는 늘 불가, 돌파 페이즈는 1942년 5월 1일부터', () => {
    expect(blocked(at(1941, 10, 1), 'allied', 'movement', 'barrage', [5])).toBeNull();
    expect(blocked(at(1941, 10, 1), 'allied', 'reaction', 'barrage', [5])).toMatch(/반응 페이즈/);
    expect(blocked(at(1943, 2, 1), 'allied', 'reaction', 'transfer', [5])).toMatch(/반응 페이즈/);
    expect(blocked(at(1942, 4, 29), 'allied', 'exploitation', 'barrage', [5])).toMatch(/5월 1일 전/);
    expect(blocked(at(1942, 5, 1), 'allied', 'exploitation', 'barrage', [5])).toBeNull();
  });
  it('소탕·포격·철도 차단은 기지에서 20헥스 안, 다른 임무는 제한 없음', () => {
    const s = at(1942, 8, 1);
    expect(blocked(s, 'allied', 'movement', 'barrage', [20, 12])).toBeNull();
    expect(blocked(s, 'allied', 'movement', 'barrage', [20, 21])).toMatch(/20헥스 안.*21헥스/);
    expect(blocked(s, 'allied', 'movement', 'sweep', [25])).toMatch(/20헥스/);
    expect(blocked(s, 'allied', 'movement', 'trainbusting', [25])).toMatch(/20헥스/);
    expect(blocked(s, 'allied', 'movement', 'transfer', [60])).toBeNull();
    expect(blocked(s, 'allied', 'movement', 'transport', [40])).toBeNull();
    expect(RED_AIR_RANGE).toBe(20);
  });
  it('선택 규칙 6.3b A: 1942년 5월 전에는 10헥스, 그 뒤 20헥스 — 장거리 폭격기·수송기는 제한 없음', () => {
    const on = (y: number, m: number) => ({ ...at(y, m, 1), optionals: ['6.3b'] });
    const q = (s: any, dist: number[], names?: string[]) => CBGB2_RULES.missionBlocked!(s, { side: 'allied', phase: 'movement', type: 'barrage', dist, ...(names ? { aircraft: names.map((name) => ({ name })) as any } : {}) });
    expect(q(on(1941, 10), [10])).toBeNull();
    expect(q(on(1941, 10), [11])).toMatch(/10헥스 안.*6\.3b.*11헥스/);
    expect(q(at(1941, 10, 1), [11])).toBeNull(); // 끈 판은 20헥스 그대로
    expect(q(on(1942, 5), [20])).toBeNull();
    expect(q(on(1942, 5), [21])).toMatch(/20헥스 안.*3\.4b/);
    // 장거리 기체는 빼고 본다 (켠 판에서만)
    expect(q(on(1941, 10), [30, 8], ['Sv IL.4', 'Sv I.16'])).toBeNull();
    expect(q(on(1941, 10), [30, 12], ['Sv IL.4', 'Sv I.16'])).toMatch(/12헥스/);
    expect(q(on(1942, 8), [45], ['Sv Pe.8'])).toBeNull();
    expect(q(at(1942, 8, 1), [45], ['Sv Pe.8'])).toMatch(/20헥스/);
    expect(q(on(1941, 10), [30], ['Sv IL.2'])).toMatch(/10헥스/);
  });
  it('선택 규칙 6.3b B: 1942년 5월 전에는 소련 전투기가 기지 이동 뒤 활성으로 남지 못한다 (켠 판만, 추축은 상관없음)', () => {
    const stays = (s: any, side: 'axis' | 'allied') => CBGB2_RULES.transferStaysActive!(s, { side, name: side === 'allied' ? 'Sv I.16' : 'Ge Bf.109f' } as any, 'GB C1.01');
    const on = (y: number, m: number) => ({ ...at(y, m, 1), optionals: ['6.3b'] });
    expect(stays(on(1941, 10), 'allied')).toBe(false);
    expect(stays(on(1942, 4), 'allied')).toBe(false);
    expect(stays(on(1942, 5), 'allied')).toBe(true);
    expect(stays(at(1941, 10, 1), 'allied')).toBe(true);
    expect(stays(on(1941, 10), 'axis')).toBe(true);
  });
  it('추축 항공기에는 적용하지 않는다', () => {
    expect(blocked(at(1941, 10, 1), 'axis', 'reaction', 'barrage', [45])).toBeNull();
    expect(blocked(at(1941, 10, 1), 'axis', 'exploitation', 'sweep', [45])).toBeNull();
  });
});

describe('소련 전차 군단 밀집 (3.5c)', () => {
  it('전차 군단 편제만 해당', () => {
    expect(isTankCorps('3.Tk')).toBe(true);
    expect(isTankCorps('1.GdTk')).toBe(true);
    expect(isTankCorps('15.Tk(II)')).toBe(true);
    expect(isTankCorps('1.Mech')).toBe(false);
    expect(isTankCorps('1.Pz')).toBe(false);
    expect(isTankCorps(undefined)).toBe(false);
  });
  it('소련 이동 페이즈 끝에 흩어져 있으면 군단 전체 DG, 정리 페이즈에도 안 풀리고, 다시 모이면 풀린다', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-training-chir-river-battles'))); // 1 전차 군단이 한 헥스에 모여 있다
    const corps = new Map<string, any[]>();
    for (const u of s.units) if (u.side === 'allied' && onMap(u) && u.kind !== 'transport' && isTankCorps(u.formation)) (corps.get(u.formation!) ?? corps.set(u.formation!, []).get(u.formation!)!).push(u);
    const [name, units] = [...corps].find(([, us]) => us.length >= 2 && compact(us))!;
    expect(name).toBeTruthy();
    // 시작 상태에서 검사하면 이 군단은 멀쩡하다
    expect(checkTankCorps(s).broken).not.toContain(name);
    // 군단의 한 유닛은 흩어지기 전부터 DG였다 (전투 결과 등) — 다시 모여도 이 DG는 풀리지 않아야 한다
    units[1].mode = 'dg';
    // 한 유닛을 멀리 떼어 놓고 소련 이동 페이즈를 끝낸다
    const far = hexes.find((h) => h.zone === map.hex(units[0].hex)!.zone && hexDistance(h.id, units[0].hex) === 6 && !s.units.some((u) => u.hex === h.id))!.id;
    let n = 0;
    while (!(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'mv.barrage') && n < 80) { s = advanceStep(ctx, autoLoss(ctx, s)); n++; }
    const ids = units.map((u) => u.id);
    const home = s.units.find((u) => u.id === ids[0])!.hex!;
    s.units.find((u) => u.id === ids[0])!.hex = far;
    s = advanceStep(ctx, autoLoss(ctx, s)); // → 소련 보급 페이즈: 검사
    expect(cbMarkers(s).tankDg).toContain(name);
    expect(s.units.filter((u) => ids.includes(u.id) && onMap(u)).every((u) => u.mode === 'dg')).toBe(true);
    expect(s.log.some((l) => /3\.5c 전차 군단 밀집/.test(l))).toBe(true);
    // 소련 정리 페이즈를 지나 추축 턴으로 넘어가도 DG가 유지된다
    while (phasingSide(s.pos) === 'allied') s = advanceStep(ctx, autoLoss(ctx, s));
    s = advanceStep(ctx, autoLoss(ctx, s));
    const live = () => s.units.filter((u) => ids.includes(u.id) && onMap(u)); // 떼어 놓은 유닛은 보급이 끊겨 없어질 수 있다
    expect(live().length).toBeGreaterThanOrEqual(2);
    expect(live().every((u) => u.mode === 'dg')).toBe(true);
    // 다시 모으고 다음 소련 이동 페이즈를 끝내면 풀린다
    n = 0;
    while (!(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'mv.barrage') && n < 80) { s = advanceStep(ctx, autoLoss(ctx, s)); n++; }
    const moved = s.units.find((u) => u.id === ids[0])!;
    if (onMap(moved)) moved.hex = home;
    s = advanceStep(ctx, autoLoss(ctx, s));
    expect(cbMarkers(s).tankDg).not.toContain(name);
    expect(cbMarkers(s).tankDgUnits).toEqual([]);
  }, 120000);
});

describe('플레이 구역은 게임 상태로 판정한다', () => {
  it('서로 다른 시나리오의 두 판을 번갈아 다뤄도 구역이 섞이지 않는다', () => {
    const k = build('cbgb2-cb-6-1');      // Case Blue 지도 K만
    const g = build('cbgb2-gbii-7-1');    // GBII 지도 전체 (나중에 만든 판이 '지금 구역')
    const inK = hexes.find((h) => h.zone === 'CB K')!.id, inGB = hexes.find((h) => h.zone === 'GB B')!.id;
    expect(CBGB2_RULES.forbiddenHex!('axis', inK, k)).toBe(false);
    expect(CBGB2_RULES.forbiddenHex!('axis', inGB, k)).toBe(true);
    expect(CBGB2_RULES.forbiddenHex!('axis', inGB, g)).toBe(false);
    expect(CBGB2_RULES.forbiddenHex!('axis', inK, g)).toBe(true);
    expect(CBGB2_RULES.playArea!(k, map)!.has(inK)).toBe(true);
    expect(CBGB2_RULES.playArea!(g, map)!.has(inK)).toBe(false);
    // 모스크바가 판에 있는가도 그 판 기준
    expect(moscowFallen(k)).toBe(false);
    expect(CBGB2_RULES.supplySources(k, map, 'axis').every((h) => h.startsWith('CB K') || h === 'CB H15.01')).toBe(true); // H15.01 = 이음매의 K15.35
    expect(CBGB2_RULES.supplySources(g, map, 'axis').every((h) => h.startsWith('GB '))).toBe(true);
  });
});

describe('자유 배치 (시나리오 시작)', () => {
  it("GBII 5.3: 추축의 AG·Flak 대대와 포병 그룹 7개는 게임 전 배치에서 '지도 B의 다른 독일 유닛이 있는 헥스'에 놓는다 — 다 놓기 전에는 배치를 못 마친다", async () => {
    const { finishSetupSide, setupSide } = await import('../src/engine/state');
    let s = beginGame(ctx, build('cbgb2-gbii-5-3'));
    expect(freeSetupLeft(s, 'axis').map((u) => u.name).sort()).toEqual(['Ge 177 AG Bn', 'Ge 276 Flak Bn', ...Array(7).fill('Ge Arty Grp')].sort());
    // 추축 차례까지 (소련 먼저 배치)
    for (let n = 0; n < 4 && setupSide(s) !== 'axis'; n++) { s = structuredClone(s); for (const a of s.aircraft) if (a.setup && s.setupGroups?.[a.setup]?.side === setupSide(s)) a.setup = undefined; for (const f of freeSetupLeft(s, setupSide(s)!)) s = applyCommand(ctx, s, cmd('boxToMap', [f.id], [], CBGB2_RULES.boxes!.exitTargets(s, ctx, [f.id], [])![0]!)); s = finishSetupSide(s, ctx); }
    expect(setupSide(s)).toBe('axis');
    for (const a of s.aircraft) if (a.setup) a.setup = undefined; // 항공기는 여기서 보지 않는다
    expect(() => finishSetupSide(s, ctx)).toThrow(/자유 배치 유닛 9개/);
    const u = freeSetupLeft(s, 'axis')[0]!;
    const ge = s.units.find((x) => x.side === 'axis' && onMap(x) && x.hex!.startsWith('GB B') && x.kind === 'combat')!;
    const empty = [...map.hexes.keys()].find((h) => h.startsWith('GB B') && map.isLand(h) && !s.units.some((x) => x.hex === h) && CBGB2_RULES.playArea!(s, map)!.has(h))!;
    const geE = s.units.find((x) => x.side === 'axis' && onMap(x) && x.hex!.startsWith('GB E'));
    expect(freeSetupProblem(s, map, u, ge.hex!)).toBeNull();
    expect(freeSetupProblem(s, map, u, empty)).toMatch(/지도 B의 다른 추축 유닛/);
    if (geE) expect(freeSetupProblem(s, map, u, geE.hex!)).toMatch(/지도 B/);
    // 게임 전 배치 창의 묶음 (titleTrays): 지금 차례인 추축 것만, 제목이 조건 글
    const trays = CBGB2_RULES.titleTrays!(s, null);
    expect(trays.length).toBe(1);
    expect(trays[0]).toMatchObject({ place: 'box:추축 자유 배치', side: 'axis' });
    expect(trays[0]!.unitIds.length).toBe(9);
    expect(trays[0]!.title).toMatch(/자유 배치 9개 — 지도 B의 다른 추축 유닛이 있는 헥스에/);
    expect(CBGB2_RULES.titleTrays!(s, 'allied')).toEqual([]);
    // 할 일 칸에 안내가 뜬다
    expect(CBGB2_RULES.titleTodos!(s, ctx).map((t) => t.text).join(' ')).toMatch(/자유 배치 9개 남음 — 배치 창의 카운터를 지도의 초록 헥스로 끌어다 놓거나/);
    // 박스에서 유닛을 고르면 놓을 수 있는 헥스가 강조되고, 그 헥스를 누르면 놓인다 (boxToMap 명령)
    const targets = CBGB2_RULES.boxes!.exitTargets(s, ctx, [u.id], [])!;
    expect(targets).toContain(ge.hex);
    expect(targets).not.toContain(empty);
    expect(targets.every((h) => h.startsWith('GB B'))).toBe(true);
    expect(() => applyCommand(ctx, s, cmd('boxToMap', [u.id], [], empty))).toThrow(/지도 B의 다른 추축 유닛/);
    s = applyCommand(ctx, s, cmd('boxToMap', [u.id], [], ge.hex!));
    expect(s.units.find((x) => x.id === u.id)!.hex).toBe(ge.hex);
    expect(freeSetupLeft(s, 'axis').length).toBe(8);
    // 여러 개를 함께 골라 한 번에 — 스택 한도를 넘으면 통째로 안 된다
    const two = freeSetupLeft(s, 'axis').slice(0, 2).map((x) => x.id);
    s = applyCommand(ctx, s, cmd('boxToMap', two, [], ge.hex!));
    expect(freeSetupLeft(s, 'axis').length).toBe(6);
    // 상대(소련)의 박스 유닛은 지금 못 놓는다
    const sv = freeSetupLeft(s, 'allied')[0];
    if (sv) expect(CBGB2_RULES.boxes!.exitTargets(s, ctx, [sv.id], [])).toEqual([]);
    // 자동 배치: 남은 것을 조건에 맞는 헥스에 — 스택 한도를 넘지 않는다
    s = autoSetupAll(ctx, s);
    expect(freeSetupLeft(s, 'axis')).toEqual([]);
    expect(s.setupPhase).toBeFalsy();
    const placed = s.units.filter((x) => /Arty Grp|177 AG|276 Flak/.test(x.name) && x.side === 'axis' && onMap(x));
    expect(placed.every((x) => x.hex!.startsWith('GB B'))).toBe(true);
    for (const h of new Set(placed.map((x) => x.hex!))) expect(s.units.filter((x) => x.hex === h && x.side === 'axis' && !x.dead && x.kind !== 'transport').reduce((a, x) => a + (x.re ?? 1), 0)).toBeLessThanOrEqual(10.01);
  });
  it("GBII 5.1: 소련 Katy Bde는 '다른 소련 유닛이 있는 헥스'에 — 어느 지도든", () => {
    let s = beginGame(ctx, build('cbgb2-gbii-5-1'));
    const k = freeSetupLeft(s, 'allied');
    expect(k.map((u) => u.name)).toEqual(['Sv Katyusha Bde']);
    expect(CBGB2_RULES.setupBlock!(s, 'allied')).toMatch(/다른 소련 유닛이 있는 헥스/);
    const targets = CBGB2_RULES.boxes!.exitTargets(s, ctx, [k[0]!.id], [])!;
    expect(targets.length).toBeGreaterThan(5);
    expect(targets.every((h) => s.units.some((u) => u.side === 'allied' && u.hex === h && !u.dead))).toBe(true);
    s = autoSetupAll(ctx, s);
    expect(freeSetupLeft(s, 'allied')).toEqual([]);
  });
  it("앱이 가릴 수 없는 조건(6.7의 'Flexible Forces')도 반드시 놓는다 — 조건은 글로 보여 주고, 적 유닛이 없는 구역 안 헥스면 받는다", () => {
    let s = beginGame(ctx, build('cbgb2-gbii-6-7'));
    const side = s.setupPhase!.order[s.setupPhase!.idx]!;
    const left = freeSetupLeft(s, side);
    expect(left.length).toBeGreaterThan(0);
    expect(CBGB2_RULES.setupBlock!(s, side)).toMatch(/자유 배치 유닛 \d+개를 먼저 놓으세요.*Flexible Forces/);
    const todo = CBGB2_RULES.titleTodos!(s, ctx);
    expect(todo.map((t) => t.text).join(' ')).toMatch(/자유 배치 \d+개 남음/);
    expect(todo.map((t) => t.note).join(' ')).toMatch(/Flexible Forces.*다 놓아야 배치를 마칠 수 있음/);
    // 아군 유닛이 없는 빈 헥스도 받는다 (조건은 플레이어가 지킨다) — 적 유닛이 있는 헥스는 안 된다
    const empty = [...map.hexes.keys()].find((h) => map.isLand(h) && CBGB2_RULES.playArea!(s, map)?.has(h) !== false && !s.units.some((x) => x.hex === h))!;
    const enemy = s.units.find((x) => x.side !== side && onMap(x))!;
    expect(freeSetupProblem(s, map, left[0]!, empty)).toBeNull();
    expect(freeSetupProblem(s, map, left[0]!, enemy.hex!)).toMatch(/적 유닛/);
    // 할 일 칸의 '자동으로 놓기' 버튼 (타이틀 명령): 지금 차례인 진영의 것을 아군 유닛이 있는 헥스에
    // 배치 창의 묶음 옆 '자동으로 놓기' (titleTrays의 auto): 그 묶음만 놓는다
    expect(todo[0]!.buttons).toEqual([]);
    const btn = CBGB2_RULES.titleTrays!(s, side)[0]!.auto!;
    expect(btn.label).toMatch(/이 \d+개 자동으로 놓기/);
    s = applyCommand(ctx, s, cmd('titleCmd', btn.cmd, ...(btn.args as Array<string | number>)));
    expect(freeSetupLeft(s, side)).toEqual([]);
    expect(s.units.filter((x) => x.side === side && left.some((l) => l.id === x.id)).every((x) => onMap(x) && s.units.some((y) => y !== x && y.side === side && y.hex === x.hex))).toBe(true);
    expect(() => applyCommand(ctx, s, cmd('titleCmd', btn.cmd, side === 'axis' ? 'allied' : 'axis'))).toThrow(/배치 차례가 아님/);
    expect(() => applyCommand(ctx, s, cmd('titleCmd', btn.cmd, side, 0))).toThrow(/이미 다 놓았음/);
    // 자동 배치: 나머지도 다 끝낸다
    s = autoSetupAll(ctx, s);
    expect([...freeSetupLeft(s, 'axis'), ...freeSetupLeft(s, 'allied')]).toEqual([]);
    expect(s.setupPhase).toBeFalsy();
  });
});

describe('자유 배치 — 모듈의 Set Up 라벨', () => {
  it('라벨 → 조건: 앱이 가리는 것 / 플레이어가 지키는 것 / 시작 유닛이 아닌 것(Orphan 등)', () => {
    expect(freeRuleFromLabel('w/ any Russian unit', 'allied')).toMatchObject({ kind: 'must', friendly: true });
    expect(freeRuleFromLabel('W/ any friendly units', 'axis')).toMatchObject({ kind: 'must', friendly: true });
    expect(freeRuleFromLabel('Stacked w/ any unit on Map B, N of B22.06', 'axis')).toMatchObject({ kind: 'must', friendly: true, board: 'GB B', northOf: 'GB B22.06' });
    expect(freeRuleFromLabel('Stacked w/ any unit on Map B', 'axis')).toMatchObject({ kind: 'must', board: 'GB B' });
    expect(freeRuleFromLabel('Stacked w/ any unit on Map B', 'axis').northOf).toBeUndefined();
    expect(freeRuleFromLabel('Any hex', 'allied')).toMatchObject({ kind: 'must' });
    expect(freeRuleFromLabel('Orphan units: GB II', 'allied').kind).toBe('skip');
    expect(freeRuleFromLabel('At any Moscow Military District air base', 'allied').kind).toBe('skip'); // 지상 유닛이 항공기 묶음에 섞여 있던 것
    expect(freeRuleFromLabel('Optional play continuation', 'allied').kind).toBe('skip');
    expect(freeRuleFromLabel('See Rule 2.4 for Scenario 7.14', 'axis').kind).toBe('skip');
    expect(freeRuleFromLabel('Flexible Forces', 'axis')).toMatchObject({ kind: 'must', unchecked: true });
    expect(freeRuleFromLabel('N of Donets, at least 5 leg MP from enemy units', 'allied')).toMatchObject({ kind: 'must', unchecked: true });
  });
  it("GBII 5.3: 'N of B22.06' — B22.06과 그 남쪽의 독일 유닛 헥스는 후보가 아니다", () => {
    let s = beginGame(ctx, build('cbgb2-gbii-5-3'));
    const u = freeSetupLeft(s, 'axis')[0]!;
    s = structuredClone(s);
    s.setupPhase = { order: ['axis'], idx: 0 };
    const targets = CBGB2_RULES.boxes!.exitTargets(s, ctx, [u.id], [])!;
    const refY = map.hex('GB B22.06')!.px.y;
    expect(targets.length).toBeGreaterThan(5);
    expect(targets.every((h) => map.hex(h)!.px.y < refY)).toBe(true);
    const south = s.units.find((x) => x.side === 'axis' && onMap(x) && x.hex!.startsWith('GB B') && map.hex(x.hex!)!.px.y >= refY && x.kind !== 'transport');
    if (south) expect(freeSetupProblem(s, map, u, south.hex!)).toMatch(/B22\.06보다 북쪽/);
  });
  it("GBII 7.2: 'Orphan units'는 시작 유닛이 아니다 — 판에 올리지 않는다 (자유 배치 박스에는 놓아야 하는 유닛만)", () => {
    const file = JSON.parse(readFileSync(D + 'scenarios/cbgb2-gbii-7-2.json', 'utf8'));
    const orphan = (file.units as any[]).filter((u) => u.loc?.setup && /orphan|air base/i.test(u.loc.label ?? ''));
    expect(orphan.length).toBe(15);
    const s = beginGame(ctx, build('cbgb2-gbii-7-2'));
    const have = new Set(s.units.map((u) => u.id));
    expect(orphan.every((u) => !have.has(u.id))).toBe(true);
    expect(freeSetupLeft(s, 'allied')).toEqual([]);
    expect(CBGB2_RULES.setupBlock!(s, 'allied')).toBeNull();
    expect(CBGB2_RULES.titleTodos!(s, ctx)).toEqual([]);
  });
  it('어느 시나리오든 자유 배치 박스의 유닛은 모두 놓아야 하는 것 — 자동 배치로 다 놓인다', () => {
    for (const e of index) {
      let s = beginGame(ctx, build(e.id));
      const n = freeSetupLeft(s, 'axis').length + freeSetupLeft(s, 'allied').length;
      if (!n) continue;
      for (const side of ['axis', 'allied'] as const) if (freeSetupLeft(s, side).length) expect(CBGB2_RULES.setupBlock!(s, side), `${e.id} ${side}`).toMatch(/먼저 놓으세요/);
      s = autoSetupAll(ctx, s);
      expect(freeSetupLeft(s, 'axis').length + freeSetupLeft(s, 'allied').length, e.id).toBe(0);
    }
  }, 120000);
  it("Crimea 2: 'W/ any friendly units' — 두 진영 다 아군 유닛이 있는 헥스에", () => {
    const s = beginGame(ctx, build('cbgb2-crimea2'));
    for (const side of ['axis', 'allied'] as const) {
      const must = freeSetupMust(s, side);
      expect(must.length, side).toBeGreaterThan(0);
      expect(CBGB2_RULES.setupBlock!(s, side)).toMatch(/유닛이 있는 헥스에 \(W\/ any friendly units\)/);
    }
    const done = autoSetupAll(ctx, s);
    expect([...freeSetupMust(done, 'axis'), ...freeSetupMust(done, 'allied')]).toEqual([]);
  });
});

describe('항공기 시작 배치 — 모듈의 Set Up 라벨', () => {
  it("합본 7.3+7.4: 'Air units: GB II'는 GBII 지도의 기지에만, 'Air units: EatG & CB'는 그쪽 기지(와 니콜라예프)에만", async () => {
    const { allowedBases } = await import('../src/engine/setup');
    let s = beginGame(ctx, build('cbgb2-cb-7-3-7-4'));
    const groups = s.setupGroups ?? {};
    const gb = groups['air-axis-GBII'], south = groups['air-axis-EatG+CB'];
    expect(gb?.label).toMatch(/GBII 지도의 아군 항공 기지 \(모듈: Air units: GB II\)/);
    expect(south?.label).toMatch(/EatG·Case Blue 지도의 아군 항공 기지/);
    const bGb = allowedBases(s, ctx, gb!), bSouth = allowedBases(s, ctx, south!);
    expect(bGb.length).toBeGreaterThan(0);
    expect(bGb.every((b) => b.startsWith('GB '))).toBe(true);
    expect(bSouth.every((b) => b.startsWith('EatG ') || b.startsWith('CB ') || b === 'off:Nikolayev')).toBe(true);
    expect(bSouth).toContain('off:Nikolayev');
    // 자동 배치: GBII 묶음의 항공기는 모두 GBII 지도의 기지에
    const ids = s.aircraft.filter((a) => a.setup === 'air-axis-GBII' || a.setup === 'air-allied-GBII').map((a) => a.id);
    expect(ids.length).toBeGreaterThan(20);
    s = autoSetupAll(ctx, s);
    expect(s.aircraft.filter((a) => ids.includes(a.id) && !a.dead).every((a) => a.base?.startsWith('GB '))).toBe(true);
    // 자동 배치는 지도 위 기지부터 채운다 — 오프맵 기지(니콜라예프·남쪽 끝 박스)로 몰리지 않는다
    for (const g of Object.values(groups)) { const b = allowedBases(beginGame(ctx, build('cbgb2-cb-7-3-7-4')), ctx, g); const firstOff = b.findIndex((x) => x.startsWith('off:')); if (firstOff >= 0) expect(b.slice(firstOff).every((x) => x.startsWith('off:')), g.label).toBe(true); }
    // GBII 묶음은 GBII에 오프맵 기지가 없으니 한 기도 박스로 가지 않는다
    expect(s.aircraft.filter((a) => ids.includes(a.id) && a.base?.startsWith('off:'))).toEqual([]);
    // 남부 묶음과 항공 증원도 지도 위 기지를 먼저 채운다 — 오프맵 기지(니콜라예프·남쪽 끝 박스)에는 지도 위 기지가 다 찬 뒤의 나머지만
    const live = s.aircraft.filter((a) => !a.dead && a.base);
    const onMapAir = live.filter((a) => !a.base!.startsWith('off:')).length, offAir = live.filter((a) => a.base!.startsWith('off:')).length;
    expect(onMapAir).toBeGreaterThan(offAir);
    const arrivals = live.filter((a) => a.arrivesTurn !== undefined);
    expect(arrivals.length).toBeGreaterThan(20);
    expect(arrivals.every((a) => !a.base!.startsWith('off:'))).toBe(true); // 증원의 도착 기지는 지도 위에 고르게
  });
  it("'Orphan units'·'Optional play continuation' 라벨의 항공기는 올리지 않는다", () => {
    const file = JSON.parse(readFileSync(D + 'scenarios/cbgb2-cb-7-3-7-4.json', 'utf8'));
    const orphan = (file.aircraft as any[]).filter((a) => a.loc?.setup && /orphan/i.test(a.loc.label ?? ''));
    expect(orphan.length).toBe(13); // 소련 6 + 5, 추축 2
    const s = build('cbgb2-cb-7-3-7-4');
    const have = new Set(s.aircraft.map((a) => a.id));
    expect(orphan.every((a) => !have.has(a.id))).toBe(true);
  });
  it('라벨 → 지도 세트', () => {
    expect(airSetsOfLabel('Air units: GB II')).toEqual(['GBII']);
    expect(airSetsOfLabel('Air units: EatG & CB')).toEqual(['EatG', 'CB']);
    expect(airSetsOfLabel('Air units: CB')).toEqual(['CB']);
    expect(airSetsOfLabel('Air units')).toBeNull();
    expect(airSetsOfLabel('Any Axis air base')).toBeNull();
  });
});

describe('닿지 않는 오프맵 항공 기지는 배치 후보에서 빠진다', () => {
  it('GBII만 쓰는 판(5.3): 니콜라예프 박스가 후보에 없고, 자동 배치한 추축 항공기는 모두 지도 위 기지에 놓인다', async () => {
    const { allowedBases } = await import('../src/engine/setup');
    let s = beginGame(ctx, build('cbgb2-gbii-5-3'));
    for (const g of Object.values(s.setupGroups ?? {})) expect(allowedBases(s, ctx, g).filter((b) => b.startsWith('off:')), g.label).toEqual([]);
    s = autoSetupAll(ctx, s);
    const off = s.aircraft.filter((a) => !a.dead && a.base?.startsWith('off:'));
    expect(off.map((a) => `${a.name}@${a.base}`)).toEqual([]);
    expect(s.aircraft.filter((a) => a.side === 'axis' && !a.dead && a.base && map.hex(a.base)).length).toBeGreaterThan(0);
  });
  it('Case Blue 지도를 쓰는 판에서는 니콜라예프가 그대로 후보', async () => {
    const { allowedBases } = await import('../src/engine/setup');
    const s = beginGame(ctx, build('cbgb2-cb-7-3-7-4'));
    // 니콜라예프는 EatG·Case Blue 쪽 기지라, 그쪽 묶음과 세트를 가리지 않는 묶음의 후보
    const g = Object.values(s.setupGroups ?? {}).find((x) => x.side === 'axis' && (x.where === 'any' || /EatG|CB/.test(x.where)));
    expect(g).toBeTruthy();
    expect(allowedBases(s, ctx, g!)).toContain('off:Nikolayev');
  });
});

describe('시작 배치 자동화', () => {
  it('모든 시나리오에서 자동 배치가 끝까지 된다 — 나중에 올 항공 증원은 기지 한도를 차지하지 않는다', () => {
    const fails: string[] = [];
    for (const x of index) {
      try {
        const s = autoSetupAll(ctx, beginGame(ctx, build(x.id)));
        if (s.setupPhase || s.aircraft.some((a) => a.setup && !a.dead)) fails.push(`${x.id}: 배치가 남음`);
      } catch (e) { fails.push(`${x.id}: ${(e as Error).message.slice(0, 80)}`); }
    }
    expect(fails).toEqual([]);
    // 합본 7.1 + 7.2: 나중에 올 증원이 많아도 도착 기지가 정해지고, 지금 지도에 있는 활성기는 기지 한도 안
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-1-7-2')));
    const later = s.aircraft.filter((a) => a.arrivesTurn !== undefined && !a.dead);
    expect(later.length).toBeGreaterThan(100);
    expect(later.every((a) => !!a.base)).toBe(true);
  }, 300000);
});

describe('전략 승리 (5.0)·독일의 전략 선택 (2.5)', () => {
  it('목표 헥스가 지도에 있고 도시는 이어져 있다', () => {
    build('cbgb2-cb-7-1-7-2');
    for (const set of [STALINGRAD, ROSTOV, SMOLENSK]) for (const h of set) { expect(map.hex(h), h).toBeTruthy(); expect(set.some((o) => o !== h && hexDistance(o, h) === 1), h).toBe(true); }
    for (const h of [...OIL_GROZNY, ...OIL_MAIKOP, ...MAIKOP]) expect(map.hex(h), h).toBeTruthy();
    expect(STALINGRAD.map((h) => map.hex(h)!.features.settlement)).toEqual(['majorCity', 'majorCity', 'majorCity', 'majorCity', 'majorCity', 'minorCity']);
  });
  it('시기별 목표', () => {
    expect(objectivesOf(1941, undefined).map((o) => o.name)).toEqual(['모스크바', '하리코프', '세바스토폴', '로스토프']);
    expect(objectivesOf(1942, 'stalingrad').map((o) => o.name)).toEqual(['모스크바', '세바스토폴', '스탈린그라드']);
    expect(objectivesOf(1942, 'moscow').map((o) => o.name)).toEqual(['모스크바']);
    expect(objectivesOf(1943, 'oil').map((o) => o.name)).toEqual(['스몰렌스크', '하리코프', '로스토프', '세바스토폴', '마이코프·그로즈니 유전']);
    expect(objectivesOf(1942, undefined).length).toBe(2);
  });
  it('1941년 캠페인: 지금 세면 소련이 앞서고, 12월 말에 점수를 기록, 독일이 전략 목표를 고름', () => {
    const s = beginGame(ctx, build('cbgb2-cb-7-1-7-2')); // 1941년 10월 1일, 세 지도 모두 (지상 유닛은 이미 지도에 있다)
    expect(usesStrategic(s)).toBe(true);
    updateControl(s);
    const c = countSvp(s, 1941);
    expect(c.allied).toBeGreaterThanOrEqual(3); // 모스크바·세바스토폴·로스토프(·하리코프)는 아직 소련 것
    expect(c.axis + c.allied).toBeLessThanOrEqual(4);
    let v = CBGB2_RULES.victory!.evaluate(s, ctx);
    expect(v.verdict).toMatch(/소련 승리 \(독일 \d : 소련 \d SVP\)/);
    expect(v.winner).toBe('allied');
    // 12월 29일 턴이 끝나면 기록되고 두 번 기록하지 않는다
    const dec29 = cbTurn(1941, 12, 29);
    const lines = CBGB2_RULES.victory!.atTurnEnd!(s, ctx, dec29);
    expect(lines[0]).toMatch(/전략 승리 평가 — 1941년 말/);
    expect(lines.some((l) => /전략 목표를 고르세요/.test(l))).toBe(true);
    expect(cbMarkers(s).strategic!.record![1941]).toEqual({ axis: c.axis, allied: c.allied });
    expect(CBGB2_RULES.victory!.atTurnEnd!(s, ctx, dec29)).toEqual([]);
    expect(CBGB2_RULES.victory!.atTurnEnd!(s, ctx, dec29 - 3)).toEqual([]);
    // 전략 선택: 독일 차례, 12월 29일 턴부터
    s.pos = { ...s.pos, turn: cbTurn(1942, 1, 1), playerTurn: 1, firstPlayer: 'axis', stepIndex: 3 };
    const acts = CBGB2_RULES.hexActions!(s, map, MOSCOW[0]!).filter((a) => a.id.startsWith('choice-'));
    expect(acts.map((a) => a.id)).toEqual(['choice-stalingrad', 'choice-oil', 'choice-moscow']);
    const s2 = CBGB2_RULES.doHexAction!(s, ctx, 'choice-oil', MOSCOW[0]!);
    expect(cbMarkers(s2).strategic!.choice).toBe('oil');
    expect(CBGB2_RULES.hexActions!(s2, map, MOSCOW[0]!).some((a) => a.id.startsWith('choice-'))).toBe(false);
    expect(() => CBGB2_RULES.doHexAction!(s2, ctx, 'choice-stalingrad', MOSCOW[0]!)).toThrow(/한 번만/);
    // 1942년: 유전 여섯 헥스를 독일이 모두 가지면 그 목표는 독일 것
    const ge = s2.units.filter((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat');
    [...OIL_GROZNY, ...OIL_MAIKOP].forEach((h, i) => { for (const x of s2.units) if (x.side === 'allied' && x.hex === h) x.hex = null; ge[i]!.hex = h; });
    updateControl(s2);
    expect(countSvp(s2, 1942).detail).toMatch(/마이코프·그로즈니 유전 독일/);
    v = CBGB2_RULES.victory!.evaluate(s2, ctx);
    expect(v.lines[0]).toMatch(/1941년 말 \(확정\)/);
    expect(v.lines[1]).toMatch(/1942년 말 \(지금 세면\)/);
  }, 120000);
  it('지도에 없는 목표는 아무도 못 얻고, GBII만 쓰는 판·고유 판정이 있는 판은 5.0을 쓰지 않는다', () => {
    const s = beginGame(ctx, build('cbgb2-cb-7-9')); // Case Blue 지도만 + 도시 보유 승리
    expect(usesStrategic(s)).toBe(false);
    expect(usesStrategic(build('cbgb2-gbii-7-1'))).toBe(false);
    CBGB2_RULES.supplySources(s, map, 'axis'); // 플레이 구역을 이 판에 맞춘다
    expect(objectiveHolder(s, { name: '모스크바', hexes: MOSCOW })).toBeNull();
  }, 60000);
});

describe('남부의 이름 있는 곳', () => {
  it('하리코프(대도시 넷 + 소도시 둘)·세바스토폴(둘): 지도에 있고 이어져 있고 종류가 덧씌워진다', () => {
    build('cbgb2-cb-6-2');
    expect(KHARKOV.length).toBe(6);
    expect(KHARKOV.map((h) => map.hex(h)!.features.settlement)).toEqual(['majorCity', 'majorCity', 'majorCity', 'majorCity', 'minorCity', 'minorCity']);
    expect(SEVASTOPOL.map((h) => map.hex(h)!.features.settlement)).toEqual(['minorCity', 'minorCity']);
    for (const set of [KHARKOV, SEVASTOPOL]) for (const h of set) expect(set.some((o) => o !== h && hexDistance(o, h) === 1), h).toBe(true);
  });
});

describe('GBII 승리 점수 (4.6)', () => {
  it('지도 점수 도시: 29곳, 합 172, 헥스가 지도에 있고 종류가 덧씌워진다', () => {
    build('cbgb2-gbii-7-1');
    expect(GB_VP_CITIES.length).toBe(29);
    expect(GB_VP_CITIES.reduce((n, c) => n + c.vp, 0)).toBe(172);
    const seen = new Set<string>();
    for (const c of GB_VP_CITIES) {
      for (const h of c.hexes) {
        expect(map.hex(h), `${c.name} ${h}`).toBeTruthy();
        expect(map.hex(h)!.features.settlement, `${c.name} ${h}`).toBe(c.kind);
        expect(seen.has(h), h).toBe(false); seen.add(h);
      }
      // 여러 헥스 도시는 이어져 있다
      for (const h of c.hexes) expect(c.hexes.length === 1 || c.hexes.some((o) => o !== h && hexDistance(o, h) === 1), `${c.name} ${h}`).toBe(true);
    }
  });
  it('처음 주인은 전선의 어느 쪽인가로, 점수는 독일이 모든 헥스를 가진 도시만', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-6-1'))); // 1941년 10월 1일: 스몰렌스크는 독일, 모스크바·툴라는 소련
    updateControl(s);
    const names = axisVpCities(s).map((c) => c.name);
    expect(names).toContain('Smolensk');
    expect(names).toContain('Roslavl');
    expect(names).not.toContain('Moscow');
    expect(names).not.toContain('Tula');
    expect(names).not.toContain('Kalinin');
    const v = CBGB2_RULES.victory!.evaluate(s, ctx);
    expect(v.vp).toBe(axisVpCities(s).reduce((n, c) => n + c.vp, 0));
    expect(v.lines[1]).toMatch(/기준: 74보다 크면/);
    expect(v.verdict).toMatch(v.vp! > 74 ? /독일 승리/ : /소련 승리/);
    // 칼리닌 두 헥스 가운데 하나만 가지면 점수 없음, 둘 다 가지면 10점
    const ge = s.units.filter((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat');
    const kal = GB_VP_CITIES.find((c) => c.name === 'Kalinin')!;
    for (const x of s.units) if (x.side === 'allied' && kal.hexes.includes(x.hex ?? '')) x.hex = MOSCOW[0]!;
    ge[0]!.hex = kal.hexes[0]!;
    updateControl(s);
    expect(axisVpCities(s).map((c) => c.name)).not.toContain('Kalinin');
    ge[1]!.hex = kal.hexes[1]!;
    updateControl(s);
    expect(axisVpCities(s).map((c) => c.name)).toContain('Kalinin');
    expect(CBGB2_RULES.victory!.evaluate(s, ctx).vp).toBe(v.vp! + 10);
  }, 60000);
  it('GBII 지도만 쓰는 판이 아니면 판정하지 않는다', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-training-chir-river-battles')));
    expect(CBGB2_RULES.victory!.evaluate(s, ctx).verdict).toBe('판정 없음');
  }, 60000);
});

describe('노동자 경보 부대 (3.5f)', () => {
  const toSovietReaction = (s0: GameState): GameState => {
    let s = autoSetupAll(ctx, beginGame(ctx, s0));
    for (let n = 0; n < 80 && !(phasingSide(s.pos) === 'axis' && currentStep(s.pos).id === 're.move'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    return s;
  };
  it('배치 구역: GBII 48열 동쪽·EatG A25열 동쪽의 도시·마을, Case Blue는 도시만', () => {
    const st = (pre: string, f: (h: HexRecord) => boolean) => hexes.find((h) => h.id.startsWith(pre) && !!h.features.settlement && f(h))!;
    const col = (h: HexRecord) => Number(/[A-Z](\d+)\./.exec(h.id.split(' ')[1]!)![1]);
    expect(workerHexOk(map, st('GB A', (h) => col(h) >= 48).id)).toBe(true);
    expect(workerHexOk(map, st('GB A', (h) => col(h) < 48).id)).toBe(false);
    expect(workerHexOk(map, st('GB E', () => true).id)).toBe(true);
    expect(workerHexOk(map, st('EatG A', (h) => col(h) < 25).id)).toBe(false);
    expect(workerHexOk(map, st('EatG A', (h) => col(h) >= 25).id)).toBe(true);
    expect(workerHexOk(map, st('CB ', (h) => h.features.settlement === 'village').id)).toBe(false);
    expect(workerHexOk(map, st('CB ', (h) => h.features.settlement !== 'village').id)).toBe(true);
    expect(workerHexOk(map, hexes.find((h) => h.id.startsWith('GB E') && !h.features.settlement)!.id)).toBe(false);
  });
  it('소련 반응 페이즈에 놓는다: 한 헥스 한 턴 하나, 동시에 6개, 독일 인접 불가, 1942년 1월 1일 제거', () => {
    const s = toSovietReaction(build('cbgb2-gbii-7-1'));
    expect(currentStep(s.pos).id).toBe('re.move');
    const feat = CB_FEATURES.find((f) => f.name.startsWith('3.5f'))!;
    const free = (h: HexRecord) => !s.units.some((u) => u.side === 'axis' && !u.dead && !!u.hex && (u.hex === h.id || h.neighbors.includes(u.hex)));
    const spots = hexes.filter((h) => workerHexOk(map, h.id) && free(h)).slice(0, 8).map((h) => h.id);
    expect(spots.length).toBe(8);
    expect(workerProblem(s, map, spots[0]!)).toBeNull();
    expect(feat.hexActions!(s, map, spots[0]!).map((a) => a.id)).toEqual(['worker-alert']);
    feat.actions!['worker-alert']!(s, ctx, spots[0]!);
    const w = s.units.filter((u) => u.id.startsWith('worker-') && !u.dead);
    expect(w.length).toBe(1);
    expect(w[0]!.hex).toBe(spots[0]);
    expect(w[0]!.side).toBe('allied');
    expect(workerProblem(s, map, spots[0]!)).toMatch(/한 턴에 하나/);
    for (const h of spots.slice(1, WORKER_LIMIT)) feat.actions!['worker-alert']!(s, ctx, h);
    expect(workerProblem(s, map, spots[6]!)).toMatch(/동시에 6개/);
    // 독일 전투 유닛 옆은 불가
    w[0]!.dead = true; w[0]!.hex = null; // 하나 없어지면 다시 만들 수 있다
    const ge = s.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat')!;
    ge.hex = map.neighbors(spots[7]!)[0]!;
    expect(workerProblem(s, map, spots[7]!)).toMatch(/인접한/);
    expect(workerProblem(s, map, spots[6]!)).toBeNull();
    // 독일 차례의 다른 단계·1942년에는 불가
    const t = structuredClone(s);
    t.pos = { ...t.pos, turn: cbTurn(1942, 1, 1) };
    expect(workerProblem(t, map, spots[6]!)).toMatch(/1941년에만/);
    // 1942년 소련 증원 페이즈에 모두 제거
    for (let n = 0; n < 80 && !(phasingSide(t.pos) === 'allied' && currentStep(t.pos).id === 'reinforcement'); n++) t.pos = nextPos(t.pos);
    CBGB2_RULES.skipStep!(t);
    expect(t.units.some((u) => u.id.startsWith('worker-') && !u.dead)).toBe(false);
    expect(cbMarkers(t).workers!.done).toBe(true);
    // 1942년에 시작하는 판: 본은 있지만(3.5g용) 3.5f는 만들 수 없다
    const k = build('cbgb2-cb-6-1');
    expect(workerProblem(k, map, spots[0]!)).toMatch(/1941년에만/);
  });
});

describe('스탈린그라드 노동자 경보 부대 (3.5g)', () => {
  it('독일이 5헥스 안으로 오면 스탈린그라드 헥스에 여섯 개까지, 한 헥스에 둘까지, 캠페인에 한 번', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const feat = CB_FEATURES.find((f) => f.name.startsWith('3.5f'))!;
    const city = STALINGRAD[0]!;
    // 독일을 모두 멀리: 조건이 안 됨 → 버튼 없음
    for (const u of s.units) if (u.side === 'axis' && u.hex && STALINGRAD.some((h) => hexDistance(h, u.hex!) <= 6)) u.hex = null;
    expect(stalingradWorkerProblem(s, city)).toMatch(/5헥스 안에 없음/);
    expect(feat.hexActions!(s, map, city).some((a) => a.id === 'worker-stalingrad')).toBe(false);
    expect(stalingradWorkerProblem(s, 'EatG C20.20')).toMatch(/도시 헥스에만/);
    const ge = s.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat')!;
    ge.hex = hexes.find((h) => h.id.startsWith('EatG ') && hexDistance(h.id, city) === 5 && !STALINGRAD.includes(h.id))!.id;
    expect(stalingradWorkerProblem(s, city)).toBeNull();
    feat.actions!['worker-stalingrad']!(s, ctx, city);
    feat.actions!['worker-stalingrad']!(s, ctx, city);
    expect(stalingradWorkerProblem(s, city)).toMatch(/둘까지/);
    // 놓기 시작한 뒤에는 독일이 물러나도 나머지를 놓을 수 있다
    ge.hex = null;
    for (const h of [STALINGRAD[1]!, STALINGRAD[1]!, STALINGRAD[2]!, STALINGRAD[2]!]) feat.actions!['worker-stalingrad']!(s, ctx, h);
    const w = s.units.filter((u) => u.id.startsWith('swork-') && !u.dead);
    expect(w.length).toBe(STALINGRAD_WORKERS);
    expect(w.every((u) => STALINGRAD.includes(u.hex!) && u.side === 'allied')).toBe(true);
    expect(stalingradWorkerProblem(s, STALINGRAD[3]!)).toMatch(/캠페인에 한 번/);
    expect(() => feat.actions!['worker-stalingrad']!(s, ctx, STALINGRAD[3]!)).toThrow(/캠페인에 한 번/);
    // 도시 헥스를 떠날 수 없다: 지상 이동으로 닿는 곳은 스탈린그라드 헥스뿐, 철도로도 밖에 못 내린다. 다른 유닛은 그대로
    const out = map.neighbors(w[0]!.hex!).find((h) => !STALINGRAD.includes(h) && map.isLand(h))!;
    expect(CBGB2_RULES.unitForbiddenHex!(s, w[0]!, out)).toBe(true);
    expect(CBGB2_RULES.unitForbiddenHex!(s, w[0]!, STALINGRAD[3]!)).toBe(false);
    const other = s.units.find((u) => u.side === 'allied' && onMap(u) && !u.id.startsWith('swork-'))!;
    expect(CBGB2_RULES.unitForbiddenHex!(s, other, out)).toBe(false);
    for (const u of s.units) if (u.side === 'axis') u.hex = null; // 적 ZOC 없이
    const reach = [...reachable(s, map, [w[0]!], 'movement', moveForbidden(ctx, s, [w[0]!])).keys()];
    expect(reach.length).toBeGreaterThan(1);
    expect(reach.every((h) => STALINGRAD.includes(h))).toBe(true);
    expect(CBGB2_RULES.railBlocked!(s, { map, side: 'allied', units: [w[0]!], from: w[0]!.hex!, to: out })).toMatch(/3\.5g/);
    expect(CBGB2_RULES.railBlocked!(s, { map, side: 'allied', units: [w[0]!], from: w[0]!.hex!, to: STALINGRAD[3]! })).toBeNull();
    // 후퇴로 도시 밖에 나가게 되면 후퇴 직후 제거 (엔진 훅 afterRetreat), 다른 경로면 다음 단계에 들어설 때
    w[1]!.hex = out;
    CBGB2_RULES.afterRetreat!(s, ctx, { units: [w[1]!], from: STALINGRAD[1]!, to: out } as any);
    expect(w[1]!.dead).toBe(true);
    w[2]!.hex = out;
    feat.onStepEnter!(s);
    expect(w[2]!.dead).toBe(true);
    w[2]!.dead = false; w[2]!.hex = STALINGRAD[2]!;
    expect(s.units.filter((u) => u.id.startsWith('swork-') && !u.dead).length).toBe(STALINGRAD_WORKERS - 1);
    // 1.12g 2: 열차포는 양면 이동력이 0 — 엔진의 9.12b로 후퇴 때 제거된다
    const rr = build('cbgb2-gbii-7-1').units.filter((u) => /RR (Mortar )?Arty/.test(u.name));
    expect(rr.length).toBeGreaterThan(0);
    expect(rr.every((u) => u.faces.move.ma <= 0 && (u.faces.combat?.ma ?? 0) <= 0)).toBe(true);
    // 스탈린그라드가 판에 없는 시나리오에는 없다
    const g = build('cbgb2-gbii-7-1');
    expect(stalingradWorkerProblem(g, city)).toMatch(/도시 헥스에만/);
  });
});

describe('소련 진지 레벨 제한 (3.5k)', () => {
  it('EatG·Case Blue 지도에서 소련은 레벨 2까지 — 세바스토폴 5헥스 안·GBII·독일은 예외, 돈 강 도하 표시 뒤 해제', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const hex = 'EatG C20.20', gb = 'GB B30.20', sev = hexes.find((h) => h.id.startsWith('CB ') && hexDistance(h.id, SEVASTOPOL[0]!) === 5)!.id;
    s.hedgehogs = s.hedgehogs.filter((h) => ![hex, gb, sev].includes(h.hex));
    expect(hedgehogLimit(s, 'allied', 'hedgehog', hex)).toBeNull(); // 레벨 0 → 1
    s.hedgehogs.push({ hex, side: 'allied', level: 1, changedTurn: -1 });
    expect(hedgehogLimit(s, 'allied', 'hedgehog', hex)).toBeNull(); // 1 → 2
    s.hedgehogs.find((h) => h.hex === hex)!.level = 2;
    expect(hedgehogLimit(s, 'allied', 'hedgehog', hex)).toMatch(/3\.5k/); // 2 → 3 금지
    expect(hedgehogLimit(s, 'allied', 'newAirbase', hex)).toBeNull();
    expect(hedgehogLimit(s, 'axis', 'hedgehog', hex)).toBeNull();
    s.hedgehogs.push({ hex: gb, side: 'allied', level: 3, changedTurn: -1 }, { hex: sev, side: 'allied', level: 3, changedTurn: -1 });
    expect(hedgehogLimit(s, 'allied', 'hedgehog', gb)).toBeNull();
    expect(hedgehogLimit(s, 'allied', 'hedgehog', sev)).toBeNull();
    // 버튼: 소련 차례, 레벨 2 진지 헥스에서만
    const feat = CB_FEATURES.find((f) => f.name.startsWith('3.5k'))!;
    s.pos = { ...s.pos, playerTurn: s.pos.playerTurn };
    if (phasingSide(s.pos) === 'allied') {
      expect(feat.hexActions!(s, map, hex).map((a) => a.id)).toEqual(['don-crossed']);
      expect(feat.hexActions!(s, map, gb)).toEqual([]);
      feat.actions!['don-crossed']!(s, ctx, hex);
    } else cbMarkers(s).donCrossed = true;
    expect(hedgehogLimit(s, 'allied', 'hedgehog', hex)).toBeNull();
    expect(feat.hexActions!(s, map, hex)).toEqual([]);
  });
});

describe('소련 보충표 두 번 (1.13b)', () => {
  it('소련 증원 페이즈에, EatG 지도 C에 추축 전투 유닛이 있을 때 턴에 한 번 더 굴린다', () => {
    let s = build('cbgb2-cb-7-3-7-4');
    s = autoSetupAll(ctx, beginGame(ctx, s));
    for (let n = 0; n < 60 && !(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'reinforcement'); n++) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); }
    expect(currentStep(s.pos).id).toBe('reinforcement');
    for (const u of s.units) if (u.side === 'axis' && u.hex?.startsWith('EatG C')) u.hex = null;
    expect(secondReplProblem(s)).toMatch(/추축 전투 유닛이 없음/);
    const ge = s.units.find((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat')!;
    ge.hex = 'EatG C20.20';
    expect(secondReplProblem(s)).toBeNull();
    const feat = CB_FEATURES.find((f) => f.name.startsWith('1.13'))!;
    expect(feat.hexActions!(s, map, 'EatG C20.20').some((a) => a.id === 'repl2')).toBe(true);
    const logs = s.log.length;
    feat.actions!.repl2!(s, ctx, 'EatG C20.20');
    expect(s.log.slice(logs).join(' / ')).toMatch(/보충표 \(1\.13\).*두 번째 굴림 \(1\.13b/);
    expect(secondReplProblem(s)).toMatch(/턴에 한 번/);
    expect(cbMarkers(s).donCrossed).toBe(true); // 같은 조건이라 3.5k 표시도 켜진다
    expect(() => feat.actions!.repl2!(s, ctx, 'EatG C20.20')).toThrow(/턴에 한 번/);
    // GBII만 쓰는 판에는 없다
    const g = build('cbgb2-gbii-7-1');
    expect(secondReplProblem(g)).not.toBeNull();
  });
});

describe('모스크바 함락 중의 증원·재건 (4.7c·d)', () => {
  it('함락 중에는 AR 4 소련 증원과 트럭 증원이 도착하지 않고, AR 4 유닛은 재건 불가 — 함락 전에는 그대로', () => {
    const s = build('cbgb2-gbii-7-1');
    updateControl(s);
    const due = s.units.filter((u) => u.side === 'allied' && u.arrivesTurn !== undefined);
    const ar4 = due.find((u) => u.ar === 4 && u.kind !== 'transport')!;
    const other = due.find((u) => u.ar !== 4 && u.kind !== 'transport')!;
    expect(ar4 && other).toBeTruthy();
    ar4.arrivesTurn = s.pos.turn; other.arrivesTurn = s.pos.turn;
    // 함락 전: 아무것도 빼지 않는다
    expect(withholdArrivals(s, 'allied')).toEqual([]);
    expect(ar4.arrivesTurn).toBe(s.pos.turn);
    expect(moscowRebuildBlocked(s, ar4)).toBeNull();
    // 독일이 모스크바 헥스 4개를 가짐
    for (const h of MOSCOW.slice(0, 4)) cbMarkers(s).control![h] = 'axis';
    expect(moscowFallen(s)).toBe(true);
    expect(withholdArrivals(s, 'axis')).toEqual([]);
    const lines = withholdArrivals(s, 'allied');
    expect(lines.join(' / ')).toMatch(/4\.7c/);
    expect(ar4.arrivesTurn).toBeUndefined();
    expect(ar4.dead && ar4.noRebuild).toBe(true);
    expect(other.arrivesTurn).toBe(s.pos.turn); // AR 4가 아닌 증원은 그대로
    // 나중에 올 AR 4 증원은 아직 건드리지 않는다
    expect(s.units.some((u) => u.side === 'allied' && u.ar === 4 && u.arrivesTurn !== undefined && u.arrivesTurn > s.pos.turn)).toBe(true);
    const dead4 = s.units.find((u) => u.side === 'allied' && u.ar === 4 && onMap(u))!;
    expect(CBGB2_RULES.rebuildBlocked!(s, dead4)).toMatch(/4\.7c/);
    expect(CBGB2_RULES.rebuildBlocked!(s, s.units.find((u) => u.side === 'axis' && u.ar === 4)!)).toBeNull();
  });
});

describe('모스크바 함락 뒤 파르티잔 공격 금지 (4.7b)', () => {
  it('한 번 함락되면 파르티잔 공격을 못 쓴다 — 소련이 되찾아도 계속', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    const feat = CB_FEATURES.find((f) => f.name.startsWith('4.7'))!;
    expect(cbMarkers(s).partisanBan).toBeFalsy();
    const ge = s.units.filter((u) => u.side === 'axis' && u.kind === 'combat' && onMap(u)).slice(0, 4);
    const old = ge.map((u) => u.hex);
    ge.forEach((u, i) => { u.hex = MOSCOW[i]!; });
    const lines = feat.beforeArrivals!(s, 'allied');
    expect(lines.some((l) => /모스크바 함락 효과 시작/.test(l))).toBe(true);
    expect(lines.some((l) => /^· 4\.7b 파르티잔 공격 금지/.test(l))).toBe(true);
    expect(cbMarkers(s).partisanBan).toBe(true);
    // 되찾아도 풀리지 않는다
    ge.forEach((u, i) => { u.hex = old[i]!; });
    const sv = s.units.filter((u) => u.side === 'allied' && u.kind === 'combat' && onMap(u)).slice(0, 7);
    sv.forEach((u, i) => { u.hex = MOSCOW[i]!; });
    feat.beforeArrivals!(s, 'allied');
    expect(moscowFallen(s)).toBe(false);
    expect(cbMarkers(s).partisanBan).toBe(true);
    if (cbMarkers(s).partisans) expect(partisanRailProblem(s, map, 'GB B20.20')).toMatch(/4\.7b/);
  });
});

describe('모스크바 함락 효과 (4.7)', () => {
  it('독일이 7개 가운데 4개를 가지면 켜지고, 되찾으면 꺼진다 — 보급표 2 고정, 보충·철도 절반', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-4'))); // 1942년 1월, GBII 지도
    const feat = CB_FEATURES.find((f) => f.name.startsWith('4.7'))!;
    expect(feat.beforeArrivals!(s, 'allied')).toEqual([]);
    expect(moscowFallen(s)).toBe(false);
    const rail0 = CBGB2_RULES.railCap(s, 'allied');
    expect(rail0).toBeGreaterThan(4);
    // 독일 유닛 넷을 모스크바 헥스로: 있던 소련 유닛은 치운다
    const ge = s.units.filter((u) => u.side === 'axis' && onMap(u) && u.kind === 'combat').slice(0, 4);
    for (const [i, u] of ge.entries()) {
      for (const x of s.units) if (x.side === 'allied' && x.hex === MOSCOW[i]) x.hex = MOSCOW[6]!;
      u.hex = MOSCOW[i]!;
    }
    const on = feat.beforeArrivals!(s, 'allied');
    expect(on[0]).toMatch(/함락 효과 시작 .*4\/7/);
    expect(moscowAxisHexes(s)).toBe(4);
    expect(moscowFallen(s)).toBe(true);
    expect(feat.beforeArrivals!(s, 'allied')).toEqual([]); // 같은 상태면 다시 알리지 않는다
    expect(CBGB2_RULES.railCap(s, 'allied')).toBe(Math.round(rail0 / 2));
    expect(CBGB2_RULES.railCap(s, 'axis')).toBeGreaterThan(0);
    // 증원 페이즈 굴림: 소련 보급표는 2로, 보충은 절반
    const n = CBGB2_RULES.beforeArrivals!(s, 'allied')!;
    expect(n.lines.some((l) => /굴리지 않고 2, 4\.7a/.test(l))).toBe(true);
    expect(n.lines.some((l) => /보충은 절반/.test(l))).toBe(true);
    // 독일이 떠나도 '마지막으로 차지한 쪽'이라 그대로, 소련이 한 헥스를 되찾으면 꺼진다
    ge[0]!.hex = ge[1]!.hex;
    expect(feat.beforeArrivals!(s, 'allied')).toEqual([]);
    expect(moscowFallen(s)).toBe(true);
    s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat')!.hex = MOSCOW[0]!;
    const off = feat.beforeArrivals!(s, 'allied');
    expect(off[0]).toMatch(/함락 효과 끝 .*3\/7/);
    expect(CBGB2_RULES.railCap(s, 'allied')).toBe(rail0);
  }, 60000);
  it('모스크바가 판에 없는 시나리오에는 아무 일도 없다', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-training-chir-river-battles')));
    CBGB2_RULES.supplySources(s, map, 'allied'); // 플레이 구역을 이 판에 맞춘다
    const feat = CB_FEATURES.find((f) => f.name.startsWith('4.7'))!;
    expect(feat.beforeArrivals!(s, 'allied')).toEqual([]);
    expect(moscowFallen(s)).toBe(false);
  }, 60000);
});

describe('1941–42년 겨울 (2.3)', () => {
  it('시작 날짜로 본 처음 상태 (시나리오 책: 11월 15일 = a·b·c 적용, 12월 뒤 = 모두 적용)', () => {
    expect(cbMarkers(build('cbgb2-gbii-5-1')).winter41).toEqual({ panje: [], mudSeen: false, trucks: false, frost: false, engines: false });
    expect(cbMarkers(build('cbgb2-gbii-7-2')).winter41).toMatchObject({ trucks: true, frost: true, engines: false });
    expect(cbMarkers(build('cbgb2-gbii-7-3')).winter41).toMatchObject({ trucks: true, frost: true, engines: true });
    expect(winter41Initial(1942, 6)).toMatchObject({ engines: true });
  });
  it('2.3c 동상 손실을 분견 연대에서 대신 잃기: 그 턴 동안 5헥스 안의 같은 나라 분견 연대로 옮기면 연대가 제거되고 사단의 스텝이 돌아온다', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    const div = s.units.find((u) => u.side === 'axis' && u.nationality === 'German' && onMap(u) && u.kind === 'combat' && u.steps >= 3 && u.stepsLost === 0 && /\bID\b/.test(u.name))!;
    expect(div).toBeTruthy();
    // 동상으로 한 스텝 잃은 것으로 적는다
    div.stepsLost = 1;
    cbMarkers(s).winter41!.frostHits = [{ id: div.id, hex: div.hex!, turn: s.pos.turn }];
    // 5헥스 안에 분견 연대가 없으면 할 일이 없다
    for (const u of s.units) if (u.breakdown) { u.dead = true; u.hex = null; }
    expect(frostSwaps(s)).toEqual([]);
    expect(CBGB2_RULES.titleTodos!(s, ctx).some((t) => /동상/.test(t.text))).toBe(false);
    const mk = (id: string, nationality: string, hex: string) => ({ ...structuredClone(div), id, name: 'Ge AR4 Breakdown Rgt', nationality, hex, breakdown: true, steps: 1, stepsLost: 0, dead: false });
    const near = hexes.find((h) => h.id.startsWith('GB ') && hexDistance(h.id, div.hex!) === 5)!.id, far = hexes.find((h) => h.id.startsWith('GB ') && hexDistance(h.id, div.hex!) === 6)!.id;
    s.units.push(mk('BD1', 'German', near), mk('BD2', 'German', far), mk('BD3', 'Hungarian', div.hex!));
    expect(frostSwaps(s).map((x) => x.regiments.map((r) => r.id))).toEqual([['BD1']]); // 6헥스·다른 나라는 안 됨
    const todo = CBGB2_RULES.titleTodos!(s, ctx).find((t) => /동상/.test(t.text))!;
    expect(todo.more!.buttons[0]!.cmd).toBe(FROST_CMD);
    expect(() => applyCommand(ctx, s, cmd('titleCmd', FROST_CMD, div.id, 'BD2'))).toThrow(/5헥스 안/);
    const s2 = applyCommand(ctx, s, cmd('titleCmd', FROST_CMD, div.id, 'BD1'));
    expect(s2.units.find((u) => u.id === div.id)!.stepsLost).toBe(0);
    expect(s2.units.find((u) => u.id === 'BD1')!.dead).toBe(true);
    expect(frostSwaps(s2)).toEqual([]);
    // 다음 턴에는 못 옮긴다
    expect(frostSwaps({ ...s, pos: { ...s.pos, turn: s.pos.turn + 1 } })).toEqual([]);
  });

  it('날씨가 처음 나온 턴에 한 번씩: 수레 징발 → 트럭 소모·동상 → 얼어붙은 엔진', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1'))); // 1941년 10월 1일, GBII 지도
    const feat = CB_FEATURES.find((f) => f.name.startsWith('2.3'))!;
    const alive = (f: (u: any) => boolean) => s.units.filter((u) => u.side === 'axis' && !u.dead && onMap(u) && f(u));
    const steps = () => alive((u) => u.steps > 1 && /\b(ID|Div)\b/.test(u.name)).reduce((n, u) => n + u.steps - u.stepsLost, 0);
    const trucks = () => alive((u) => u.kind === 'transport' && u.faces.move.mobility === 'truck' && u.nationality === 'German' && !/Wagon/.test(u.name)).reduce((n, u) => n + (u.points ?? 1), 0);
    const yellow = () => alive((u) => u.combatClass === 'armor').length;
    const s0 = steps(), t0 = trucks(), y0 = yellow();
    expect(t0).toBeGreaterThan(5); expect(y0).toBeGreaterThan(3);
    expect(feat.afterWeather!(s, { north: 0, south: 0, limited: false })).toEqual([]);          // 건조: 아무 일 없음
    let l = feat.afterWeather!(s, { north: 1, south: 0, limited: false });                     // 첫 약한 진창
    // 수레 징발: 독일이 가진 도시 헥스를 하나 걸러 하나씩 — 그 헥스에 수레 1포인트가 놓인다
    const wagons = () => s.units.filter((u) => u.id.startsWith('panje-') && !u.dead);
    expect(l[0]).toMatch(/^수레 징발 → 수레 \d+포인트$/); expect(l.at(-1)).toMatch(/^※ 수레 징발 .*북부 첫 약한 진창/);
    const w1 = wagons();
    const held = [...map.hexes.entries()].filter(([id, h]) => id.startsWith('GB ') && !h.partial && /City/.test(h.features.settlement ?? '') && CBGB2_RULES.playArea!(s, map)?.has(id) !== false && holder(s, id) === 'axis').length;
    expect(held).toBeGreaterThan(0);
    expect(w1.length).toBe(Math.ceil(held / 2));
    expect(w1.every((u) => u.side === 'axis' && u.kind === 'transport' && u.points === 1 && /City/.test(map.hex(u.hex!)!.features.settlement ?? '') && holder(s, u.hex!) === 'axis')).toBe(true);
    expect(new Set(w1.map((u) => u.hex)).size).toBe(w1.length);
    expect(feat.afterWeather!(s, { north: 1, south: 0, limited: false })).toEqual([]);          // 두 번째는 없음
    l = feat.afterWeather!(s, { north: 2, south: 1, limited: false });                         // 첫 진창 (남부는 이 시나리오에 없음)
    expect(l.at(-1)).toMatch(/북부 첫 진창/);
    expect(wagons().length).toBe(w1.length * 2); // 두 번째 징발도 같은 도시들에서
    expect(steps()).toBe(s0); expect(trucks()).toBe(t0);
    l = feat.afterWeather!(s, { north: 3, south: 1, limited: false });                         // 진창 뒤 첫 결빙: 트럭 소모 + 동상
    expect(l.some((x) => /트럭 소모/.test(x))).toBe(true);
    expect(l.some((x) => /동상/.test(x))).toBe(true);
    expect(l.some((x) => /얼어붙은 엔진/.test(x))).toBe(false);
    expect(steps()).toBeLessThan(s0);
    expect(trucks()).toBeLessThanOrEqual(t0);
    expect(yellow()).toBe(y0);
    const s1 = steps(), t1 = trucks();
    l = feat.afterWeather!(s, { north: 4, south: 3, limited: false });                         // 첫 보통 결빙: 엔진만
    expect(l.filter((x) => !/^[·※▶]/.test(x)).length).toBe(1); expect(l[0]).toMatch(/^얼어붙은 엔진 → 유닛 \d+개 제거$/);
    expect(l.at(-1)).toMatch(/^※ 얼어붙은 엔진 \(2\.3d\)/);
    expect(yellow()).toBeLessThan(y0);
    expect(steps()).toBe(s1); expect(trucks()).toBe(t1);
    expect(feat.afterWeather!(s, { north: 5, south: 4, limited: false })).toEqual([]);          // 모두 끝남
    expect(cbMarkers(s).winter41).toMatchObject({ trucks: true, frost: true, engines: true });
  }, 60000);
  it('1942년에 시작한 판·옛 저장(상태 없음)에는 아무 일도 없다', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-training-chir-river-battles')));
    const feat = CB_FEATURES.find((f) => f.name.startsWith('2.3'))!;
    expect(feat.afterWeather!(s, { north: 5, south: 4, limited: false })).toEqual([]);
    delete cbMarkers(s).winter41;
    expect(feat.afterWeather!(s, { north: 5, south: 4, limited: false })).toEqual([]);
  }, 60000);
});

describe('대규모 공세 (3.1)', () => {
  const toStep = (s0: any, side: string, id: string) => {
    let s = s0, n = 0;
    while (!(phasingSide(s.pos) === side && currentStep(s.pos).id === id) && n < 80) { s = advanceStep(ctx, autoLoss(ctx, s)); if (s.setupPhase) s = autoSetupAll(ctx, s); n++; }
    expect(phasingSide(s.pos)).toBe(side); expect(currentStep(s.pos).id).toBe(id);
    return s;
  };
  const anyHex = hexes[0]!.id as string;
  it('1941년 12월 전·남의 단계에는 선언 못 함', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-5-1'))); // 1941년 10월
    s = toStep(s, 'allied', 'mv.move');
    expect(massiveProblem(s)).toMatch(/남은 대규모 공세가 없음/); // 5.1에는 마커가 없다
    cbMarkers(s).massive!.left = 4;
    expect(massiveProblem(s)).toMatch(/12월 1일/);
    expect(CBGB2_RULES.hexActions!(s, map, anyHex)).toEqual([]);
    expect(() => CBGB2_RULES.doHexAction!(s, ctx, 'massive', anyHex)).toThrow(/12월 1일/);
  }, 60000);
  it('선언하면 그 턴 추축 반응 페이즈가 없고 다음 턴은 소련 선공, 추축은 두 번 경보 대대 굴림', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-training-chir-river-battles'))); // 1942년 12월
    s = toStep(s, 'allied', 'mv.move');
    if (s.pos.turn === s.scenario!.startTurn && s.pos.firstPlayer !== 'allied') {
      expect(massiveProblem(s)).toMatch(/첫 턴/);
      s = advanceStep(ctx, autoLoss(ctx, s));
      s = toStep(s, 'allied', 'mv.move');
    }
    const t = s.pos.turn;
    expect(massiveProblem(s)).toMatch(/남은 대규모 공세가 없음/); // 연습 시나리오에는 마커가 없다
    cbMarkers(s).massive!.left = 4;
    expect(massiveProblem(s)).toBeNull();
    expect(CBGB2_RULES.hexActions!(s, map, anyHex)[0]).toMatchObject({ id: 'massive', label: '대규모 공세 선언 (남은 4회)' });
    s = CBGB2_RULES.doHexAction!(s, ctx, 'massive', anyHex);
    expect(massiveProblem(s)).toMatch(/진행 중/);
    expect(CBGB2_RULES.hexActions!(s, map, anyHex)[0]!.disabled).toMatch(/진행 중/);
    // 이동 → 포격 → 보급 → (반응 건너뜀) → 전투
    const seen: string[] = [];
    while (s.pos.turn === t && phasingSide(s.pos) === 'allied') { s = advanceStep(ctx, autoLoss(ctx, s)); seen.push(currentStep(s.pos).id); }
    expect(seen).toContain('cb.barrage');
    expect(seen.some((x) => x.startsWith('re.'))).toBe(false);
    expect(s.log.some((l) => /건너뜀: 반응 페이즈/.test(l))).toBe(true);
    // 다음 턴: 굴림 없이 소련 선공, 다음 턴에도 선언 불가(진행 중), 그 다음 턴은 가능
    while (!(s.pos.turn === t + 1 && s.pos.playerTurn === 1)) s = advanceStep(ctx, autoLoss(ctx, s));
    expect(s.pos.firstPlayer).toBe('allied');
    expect(s.firstPlayerRolls).toBeUndefined();
    s = toStep(s, 'allied', 'mv.move');
    expect(s.pos.turn).toBe(t + 1);
    expect(massiveProblem(s)).toMatch(/진행 중/);
    // 둘째 턴에는 반응 페이즈가 있다
    s = toStep(s, 'allied', 're.move');
    expect(s.pos.turn).toBe(t + 1);
    while (s.pos.turn < t + 3) s = advanceStep(ctx, autoLoss(ctx, s));
    expect(s.log.filter((l) => /경보 대대 굴림 \(2\.6e\)/.test(l)).length).toBe(2);
    expect(cbMarkers(s).massive).toMatchObject({ turns: [t], alertRolls: 0, left: 3 });
    s = toStep(s, 'allied', 'mv.move');
    expect(massiveProblem(s)).toBeNull();
  }, 120000);
  it('남은 횟수는 시나리오 파일의 마커 수', () => {
    expect(cbMarkers(build('cbgb2-gbii-7-1')).massive).toMatchObject({ left: 4, turns: [] });
    expect(cbMarkers(build('cbgb2-gbii-7-4')).massive).toMatchObject({ left: 3 });
    expect(cbMarkers(build('cbgb2-gbii-5-1')).massive).toMatchObject({ left: 0 });
  });
  it('11월 19일 시나리오는 대규모 공세 도중에 시작: 반응 없음, 비행 날씨는 소련이 고름, 다음 턴 소련 선공', () => {
    const b = build('cbgb2-gbii-7-8');
    expect(cbMarkers(b).massive).toMatchObject({ left: 2, turns: [b.scenario!.startTurn], alertRolls: 2, atStart: true });
    let s = autoSetupAll(ctx, beginGame(ctx, b));
    s = toStep(s, 'allied', 'reinforcement');
    expect(s.pos.turn).toBe(b.scenario!.startTurn);
    expect(s.weather).toMatch(/비행 정상 .*소련이 고름/);
    const act = CBGB2_RULES.hexActions!(s, map, anyHex);
    expect(act[0]).toMatchObject({ id: 'flight' });
    s = CBGB2_RULES.doHexAction!(s, ctx, 'flight', anyHex);
    expect(cbWeatherParse(s.weather)!.limited).toBe(true);
    s = CBGB2_RULES.doHexAction!(s, ctx, 'flight', anyHex);
    expect(cbWeatherParse(s.weather)!.limited).toBe(false);
    s = toStep(s, 'allied', 'mv.move');
    expect(massiveProblem(s)).toMatch(/진행 중/);
    expect(() => CBGB2_RULES.doHexAction!(s, ctx, 'flight', anyHex)).toThrow(/첫 턴/);
    const t = s.pos.turn;
    const seen: string[] = [];
    while (s.pos.turn === t && phasingSide(s.pos) === 'allied') { s = advanceStep(ctx, autoLoss(ctx, s)); seen.push(currentStep(s.pos).id); }
    expect(seen.some((x) => x.startsWith('re.'))).toBe(false);
    while (!(s.pos.turn === t + 1 && s.pos.playerTurn === 1)) s = advanceStep(ctx, autoLoss(ctx, s));
    expect(s.pos.firstPlayer).toBe('allied');
  }, 180000);
  it('네 번 쓰면 끝', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-training-chir-river-battles')));
    s = toStep(s, 'allied', 'mv.move');
    cbMarkers(s).massive = { turns: [1, 2, 3, 4], alertRolls: 0, left: 0 };
    expect(massiveProblem(s)).toMatch(/남은 대규모 공세가 없음/);
    expect(CBGB2_RULES.hexActions!(s, map, anyHex)).toEqual([]);
  }, 60000);
});

describe('Case Blue 날씨의 지형 효과', () => {
  installCbWeatherTerrain(map);
  const wx = (north: number, south: number) => cbWeatherText({ north, south, limited: false });
  const only = (t: string, zone: string) => hexes.find((h) => h.terrains.length === 1 && h.terrains[0] === t && h.zone?.startsWith(zone) && h.neighbors.length === 6)!;
  const cost = (id: string, m: 'leg' | 'truck' | 'track', weather: string, side: 'axis' | 'allied' = 'axis') => map.moveEntry('hex', map.hex(id)!.terrains[0]!, m, id, { weather, side });

  it('진창: 개활지 트럭 8 / All, 궤도는 독일—소련 값', () => {
    const o = only('open', 'GB').id;
    expect(cost(o, 'truck', wx(0, 0))).toBe(1);
    expect(cost(o, 'truck', wx(1, 0))).toBe(8);
    expect(cost(o, 'track', wx(1, 0))).toBe(3);
    expect(cost(o, 'truck', wx(2, 1))).toBe('All');
    expect(cost(o, 'track', wx(2, 1), 'axis')).toBe(8);
    expect(cost(o, 'track', wx(2, 1), 'allied')).toBe(3);
    expect(cost(o, 'leg', wx(2, 1))).toBe(3);
    // 숲: 진창이면 독일 궤도는 못 들어가고(P) 소련 궤도는 All
    const hw = only('heavywoods', 'GB').id;
    expect(cost(hw, 'track', wx(2, 1), 'axis')).toBe('P');
    expect(cost(hw, 'track', wx(2, 1), 'allied')).toBe('All');
  });

  it('북부와 남부가 따로', () => {
    const n = only('open', 'GB').id, s = only('open', 'CB').id;
    const w = wx(2, 1); // 북부 진창, 남부 약한 진창
    expect(cost(n, 'leg', w)).toBe(3);
    expect(cost(s, 'leg', w)).toBe(2);
    expect(cost(s, 'truck', w)).toBe(8);
  });

  it('결빙: 늪과 하천', () => {
    const sw = only('swamp', 'GB').id;
    expect(cost(sw, 'truck', wx(0, 0))).toBe('P');
    expect(cost(sw, 'truck', wx(3, 1))).toBe('P');   // 약한 결빙은 그대로
    expect(cost(sw, 'truck', wx(4, 3))).toBe(6);     // 보통 결빙: 늪 결빙
    expect(map.moveEntry('line', 'majorRiver', 'truck', sw, { weather: wx(4, 3) })).toBe('P');
    expect(map.moveEntry('line', 'majorRiver', 'truck', sw, { weather: wx(5, 4) })).toBe('+6');
    expect(map.moveEntry('line', 'minorRiver', 'leg', sw, { weather: wx(4, 3) })).toBe('ne');
  });

  it('이동 범위가 진창에서 줄어든다', () => {
    const s = beginGame(ctx, build('cbgb2-gbii-5-1'));
    const u = s.units.find((x) => x.side === 'axis' && onMap(x) && x.faces.combat?.mobility === 'track')!;
    s.weather = wx(0, 0);
    const dry = reachable(s, map, [u], 'movement').size;
    s.weather = wx(2, 1);
    const mud = reachable(s, map, [u], 'movement').size;
    expect(mud).toBeLessThan(dry);
    expect(mud).toBeGreaterThan(0);
  });
});

/** 자동 진행: 손실·받은 보급에 더해, 증원 페이즈에 남은 증원을 자동 배치 (13.6 — 다 놓아야 넘어간다) */
function autoLoss(c: Ctx, s: GameState): GameState {
  let t = baseAutoLoss(c, s);
  const side = phasingSide(t.pos);
  if (side && !t.setupPhase && currentStep(t.pos).id === 'reinforcement' && CBGB2_RULES.blockAdvance!(t, c)) t = applyCommand(c, t, cmd('autoArrivals', side));
  return t;
}

/** 그 진영의 증원 페이즈로 옮긴다 (단계 처리 없이 자리만 — 증원은 증원 페이즈에만 놓으므로) */
function atReinf(s: GameState, side: 'axis' | 'allied'): void {
  let p: GameState['pos'] = { ...s.pos, playerTurn: s.pos.firstPlayer === side ? 1 : 2, stepIndex: 0 };
  for (let i = 0; i < 40 && currentStep(p).id !== 'reinforcement'; i++) p = nextPos(p);
  s.pos = p;
}

function build(id: string): GameState {
  return buildCbgb2Scenario(read<any>(`${D}scenarios/${id}.json`), counters, map, { seed: 11 });
}

describe('Case Blue + GBII 시나리오', () => {
  for (const e of index) {
    it(`${e.id}: 배치`, () => {
      const s = build(e.id);
      const on = s.units.filter(onMap);
      expect(on.length).toBeGreaterThan(20);
      for (const u of on) {
        expect(map.hex(u.hex!), `${u.name} ${u.hex}`).toBeTruthy();
        expect(u.faces.move.ma).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(u.faces.move.strength)).toBe(true);
      }
      // 양 진영이 모두 지도에 있다
      expect(new Set(on.map((u) => u.side)).size).toBe(2);
      for (const b of s.airbases) expect(map.hex(b.hex)).toBeTruthy();
    });
  }

  it('GBII 5.1: 규칙서 배치와 대조 (C27.26 3군 사령부, C23.34 10-0-1 보병사단)', () => {
    const s = build('cbgb2-gbii-5-1');
    const at = (h: string) => s.units.filter((u) => u.hex === h).map((u) => u.name);
    expect(at('GB C27.26')).toContain('Sv 3 Army');
    const d260 = s.units.find((u) => u.name === 'Sv 260 RD')!;
    expect(d260.hex).toBe('GB C23.34');
    expect([d260.faces.combat!.strength, d260.ar, d260.faces.combat!.ma]).toEqual([10, 0, 1]);
    expect(s.pos.turn).toBe(cbTurn(1941, 10, 1));
    expect(s.dumps.filter((d) => d.hex === 'GB C27.26').reduce((a, d) => a + d.tokens, 0)).toBe(16); // 4 SP
    expect(s.airbases.some((b) => b.hex === 'GB C28.32' && b.level === 1 && b.side === 'allied')).toBe(true);
  });

  it('GBII 5.1: 이동 범위와 보급선', () => {
    const s0 = build('cbgb2-gbii-5-1');
    const s = beginGame(ctx, s0);
    const u = s.units.find((x) => x.side === 'axis' && onMap(x) && x.faces.combat && x.faces.combat.mobility === 'track')!;
    const r = reachable(s, map, [u], 'movement');
    expect(r.size).toBeGreaterThan(3);
    const sv = s.units.find((x) => x.name === 'Sv 3 Army')!;
    expect(typeof inTraceSupply(s, ctx, sv)).toBe('boolean');
  });

  it('플레이 구역: GBII 5.1은 지도 C만, 구역 밖은 진입 금지·보급원 아님', () => {
    const s = beginGame(ctx, build('cbgb2-gbii-5-1'));
    // 구역 = 지도 C와, 맨 윗줄 xx.35(위쪽 지도 B의 xx.01로 이름 붙은 헥스)
    const inC = (h: string) => !CBGB2_RULES.forbiddenHex!('axis', h, s) && /^(GB [BC]|EatG A)/.test(h);
    for (const u of s.units.filter(onMap)) expect(inC(u.hex!), u.name).toBe(true);
    expect(CBGB2_RULES.forbiddenHex!('axis', 'GB B10.10')).toBe(true);
    expect(CBGB2_RULES.forbiddenHex!('axis', 'GB C10.10')).toBe(false);
    for (const side of ['axis', 'allied'] as const) {
      const src = CBGB2_RULES.supplySources(s, map, side);
      expect(src.length, side).toBeGreaterThan(0);
      for (const h of src) expect(inC(h), h).toBe(true);
    }
    // 서쪽 가장자리가 추축, 동쪽 가장자리가 소련
    const ax = CBGB2_RULES.supplySources(s, map, 'axis').map((h) => map.hex(h)!.px.x), sv = CBGB2_RULES.supplySources(s, map, 'allied').map((h) => map.hex(h)!.px.x);
    expect(Math.max(...ax)).toBeLessThan(Math.min(...sv));
    // 전체 지도 시나리오로 바꾸면 제한이 풀린다
    beginGame(ctx, build('cbgb2-cb-7-1-7-2'));
    expect(CBGB2_RULES.forbiddenHex!('axis', 'GB B10.10')).toBe(false);
  });

  it('1.8 증원 진입: 증원 박스의 유닛은 진입 헥스(받은 SP를 놓는 곳과 같다)로만 — 아직 오지 않은 유닛·다른 헥스는 안 된다', () => {
    expect(ARRIVAL_BOX).toEqual(CB_ARRIVAL_BOX);
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    for (const side of ['axis', 'allied'] as const) {
      const box = s.units.filter((u) => u.side === side && u.hex === ARRIVAL_BOX[side] && !u.dead);
      const later = box.find((u) => u.arrivesTurn !== undefined)!;
      expect(later, side).toBeTruthy();
      // 증원 페이즈가 아니면 놓을 곳이 없고, 놓으려 하면 거절 (13.6)
      const now = s.units.find((x) => x.id === later.id)!; const when = now.arrivesTurn; now.arrivesTurn = undefined;
      atReinf(s, side === 'axis' ? 'allied' : 'axis');
      expect(CBGB2_RULES.boxes!.exitTargets(s, ctx, [now.id], [])).toEqual([]);
      expect(() => applyCommand(ctx, s, cmd('boxToMap', [now.id], [], s.units.find((x) => x.side === side && onMap(x))!.hex!))).toThrow(/증원은 자기 증원 페이즈에만 놓음 \(13\.6/);
      now.arrivesTurn = when;
      atReinf(s, side);
      // 아직 오지 않은 유닛은 증원 박스 규칙의 대상이 아니다
      expect(isArrivalPick(s, [later.id])).toBe(false);
      expect(CBGB2_RULES.boxes!.exitTargets(s, ctx, [later.id], [])).toBeNull();
      // 도착한 것으로 만들면: 놓을 곳 = 그 진영의 진입 헥스
      const u = s.units.find((x) => x.id === later.id)!; u.arrivesTurn = undefined;
      const hx = CBGB2_RULES.boxes!.exitTargets(s, ctx, [u.id], [])!;
      expect(hx.length, side).toBeGreaterThan(0);
      expect(hx).toEqual(arrivalTargets(s, map, [u.id]));
      expect(new Set(hx)).toEqual(new Set(CBGB2_RULES.replEntryHexes!(s, ctx, side)!.filter((h) => map.isLand(h))));
      expect(hx.every((h) => !s.units.some((x) => x.side !== side && x.hex === h && !x.dead))).toBe(true);
      // 진입 헥스가 아닌 곳은 거절, 진입 헥스에는 놓인다
      const other = s.units.find((x) => x.side === side && onMap(x) && !hx.includes(x.hex!))!;
      expect(() => applyCommand(ctx, s, cmd('boxToMap', [u.id], [], other.hex!))).toThrow(/증원 진입 헥스가 아님.*1\.8/);
      s = applyCommand(ctx, s, cmd('boxToMap', [u.id], [], hx[0]!));
      expect(s.units.find((x) => x.id === u.id)!.hex).toBe(hx[0]);
      // 두 진영을 섞어 고르면 증원 박스 규칙이 아니다
      const mine = s.units.find((x) => x.side === side && x.hex === ARRIVAL_BOX[side])!, theirs = s.units.find((x) => x.side !== side && x.hex === ARRIVAL_BOX[x.side])!;
      mine.arrivesTurn = undefined; theirs.arrivesTurn = undefined;
      expect(isArrivalPick(s, [mine.id, theirs.id])).toBe(false);
    }
  });

  it('열차포(RR Arty)는 철도 헥스에만: 자유 배치의 초록 헥스·직접 놓기·자동으로 놓기, 증원 진입 헥스도 — 철도 공병·NKVD 철도 경비 연대는 아니다', () => {
    expect(['Sv RR Arty Rgt', 'Ge 459 RR Arty Bn', 'Ge Dora RR Arty', 'Ge Odin RR Mortar Arty', 'Ge Thor RR Mortar Arty (v2)'].every((name) => cbRailBound({ name }))).toBe(true);
    expect(['Ge I/1 RR Bn', 'Sv 53 NKVD RR Sec Rgt', 'Sv Arty Bde', 'Ge Bryansk Train'].some((name) => cbRailBound({ name }))).toBe(false);
    const onRail = (h: string) => map.neighbors(h).some((n) => !!map.side(h, n)?.railroad);
    // 자유 배치 박스에 열차포가 있는 시나리오를 찾아, 놓을 수 있는 곳과 자동 배치 결과를 본다
    let seen = 0;
    for (const e of index) {
      let s = beginGame(ctx, build(e.id));
      for (let guard = 0; guard < 2 && s.setupPhase; guard++) {
        const side = s.setupPhase.order[s.setupPhase.idx]!;
        const rr = freeSetupLeft(s, side).filter(cbRailBound);
        if (rr.length) {
          seen++;
          const hx = CBGB2_RULES.boxes!.exitTargets(s, ctx, [rr[0]!.id], [])!;
          expect(hx.length, e.id).toBeGreaterThan(0);
          expect(hx.every(onRail), e.id).toBe(true);
          const off = s.units.find((u) => u.side === side && onMap(u) && !onRail(u.hex!))!;
          expect(freeSetupProblem(s, map, rr[0]!, off.hex!), e.id).toMatch(/열차포는 철도 헥스에만/);
          const t = CBGB2_RULES.titleTrays!(s, side).find((x) => x.unitIds.includes(rr[0]!.id))!;
          s = applyCommand(ctx, s, cmd('titleCmd', t.auto!.cmd, ...(t.auto!.args as Array<string | number>)));
          for (const u of rr) { const now = s.units.find((x) => x.id === u.id)!; expect(onMap(now) && onRail(now.hex!), `${e.id} ${u.name} → ${now.hex}`).toBe(true); }
        }
        s = autoSetupAll(ctx, s);
      }
    }
    expect(seen).toBeGreaterThan(0);
    // 증원 박스의 열차포: 진입 헥스 가운데 철도 헥스만
    const g = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    const rr = g.units.find((u) => u.side === 'allied' && u.hex === ARRIVAL_BOX.allied && cbRailBound(u))!, other = g.units.find((u) => u.side === 'allied' && u.hex === ARRIVAL_BOX.allied && !cbRailBound(u) && u.kind !== 'transport')!;
    expect([rr, other].every(Boolean)).toBe(true);
    rr.arrivesTurn = undefined; other.arrivesTurn = undefined;
    atReinf(g, 'allied');
    const a = CBGB2_RULES.boxes!.exitTargets(g, ctx, [rr.id], [])!, b = CBGB2_RULES.boxes!.exitTargets(g, ctx, [other.id], [])!;
    expect(a.length).toBeGreaterThan(0);
    expect(a.every(onRail)).toBe(true);
    expect(b.length).toBeGreaterThan(a.length);
    const noRail = b.find((h) => !onRail(h))!;
    expect(() => applyCommand(ctx, g, cmd('boxToMap', [rr.id], [], noRail))).toThrow(/열차포는 철도 헥스에만/);
  }, 120000);

  it('대도시 헥스의 지형: 자동 분류가 붉은 도시 그림을 늪으로 읽은 것을 덧씌워 고친다 — 모스크바·하리코프·스탈린그라드·보로네시·폴타바는 대도시이고 늪이 아니다', () => {
    const major = [...MOSCOW, ...KHARKOV.slice(0, 4), ...STALINGRAD.slice(0, 5), 'GB F6.05', 'GB F7.05', 'EatG A11.19'];
    for (const id of major) {
      const h = map.hex(id)!;
      expect(h.features.settlement, id).toBe('majorCity');
      expect(h.terrains.includes('swamp'), id).toBe(false);
      expect(h.terrains.length, id).toBeGreaterThan(0);
    }
    // 아스트라한의 두 헥스는 회색 시가지 (둘레는 실제 늪이라 지형은 그대로)
    expect(['CB H59.18', 'CB H60.18'].map((id) => map.hex(id)!.features.settlement)).toEqual(['minorCity', 'minorCity']);
    // 도보 유닛이 모스크바 대도시 헥스로 들어가는 비용이 늪(도보 2 이상)이 아니다
    const tt = map.terrain.hexTerrain as Record<string, { move: Record<string, number | string> }>;
    const cost = Math.max(...map.hex('GB E1.28')!.terrains.map((t) => Number(tt[t]!.move['leg'])));
    expect(cost).toBeLessThan(Number(tt['swamp']!.move['leg']));
  });

  it('소련 보충표의 수정: 독일이 모스크바를 가지면 주사위 −3, 바스쿤차크·아스트라한을 점령하면 항공 보충 −1', () => {
    const feat = CB_FEATURES.find((f) => f.name.startsWith('1.13'))!;
    const roll = (prep: (s: GameState) => void, seed: number) => { const s = build('cbgb2-cb-7-3-7-4'); s.rng = { ...s.rng, seed } as typeof s.rng; prep(s); cbTakeRollSteps(); const lines = feat.beforeArrivals!(s, 'allied'); return { s, lines, step: cbTakeRollSteps()[0]! }; };
    // 모스크바 함락: 굴림 단계의 수정에 −3이 보인다
    const fall = (s: GameState) => { cbMarkers(s).control = { ...(cbMarkers(s).control ?? {}), ...Object.fromEntries(MOSCOW.map((h) => [h, 'axis' as const])) }; };
    const a = roll(() => undefined, 5), b = roll(fall, 5);
    expect(a.step.mod).not.toMatch(/모스크바/);
    expect(b.step.mod).toMatch(/−3\(모스크바 함락\)/);
    expect(a.step.dice).toEqual(b.step.dice);
    // 항공 보충 −1: 항공 보충이 나오는 씨앗을 찾아, 아스트라한을 독일이 가진 판과 견준다
    const take = (s: GameState) => { cbMarkers(s).control = { ...(cbMarkers(s).control ?? {}), 'CB H59.18': 'axis' }; };
    let seen = false;
    for (let seed = 1; seed < 60 && !seen; seed++) {
      const x = roll(() => undefined, seed), y = roll(take, seed);
      if (x.s.repls.allied.air < 1) continue;
      seen = true;
      expect(y.s.repls.allied.air).toBe(x.s.repls.allied.air - 1);
      expect(y.lines.some((l) => /^※ 항공 보충 −1: 독일이 아스트라한을 점령/.test(l))).toBe(true);
      expect(x.lines.some((l) => /항공 보충 −1/.test(l))).toBe(false);
    }
    expect(seen).toBe(true);
  });

  it('1.5a 주공: 전체 캠페인에서는 달의 마지막 턴에 다음 달 주공을 정할 수 있다 — 그 달부터 보급 상태 +2와 철도 보너스가 옮겨 간다. 작은 판은 도착표대로', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-1-7-2')));
    expect(cbFullCampaign(s)).toBe(true);
    // 정하기 전에는 도착표의 역사적 주공 (1941년 10월: 두 진영 모두 GBII)
    expect([cbMainEffortOf(s, 'axis'), cbMainEffortOf(s, 'allied')]).toEqual(['GBII', 'GBII']);
    // 달의 마지막 턴이 아니면 할 일도 없고 정할 수도 없다
    atReinf(s, 'axis');
    expect(mainEffortTodo(s)).toEqual([]);
    expect(() => applyCommand(ctx, s, cmd('titleCmd', MAIN_EFFORT_CMD, 'axis', 'EatG'))).toThrow(/달의 마지막 턴, 자기 증원 페이즈에/);
    // 10월 29일 추축 증원 페이즈: 다음 달 주공을 EatG로
    s.pos = { ...s.pos, turn: cbTurn(1941, 10, 29) };
    atReinf(s, 'axis');
    const todo = mainEffortTodo(s)[0]!;
    expect(todo.text).toMatch(/추축 주공 \(1\.5a\): 지금 GBII \(중부\) · 다음 달 GBII \(중부\) \(그대로\)/);
    expect(todo.buttons.map((b) => b.args[1])).toEqual(['GBII', 'EatG', 'CB']);
    const railBefore = CBGB2_RULES.railCap!(s, 'axis');
    s = applyCommand(ctx, s, cmd('titleCmd', MAIN_EFFORT_CMD, 'axis', 'EatG'));
    expect(cbMainEffortOf(s, 'axis')).toBe('GBII'); // 이번 달은 그대로
    expect(cbMainEffortNext(s, 'axis')).toBe('EatG');
    expect(CBGB2_RULES.railCap!(s, 'axis')).toBe(railBefore);
    expect(mainEffortTodo(s)[0]!.text).toMatch(/다음 달 EatG \(남부\) — 바꾸려면/);
    // 11월 1일부터 EatG. 소련은 정하지 않았으니 도착표대로 GBII
    s.pos = { ...s.pos, turn: cbTurn(1941, 11, 1) };
    expect(cbMainEffortOf(s, 'axis')).toBe('EatG');
    expect(cbMainEffortOf(s, 'allied')).toBe('GBII');
    // 세 세트를 다 쓰면 주공이 어디든 보급 상태 +2·철도 보너스는 받는다 — 값은 같고, 보충의 세트 배정(주사위 6)이 달라진다
    expect(CBGB2_RULES.railCap!(s, 'axis')).toBe(cbRailCap('axis', ['GBII', 'EatG', 'CB'], 1941, 11, false, 'EatG'));
    // 한 번 정하면 그 뒤로는 도착표를 따르지 않고 그대로 남는다 (1942년 6월의 역사적 주공은 EatG — 정해 둔 CB가 유지되는지)
    s.pos = { ...s.pos, turn: cbTurn(1941, 11, 29) };
    atReinf(s, 'axis');
    s = applyCommand(ctx, s, cmd('titleCmd', MAIN_EFFORT_CMD, 'axis', 'CB'));
    s.pos = { ...s.pos, turn: cbTurn(1942, 6, 5) };
    expect(cbMainEffortOf(s, 'axis')).toBe('CB');
    // 상대 차례에는 정할 수 없다
    s.pos = { ...s.pos, turn: cbTurn(1942, 6, 29) };
    atReinf(s, 'allied');
    expect(() => applyCommand(ctx, s, cmd('titleCmd', MAIN_EFFORT_CMD, 'axis', 'GBII'))).toThrow(/자기 증원 페이즈에/);
    // 작은 판(GBII만): 도착표의 주공을 따른다 — 할 일도 명령도 없다
    const g = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    g.pos = { ...g.pos, turn: cbTurn(1941, 10, 29) };
    atReinf(g, 'axis');
    expect(cbFullCampaign(g)).toBe(false);
    expect(mainEffortTodo(g)).toEqual([]);
    expect(() => applyCommand(ctx, g, cmd('titleCmd', MAIN_EFFORT_CMD, 'axis', 'EatG'))).toThrow(/전체 캠페인에서만/);
  });

  it('1.12g 열차포: 자기 이동 페이즈에 아군 철도를 따라 거리 제한 없이 — 수송량을 쓰지 않고, RR 면이 되었다가 정리 페이즈에 되돌아온다', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    const gunOf = (t: GameState) => t.units.find((u) => u.side === 'allied' && /RR Arty/.test(u.name) && onMap(u))!;
    expect(gunOf(s)).toBeTruthy();
    // 소련 이동 페이즈가 아니면 버튼도 없고 명령도 거부
    expect(CBGB2_RULES.titleTodos!(s, ctx).some((t) => /열차포/.test(t.text))).toBe(false);
    for (let i = 0; i < 80 && !(phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'mv.move'); i++) s = advanceStep(ctx, autoLoss(ctx, s));
    expect(currentStep(s.pos).id).toBe('mv.move');
    const gun = gunOf(s), from = gun.hex!;
    const todo = CBGB2_RULES.titleTodos!(s, ctx).find((t) => /열차포/.test(t.text))!;
    expect(todo.side).toBe('allied');
    const btn = todo.more!.buttons.find((b) => b.args[0] === gun.id)!;
    const pick = btn.args[1] as { pick: string; hexes: string[] };
    expect(pick.pick).toBe('hex');
    // 갈 수 있는 곳은 모두 철도 헥스, 멀리까지 (이동력 0인데도)
    expect(pick.hexes.length).toBeGreaterThan(20);
    expect(pick.hexes.every((h) => map.neighbors(h).some((n) => map.side(h, n)?.railroad))).toBe(true);
    const far = pick.hexes.reduce((a, b) => (hexDistance(from, b) > hexDistance(from, a) ? b : a));
    expect(hexDistance(from, far)).toBeGreaterThan(5);
    const used = s.railCapUsed.allied;
    // 철도가 없는 헥스로는 못 간다
    const off = hexes.find((h) => h.id.startsWith('GB ') && !map.neighbors(h.id).some((n) => map.side(h.id, n)?.railroad))!.id;
    expect(() => applyCommand(ctx, s, cmd('titleCmd', RAILGUN_CMD, gun.id, off))).toThrow(/아군 철도로 이어지지 않음/);
    s = applyCommand(ctx, s, cmd('titleCmd', RAILGUN_CMD, gun.id, far));
    const g2 = s.units.find((u) => u.id === gun.id)!;
    expect(g2.hex).toBe(far);
    expect(g2.orientation).toBe('move'); // RR 면: 포격력 0
    expect(g2.moved).toBe(true);
    expect(s.railCapUsed.allied).toBe(used);
    expect(() => applyCommand(ctx, s, cmd('titleCmd', RAILGUN_CMD, gun.id, from))).toThrow(/이미 움직였음/);
    // 정리 페이즈에 포격 면으로
    for (let i = 0; i < 40 && currentStep(s.pos).id !== 'cleanup'; i++) s = advanceStep(ctx, autoLoss(ctx, s));
    expect(s.units.find((u) => u.id === gun.id)!.orientation).toBe('combat');
    expect(cbMarkers(s).railGunsMoved).toEqual([]);
  });

  it('21.10 보급 캐시 수 (변경 노트): GBII만 3, EatG만 2, Case Blue나 지도 세트를 여럿 쓰는 판은 1', () => {
    const n = (id: string) => CBGB2_RULES.supplyCaches!(build(id));
    const sets = (id: string) => (build(id).scenario as { mapSets?: string[] } | undefined)?.mapSets ?? [];
    expect(sets('cbgb2-gbii-7-1')).toEqual(['GBII']);
    expect(n('cbgb2-gbii-7-1')).toBe(3);
    for (const id of ['cbgb2-cb-6-2', 'cbgb2-cb-7-9', 'cbgb2-cb-7-1-7-2', 'cbgb2-cb-7-3-7-4']) {
      const st = sets(id) as string[];
      expect(n(id), id).toBe(st.length === 1 && st[0] === 'GBII' ? 3 : st.length === 1 && st[0] === 'EatG' ? 2 : 1);
    }
  });

  it('1.12h 도라: 전투 모드는 조건(하차 가능 헥스·RR 대대와 4턴·1 SP)을 채워 버튼으로만, 전투 페이즈에 69-116 칸 고정으로 쏘고 진지를 깎는다', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const dora = s.units.find((u) => u.name === 'Ge Dora RR Arty' && onMap(u))!;
    expect(dora).toBeTruthy();
    const other = s.units.find((u) => u.side === 'axis' && u.kind === 'artillery' && onMap(u) && u !== dora)!;
    // 보통 뒤집기로는 전투 모드가 못 된다 (다른 유닛·이동 모드로는 상관없음)
    expect(CBGB2_RULES.orientBlocked!(s, dora, 'combat')).toMatch(/1\.12h/);
    expect(CBGB2_RULES.orientBlocked!(s, dora, 'move')).toBeNull();
    expect(CBGB2_RULES.orientBlocked!(s, other, 'combat')).toBeNull();
    // 포격표 칸: 전투 모드의 도라 혼자면 69 고정·칸 이동 없음, 다른 포병은 훅이 나서지 않는다
    dora.orientation = 'combat';
    const tgt = map.neighbors(dora.hex!)[0]!;
    expect(CBGB2_RULES.barrageColumn!(s, { side: 'axis', firers: [dora], hex: tgt, target: 'units' })).toMatchObject({ strength: 69, noShifts: true });
    expect(CBGB2_RULES.barrageColumn!(s, { side: 'axis', firers: [other], hex: tgt, target: 'units' })).toBeNull();
    // 쏘는 때: 전투 페이즈의 포격 단계에만, 혼자서만
    const stepTo = (id: string) => { let p = { ...s.pos, playerTurn: s.pos.firstPlayer === 'axis' ? 1 : 2, stepIndex: 0 } as GameState['pos']; for (let i = 0; i < 60 && currentStep(p).id !== id; i++) p = nextPos(p); s.pos = p; expect(currentStep(s.pos).id).toBe(id); };
    stepTo('mv.move');
    expect(CBGB2_RULES.barrageBlocked!(s, { side: 'axis', firers: [dora], hex: tgt })).toMatch(/전투 페이즈에만/);
    stepTo('cb.barrage');
    expect(CBGB2_RULES.barrageBlocked!(s, { side: 'axis', firers: [dora], hex: tgt })).toBeNull();
    expect(CBGB2_RULES.barrageBlocked!(s, { side: 'axis', firers: [dora, other], hex: tgt })).toMatch(/혼자/);
    dora.orientation = 'move';
    expect(CBGB2_RULES.barrageBlocked!(s, { side: 'axis', firers: [dora], hex: tgt })).toMatch(/전투 모드일 때만/);
    expect(CBGB2_RULES.barrageColumn!(s, { side: 'axis', firers: [dora], hex: tgt, target: 'units' })).toBeNull();
    // 숫자 결과만큼 진지 레벨을 깎는다 (0이 되면 없어진다), 숫자 결과가 아니면 그대로
    s.hedgehogs = s.hedgehogs.filter((h) => h.hex !== tgt);
    s.hedgehogs.push({ ...(s.hedgehogs[0] ?? { side: 'allied' }), hex: tgt, level: 3, side: 'allied' } as GameState['hedgehogs'][number]);
    const after = (steps: number) => CBGB2_RULES.afterBarrage!(s, ctx, { side: 'axis', firers: [dora], hex: tgt, target: 'units', result: steps ? String(steps) : 'DG', steps });
    expect(after(0)).toBeUndefined();
    expect(after(2)!.join(' ')).toMatch(/진지 레벨 2 깎음/);
    expect(s.hedgehogs.find((h) => h.hex === tgt)!.level).toBe(1);
    after(2);
    expect(s.hedgehogs.some((h) => h.hex === tgt)).toBe(false);
    expect(CBGB2_RULES.afterBarrage!(s, ctx, { side: 'axis', firers: [other], hex: tgt, target: 'units', result: '1', steps: 1 })).toBeUndefined();
    // 전투 모드로 바꾸기: 추축 이동 페이즈, 하차 가능 헥스, RR 대대와 4턴, 1 SP
    stepTo('mv.move');
    const home = [...railCargoNet(s, ctx, 'axis').detrainable].find((h) => !s.units.some((u) => u.hex === h))!;
    expect(home).toBeTruthy();
    dora.hex = home; dora.moved = false;
    const feat = CB_FEATURES.find((f) => f.name.startsWith('1.12g'))!;
    feat.onStepEnter!(s);
    expect(doraProblem(s, ctx)).toMatch(/RR 대대가 같은 헥스에 없음/);
    const rr = s.units.find((u) => /^Ge .* RR Bn$/.test(u.name))!;
    rr.hex = home; rr.dead = false; rr.orientation = 'combat';
    feat.onStepEnter!(s);
    expect(cbMarkers(s).dora).toEqual({ hex: home, since: s.pos.turn });
    expect(doraProblem(s, ctx)).toMatch(/0턴/);
    cbMarkers(s).dora!.since = s.pos.turn - DORA_TURNS;
    s.dumps = s.dumps.filter((d) => d.hex !== home);
    const todoText = () => CBGB2_RULES.titleTodos!(s, ctx).find((t) => /도라/.test(t.text))!;
    if (doraProblem(s, ctx)) { expect(doraProblem(s, ctx)).toMatch(/1 SP에 못 미침/); expect(todoText().buttons.length).toBe(0); }
    s.dumps.push({ id: 'DX', side: 'axis', hex: home, tokens: 8 } as GameState['dumps'][number]);
    expect(doraProblem(s, ctx)).toBeNull();
    expect(todoText().buttons[0]!.cmd).toBe(DORA_CMD);
    const s2 = applyCommand(ctx, s, cmd('titleCmd', DORA_CMD));
    expect(s2.units.find((u) => u.id === dora.id)!.orientation).toBe('combat');
    expect(s2.dumps.filter((d) => d.side === 'axis').reduce((a, d) => a + d.tokens, 0)).toBe(s.dumps.filter((d) => d.side === 'axis').reduce((a, d) => a + d.tokens, 0) - 4);
    expect(CBGB2_RULES.titleTodos!(s2, ctx).some((t) => /도라/.test(t.text))).toBe(false);
    // RR 대대가 떠나면 처음부터
    rr.hex = null;
    feat.onStepEnter!(s);
    expect(cbMarkers(s).dora).toBeUndefined();
  });

  it('1.12h 도라의 실제 포격: 포격력 0인 카운터가 69-116 칸에서 칸 이동 없이 굴린다', () => {
    const s = build('cbgb2-cb-7-3-7-4');
    const dora = s.units.find((u) => u.name === 'Ge Dora RR Arty' && onMap(u))!;
    dora.orientation = 'combat';
    // 추축 유닛과 맞닿은 소련 전투 유닛을 목표로, 도라를 그 5헥스 안의 빈 헥스에
    const tgtU = s.units.find((u) => u.side === 'allied' && onMap(u) && u.kind === 'combat' && map.neighbors(u.hex!).some((n) => s.units.some((x) => x.side === 'axis' && x.hex === n && x.kind === 'combat' && !x.dead)))!;
    expect(tgtU).toBeTruthy();
    const T = tgtU.hex!;
    dora.hex = hexes.find((h) => map.isLand(h.id) && hexDistance(h.id, T) >= 2 && hexDistance(h.id, T) <= 4 && !s.units.some((u) => u.hex === h.id))!.id;
    s.dumps.push({ id: 'DX', side: 'axis', hex: dora.hex, tokens: 200 } as GameState['dumps'][number]);
    let p = { ...s.pos, playerTurn: s.pos.firstPlayer === 'axis' ? 1 : 2, stepIndex: 0 } as GameState['pos'];
    for (let i = 0; i < 60 && currentStep(p).id !== 'cb.barrage'; i++) p = nextPos(p);
    s.pos = p;
    const r = applyCommand(ctx, s, cmd('artillery', [dora.id], T));
    const lb = r.lastBarrage!;
    expect(lb.hex).toBe(T);
    expect(lb.strength).toBe(69);
    expect(lb.shifts.length).toBe(1);
    expect(lb.shifts[0]).toMatch(/도라/);
    expect(lb.startCol).toBe(lb.col);
    expect(lb.col).toMatch(/69/);
    // 이동 페이즈에는 못 쏜다
    for (let i = 0; i < 60 && currentStep(p).id !== 'mv.move'; i++) p = nextPos(p);
    expect(() => applyCommand(ctx, { ...s, pos: p }, cmd('artillery', [dora.id], T))).toThrow();
  });

  it('선택 규칙 6.2a Better Winterized Locomotives: 독일의 1941년 12월–1942년 1월 보급 상태가 10–11월 칸 값 (GBII 4 → 6), 그 밖의 달·소련은 그대로', () => {
    // GBII만, 주공 없이: 10–11월 6, 12–1월 4, 2–3월 5
    const st = (y: number, m: number, w = false) => cbSupplyStatus('axis', ['GBII'], y, m, 1, true, 'GBII', w);
    expect([st(1941, 11), st(1941, 12), st(1942, 1), st(1942, 2)]).toEqual([6, 4, 4, 5]);
    expect([st(1941, 11, true), st(1941, 12, true), st(1942, 1, true), st(1942, 2, true)]).toEqual([6, 6, 6, 5]);
    expect(cbSupplyStatus('allied', ['GBII'], 1941, 12, 1, true, 'GBII', true)).toBe(cbSupplyStatus('allied', ['GBII'], 1941, 12, 1, true, 'GBII'));
  });

  it('3.4e 근위 항공기(전환 대상 기종)는 보통의 항공 보충으로 재건·스텝 회복을 못 한다 — 다른 소련 항공기·추축은 그대로', () => {
    const s = build('cbgb2-gbii-7-1');
    const blocked = (name: string, side: 'axis' | 'allied' = 'allied') => CBGB2_RULES.airRebuildBlocked!(s, { name, side } as any);
    for (const n of ['Sv Gd LaGG.3', 'Sv Gd Yak.7b', 'Sv Gd La.5', 'Sv Gd Yak.9']) expect(blocked(n), n).toMatch(/3\.4e/);
    expect(blocked('Sv LaGG.3')).toBeNull();
    expect(blocked('Sv I.16')).toBeNull();
    expect(blocked('Ge Bf.109f', 'axis')).toBeNull();
  });

  it('3.5f 노동자 경보 부대만으로는 진지를 레벨 1 넘게 못 올린다 — 첫 레벨·다른 유닛과 함께·3.5g 부대는 된다', () => {
    const s = build('cbgb2-gbii-7-1');
    const hex = MOSCOW[0]!;
    s.hedgehogs = s.hedgehogs.filter((h) => h.hex !== hex);
    const w = { id: 'worker-1', side: 'allied', hex } as any, sw = { id: 'swork-1', side: 'allied', hex } as any, other = { id: 'X1', side: 'allied', hex } as any;
    const q = (units: any[], kind = 'hedgehog') => CBGB2_RULES.buildLimit!(s, 'allied', kind as any, hex, units);
    const base = q([other]); // 3.5k 등 다른 제한이 이 헥스에 걸려 있으면 그 결과가 기준
    expect(q([w])).toBe(base); // 레벨 0 → 1은 된다
    s.hedgehogs.push({ hex, side: 'allied', level: 1, changedTurn: 0 } as any);
    const base1 = q([other]);
    if (base1 === null) {
      expect(q([w])).toMatch(/3\.5f/);
      expect(q([w, { ...w, id: 'worker-2' }])).toMatch(/3\.5f/);
      expect(q([w, other])).toBeNull();
      expect(q([sw])).toBeNull();
      expect(q([w], 'newAirbase')).toBe(CBGB2_RULES.buildLimit!(s, 'allied', 'newAirbase', hex, [other]));
    }
    expect(base1 === null || typeof base1 === 'string').toBe(true);
  });

  it('선택 규칙 6.2d Spanish Blue Division: 켠 판에만 스페인 250 보병 사단이 증원으로 온다', () => {
    const feat = CB_FEATURES.find((f) => f.name.startsWith('1.4c'))!;
    const waiting = (s: GameState) => s.units.filter((u) => u.name === 'Sp 250 ID' && u.arrivesTurn !== undefined && !onMap(u)).length;
    const off = build('cbgb2-gbii-7-1');
    expect(waiting(off)).toBe(1);
    // 선택 규칙 기록이 없는 옛 저장은 전과 같게: 사단이 그대로 온다
    const old = structuredClone(off);
    old.optionals = undefined;
    feat.onStepEnter!(old);
    expect(waiting(old)).toBe(1);
    off.optionals = [];
    feat.onStepEnter!(off);
    expect(waiting(off)).toBe(0);
    expect(off.units.some((u) => u.name === 'Sp 250 ID')).toBe(false);
    expect(off.log.some((l) => /6\.2d/.test(l))).toBe(true);
    feat.onStepEnter!(off); // 다시 불러도 그대로 (기록은 한 번)
    expect(off.log.filter((l) => /6\.2d/.test(l)).length).toBe(1);
    const on = build('cbgb2-gbii-7-1');
    on.optionals = ['6.2d'];
    feat.onStepEnter!(on);
    expect(waiting(on)).toBe(1);
  });

  it('1.12b 독일 궤간 구간의 계산 (아직 게임 효과 없음): 종점 마커에서 소련 궤간 쪽 이웃을 찾고, 추축 보급원에서 종점까지만 퍼진다', () => {
    const s = build('cbgb2-gbii-7-1'); // 1941년 10월 1일 — 종점 11개
    const heads = cbMarkers(s).railheads!;
    expect(heads.length).toBe(11);
    // 종점마다 소련 궤간 쪽 이웃이 하나 이상이고, 모두 철도로 이어진 이웃이다
    for (const h of heads) {
      expect(h.soviet.length, h.hex).toBeGreaterThan(0);
      for (const n of h.soviet) expect(!!map.side(h.hex, n)?.railroad, `${h.hex}>${n}`).toBe(true);
    }
    // 예: B14.23은 10시(B13.24)가 독일 쪽, 4시(B15.23)가 소련 쪽
    expect(heads.find((h) => h.hex === 'GB B14.23')!.soviet).toEqual(['GB B15.23']);
    const ge = cbGermanGauge(s, ctx)!;
    // 종점 헥스는 독일 궤간이고, 그 너머 소련 쪽 이웃과 모스크바는 아니다
    for (const h of heads) expect(ge.has(h.hex), h.hex).toBe(true);
    expect(ge.has('GB B15.23')).toBe(false);
    // 스몰렌스크–로슬라블 선은 로슬라블(B16.10) 쪽에만 '소련 쪽' 표시가 있다 — 스몰렌스크에서 들어가도 막다른 가지라 독일 궤간이 아니다
    for (const h of heads) for (const n of h.soviet) expect(ge.has(n), `${h.hex}>${n}`).toBe(false);
    expect(ge.has('GB B15.14')).toBe(false);
    // 독일 궤간 위에 선 소련 유닛이 없다
    expect(s.units.filter((u) => u.side === 'allied' && !u.dead && !!u.hex && ge.has(u.hex)).length).toBe(0);
    expect(MOSCOW.some((h) => ge.has(h))).toBe(false);
    // 독일 궤간은 철도망의 일부일 뿐이다 (판 밖 지도로 돌아 들어가 전부가 되지 않는다)
    const railHexes = hexes.filter((h) => h.id.startsWith('GB ') && map.neighbors(h.id).some((n) => map.side(h.id, n)?.railroad)).length;
    expect(ge.size).toBeGreaterThan(20);
    expect(ge.size).toBeLessThan(railHexes / 2);
    expect([...ge].every((h) => h.startsWith('GB '))).toBe(true);
    // 1942년 이후 판: 마커 없는 선이 고리로 이어져도 전선 너머로 번지지 않는다 (종점의 소련 쪽 이웃에 닿지 않고, 철도망의 절반을 넘지 않는다)
    const late = build('cbgb2-cb-7-7-7-8');
    const lg = cbGermanGauge(late, ctx)!;
    for (const h of cbMarkers(late).railheads!) { expect(lg.has(h.hex), h.hex).toBe(true); for (const n of h.soviet) expect(lg.has(n), `${h.hex}>${n}`).toBe(false); }
    expect(lg.size).toBeLessThan(1500);
    // 작은 판: 종점으로 오는 선이 플레이 구역 밖을 지나도, 종점과 그 독일 쪽 선은 독일 궤간이다 (CB 6.2의 A41.03·A26.05)
    const small = build('cbgb2-cb-6-2');
    const sg = cbGermanGauge(small, ctx)!;
    for (const h of cbMarkers(small).railheads!) {
      expect(sg.has(h.hex), h.hex).toBe(true);
      expect(map.neighbors(h.hex).some((n) => sg.has(n) && !!map.side(h.hex, n)?.railroad), h.hex).toBe(true);
      for (const n of h.soviet) expect(sg.has(n), `${h.hex}>${n}`).toBe(false);
    }
    // 지도 묶음이 겹치는 곳: 선이 쓰지 않는 지도의 헥스를 한 칸 지나도 이어진다 (훈련 Stalingrad Relief의 EatG C8.34 > GB F16.01 > C9.35), 먼 독일 후방도 독일 궤간
    const relief = build('cbgb2-cb-training-stalingrad-relief-operation');
    const rg = cbGermanGauge(relief, ctx)!;
    expect(rg.has('EatG C8.34')).toBe(true);
    expect(rg.has('EatG C10.34')).toBe(true);
    // 종점 기록이 없는 판은 null (궤간을 따지지 않는다)
    const none = build('cbgb2-cb-training-chir-river-battles');
    if (!cbMarkers(none).railheads) expect(cbGermanGauge(none, ctx)).toBeNull();
  });

  it('13.3f·g 철도 공병의 궤간 전환 (아직 게임에 연결하지 않음): 고정한 뒤로는 유닛이 움직여도 그대로, 한 페이즈 4헥스, 적 ZOC·모드·드네프르 다리 제한', () => {
    const s = build('cbgb2-gbii-7-1');
    const before = new Set(cbGermanGauge(s, ctx)!);
    expect(fixGauge(s, ctx)).toBe(true);
    // 고정한 뒤: 소련 유닛을 모두 치워도 독일 궤간은 그대로다
    const saved = s.units.filter((u) => u.side === 'allied').map((u) => [u, u.hex] as const);
    for (const [u] of saved) u.hex = null;
    expect(cbGermanGauge(s, ctx)!.size).toBe(before.size);
    // 독일 철도 공병을 B14.23(종점)에 두고 소련 쪽 선으로 4헥스를 바꾼다
    const rr = s.units.find((u) => u.side === 'axis' && u.railRepair)!;
    expect(rr, '독일 철도 공병').toBeTruthy();
    rr.orientation = 'combat'; rr.mode = null;
    let at = 'GB B14.23', prev = 'GB B13.24';
    const line: string[] = [];
    for (let i = 0; i < 5; i++) {
      const next = map.neighbors(at).find((n) => n !== prev && !!map.side(at, n)?.railroad && !cbGermanGauge(s, ctx)!.has(n) && !line.includes(n))!;
      expect(next, `${at} 다음 철도 헥스`).toBeTruthy();
      line.push(next); prev = at; at = next;
      rr.hex = next;
      if (i < 4) { expect(gaugeConvertProblem(s, ctx, rr, next)).toBeNull(); expect(convertGauge(s, ctx, rr, next)).toBe(true); expect(cbGermanGauge(s, ctx)!.has(next)).toBe(true); }
      else { expect(gaugeConvertProblem(s, ctx, rr, next)).toContain('4헥스'); expect(convertGauge(s, ctx, rr, next)).toBe(false); }
    }
    // 이미 독일 궤간이면 'same', 이동 모드면 안 되고, 철도 공병이 아니면 안 된다
    expect(gaugeConvertProblem(s, ctx, rr, line[0]!)).toBe('same');
    const last = line[4]!;
    s.pos.turn += 1; // 다음 턴: 다시 4헥스
    expect(gaugeConvertProblem(s, ctx, rr, last)).toBeNull();
    rr.orientation = 'move';
    expect(gaugeConvertProblem(s, ctx, rr, last)).toContain('전투 모드');
    rr.orientation = 'combat';
    const inf = s.units.find((u) => u.side === 'axis' && !u.railRepair && !!u.hex)!;
    expect(gaugeConvertProblem(s, ctx, inf, last)).toContain('철도 공병');
    // 적 ZOC: 그 헥스 옆에 전투 모드 소련 유닛이 있으면 못 바꾼다
    const [sov] = saved.find(([u]) => u.orientation === 'combat' && u.mode === null && !u.outOfSupply && !!u.faces.combat?.attackCapable) ?? [];
    if (sov) {
      sov.hex = map.neighbors(last).find((n) => !line.includes(n)) ?? null;
      if (sov.hex) expect(gaugeConvertProblem(s, ctx, rr, last)).toContain('ZOC');
      sov.hex = null;
    }
    // 소련 철도 공병은 독일 궤간을 되돌린다
    const srr = s.units.find((u) => u.side === 'allied' && u.railRepair);
    if (srr) {
      srr.orientation = 'combat'; srr.mode = null; srr.hex = line[0]!;
      rr.hex = null;
      expect(convertGauge(s, ctx, srr, line[0]!)).toBe(true);
      expect(cbGermanGauge(s, ctx)!.has(line[0]!)).toBe(false);
    }
    // 1.12f 드네프르 다리: 1941년 11월 1일 전에는 독일이 넘지 못한다 (CB 7.1+7.2는 10월 시작)
    const cb = build('cbgb2-cb-7-1-7-2');
    const crr = cb.units.find((u) => u.side === 'axis' && u.railRepair)!;
    crr.orientation = 'combat'; crr.mode = null;
    for (const u of cb.units) if (u.side === 'allied') u.hex = null;
    fixGauge(cb, ctx);
    cbMarkers(cb).gaugeGe = cbMarkers(cb).gaugeGe!.filter((h) => h !== 'EatG A14.02');
    expect(gaugeConvertProblem(cb, ctx, crr, 'EatG A14.02')).toContain('드네프르');
    while (cbDate(cb.pos.turn)![1] < 11) cb.pos.turn++;
    expect(gaugeConvertProblem(cb, ctx, crr, 'EatG A14.02')).toBeNull();
  });

  it('1.12b 궤간을 게임에 연결: 시작 때 고정, 자기 궤간의 철도만 쓰고, 철도 공병이 이동 페이즈에 지나간 헥스를 바꾼다 (끈 판·옛 저장은 궤간 없음)', () => {
    const s = build('cbgb2-gbii-7-1');
    // 고정 전(옛 저장)에는 모든 철도를 쓴다
    expect(gaugeUsable(s, 'axis', 'GB B15.23')).toBe(true);
    // 선택 규칙을 끈 판: 고정하지 않는다
    const offGame = build('cbgb2-gbii-7-1');
    offGame.optionals = [];
    expect(gaugeOnStart(offGame, ctx)).toEqual([]);
    expect(cbMarkers(offGame).gaugeGe).toBeUndefined();
    // 켠 판(기본): 시작 때 고정하고 알린다
    expect(gaugeOnStart(s, ctx).join(' ')).toContain('독일 궤간');
    expect(cbMarkers(s).gaugeGe!.length).toBeGreaterThan(100);
    // 종점 B14.23: 독일은 종점까지, 소련은 그 너머부터
    expect(gaugeUsable(s, 'axis', 'GB B14.23')).toBe(true);
    expect(gaugeUsable(s, 'allied', 'GB B14.23')).toBe(false);
    expect(gaugeUsable(s, 'axis', 'GB B15.23')).toBe(false);
    expect(gaugeUsable(s, 'allied', 'GB B15.23')).toBe(true);
    // 철도가 아닌 헥스는 궤간과 상관없다
    const noRail = hexes.find((h) => h.id.startsWith('GB B') && !map.neighbors(h.id).some((n) => map.side(h.id, n)?.railroad))!.id;
    expect(gaugeUsable(s, 'axis', noRail)).toBe(true);
    expect(gaugeUsable(s, 'allied', noRail)).toBe(true);
    // 철도 공병이 이동 페이즈에 B14.23 → B15.23으로 걸어 들어가면 독일 궤간이 된다 (반응·철도 수송으로는 아니다)
    const rr = s.units.find((u) => u.side === 'axis' && u.railRepair)!;
    rr.orientation = 'combat'; rr.mode = null; rr.hex = 'GB B15.23';
    for (const u of s.units) if (u.side === 'allied' && u.hex && map.neighbors('GB B15.23').concat('GB B15.23').includes(u.hex)) u.hex = null;
    expect(gaugeAfterMove(s, ctx, { unitIds: [rr.id], path: ['GB B14.23', 'GB B15.23'], kind: 'ground', phase: 'reaction' })).toEqual([]);
    expect(gaugeAfterMove(s, ctx, { unitIds: [rr.id], path: ['GB B14.23', 'GB B15.23'], kind: 'rail', phase: 'movement' })).toEqual([]);
    const lines = gaugeAfterMove(s, ctx, { unitIds: [rr.id], path: ['GB B14.23', 'GB B15.23'], kind: 'ground', phase: 'movement' });
    expect(lines.join(' ')).toContain('독일 궤간으로');
    expect(cbGermanGauge(s, ctx)!.has('GB B15.23')).toBe(true);
    // 13.3g A: 이번 페이즈에 바꾼 헥스는 이번 페이즈의 철도 이동에 못 쓰고, 다음 단계부터 쓴다
    expect(gaugeUsable(s, 'axis', 'GB B15.23')).toBe(false);
    s.pos.stepIndex += 1;
    expect(gaugeUsable(s, 'axis', 'GB B15.23')).toBe(true);
    expect(gaugeUsable(s, 'allied', 'GB B15.23')).toBe(false);
    // 지도 표시용 경계: 고정 전에는 null, 고정 뒤에는 독일 궤간 헥스 ↔ 소련 궤간 헥스 사이의 철도 헥스변
    expect(gaugeMarks(offGame, ctx)).toBeNull();
    const marks = gaugeMarks(s, ctx)!;
    expect(marks.edges.length).toBeGreaterThan(5);
    for (const [a, b] of marks.edges) { expect(cbGermanGauge(s, ctx)!.has(a)).toBe(true); expect(cbGermanGauge(s, ctx)!.has(b)).toBe(false); expect(!!map.side(a, b)?.railroad).toBe(true); }
    expect(marks.hexes).toContain('GB B15.23'); // 방금 바꾼 헥스가 새 종점
    expect(marks.hexes).not.toContain('GB B14.23');
    expect(gaugeMarks(s, ctx)).toBe(marks); // 같은 상태에서는 다시 계산하지 않는다
    // 2.6f 노획 열차는 소련 궤간으로만: 독일 궤간 헥스(종점 포함)에는 못 들어가고, 소련 궤간 철도에는 들어간다. 궤간이 없는 판에서는 철도면 된다
    const train = { ...rr, name: 'Ge Bryansk Train' };
    expect(CBGB2_RULES.unitForbiddenHex!(s, train, 'GB B14.23')).toBe(true);
    expect(CBGB2_RULES.unitForbiddenHex!(s, train, 'GB B16.23')).toBe(false);
    expect(CBGB2_RULES.unitForbiddenHex!(offGame, train, 'GB B14.23')).toBe(false);
    // 엔진 훅으로 꽂혀 있다
    expect(CBGB2_RULES.railHexUsable).toBe(gaugeUsable);
    expect(CBGB2_RULES.afterMove).toBe(gaugeAfterMove);
    expect(CBGB2_RULES.onGameStart).toBe(gaugeOnStart);
    expect(CBGB2_RULES.railMarks).toBe(gaugeMarks);
    // 종점 카운터: 지도 마커가 궤간 경계의 종점 헥스와 같고, 방금 바꾼 헥스로 옮겨 갔다
    const heads2 = (s.mapMarkers ?? []).filter((m) => m.label === '철도 종점').map((m) => m.hex);
    expect(heads2.sort()).toEqual([...marks.hexes].sort());
    expect(heads2).toContain('GB B15.23');
    // 방향 그림: B15.23은 독일 쪽(B14.23, 10시)이 선, 소련 쪽이 머리
    const ov = s.mapMarkers!.find((m) => m.label === '철도 종점' && m.hex === 'GB B15.23')!.overlays!;
    expect(ov).toContain('Railhead_Vertical_10_00_Line.png');
    expect(ov.some((x) => x.endsWith('_Head.png'))).toBe(true);
    expect((offGame.mapMarkers ?? []).some((m) => m.label === '철도 종점')).toBe(false);
    expect(CBGB2_RULES.optionalRules!.find((o) => o.id === '1.12b')!.default).toBe(true);
  });

  it('1.12c 1942년 8월 뒤에 시작하는 판의 추축은 돈 강 남쪽에서 소련 궤간 철도를 보급선에만 쓴다 (공격 가능 유닛에서 10헥스 안, 철도 수송은 안 됨)', () => {
    // 특례 구역: Case Blue 지도의 돈 강 남쪽·케르치 해협 동쪽
    expect(cbSpecialTraceArea('CB G40.20')).toBe(true);
    expect(cbSpecialTraceArea('CB K10.10')).toBe(true);
    expect(cbSpecialTraceArea('CB G29.33')).toBe(false); // 로스토프 (돈 강 북쪽)
    expect(cbSpecialTraceArea('CB F40.07')).toBe(false); // 크림 (케르치 해협 서쪽)
    expect(cbSpecialTraceArea('CB F56.08')).toBe(true); // 타만
    expect(cbSpecialTraceArea('EatG C40.20')).toBe(false);
    const s = build('cbgb2-cb-7-10-7-11-7-12'); // 1942년 11월 시작
    gaugeOnStart(s, ctx);
    const ge = cbGermanGauge(s, ctx)!;
    const railHex = (h: string) => map.neighbors(h).some((n) => !!map.side(h, n)?.railroad);
    const nearAxis = (h: string, r: number) => s.units.some((u) => u.side === 'axis' && !u.dead && !!u.hex && canAttack(u) && hexDistance(u.hex, h) <= r);
    const cand = hexes.map((h) => h.id).filter((h) => cbSpecialTraceArea(h) && railHex(h) && !ge.has(h) && !cbOutsideArea(h, s));
    const close = cand.find((h) => nearAxis(h, 8)), far = cand.find((h) => !nearAxis(h, 14));
    expect(close, '추축 유닛 가까이의 소련 궤간 철도').toBeTruthy();
    expect(gaugeUsable(s, 'axis', close!, 'trace')).toBe(true);
    expect(gaugeUsable(s, 'axis', close!, 'cargo')).toBe(false);
    expect(gaugeUsable(s, 'axis', close!)).toBe(false);
    expect(gaugeUsable(s, 'allied', close!, 'trace')).toBe(true);
    if (far) expect(gaugeUsable(s, 'axis', far, 'trace')).toBe(false);
    // 특례 구역 밖의 소련 궤간은 보급선에도 못 쓴다
    const outside = hexes.map((h) => h.id).find((h) => h.startsWith('EatG ') && railHex(h) && !ge.has(h) && !cbOutsideArea(h, s) && nearAxis(h, 5));
    if (outside) expect(gaugeUsable(s, 'axis', outside, 'trace')).toBe(false);
    // 1942년 8월 전에 시작하는 판에는 이 특례가 없다
    const early = build('cbgb2-cb-7-5-7-6');
    gaugeOnStart(early, ctx);
    const eg = cbGermanGauge(early, ctx)!;
    const e1 = hexes.map((h) => h.id).find((h) => cbSpecialTraceArea(h) && railHex(h) && !eg.has(h) && !cbOutsideArea(h, early));
    if (e1) { for (const u of early.units) if (u.side === 'axis' && canAttack(u)) { u.hex = e1; break; } expect(gaugeUsable(early, 'axis', e1, 'trace')).toBe(false); }
  });

  it('선택 6.3d 소련 비행 교관: 시작 때의 소련 항공기 10기를 빼고, 1942년 3월 1일부터 소련 공중전 등급이 1 오른다 (끈 판은 그대로)', () => {
    const feature = CB_FEATURES.find((f) => f.name.includes('6.3d'))!;
    const s = build('cbgb2-gbii-7-1'); // 1941년 10월 시작
    const sovAt = (g: typeof s) => g.aircraft.filter((a) => a.side === 'allied' && !a.dead && (a.arrivesTurn === undefined || a.arrivesTurn <= g.scenario!.startTurn)).length;
    const before = sovAt(s), total = s.aircraft.length, axis = s.aircraft.filter((a) => a.side === 'axis').length;
    // 끈 판: 아무 일도 없다
    s.optionals = [];
    feature.onStepEnter!(s);
    expect(s.aircraft.length).toBe(total);
    // 켠 판: 10기 제거 (한 번만), 추축 항공기는 그대로
    s.optionals = ['6.3d'];
    feature.onStepEnter!(s);
    expect(sovAt(s)).toBe(before - INSTRUCTORS_REMOVED);
    expect(cbMarkers(s).instructors!.removed!.length).toBe(INSTRUCTORS_REMOVED);
    expect(s.aircraft.filter((a) => a.side === 'axis').length).toBe(axis);
    feature.onStepEnter!(s);
    expect(sovAt(s)).toBe(before - INSTRUCTORS_REMOVED);
    // 1942년 3월 1일 전에는 등급이 그대로, 그날부터 +1 (나중에 올 항공기도, 한 번만)
    const probe = s.aircraft.find((a) => a.side === 'allied')!, late = s.aircraft.find((a) => a.side === 'allied' && (a.arrivesTurn ?? 0) > s.scenario!.startTurn + 60);
    const r0 = probe.full.airCombat, l0 = late?.full.airCombat, g0 = s.aircraft.find((a) => a.side === 'axis')!.full.airCombat;
    expect(cbMarkers(s).instructors!.boosted).toBeFalsy();
    while (!(cbDate(s.pos.turn)![0] === 1942 && cbDate(s.pos.turn)![1] === 3)) s.pos.turn++;
    feature.onStepEnter!(s);
    expect(probe.full.airCombat).toBe(r0 + 1);
    if (late) expect(late.full.airCombat).toBe(l0! + 1);
    expect(s.aircraft.find((a) => a.side === 'axis')!.full.airCombat).toBe(g0);
    feature.onStepEnter!(s);
    expect(probe.full.airCombat).toBe(r0 + 1);
    // 1942년 3월 뒤에 시작하는 판: 첫 단계에 둘 다
    const late42 = build('cbgb2-gbii-7-5');
    late42.optionals = ['6.3d'];
    const p2 = late42.aircraft.filter((a) => a.side === 'allied').map((a) => [a, a.full.airCombat] as const);
    feature.onStepEnter!(late42);
    expect(cbMarkers(late42).instructors!.boosted).toBe(true);
    for (const [a, r] of p2) if (late42.aircraft.includes(a)) expect(a.full.airCombat).toBe(r + 1);
  });

  it('추축 도착표의 Eq 보충이 그 날짜에 보충 풀로 오고, 선택 6.2e는 Eq 6을 처음부터 주는 대신 1942년 4월 전의 것을 막는다', () => {
    const feature = CB_FEATURES.find((f) => f.name.includes('6.2e'))!;
    const turnOf = (day: number) => { let t = 1; while (cbDate(t)![0] * 10000 + cbDate(t)![1] * 100 + cbDate(t)![2] < day) t++; return t; };
    // GBII 7.1 (1941년 10월 시작): 1942년 1월 22일에 Eq 1, 3월 5일까지 모두 6, 5월 12일에 4 더 (EatG·CB의 5월 22일 것은 오지 않는다)
    const s = build('cbgb2-gbii-7-1');
    s.optionals = [];
    const eq0 = s.repls.axis.eq;
    s.pos.turn = turnOf(19420119);
    expect(feature.beforeArrivals!(s, 'axis')).toEqual([]);
    s.pos.turn = turnOf(19420122);
    expect(feature.beforeArrivals!(s, 'axis').join(' ')).toContain('Eq 1');
    expect(s.repls.axis.eq).toBe(eq0 + 1);
    expect(feature.beforeArrivals!(s, 'axis')).toEqual([]); // 한 번만
    expect(feature.beforeArrivals!(s, 'allied')).toEqual([]);
    s.pos.turn = turnOf(19420305);
    feature.beforeArrivals!(s, 'axis');
    expect(s.repls.axis.eq).toBe(eq0 + 6);
    s.pos.turn = turnOf(19420529);
    feature.beforeArrivals!(s, 'axis');
    expect(s.repls.axis.eq).toBe(eq0 + 10);
    expect(EQ_OOA.reduce((n, e) => n + e[2], 0)).toBe(16);
    // 합본(모든 지도 세트): 5월 22일의 6도 온다
    const all = build('cbgb2-cb-7-1-7-2');
    all.optionals = [];
    const a0 = all.repls.axis.eq;
    all.pos.turn = turnOf(19420529);
    feature.beforeArrivals!(all, 'axis');
    expect(all.repls.axis.eq).toBe(a0 + 16);
    // 선택 6.2e: 첫 단계에 Eq 6 (한 번만), 1942년 4월 전의 도착표 Eq는 받지 않고 그 뒤 것은 받는다
    const h = build('cbgb2-gbii-7-1');
    h.optionals = ['6.2e'];
    const h0 = h.repls.axis.eq;
    feature.onStepEnter!(h); feature.onStepEnter!(h);
    expect(h.repls.axis.eq).toBe(h0 + TANK_HOLD_EQ);
    h.pos.turn = turnOf(19420305);
    feature.beforeArrivals!(h, 'axis');
    expect(h.repls.axis.eq).toBe(h0 + TANK_HOLD_EQ);
    h.pos.turn = turnOf(19420512);
    feature.beforeArrivals!(h, 'axis');
    expect(h.repls.axis.eq).toBe(h0 + TANK_HOLD_EQ + 4);
    // 1942년에 시작하는 판에는 6.2e의 Eq 6이 없다, 시작 턴까지의 도착표 Eq도 주지 않는다
    const late = build('cbgb2-gbii-7-5'); // 1942년 6월 5일
    late.optionals = ['6.2e'];
    const l0 = late.repls.axis.eq;
    feature.onStepEnter!(late);
    late.pos.turn += 3;
    feature.beforeArrivals!(late, 'axis');
    expect(late.repls.axis.eq).toBe(l0);
  });

  it('선택 6.2c No Crete Disaster: 1941년 시작 판의 첫 단계에 Ju-52 8기가 이번 턴 항공 증원으로 오고 7 공수사단이 비상 증원 풀에서 증원 박스로 나온다', () => {
    const feature = CB_FEATURES.find((f) => f.name.includes('6.2c'))!;
    const ju = (g: { aircraft: Array<{ name: string; side: string }> }) => g.aircraft.filter((a) => a.side === 'axis' && /Ju.52/.test(a.name));
    const s = build('cbgb2-cb-7-1-7-2');
    const j0 = ju(s).length, pool0 = cbMarkers(s).emergency!.tpl.axis.length, u0 = s.units.length;
    const flg0 = cbMarkers(s).emergency!.tpl.axis.filter((u) => u.name.startsWith('Ge 7 Flieger Div')).length;
    expect(flg0).toBeGreaterThan(0);
    // 끈 판: 그대로
    s.optionals = [];
    feature.onStepEnter!(s);
    expect(ju(s).length).toBe(j0);
    // 켠 판: 한 번만
    s.optionals = ['6.2c'];
    feature.onStepEnter!(s); feature.onStepEnter!(s);
    expect(ju(s).length).toBe(j0 + CRETE_JU52);
    const added = s.aircraft.filter((a) => a.id.startsWith('crete-ju52-'));
    expect(added.length).toBe(CRETE_JU52);
    expect(new Set(added.map((a) => a.id)).size).toBe(CRETE_JU52);
    for (const a of added) { expect(a.arrivesTurn).toBe(s.pos.turn); expect(a.base).toBeNull(); expect(a.dead).toBe(false); expect(a.setup).toBe('arr-axis'); }
    expect(cbMarkers(s).emergency!.tpl.axis.length).toBe(pool0 - flg0);
    expect(s.units.length).toBe(u0 + flg0);
    expect(s.units.filter((u) => u.name.startsWith('Ge 7 Flieger Div')).every((u) => u.hex === 'box:추축 증원')).toBe(true);
    // 1942년에 시작하는 판에는 효과가 없다
    const late = build('cbgb2-cb-7-3-7-4');
    late.optionals = ['6.2c'];
    const l0 = ju(late).length, lu = late.units.length;
    feature.onStepEnter!(late);
    expect(ju(late).length).toBe(l0);
    expect(late.units.length).toBe(lu);
  });

  it('20.0 분견 연대: 합본에서도 다단계 보병 사단에서 분견 연대를 뗄 수 있다 — 국적·AR에 맞는 카운터로, 풀의 장수까지만', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    // 형판: 독일 AR 5·4·3·2, 소련 AR 4·3·2, 헝가리 AR 3·2 … (크림·대체판은 뺀다)
    const names = (nat: string) => (s.breakdownTemplates[nat] as Array<{ name: string }>).map((t) => t.name);
    expect(names('German')).toEqual(['Ge AR5 Breakdown Rgt', 'Ge AR4 Breakdown Rgt', 'Ge AR3 Breakdown Rgt', 'Ge AR2 Breakdown Rgt']);
    expect(names('Soviet')).toEqual(['Sv AR4 Breakdown Rgt', 'Sv AR3 Breakdown Rgt', 'Sv AR2 Breakdown Rgt']);
    expect(names('Hungarian')).toEqual(['Hun AR3 Breakdown Rgt', 'Hun AR2 Breakdown Rgt']);
    // 장수: 모듈의 풀에 있는 수 + 시작 때 이미 지도에 놓여 있던 수 (GBII 7.1: 독일 AR4는 풀 12장, 소련 AR3는 풀 18장)
    const max = cbMarkers(s).breakdownMax!;
    const live = (name: string) => s.units.filter((u) => u.name === name && !u.dead).length;
    expect(max['Ge AR4 Breakdown Rgt']).toBe(12 + live('Ge AR4 Breakdown Rgt'));
    expect(max['Sv AR3 Breakdown Rgt']).toBe(18 + live('Sv AR3 Breakdown Rgt'));
    // 독일 3스텝 보병 사단 (AR 4)에서 하나 뗀다: AR 4 분견 연대가 같은 헥스에 생기고, 사단은 한 스텝 줄어든다
    for (let i = 0; i < 80 && !(phasingSide(s.pos) === 'axis' && currentStep(s.pos).groundMove); i++) s = advanceStep(ctx, autoLoss(ctx, s));
    const div = s.units.find((u) => u.side === 'axis' && u.nationality === 'German' && onMap(u) && u.steps >= 3 && u.stepsLost === 0 && u.combatClass === 'other' && u.ar === 4)!;
    expect(div).toBeTruthy();
    s = applyCommand(ctx, s, cmd('breakdown', div.id));
    const bd = s.units.filter((u) => u.breakdown && u.hex === div.hex && u.name === 'Ge AR4 Breakdown Rgt');
    expect(bd.length).toBe(1);
    expect(s.units.find((u) => u.id === div.id)!.stepsLost).toBe(1);
    // 그 카운터를 다 쓰면 다음으로 높은 AR의 것(AR 3)으로 넘어간다
    cbMarkers(s).breakdownMax!['Ge AR4 Breakdown Rgt'] = live('Ge AR4 Breakdown Rgt');
    s = applyCommand(ctx, s, cmd('breakdown', div.id));
    expect(s.units.filter((u) => u.breakdown && u.hex === div.hex).map((u) => u.name).sort()).toEqual(['Ge AR3 Breakdown Rgt', 'Ge AR4 Breakdown Rgt']);
    // 풀이 없는 작은 시나리오는 한도 없이
    const small = beginGame(ctx, build('cbgb2-cb-training-chir-river-battles'));
    expect(Object.keys(small.breakdownTemplates).length).toBeGreaterThan(0);
  });

  it("1.14 도착표의 '비상 풀에 추가': 그 유닛들은 그 날짜의 증원으로 오지 않고 그 턴에 비상 풀에 더해진다", () => {
    const s = build('cbgb2-gbii-7-1'); // 1941년 10월 1일 시작
    const em = cbMarkers(s).emergency!;
    const names = ['Ge 39 Pz Corps', 'Ge KG Nehring', 'Ge 532 Koruck Bn', 'Ge 553 Koruck Bn', 'Ge 559 Koruck Bn', 'Ge 582 Koruck Bn', 'Ge 590 Koruck Bn', 'Ge 2 SS Bde 4 Inf Rgt'];
    const dec = em.later!.filter((x) => cbDate(x.turn)!.join('-') === '1941-12-1');
    expect(dec.map((x) => x.unit.name).sort()).toEqual([...names].sort());
    expect(dec.every((x) => x.side === 'axis')).toBe(true);
    // 증원 대기에도 지도에도 풀에도 아직 없다
    expect(s.units.some((u) => names.includes(u.name))).toBe(false);
    expect(em.tpl.axis.some((u) => names.includes(u.name))).toBe(false);
    // 1942년의 것: 8기갑의 43 PJ 대대(5월 19일), 18차량화의 18 PJ 대대(6월 5일)
    expect(em.later!.map((x) => x.unit.name)).toEqual(expect.arrayContaining(['Ge 8.Pz 43 PJ Bn', 'Ge 18.Mtr 18 PJ Bn']));
    // 그 턴이 되면 풀로
    const feat = CB_FEATURES.find((f) => f.name.startsWith('1.14'))!;
    const pool0 = em.tpl.axis.length;
    s.pos = { ...s.pos, turn: dec[0]!.turn - 1 };
    feat.onStepEnter!(s);
    expect(em.tpl.axis.length).toBe(pool0);
    s.pos = { ...s.pos, turn: dec[0]!.turn };
    feat.onStepEnter!(s);
    expect(em.tpl.axis.length).toBe(pool0 + names.length);
    expect(em.later!.some((x) => names.includes(x.unit.name))).toBe(false);
    expect(s.log.some((l) => /비상 풀에 추가.*KG Nehring/.test(typeof l === 'string' ? l : JSON.stringify(l)))).toBe(true);
    // 그 뒤에 시작하는 시나리오는 모듈의 풀에 이미 들어 있다 (중복 없음)
    const late = build('cbgb2-gbii-7-3');
    const le = cbMarkers(late).emergency!;
    expect(le.tpl.axis.filter((u) => u.name === 'Ge 39 Pz Corps').length).toBe(1);
    expect((le.later ?? []).some((x) => x.unit.name === 'Ge 39 Pz Corps')).toBe(false);
    // 도라(1942년 3월 1일)도 풀로 — Case Blue 캠페인
    const cbs = build('cbgb2-cb-7-1-7-2');
    expect(cbMarkers(cbs).emergency!.later!.some((x) => x.unit.name === 'Ge Dora RR Arty')).toBe(true);
    expect(cbs.units.some((u) => u.name === 'Ge Dora RR Arty')).toBe(false);
  });

  it('1.14 비상 증원 풀: 보충표의 Emergency 수만큼 자기 증원 페이즈에 골라 방출 — 증원 박스의 증원이 되고, 수를 다 쓰면 더 못 꺼낸다 (도착표의 방출은 따로)', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    const pool = emergencyPool(s, 'axis');
    expect(pool.length).toBe(22);
    expect(emergencyPool(s, 'allied').length).toBe(2);
    expect(pool.every((u) => !s.units.some((x) => x.id === u.id))).toBe(true); // 판에는 아직 없다
    // 받은 수가 없으면 버튼이 없다
    atReinf(s, 'axis');
    for (const u of s.units) if (u.hex === ARRIVAL_BOX.axis) u.arrivesTurn = s.pos.turn + 50;
    expect(emergencyTodo(s)).toEqual([]);
    // 보충표에서 Emergency 2가 나온 것으로
    cbMarkers(s).emergency!.credit = { side: 'axis', turn: s.pos.turn, n: 2 };
    const todo = emergencyTodo(s)[0]!;
    expect(todo.text).toMatch(/추축 비상 증원: 풀의 22개 가운데 2개까지 들여올 수 있음 \(1\.14\)/);
    expect(CBGB2_RULES.titleTodos!(s, ctx).some((t) => t.text === todo.text)).toBe(true);
    const btn = todo.buttons[0]!;
    expect((btn.args[1] as { choices: unknown[] }).choices.length).toBe(22);
    // 둘을 방출: 증원 박스에 도착한 증원이 되고 (다 놓아야 넘어간다), 풀에서 빠진다
    const [a, b, c] = pool.map((u) => u.id);
    s = applyCommand(ctx, s, cmd('titleCmd', btn.cmd, 'table', a!));
    s = applyCommand(ctx, s, cmd('titleCmd', btn.cmd, 'table', b!));
    expect(emergencyPool(s, 'axis').length).toBe(20);
    expect(emergencyCredit(s, 'axis')).toBe(0);
    expect(arrivalWaiting(s, 'axis').map((u) => u.id).sort()).toEqual([a!, b!].sort());
    expect(CBGB2_RULES.blockAdvance!(s, ctx)).toMatch(/증원 유닛 2개를 먼저/);
    // 수를 다 쓰면 거절 — 도착표의 방출은 수와 상관없이 된다
    expect(() => applyCommand(ctx, s, cmd('titleCmd', btn.cmd, 'table', c!))).toThrow(/다 썼음 \(1\.14\)/);
    expect(emergencyTodo(s)).toEqual([]);
    s = applyCommand(ctx, s, cmd('titleCmd', btn.cmd, 'ooa', c!));
    expect(arrivalWaiting(s, 'axis').length).toBe(3);
    expect(() => applyCommand(ctx, s, cmd('titleCmd', btn.cmd, 'ooa', c!))).toThrow(/풀에 그 유닛이 없음/);
    // 도착표가 방출시키는 날짜 (1942년 3월 8일: 122 보병 사단): 보충표의 수가 없어도 방출 버튼과 알림이 뜬다
    s.pos = { ...s.pos, turn: cbTurn(1942, 3, 8) };
    atReinf(s, 'axis');
    for (const u of s.units) if (u.hex === ARRIVAL_BOX.axis && u.arrivesTurn !== undefined) u.arrivesTurn = s.pos.turn + 50;
    expect(emergencyCredit(s, 'axis')).toBe(0);
    const rel = emergencyTodo(s);
    expect(rel.length).toBe(1);
    expect(rel[0]!.text).toMatch(/추축 비상 증원: 도착표가 이번 턴에 방출 — 20-4-3 Inf Div \(122\) \(1\.14\)/);
    expect(rel[0]!.buttons[0]!.args[0]).toBe('ooa');
    expect(ooaNotesDue(s, 'axis').some((l) => /^비상 증원 방출 \[GBII\]: 20-4-3 Inf Div \(122\) — 아직 풀에 있으면/.test(l))).toBe(true);
    const id122 = emergencyPool(s, 'axis').find((u) => /122 ID/.test(u.name))!.id;
    s = applyCommand(ctx, s, cmd('titleCmd', rel[0]!.buttons[0]!.cmd, 'ooa', id122));
    expect(arrivalWaiting(s, 'axis').some((u) => u.id === id122)).toBe(true);
    // 풀에 추가하는 항목(1941년 12월 1일: 39 기갑 군단 HQ 등)은 알림만
    s.pos = { ...s.pos, turn: cbTurn(1941, 12, 1) };
    expect(ooaNotesDue(s, 'axis').some((l) => /^비상 증원 풀에 추가 \[GBII\]: 39 Pz Corps HQ/.test(l))).toBe(true);
    expect(OOA_NOTES.filter((n) => n[2] === 'emRelease').length).toBe(7);
    expect(OOA_NOTES.filter((n) => n[2] === 'emAdd').length).toBe(11);
    // 다른 단계·상대 차례에는 방출할 수 없다
    atReinf(s, 'allied');
    expect(() => applyCommand(ctx, s, cmd('titleCmd', btn.cmd, 'ooa', pool[5]!.id))).toThrow(/풀에 그 유닛이 없음|자기 증원 페이즈에만/);
    // 증원·보충이 없는 작은 시나리오에는 풀이 없다
    expect(emergencyPool(beginGame(ctx, build('cbgb2-gbii-5-1')), 'axis')).toEqual([]);
  });

  it("도착표가 놓는 법을 따로 정한 증원: '보급선 있는 독일 사령부에'(At any German HQ …)와 선택 증원(Optional)이 그 날짜의 알림에 따로 묶여 나온다", () => {
    // GBII 7.1, 1941년 10월 12일: 스페인 250 사단은 선택 증원
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    s.pos = { ...s.pos, turn: cbTurn(1941, 10, 12) };
    // 선택 규칙 6.2d를 켠 판에만 알림이 나온다 (끈 판에는 오지 않는다)
    expect(ooaNotesDue({ ...s, optionals: [] }, 'axis').some((l) => /250 Sp/.test(l))).toBe(false);
    expect(ooaNotesDue({ ...s, optionals: undefined }, 'axis').some((l) => /^선택 증원 \[GBII\]: 20-5-4 Spanish Inf Div/.test(l))).toBe(true); // 옛 저장
    expect(ooaNotesDue({ ...s, optionals: ['6.2d'] }, 'axis').some((l) => /^선택 규칙 6\.2d Spanish Blue Division: 20-5-4 Spanish Inf Div \(250 Sp\) 도착/.test(l))).toBe(true);
    // 1942년 10월 1일: 27 기갑 사단은 독일 사령부 헥스나 그 옆에
    s.pos = { ...s.pos, turn: cbTurn(1942, 10, 1) };
    const due = ooaNotesDue(s, 'axis');
    expect(due.some((l) => /^놓을 곳 지정 \[GBII\]: 27 Pz Div .* — 보급선이 있는 독일 사령부 헥스나 그 옆에 \(At or adjacent to any German HQ in Trace Supply\).*수동 배치/.test(l))).toBe(true);
    // Case Blue 지도의 것(코사크 기병 연대)은 GBII만 쓰는 판에는 나오지 않는다
    expect(due.some((l) => /Cossack/.test(l))).toBe(false);
    // 알림에서는 제거·이전과 따로 묶인다
    atReinf(s, 'axis');
    const lines = CBGB2_RULES.beforeArrivals!(s, 'axis')!.lines;
    const i = lines.findIndex((l) => /^▶ 도착표가 놓는 법을 따로 정한 증원 \d+건/.test(l));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(lines.slice(i + 1).some((l) => /^· 놓을 곳 지정 \[GBII\]: 27 Pz Div/.test(l))).toBe(true);
    expect(OOA_NOTES.filter((n) => n[2] === 'place').length).toBe(30);
    expect(OOA_NOTES.filter((n) => n[2] === 'optional').length).toBe(2);
  });

  it("도착표의 교환 (추축 'X becomes Y'): 그 날짜의 증원 페이즈 알림에 옛 유닛을 빼라는 줄이 뜬다 — 그 지도 세트를 쓰는 판에만", () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    s.pos = { ...s.pos, turn: cbTurn(1942, 7, 5) };
    const due = ooaNotesDue(s, 'axis');
    expect(due.some((l) => /^교환 \[GBII\]: 2 Pz Div \(304 Mtrd Inf Rgt\) becomes 2 Pz Div \(304 PG Rgt\) — 옛 유닛을 빼고 그 자리에 새 유닛을/.test(l))).toBe(true);
    // EatG의 교환(13 기갑 사단, 1942년 4월 1일)은 GBII만 쓰는 판에는 나오지 않는다
    s.pos = { ...s.pos, turn: cbTurn(1942, 4, 1) };
    expect(ooaNotesDue(s, 'axis').some((l) => /13 Pz Div/.test(l))).toBe(false);
    // 소련의 근위 교환은 여기서 다루지 않는다
    expect(OOA_NOTES.filter((n) => n[2] === 'exchange').every((n) => n[0] === 'axis')).toBe(true);
    expect(OOA_NOTES.filter((n) => n[2] === 'exchange').length).toBe(11);
  });

  it('증원 유닛 안내의 개수: 근위 교환으로 오는 유닛은 놓을 증원으로 세지 않는다 (교환 풀로 간다)', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    const box = s.units.filter((u) => u.side === 'allied' && u.hex === ARRIVAL_BOX.allied && !u.dead);
    for (const u of box) u.arrivesTurn = s.pos.turn + 50;
    const gd = box.find((u) => GUARDS_EXCHANGE_UNITS.includes(u.name))!, plain = box.find((u) => !GUARDS_EXCHANGE_UNITS.includes(u.name) && u.kind !== 'transport' && !/Ski|Gd /.test(u.name))!;
    expect([gd, plain].every(Boolean)).toBe(true);
    gd.arrivesTurn = s.pos.turn; plain.arrivesTurn = s.pos.turn;
    const lines = CBGB2_RULES.beforeArrivals!(s, 'allied')!.lines;
    expect(lines.some((l) => /^▶ 증원 유닛 1개 놓기/.test(l))).toBe(true);
    expect(guardsPool(s).some((u) => u.id === gd.id)).toBe(true);
  });

  it('증원표의 도착 위치 설명 (arrivalWhere): 그 진영의 증원 박스에만 — 가장자리·열린 진입 도시·제한 진입점의 한도·남쪽 끝 박스', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    const ax = CBGB2_RULES.arrivalWhere!(s, ARRIVAL_BOX.axis, 'axis')!;
    expect(ax).toMatch(/^1\.8a 진입 헥스: 서쪽 지도 가장자리의 철도·도로 헥스, 열린 진입 도시 .*폴타바/);
    expect(ax).not.toMatch(/남쪽 끝 박스|제한 진입점/);
    const sv = CBGB2_RULES.arrivalWhere!(s, ARRIVAL_BOX.allied, 'allied')!;
    expect(sv).toMatch(/^1\.8b 진입 헥스: 동쪽 지도 가장자리의 철도·도로 헥스, 열린 진입 도시 .*스탈린그라드/);
    expect(sv).toMatch(/제한 진입점 .*\(턴당 [36] RE\)/);
    expect(sv).toMatch(/남쪽 끝 박스$/);
    // 다른 박스·남의 박스에는 설명이 없다 (기본 문구 그대로)
    expect(CBGB2_RULES.arrivalWhere!(s, ARRIVAL_BOX.axis, 'allied')).toBeUndefined();
    expect(CBGB2_RULES.arrivalWhere!(s, SOUTH_BOX, 'allied')).toBeUndefined();
    // 남쪽 끝 박스가 없는 판
    const g = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    expect(CBGB2_RULES.arrivalWhere!(g, ARRIVAL_BOX.allied, 'allied')).not.toMatch(/남쪽 끝 박스|제한 진입점/);
  });

  it('1.8b 6 남쪽 끝 박스: 소련 증원은 할 일 칸의 버튼으로 남쪽 끝 박스에 들일 수 있다 — 하나씩 또는 전부, 박스가 없는 판·추축에는 버튼이 없다', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    for (let i = 0; i < 80 && actingSideOf(s.pos) !== 'allied'; i++) s = advanceStep(ctx, autoLoss(ctx, s));
    const box = s.units.filter((u) => u.side === 'allied' && u.hex === ARRIVAL_BOX.allied && !u.dead).slice(0, 3);
    for (const u of s.units) if (u.side === 'allied' && u.hex === ARRIVAL_BOX.allied) u.arrivesTurn = s.pos.turn + 50;
    for (const u of box) u.arrivesTurn = undefined;
    // 증원 페이즈가 아니면 안내도 버튼도 없다
    expect(arrivalsTodo(s)).toEqual([]);
    atReinf(s, 'allied');
    const btn = arrivalsTodo(s)[0]!.buttons[0]!;
    expect(btn.label).toMatch(/남쪽 끝 박스로 들이기 \(1\.8b 6\)/);
    const pick = btn.args[0] as { pick: 'choice'; choices: Array<[string, string]> };
    expect(pick.choices.map((c) => c[1])).toEqual(['all', ...box.map((u) => u.id)]);
    // 하나만
    s = applyCommand(ctx, s, cmd('titleCmd', btn.cmd, box[0]!.id));
    expect(s.units.find((u) => u.id === box[0]!.id)!.hex).toBe(SOUTH_BOX);
    expect(arrivalWaiting(s, 'allied').length).toBe(2);
    expect(() => applyCommand(ctx, s, cmd('titleCmd', btn.cmd, box[0]!.id))).toThrow(/그 유닛이 없음/);
    // 나머지 전부 — 안내가 사라진다
    s = applyCommand(ctx, s, cmd('titleCmd', btn.cmd, 'all'));
    expect(s.units.filter((u) => box.some((b) => b.id === u.id)).every((u) => u.hex === SOUTH_BOX)).toBe(true);
    expect(arrivalsTodo(s)).toEqual([]);
    // 남쪽 끝 박스가 없는 판(GBII만)에는 버튼이 없다
    let g = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    for (let i = 0; i < 80 && actingSideOf(g.pos) !== 'allied'; i++) g = advanceStep(ctx, autoLoss(ctx, g));
    g.units.find((u) => u.side === 'allied' && u.hex === ARRIVAL_BOX.allied)!.arrivesTurn = undefined;
    atReinf(g, 'allied');
    expect(arrivalsTodo(g)[0]!.buttons.map((b) => b.label)).toEqual(['증원 받지 않기']); // 남쪽 끝 박스 버튼은 없다
    expect(() => applyCommand(ctx, g, cmd('titleCmd', btn.cmd, 'all'))).toThrow(/남쪽 끝 박스가 없음/);
  });

  it('1.8b 2 스탈린그라드: 소련이 가지고 있으면 슬로보다의 철도로, 철도가 끊기면 볼가강으로 — 북쪽 강가에 추축 유닛이 있으면 그것도 닫힌다', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    const st = () => cbEntryPoints(s, map, 'allied').find((x) => x.rule === '1.8b 2')!;
    expect(st()).toMatchObject({ name: '스탈린그라드', open: true });
    expect(st().why).toMatch(/볼가강 동쪽의 철도/);
    expect(CBGB2_RULES.replEntryHexes!(s, ctx, 'allied')!).toContain('EatG C53.02');
    // 북쪽 볼가강가의 헥스: 스탈린그라드에서 북쪽으로만, 두 강둑 모두
    const north = volgaNorthHexes(map);
    expect(north.length).toBeGreaterThan(30);
    const top = Math.min(...STALINGRAD.map((h) => map.hex(h)!.px.y));
    expect(north.every((h) => map.hex(h)!.px.y < top + 200)).toBe(true);
    expect(north).toContain('EatG C54.02');
    // 슬로보다 동쪽의 철도 헥스(강가가 아닌 곳)를 추축 유닛이 차지하면 철도는 끊기지만 볼가강으로 열린다
    const ax = s.units.filter((u) => u.side === 'axis' && onMap(u) && isCombatUnit(u));
    const far = north.reduce((a, b) => (map.hex(a)!.px.y < map.hex(b)!.px.y ? a : b)); // 가장 북쪽 강가 헥스
    const cut = map.neighbors('EatG C54.01').find((n) => map.side('EatG C54.01', n)?.railroad && !north.includes(n))!;
    expect(cut).toBeTruthy();
    for (const u of s.units) if (u.hex === cut || u.hex === far) u.dead = true;
    ax[0]!.hex = cut;
    expect(st().open).toBe(true);
    expect(st().why).toMatch(/볼가강 \(북쪽 강가에 추축 유닛 없음\)/);
    // 북쪽 강가에 추축 유닛이 서면 닫힌다
    ax[1]!.hex = far;
    expect(st().open).toBe(false);
    expect(st().why).toMatch(/북쪽 볼가강가에 추축 유닛/);
    // 추축 쪽 목록에는 없다
    expect(cbEntryPoints(s, map, 'axis').some((x) => x.name === '스탈린그라드')).toBe(false);
  });

  it('1.8a 6 폴타바: 독일이 가지고 있고 EatG A1.25로 나가는 철도가 이어져 있으면 열린다 — 증원 진입 헥스에 든다. 철도가 끊기면 닫힌다', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    const p = cbEntryPoints(s, map, 'axis').find((x) => x.rule === '1.8a 6')!;
    expect(p).toMatchObject({ name: '폴타바', hexes: ['EatG A11.19', 'EatG A10.18'], open: true });
    const hx = CBGB2_RULES.replEntryHexes!(s, ctx, 'axis')!;
    expect(hx).toContain('EatG A11.19');
    expect(hx).toContain('EatG A10.18');
    // 소련 쪽 목록에는 없다 (1.8a는 독일)
    expect(cbEntryPoints(s, map, 'allied').some((x) => x.name === '폴타바')).toBe(false);
    // 서쪽 가장자리의 철도 헥스를 소련 유닛이 막으면 닫힌다
    const sv = s.units.find((u) => u.side === 'allied' && onMap(u) && isCombatUnit(u))!;
    sv.hex = 'EatG A1.25';
    const q = cbEntryPoints(s, map, 'axis').find((x) => x.rule === '1.8a 6')!;
    expect(q.open).toBe(false);
    expect(q.why).toMatch(/이어져 있지 않음/);
  });

  it('도착표의 날짜: 1941년 10월·1942년 8월 표도 날짜 머리글대로 — 그 달 유닛이 모두 첫 턴에 오지 않는다. 변형(FoM) 표는 머리글의 숫자를 읽어서', () => {
    for (const e of index) {
      const f = read<any>(`${D}scenarios/${e.id}.json`);
      const approx = [...f.units, ...f.aircraft].filter((u: any) => u.loc?.approx).length;
      expect(approx, e.id).toBe(0);
    }
    // GBII 7.1 (1941년 10월 1일 시작): 책의 10월 표 — 1일에는 전차 여단 9·17·18·24, 차량화 보병 여단 3·21과 독일 10 차량화 사단뿐
    const f = read<any>(`${D}scenarios/cbgb2-gbii-7-1.json`);
    const name = new Map<number, string>((counters.units as any[]).map((c) => [c.n, c.name]));
    const on = (date: string) => (f.units as any[]).filter((u) => u.loc?.arrivesDate === date).map((u) => name.get(u.counter)!);
    expect(on('1 Oct 1941').length).toBe(10);
    expect(on('1 Oct 1941').filter((n) => /^Sv (9|17|18|24) Tk Bde$/.test(n)).length).toBe(4);
    expect(on('22 Oct 1941')).toContain('Sv 93 RD');
    expect(on('8 Oct 1941')).toContain('Sv 316 RD');
    const s = beginGame(ctx, build('cbgb2-gbii-7-1'));
    expect(s.units.filter((u) => u.hex?.endsWith('증원') && u.arrivesTurn === undefined && !u.dead).length).toBe(10);
    // '42 Full on Moscow 변형 (1942년 6월 5일 시작): 변형 표의 6월 — 5일에 14 전차 군단, 22일에 18 전차 군단, 29일에 25 전차 군단
    const v = read<any>(`${D}scenarios/cbgb2-42-full-on-moscow-variant-20230911.json`);
    const von = (date: string) => (v.units as any[]).filter((u) => u.loc?.arrivesDate === date).map((u) => name.get(u.counter)!);
    expect(von('5 Jun 1942').filter((n) => /^Sv 14\.Tk /.test(n)).length).toBe(4);
    expect(von('22 Jun 1942').filter((n) => /^Sv 18\.Tk /.test(n)).length).toBe(4);
    expect(von('29 Jun 1942').filter((n) => /^Sv 25\.Tk /.test(n)).length).toBe(4);
    expect(von('8 Jun 1942')).toContain('Sv 179 Tk Bde');
    expect(von('15 Nov 1942')).toContain('Ge 11.Pz 231 PJ Bn'); // 그림의 잡티 때문에 '15 -' 머리글이 빠졌던 자리
  });

  it('13.6 증원은 미룰 수 없다: 놓을 수 있는 증원이 남으면 다음 단계를 막고, 자동 배치·받지 않기로 풀린다 — 놓을 곳이 없는 증원은 막지 않는다', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    for (const u of s.units) if (u.hex === ARRIVAL_BOX.axis || u.hex === ARRIVAL_BOX.allied) u.arrivesTurn = s.pos.turn + 50;
    const box = s.units.filter((u) => u.side === 'allied' && u.hex === ARRIVAL_BOX.allied && !u.dead && !cbRailBound(u)).slice(0, 4);
    for (const u of box) u.arrivesTurn = undefined;
    // 증원 페이즈가 아니면 막지 않는다
    atReinf(s, 'axis');
    expect(CBGB2_RULES.blockAdvance!(s, ctx)).toBeNull();
    atReinf(s, 'allied');
    expect(CBGB2_RULES.blockAdvance!(s, ctx)).toMatch(/증원 유닛 4개를 먼저 놓으세요 — 증원은 미룰 수 없음 \(13\.6\)/);
    expect(() => advanceStep(ctx, s)).toThrow(/증원 유닛 4개를 먼저/);
    // 받지 않기: 하나를 판에서 뺀다 (재건 대상도 아님)
    const btn = arrivalsTodo(s)[0]!.buttons.find((b) => b.cmd === ARRIVAL_DECLINE_CMD)!;
    expect(btn.label).toBe('증원 받지 않기');
    s = applyCommand(ctx, s, cmd('titleCmd', btn.cmd, box[0]!.id));
    expect(s.units.find((u) => u.id === box[0]!.id)).toMatchObject({ dead: true, hex: null, noRebuild: true });
    expect(CBGB2_RULES.blockAdvance!(s, ctx)).toMatch(/증원 유닛 3개/);
    // 남은 증원 자동 배치: 모두 진입 헥스에
    const entry = new Set(CBGB2_RULES.replEntryHexes!(s, ctx, 'allied')!);
    s = applyCommand(ctx, s, cmd('autoArrivals', 'allied'));
    const placed = box.slice(1).map((u) => s.units.find((x) => x.id === u.id)!);
    expect(placed.every((u) => onMap(u) && entry.has(u.hex!))).toBe(true);
    expect(CBGB2_RULES.blockAdvance!(s, ctx)).toBeNull();
    expect(arrivalMust(s, map, 'allied')).toEqual([]);
    expect(() => advanceStep(ctx, s)).not.toThrow();
    // 증원 페이즈가 아니면 자동 배치도 거절
    atReinf(s, 'axis');
    expect(() => applyCommand(ctx, s, cmd('autoArrivals', 'allied'))).toThrow(/증원은 자기 증원 페이즈에만/);
  });

  it("자유 배치의 자동으로 놓기: 한 편제는 한 헥스에 함께 (쌓기 한도 안에서), '어디 근처'가 정해진 묶음은 그 헥스 가까이", () => {
    // GBII 6.7: 'Flexible Forces'의 전차 군단들 — 군단마다 한 헥스에
    let s = beginGame(ctx, build('cbgb2-gbii-6-7'));
    const form = new Map<string, string>();
    for (const u of s.units) if (u.hex?.includes('자유 배치') && u.formation) form.set(u.id, u.formation);
    expect(new Set(form.values()).size).toBeGreaterThan(5);
    s = autoSetupAll(ctx, s);
    const where = new Map<string, Set<string>>();
    for (const [id, f] of form) { const u = s.units.find((x) => x.id === id)!; expect(onMap(u), u.name).toBe(true); (where.get(f) ?? where.set(f, new Set()).get(f)!).add(u.hex!); }
    expect([...where].filter(([, h]) => h.size > 1).map(([f]) => f)).toEqual([]);
    expect(overstacked(s)).toEqual([]);
    // 합본 7.7 + 7.8: '보로네시 근처'(GB F8.03)의 전차 여단들 — 그 헥스에서 몇 헥스 안에
    let g = beginGame(ctx, build('cbgb2-cb-7-7-7-8'));
    const voro = Object.entries(cbMarkers(g).freeSetup ?? {}).filter(([, r]) => r.near === 'GB F8.03').map(([id]) => id);
    expect(voro.length).toBeGreaterThan(8);
    g = autoSetupAll(ctx, g);
    const far = voro.map((id) => hexDistance(g.units.find((x) => x.id === id)!.hex!, 'GB F8.03'));
    expect(Math.max(...far)).toBeLessThanOrEqual(3);
  }, 120000);

  it('남은 증원 자동 배치: 한 편제는 한 헥스에 함께, 아군 사령부에 가장 가까운 진입 헥스로 — 지도 구석에 흩어지지 않는다', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    atReinf(s, 'axis');
    // 시작 턴의 추축 증원: 10 차량화 사단 (연대 둘·포병·편제 트럭)
    const div = arrivalWaiting(s, 'axis');
    expect(div.length).toBe(4);
    expect(new Set(div.map((u) => u.formation)).size).toBe(1);
    const targets = CBGB2_RULES.boxes!.exitTargets(s, ctx, [div[0]!.id], [])!;
    s = applyCommand(ctx, s, cmd('autoArrivals', 'axis'));
    const at = div.map((u) => s.units.find((x) => x.id === u.id)!.hex!);
    expect(new Set(at).size).toBe(1);
    expect(targets).toContain(at[0]);
    // 그 헥스가 아군 사령부에 가장 가까운 진입 헥스다
    const hq = s.units.filter((u) => u.side === 'axis' && u.kind === 'hq' && onMap(u)).map((u) => map.hex(u.hex!)!.px);
    const far = (h: string) => Math.min(...hq.map((q) => (map.hex(h)!.px.x - q.x) ** 2 + (map.hex(h)!.px.y - q.y) ** 2));
    expect(far(at[0]!)).toBe(Math.min(...targets.map(far)));
  });

  it('13.6 놓을 곳이 없는 증원은 막지 않는다: 진입 헥스가 모두 적에게 막힌 판', () => {
    const s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    for (const u of s.units) if (u.hex === ARRIVAL_BOX.axis || u.hex === ARRIVAL_BOX.allied) u.arrivesTurn = s.pos.turn + 50;
    const u = s.units.find((x) => x.side === 'allied' && x.hex === ARRIVAL_BOX.allied && !x.dead && !cbRailBound(x))!;
    u.arrivesTurn = undefined;
    atReinf(s, 'allied');
    // 모든 진입 헥스에 추축 유닛을 세운다
    const hx = CBGB2_RULES.boxes!.exitTargets(s, ctx, [u.id], [])!;
    const ax = s.units.filter((x) => x.side === 'axis' && onMap(x));
    hx.forEach((h, i) => { ax[i % ax.length]!.hex = h; if (i >= ax.length) s.units.push({ ...ax[0]!, id: `blk${i}`, hex: h }); });
    const t = structuredClone(s); // 상태가 바뀌었으니 기억을 새로
    expect(arrivalTargets(t, map, [u.id])).toBeNull(); // 진입 헥스가 하나도 없음
    expect(arrivalMust(t, map, 'allied')).toEqual([]);
    expect(CBGB2_RULES.blockAdvance!(t, ctx)).toBeNull();
  });

  it('증원 유닛 안내: 증원 페이즈 알림에 놓을 유닛 수가 할 일 줄로, 할 일 칸에는 기다리는 동안 한 줄 — 다 놓으면 사라진다', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-gbii-7-1')));
    const side = 'allied' as const;
    for (let i = 0; i < 80 && actingSideOf(s.pos) !== side; i++) s = advanceStep(ctx, autoLoss(ctx, s)); // 소련이 행동하는 단계까지
    const box = s.units.filter((u) => u.side === side && u.hex === ARRIVAL_BOX[side] && !u.dead);
    expect(box.length).toBeGreaterThan(3);
    // 둘은 이번 턴 도착, 하나는 이미 기다리는 중, 나머지는 한참 뒤
    for (const u of box) u.arrivesTurn = s.pos.turn + 50;
    box[0]!.arrivesTurn = s.pos.turn; box[1]!.arrivesTurn = s.pos.turn - 1; box[2]!.arrivesTurn = undefined;
    const lines = CBGB2_RULES.beforeArrivals!(s, side)!.lines;
    const i = lines.findIndex((l) => /^▶ 증원 유닛 3개 놓기 — '증원 배치' 창의 유닛을 .*초록 진입 헥스.*\(1\.8\)/.test(l));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(lines[i + 1]).toBe('· 이번 턴 도착 2개, 앞서 와서 기다리는 것 1개');
    // 할 일 칸: 자기 증원 페이즈에, 기다리는 유닛만
    atReinf(s, side);
    let todo = arrivalsTodo(s);
    expect(todo.length).toBe(1);
    expect(todo[0]!.text).toMatch(/^(추축|소련) 증원 유닛 1개가 기다림 — '증원 배치' 창의 유닛을/);
    expect(CBGB2_RULES.titleTodos!(s, ctx).some((t) => t.text === todo[0]!.text)).toBe(true);
    // 놓으면 사라진다
    const u = arrivalWaiting(s, side)[0]!;
    s = applyCommand(ctx, s, cmd('boxToMap', [u.id], [], CBGB2_RULES.boxes!.exitTargets(s, ctx, [u.id], [])![0]!));
    expect(arrivalsTodo(s)).toEqual([]);
    // 아무도 오지 않는 턴에는 알림에 줄이 없다
    for (const x of s.units) if (x.side === side && x.hex === ARRIVAL_BOX[side]) x.arrivesTurn = s.pos.turn + 50;
    expect((CBGB2_RULES.beforeArrivals!(s, side)?.lines ?? []).some((l) => /증원 유닛/.test(l))).toBe(false);
  });

  it('1.8c 제한 진입점: 엘리스타는 턴마다 증원 3 RE까지 — 넘는 유닛은 초록 헥스에서 빠지고 거절, 다음 턴에는 다시 받는다. 그곳에 놓는 SP도 함께 센다 (1 SP = 1 RE)', () => {
    const ELISTA = 'CB H16.19';
    let s = autoSetupAll(ctx, beginGame(ctx, build('cbgb2-cb-7-3-7-4')));
    for (const u of s.units) if (u.hex === ELISTA && u.side === 'axis') u.dead = true; // 열려 있게
    atReinf(s, 'allied');
    const lim = cbLimitedEntries(s, map);
    const el = lim.find((x) => x.name === '엘리스타')!;
    expect(el).toMatchObject({ hexes: [ELISTA], cap: 3 });
    expect(lim.every((x) => x.cap === 3 || x.cap === 6)).toBe(true);
    // 증원 박스의 소련 유닛을 도착한 것으로: RE 순서대로 채운다
    const box = s.units.filter((u) => u.side === 'allied' && u.hex === ARRIVAL_BOX.allied && !u.dead && u.kind !== 'transport');
    for (const u of box) u.arrivesTurn = undefined;
    // 크기를 정해 둔다: 1 RE 여덟과 4 RE 하나
    const pick = box.filter((u) => currentRE(u) === u.re).slice(0, 9);
    expect(pick.length).toBe(9);
    const [one, big, ...more] = pick as [typeof box[0], typeof box[0], ...typeof box];
    for (const u of pick) u.re = u === big ? 4 : 1;
    expect([currentRE(one), currentRE(big)]).toEqual([1, 4]);
    // 3 RE를 넘는 유닛은 처음부터 엘리스타에 못 들어온다 — 다른 진입 헥스는 그대로
    const bigHx = CBGB2_RULES.boxes!.exitTargets(s, ctx, [big.id], [])!;
    expect(bigHx.includes(ELISTA)).toBe(false);
    expect(bigHx.length).toBeGreaterThan(0);
    expect(() => applyCommand(ctx, s, cmd('boxToMap', [big.id], [], ELISTA))).toThrow(/엘리스타는 턴마다 증원 3 RE까지 \(1\.8c/);
    // 받은 SP도 이 한도에 든다: 1 SP(4T)를 엘리스타에 놓으면 1 RE가 찬다 — 3 SP를 넘겨 놓을 수는 없다
    s.supplyToPlace = [{ id: 'SAx', side: 'allied', tokens: 20, why: '시험', hexes: [ELISTA, 'GB E2.27'] }];
    expect(() => applyCommand(ctx, s, cmd('placeArrivedSupply', 'SAx', ELISTA, 16))).toThrow(/엘리스타는 턴마다 증원 3 RE까지 \(1\.8c — 유닛과 SP를 합쳐서.*여기에는 3 SP까지만/);
    s = applyCommand(ctx, s, cmd('placeArrivedSupply', 'SAx', ELISTA, 4));
    expect(arrivalUsed(s, '엘리스타')).toBe(1);
    // 이제 유닛은 2 RE까지만: 1 RE 둘은 되고 셋째는 안 된다. 한도가 없는 헥스의 SP는 세지 않는다
    s = applyCommand(ctx, s, cmd('placeArrivedSupply', 'SAx', 'GB E2.27', 8));
    expect(arrivalUsed(s, '엘리스타')).toBe(1);
    for (const u of [one, more[0]!]) s = applyCommand(ctx, s, cmd('boxToMap', [u.id], [], ELISTA));
    expect(arrivalUsed(s, '엘리스타')).toBe(3);
    expect(() => applyCommand(ctx, s, cmd('boxToMap', [more[1]!.id], [], ELISTA))).toThrow(/이번 턴에 3 RE가 들어왔고, 고른 것은 1 RE/);
    expect(() => applyCommand(ctx, s, cmd('placeArrivedSupply', 'SAx', ELISTA, 1))).toThrow(/여기에는 0T까지만/);
    expect(s.log.some((l) => /엘리스타: 이번 턴 증원 3 \/ 3 RE \(1\.8c — 유닛과 SP를 합쳐서\)/.test(l))).toBe(true);
    // 문구의 조사는 받침에 맞춘다 (세바스토폴은 · 엘리스타는)
    { const sev = cbLimitedEntries(s, map).find((x) => x.name === '세바스토폴'); if (sev) expect(arrivalSupplyProblem(s, map, 'allied', sev.hexes[0]!, 400)).toMatch(/^세바스토폴은 턴마다/); }
    // 다음 턴에는 한도가 새로 — 아래는 유닛만으로 다시 채워 본다
    s.pos = { ...s.pos, turn: s.pos.turn + 1 };
    expect(arrivalUsed(s, '엘리스타')).toBe(0);
    more.splice(0, 2);
    // 1 RE씩 세 개까지
    expect(CBGB2_RULES.boxes!.exitTargets(s, ctx, [more[0]!.id], [])!.includes(ELISTA)).toBe(true);
    for (const u of [more[0]!, more[1]!, more[2]!]) s = applyCommand(ctx, s, cmd('boxToMap', [u.id], [], ELISTA));
    expect(arrivalUsed(s, '엘리스타')).toBe(3);
    expect(s.log.some((l) => /엘리스타: 이번 턴 증원 3 \/ 3 RE \(1\.8c/.test(l))).toBe(true);
    const next = more[3]!;
    expect(CBGB2_RULES.boxes!.exitTargets(s, ctx, [next.id], [])!.includes(ELISTA)).toBe(false);
    expect(() => applyCommand(ctx, s, cmd('boxToMap', [next.id], [], ELISTA))).toThrow(/이번 턴에 3 RE가 들어왔고, 고른 것은 1 RE/);
    // 다음 턴에는 한도가 새로
    s.pos = { ...s.pos, turn: s.pos.turn + 1 };
    expect(arrivalUsed(s, '엘리스타')).toBe(0);
    expect(CBGB2_RULES.boxes!.exitTargets(s, ctx, [next.id], [])!.includes(ELISTA)).toBe(true);
  });

  it('플레이 구역: GBII 캠페인은 GBII 지도만, CB 6.1은 남동 보드만', () => {
    build('cbgb2-gbii-7-1');
    expect(CBGB2_RULES.forbiddenHex!('axis', 'EatG A10.10')).toBe(true);
    expect(CBGB2_RULES.forbiddenHex!('axis', 'GB F5.10')).toBe(false);
    const s = build('cbgb2-cb-6-1');
    expect(s.units.filter(onMap).length).toBeGreaterThan(20);
    expect(CBGB2_RULES.forbiddenHex!('axis', 'GB C10.10')).toBe(true);
  });

  for (const id of ['cbgb2-gbii-5-1', 'cbgb2-cb-training-chir-river-battles']) {
    it(`${id}: 마지막 턴까지 단계 진행`, () => {
      let s = beginGame(ctx, build(id));
      s = autoSetupAll(ctx, s);
      let steps = 0;
      while (!s.over && s.pos.turn <= s.lastTurn && steps < 600) {
        try { s = advanceStep(ctx, autoLoss(ctx, s)); } catch (err) { throw new Error(`${id} ${JSON.stringify(s.pos)}: ${(err as Error).message}`); }
        if (s.setupPhase) s = autoSetupAll(ctx, s);
        steps++;
      }
      expect(s.over || s.pos.turn > s.lastTurn).toBe(true);
    }, 300000);
  }
});
