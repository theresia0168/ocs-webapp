// Case Blue (OCS #10) + Guderian's Blitzkrieg II (OCS #4-08) 게임 규칙.
// 출처: MMP/OCS/GB II/Case-Blue-Rules-v2.04-12-2015.pdf (두 게임 공용 규칙서 v2.04), GBII-Reprint-Rules-only.pdf.
// ⚠ MMP 저작물 요약 — 공개 저장소에서는 분리할 것.
//
// 구현한 것
//   1.6a·b 지도 가장자리 보급원 (추축: 서쪽 가장자리 철도 헥스 / 소련: 동쪽 가장자리 철도·도로·소로 헥스 + 살스크·엘리스타·프롤로보)
//   1.7    항구는 1 SP 이상이면 점유 측 보급원 (해역 제한은 미구현)
//   1.3    날씨표 (주사위 1개 = 지면 상태, 1개 = 비행). 제한 비행이면 항공 작전은 이동 페이즈에만
//   1.10   Tree Bark Soup, 1.11 Sausages: 보급 페이즈에 헥스 정보 칸의 버튼으로 마커를 놓는다
//   1.13   보충표: 증원 페이즈에 2d6(1941년 −1, 1943년 +1) → 전투기·그 밖 항공·Pax·Eq (지도 세트 일부만 쓰면 포인트마다 주사위로 세트 배정)
//   1.13a  싼 소련 보병: 그 턴 보충표에서 Pax를 받았으면 Pax 1로 12-2-2·11-1-1·10-0-1 소총 사단 하나를 무작위로 완편 재건 (증원 페이즈, 헥스 버튼)
//   3.1    대규모 공세: 소련 이동 단계에 선언(횟수 = 시나리오 파일의 마커 수) → 그 턴 추축 반응 페이즈 없음, 다음 턴 소련 선공. 2.6e 경보 대대 굴림 알림
//   1.5    보급표: 증원 페이즈에 2d6 → 받는 SP (지도 세트별 보급 상태 + 역사상 주공 +2). 1.12a 철도 수송량(세트 합계)
//   2.1·3.4a 힙 샷: 독일만
//   지형 효과표(보통 날씨), 하천 종류(소·대·볼가급), 호수 헥스변
// 아직 수동·미구현 (docs/cbgb2.md 참고)
//   1.3 날씨의 지형 효과(진창·결빙 칸)와 2.3 겨울 규칙, 1.5 보급표, 1.9 경제, 1.10 Tree Bark Soup, 1.11 Sausages, 1.12 철도 궤간·구역별 수송량,
//   1.13 보충표, 1.14 비상 풀, 2.x·3.x·4.x 특별 규칙(대규모 공세, 파르티잔, 스탈린 등), 5.0 승리 점수
// 값이 규칙서에 없어 가정한 것은 '가정'이라고 적었다.
//
// 구조: 이 폴더가 Case Blue · GBII 전용 규칙의 전부다. 엔진(src/engine)은 이 폴더를 모르고, 여기서 만든 GameRules 훅만 부른다.
//   calendar  턴 ↔ 날짜            state     타이틀 전용 상태(s.cb)·시나리오 전용 값
//   area      플레이 구역·보급원    weather   1.3 날씨표·날씨 지형
//   supplyTable 1.5 보급표·1.12a    repls     1.13 보충표·1.13a
//   rebuild   1.2d 재건표           markers   1.10 Soup·1.11 Sausage
//   massive   3.1 대규모 공세·2.6e  winter41  2.3 1941–42년 겨울
//   places    이름 있는 곳          control   점유 추적 ('가졌다')
//   moscow    4.7 모스크바 함락 효과  stalin    4.5 스탈린과 정부
//   tankCorps 3.5c 전차 군단 밀집   redAirForce 3.4b 소련 공군 제한
//   noRetreat 4.2 스탈린의 후퇴 금지
//   victory   4.6 GBII 승리 점수    strategic 5.0 전략 승리·2.5 독일의 전략 선택
//   feature   기능 하나의 꼴
// 새 규칙은 기능(CbFeature) 하나로 만들어 아래 FEATURES에 넣는다 — 다른 기능이나 엔진을 고치지 않는다.

import type { GameRules } from '../../engine/game';
import { notify, RuleError } from '../../engine/game';
import { cbBaseSupplySources, cbMap, cbOutsideArea, cbPlayAreaOf, cbPortCapacityT } from './area';
export { cbHalfHex } from './area';
import { cbDate } from './calendar';
import type { CbFeature } from './feature';
import { cbTakeRollSteps } from './feature';
import { cbSupplyEntryHexes } from './supplyTable';
import { CBGB2_RULE_NAMES } from './ruleNames';
import { setSupplyEntryCities } from './supplyTable';
import { cbEntryPoints } from './entry';
import { markersFeature } from './markers';
import { massiveChoosesFlight, massiveFeature } from './massive';
import { sovietDropBlocked } from './airdrop';
import { alertFeature } from './alertUnits';
import { AXIS_HQ_NOTE, axisHqServes } from './axisHq';
import { entryLines } from './entry';
import { hedgehogLimit, hedgehogLimitFeature } from './hedgehogLimit';
import { mmdBlocked, mmdSetupBases } from './mmd';
import { nkvdAttritionAr, nkvdDefenderAr } from './nkvd';
import { moscowFeature, moscowRebuildBlocked } from './moscow';
import { noRetreatBlocks } from './noRetreat';
import { cbRebuild } from './rebuild';
import { redAirBlocked, redAirTransferStaysActive } from './redAirForce';
import { afterSeaShip, portSourceBlocked, seaRouteBlocked } from './ports';
import { guardsAirFeature, guardsAirRebuildBlocked } from './guardsAir';
import { cornerFeature } from './corner';
import { defenseLineFloor, defenseLinesFeature } from './defenseLines';
import { fortressFeature, fortressFreeDefense, fortressFreeRefit } from './fortress';
import { guardsCorpsFeature } from './guardsCorps';
import { ooaEmergencyReleases, ooaFeature } from './ooa';
import { partisanRailCuts, partisansFeature } from './partisans';
import { NIKOLAYEV_BASES, NIKOLAYEV_HELP, NIKOLAYEV_NAMES, NIKOLAYEV_REFIT, nikolayevRange, NIKOLAYEV, nikolayevInPlay } from './nikolayev';
import { paxArrivalsFeature } from './paxArrivals';
import { eqArrivalsFeature } from './eqArrivals';
import { creteFeature } from './crete';
export { CRETE_JU52 } from './crete';
export { EQ_OOA, TANK_HOLD_EQ } from './eqArrivals';
import { guardsExchangeFeature } from './guardsExchange';
import { ronaFeature } from './rona';
import { schererFeature } from './scherer';
import { seaborneFeature } from './seaborne';
import { trainOffRail, trainsFeature } from './trains';
import { instructorsFeature } from './instructors';
export { INSTRUCTORS_OPTION, INSTRUCTORS_REMOVED } from './instructors';
import { skiFeature } from './ski';
import { SOUTH_AIR, SOUTH_AIR_REFIT, SOUTH_BOX, SOUTH_BOX_HELP, SOUTH_BOX_NAMES, southAirRange, southBoxes, southBoxFeature, southBoxFriendly, southBoxInPlay } from './southBox';
import { replsFeature } from './repls';
import { cbBreakdownLimit } from './breakdowns';
import { EMERGENCY_CMD, emergencyFeature, emergencyRelease, emergencyTodo, setEmergencyOoaDue } from './emergency';
import { rivalsFeature, rivalsMissionBlocked, rivalsOnCombat, rivalsSetupBases, rivalsForbidden } from './rivals';
import { sovietArtilleryBlocked } from './sovietArtillery';
import { stalinFeature, stalinRebuildHq } from './stalin';
import { startDatesFeature } from './startDates';
import { strategicFeature } from './strategic';
import { DORA_CMD, doraAfterBarrage, doraBarrageBlocked, doraColumn, doraDeploy, doraOrientBlocked, doraTodo, RAILGUN_CMD, railGunMove, railGunsFeature, railGunTodo } from './railGuns';
import { cbPlanMainEffort, cbRailCapOf, cbSeaCapOf, cbSupplyCaches, MAIN_EFFORT_CMD, mainEffortTodo, supplyTableFeature } from './supplyTable';
import { tankCorpsFeature } from './tankCorps';
import { cbVictory, placeVpFeature, attackLossDeclared } from './victory';
export { placeVpCount, placeVpFeature, autoWinReason } from './victory';
import { tk24Feature } from './tk24';
import { ARRIVAL_BOX, ARRIVAL_DECLINE_CMD, ARRIVAL_SOUTH_CMD, arrivalSupplyPlaced, arrivalSupplyProblem, arrivalAuto, arrivalDecline, arrivalsBlock, arrivalExit, arrivalsFeature, arrivalsTodo, arrivalToSouthBox, arrivalTargets, isArrivalPick, setArrivalEntryHexes, setArrivalLimits, setArrivalSouthBox } from './arrivals';
import { cbLimitedEntries } from './entry';
import { FREE_AUTO_CMD, FREE_SETUP_BOX, freeSetupAuto, freeSetupBlock, freeSetupExit, freeSetupFeature, freeSetupTargets, freeSetupTodo, freeSetupTrays, isFreeSetupPick } from './freeSetup';
export { FREE_SETUP_BOX, freeRuleFromLabel, freeSetupLeft, freeSetupMust, freeSetupProblem, type FreeRule } from './freeSetup';
export { TK24_ENTRY, TK24_UNITS, tk24EastTrigger, tk24Problem } from './tk24';
import { cbWeatherParse, rollCbWeather, hipShootInLimitedFlight } from './weather';
import { FROST_CMD, frostSwap, frostTodo, winter41Feature } from './winter41';
import { stalingradWorkerAfterRetreat, stalingradWorkerBound, stalingradWorkerRail, workerBuildLimit, workersFeature } from './workers';

export { cbDate } from './calendar';
export { cbMarkers, type CbArea, type CbMapSet, type CbMarkers, type CbScenarioInfo } from './state';
export { cbPlayArea, setCbPlayArea } from './area';
export { CB_GROUND, cbWeather, cbWeatherParse, cbWeatherText, installCbWeatherTerrain, type CbWeather } from './weather';
export { RAILGUN_CMD, railGunMove, railGunTargets, railGunTodo, railGunsReady, DORA_CMD, DORA_TURNS, doraProblem, doraDeploy, doraTodo, doraBarrageBlocked } from './railGuns';
export { cbSupplyCaches } from './supplyTable';
export { cbGermanGauge, convertGauge, fixGauge, gaugeConvertProblem, railheadsFromMarks } from './gauge';
import { gaugeAfterMove, gaugeMarks, gaugeOnStart, gaugeUsable } from './gauge';
export { gaugeAfterMove, gaugeOnStart, gaugeUsable };
export { cbSpecialTraceArea, gaugeMarks } from './gauge';
export { cbFullCampaign, cbMainEffortNext, cbMainEffortOf, mainEffortTodo, MAIN_EFFORT_CMD, cbMainEffort, cbRailCap, cbSupplyRoll, cbSupplyStatus, cbEconomyMods, baskunchakLine } from './supplyTable';
export { artyRebuildProblem, truckLossProblem, cbCheapDivision, cbReplGoesTo, cbReplRoll, cheapProblem, secondReplProblem, type CbRepl } from './repls';
export { cbRebuild, type CbRebuild } from './rebuild';
export { massiveProblem } from './massive';
export { noRetreatBlocks, noRetreatLifted } from './noRetreat';
export { sovietArtilleryBlocked } from './sovietArtillery';
export { GUDERIAN_MULT, startDatesInit } from './startDates';
export { RED_AIR_RANGE, redAirBlocked } from './redAirForce';
export { inMmdArea, isMmd, mmdBlocked, MMD_RANGE } from './mmd';
export { isNkvdBorder, nkvdAttritionAr, nkvdDefenderAr } from './nkvd';
export { hedgehogLimit } from './hedgehogLimit';
export { WORKER_LIMIT, STALINGRAD_WORKERS, stalingradWorkerProblem, workerHexOk, workerProblem } from './workers';
export { moscowRebuildBlocked, withholdArrivals } from './moscow';
export { SOVIET_DROP_RANGE, sovietDropBlocked } from './airdrop';
export { axisHqServes } from './axisHq';
export { afterSeaShip, kerchFrozen, rostovRiverOpen, portSourceBlocked, routeBody, seaCapBy, seaRouteBlocked, seaUsedT, SOUTH_BOX_PORT_T } from './ports';
export { SOUTH_AIR, SOUTH_AIR_ENTRIES, SOUTH_BOX, southAirRange, southBoxInPlay, southBoxStars } from './southBox';
export { abnExchange, exchangeCandidates, exchangePair, guardsPool } from './guardsExchange';
export { GUARDS_EXCHANGE_UNITS } from './guardsExchangeData';
export { GUARDS_CORPS } from './guardsCorps';
export { CORNER, cornerMovers, cornerProblem } from './corner';
export { DEFENSE_LINE_HEXES, isDefenseLine } from './defenseLines';
export { fortresses, fortressOf, fortressProblem, FORTRESS_RANGE, KOR_BNS, korAvailable, korProblem } from './fortress';
export { ooaNotesDue } from './ooa';
export { NIKOLAYEV, NIKOLAYEV_ENTRIES, nikolayevRange } from './nikolayev';
export { partisanBnProblem, partisanBns, partisanRaidProblem, partisanRailCuts, partisanRailProblem, partisansLeft, partisanZone, raidStrength } from './partisans';
export { OOA_NOTES } from './ooaData';
export { GUARDS_AIR, guardsAirPool, guardsAirProblem } from './guardsAir';
export { BRYANSK, RONA_BNS, ronaLeft } from './rona';
export { SCHERER, schererProblem, schererWaiting } from './scherer';
export { TRAINS } from './trains';
export { isCoast, seaborneCap, seaborneCargo, seaborneLandProblem, seaborneLeft, SEABORNE_MAX } from './seaborne';
export { skiAbsorbProblem, skiBdeProblem, skiBnProblem, skiLimit, skiOnMap } from './ski';
export { CB_PORTS, cbPortAt, type CbPort } from './places';
export { ALERT_RANGE, alertCap, alertProblem, freeAnchor } from './alertUnits';
export { rivalsMissionBlocked, rivalsOnCombat, rivalViolations } from './rivals';
export { cbSupplyEntryHexes } from './supplyTable';
export { cbEntryEdges } from './area';
setEmergencyOoaDue((s, side) => ooaEmergencyReleases(s, side)); // 1.14: 도착표가 방출시키는 날짜에 방출 버튼
setArrivalSouthBox((s) => (southBoxInPlay(s) ? SOUTH_BOX : null)); // 1.8b 6: 소련 증원은 남쪽 끝 박스로도
setArrivalLimits((s, map) => cbLimitedEntries(s, map)); // 1.8c: 제한 진입점의 턴당 RE 한도
setArrivalEntryHexes((s, map, side) => cbSupplyEntryHexes(s, map, side)); // 1.8: 증원 유닛도 받은 SP와 같은 진입 헥스로
setSupplyEntryCities((s, map, side) => cbEntryPoints(s, map, side).filter((p) => p.open).map((p) => ({ name: p.name, hexes: p.hexes }))); // 1.8: 받은 SP는 열린 진입 도시에도 놓을 수 있다
export { cbEntryPoints, eastEdgeRail, entryLines, railLinked, volgaNorthHexes, type EntryPoint } from './entry';
export { checkTankCorps, compact, isTankCorps } from './tankCorps';
export { countSvp, objectiveHolder, objectivesOf, strategicAtTurnEnd, strategicTotals, usesStrategic, type StrategicChoice } from './strategic';
export { evacuateProblem, STALIN_RAIL_COST, syncStalinMarker } from './stalin';
export { SOUTH_EDGE_STARS, SOUTH_EDGE_STARS_J, SOUTH_EDGE_AIR_STARS, SOUTH_EDGE_STARS_K, GB_VP_CITIES, GROZNY, KHARKOV, KRASNODAR, MAIKOP, OIL_GROZNY, OIL_MAIKOP, ROSTOV, SEVASTOPOL, SMOLENSK, STALINGRAD, TUAPSE, KREMLIN, MOSCOW, isMoscow, type VpCity, POLTAVA, DNEPROPETROVSK } from './places';
export { axisVpCities, holder, moscowAxisHexes, moscowFallen, updateControl } from './control';
export { panjeHexes, winter41Initial, FROST_CMD, frostSwaps, frostTodo, type Winter41 } from './winter41';
export { bindCbMap } from './area';
export { ARRIVAL_BOX, ARRIVAL_DECLINE_CMD, ARRIVAL_SOUTH_CMD, arrivalAuto, arrivalMust, arrivalsBlock, arrivalLimitProblem, arrivalTargets, arrivalUsed, isArrivalPick } from './arrivals';
export { cbLimitedEntries } from './entry';
export { EMERGENCY_CMD, emergencyCredit, emergencyPool, emergencyTodo } from './emergency';
export type { CbFeature } from './feature';

/** 기능 목록. 순서 = 증원 페이즈 처리 순서 (모스크바 점유 확인 → 보급표 → 보충표 → 경보 대대) */
const whereMemo = new WeakMap<object, Partial<Record<'axis' | 'allied', string>>>(); // arrivalWhere의 기억

// arrivalsFeature는 맨 뒤 — 근위 교환·스키·Pax처럼 다른 기능이 증원 페이즈에 먼저 거둬 가는 유닛을 '놓을 증원'으로 세지 않게
export const CB_FEATURES: CbFeature[] = [instructorsFeature, eqArrivalsFeature, creteFeature, freeSetupFeature, emergencyFeature, placeVpFeature, tk24Feature, southBoxFeature, skiFeature, guardsAirFeature, guardsExchangeFeature, guardsCorpsFeature, ooaFeature, partisansFeature, fortressFeature, seaborneFeature, cornerFeature, defenseLinesFeature, ronaFeature, schererFeature, paxArrivalsFeature, trainsFeature, moscowFeature, supplyTableFeature, replsFeature, massiveFeature, markersFeature, winter41Feature, stalinFeature, strategicFeature, tankCorpsFeature, startDatesFeature, hedgehogLimitFeature, workersFeature, rivalsFeature, alertFeature, railGunsFeature, arrivalsFeature];

function firstOf<T>(pick: (f: CbFeature) => T | null | undefined): T | null {
  for (const f of CB_FEATURES) { const v = pick(f); if (v) return v; }
  return null;
}

export const CBGB2_RULES: GameRules = {
  id: 'cbgb2',
  name: 'Case Blue + GBII',
  ruleNames: { label: 'Case Blue + GBII', short: 'CB+GBII', names: CBGB2_RULE_NAMES }, // 규칙 번호 툴팁의 이름표
  turnName: (t) => { const d = cbDate(t); return d ? `${d[0]}년 ${d[1]}월 ${d[2]}일` : `${t}턴`; },

  // ---- 기능들이 채우는 훅 ----
  hexActions: (s, map, hex) => CB_FEATURES.flatMap((f) => f.hexActions?.(s, map, hex) ?? []),
  doHexAction(prev, ctx, id, hex) {
    const run = firstOf((f) => f.actions?.[id]);
    if (!run) throw new RuleError(`모르는 행동: ${id}`);
    const s = structuredClone(prev);
    run(s, ctx, hex);
    return s;
  },
  beforeArrivals(s, side) {
    cbTakeRollSteps(); // 앞서 남은 것이 있으면 버린다
    // 읽기 쉽게 묶음으로: 받은 것(보급표·보충표 결과) → 할 일(▶) → 그 밖의 알림 → 참고(※ 굴림의 근거)
    const got: string[] = [], todo: string[] = [], rest: string[] = [], ref: string[] = [];
    for (const f of CB_FEATURES) {
      const table = /^1\.(5|13) /.test(f.name);
      let last = rest; // 딸린 줄('· ')은 바로 윗줄의 묶음을 따라간다
      for (const l of f.beforeArrivals?.(s, side) ?? []) {
        if (!l.startsWith('· ')) last = l.startsWith('▶') ? todo : l.startsWith('※') ? ref : table ? got : rest;
        last.push(l);
      }
    }
    const steps = cbTakeRollSteps(); // 굴림마다 따로: 무엇의 굴림인지·눈·결과를 하나씩 보여 준다
    const lines = [...got, ...todo, ...rest];
    { const map = cbMap(); if (map && (lines.length || ref.length)) lines.push(...entryLines(s, map, side)); } // 1.8 증원 진입 도시
    lines.push(...ref);
    if (!lines.length) return null;
    const who = side === 'axis' ? '추축' : '소련';
    // 굴림은 따로 알림 하나로 (굴림마다 주사위와 결과), 받은 것·할 일은 그 뒤의 알림으로
    if (steps.length) notify(s, `${who} 증원 페이즈 굴림`, [], 'roll', steps);
    return { title: `${who} 증원 페이즈 — 받은 것과 할 일`, lines };
  },
  // 엔진은 새 단계에 들어설 때마다 이 훅을 부른다 — 기능의 '단계 진입' 처리를 먼저 하고, 건너뛸지 답한다
  skipStep(s) {
    for (const f of CB_FEATURES) f.onStepEnter?.(s);
    return firstOf((f) => f.skipStep?.(s));
  },
  fixedFirstPlayer: (s) => firstOf((f) => f.fixedFirstPlayer?.(s)),
  alwaysSupplied: (s, map, u) => CB_FEATURES.some((f) => f.alwaysSupplied?.(s, map, u)),
  playArea: (s, map) => cbPlayAreaOf(s, map),
  // 1.7: 바다마다의 제한에 걸린 항구는 보급원에서 뺀다 (시나리오가 보급원을 직접 정한 판은 그대로)
  supplySources: (s, map, side) => [...new Set([...cbBaseSupplySources(s, map, side).filter((h) => !!s.scenario?.supplySources?.[side] || !portSourceBlocked(s, h, side)), ...CB_FEATURES.flatMap((f) => f.extraSupplySources?.(s, map, side) ?? [])])],

  // ---- 표·값 ----
  // 1.3: 지면 주사위 1개 + 비행 주사위 1개 (엔진이 넘기는 2d6 값은 쓰지 않는다). 지형 효과는 weather.ts의 installCbWeatherTerrain
  rollWeather(s) {
    const text = rollCbWeather(s, massiveChoosesFlight(s));
    // 그 날씨에 딸린 사건 (예: 2.3 1941–42년 겨울)
    const w = cbWeatherParse(text);
    const raw = w ? CB_FEATURES.flatMap((f) => f.afterWeather?.(s, w) ?? []) : [];
    // 읽기 쉽게: 결과 → 할 일(▶) → 참고(※). 딸린 줄('· ')은 바로 윗줄의 묶음을 따라간다
    const res: string[] = [], todo: string[] = [], ref: string[] = [];
    let last = res;
    for (const l of raw) { if (!l.startsWith('· ')) last = l.startsWith('▶') ? todo : l.startsWith('※') ? ref : res; last.push(l); }
    const lines = [...res, ...todo, ...ref];
    if (lines.length) notify(s, '날씨에 딸린 사건', lines, 'roll');
    return text;
  },
  // 날씨표 Flight Effects: 제한 비행 = 항공 작전은 자기 정규 이동 페이즈에만 (정비는 평소대로)
  flightAllowed: (weather, phase) => !/비행 제한/.test(weather) || phase === 'movement',
  // 3.4b 소련 공군: 반응 페이즈 불가, 1942년 5월 전에는 이동 페이즈만, 소탕·포격·철도 차단은 20헥스 안
  transferStaysActive: redAirTransferStaysActive, // 선택 6.3b B
  airRebuildBlocked: guardsAirRebuildBlocked, // 3.4e
  rebuildHqHexes: stalinRebuildHq, // 4.5
  missionBlocked: (s, m) => redAirBlocked(s, m) ?? mmdBlocked(s, m) ?? rivalsMissionBlocked(s, m) ?? hipShootInLimitedFlight(s, m), // 3.4b, 3.4c·d, 2.6b, 선택 6.2f
  onCombatDeclared: (s, info) => { const r = rivalsOnCombat(s, info); attackLossDeclared(s, info.attackers); return r; }, // 2.6b, 6.2 공격 손실 점수
  airDrop: { targetBlocked: (s, side, hex) => { const map = cbMap(); return map ? sovietDropBlocked(s, { map, rules: CBGB2_RULES }, side, hex) : null; } }, // 3.4f
  rebuildBlocked: moscowRebuildBlocked, // 4.7c
  hqServes: axisHqServes, hqServesNote: AXIS_HQ_NOTE, // 2.6a
  defenderAr: nkvdDefenderAr, // 3.5i
  attritionAr: nkvdAttritionAr, // 3.5i
  buildLimit: (s, side, kind, hex, units) => hedgehogLimit(s, side, kind, hex, units) ?? workerBuildLimit(s, kind, hex, units), // 3.5k, 3.5f
  // 자유 배치 (freeSetup.ts): 책의 조건을 아는 시나리오는 다 놓아야 그 진영의 배치를 마친다. 자동 배치는 조건에 맞는 헥스에 고르게
  autoSetupMapFirst: true, // 항공기 자동 배치: 지도 위 기지 먼저, 니콜라예프·남쪽 끝 박스는 다 찼을 때만
  setupBlock: (s, side) => freeSetupBlock(s, side),
  titleTodos: (s, ctx) => [...freeSetupTodo(s), ...arrivalsTodo(s), ...emergencyTodo(s), ...mainEffortTodo(s), ...railGunTodo(s, ctx), ...doraTodo(s, ctx), ...frostTodo(s)],
  // 증원표의 증원 박스 옆 설명 (1.8): 그 진영의 증원이 지금 들어올 수 있는 곳 — 가장자리, 열린 진입 도시, 소련은 제한 진입점의 한도와 남쪽 끝 박스
  arrivalWhere(s, box, side) {
    const map = cbMap();
    if (!map || box !== ARRIVAL_BOX[side]) return undefined;
    // 증원표는 유닛마다 묻는다 — 철도 연결 판정이 무거우니 상태 객체마다 한 번만 구한다
    const memo = whereMemo.get(s) ?? {};
    if (!whereMemo.has(s)) whereMemo.set(s, memo);
    if (memo[side]) return memo[side];
    const open = cbEntryPoints(s, map, side).filter((p) => p.open);
    const limited = side === 'allied' ? cbLimitedEntries(s, map) : [];
    const cities = open.filter((p) => !limited.some((l) => l.name === p.name)).map((p) => p.name);
    const parts = [`${side === 'axis' ? '서쪽' : '동쪽'} 지도 가장자리의 철도·도로 헥스`];
    if (cities.length) parts.push(`열린 진입 도시 ${cities.join('·')}`);
    if (limited.length) parts.push(`제한 진입점 ${limited.map((l) => `${l.name}(턴당 ${l.cap} RE)`).join('·')}`);
    if (side === 'allied' && southBoxInPlay(s)) parts.push('남쪽 끝 박스');
    return (memo[side] = `1.8${side === 'axis' ? 'a' : 'b'} 진입 헥스: ${parts.join(', ')}`);
  },
  titleTrays: (s, viewer) => freeSetupTrays(s, viewer), // 게임 전 배치 창의 묶음 (조건별)
  breakdownLimit: cbBreakdownLimit, // 20.0 분견 연대 카운터 장수
  // 1.8c: 제한 진입점의 턴당 RE 한도에는 그곳에 놓는 SP도 든다 (1 SP = 1 RE)
  supplyPlaceProblem: (s, ctx, side, hex, tokens) => arrivalSupplyProblem(s, ctx.map, side, hex, tokens),
  onSupplyPlaced: (s, ctx, side, hex, tokens) => arrivalSupplyPlaced(s, ctx.map, side, hex, tokens),
  // 13.6: 증원은 미룰 수 없다 — 놓을 수 있는 증원이 남아 있으면 다음 단계로 못 넘어가고, '남은 증원 자동 배치'로 한꺼번에 놓을 수 있다
  autoArrivals: (s, ctx, side) => arrivalAuto(s, ctx.map, side),
  blockAdvance: (s, ctx) => { const map = ctx?.map ?? cbMap(); return map ? arrivalsBlock(s, map) : null; },
  arrivalBoxes: ARRIVAL_BOX,
  windowBoxes: Object.values(FREE_SETUP_BOX), // 자유 배치 박스는 지도 옆에 그리지 않음 — 게임 전 배치 창의 묶음(titleTrays)으로 (코어 화면) // 1.8: 증원 박스는 지도 옆에 그리지 않고 증원 페이즈의 '증원 배치' 창으로 (코어 화면)
  // 할 일 칸의 '자동으로 놓기' — 게임 전 배치에서 지금 차례인 진영의 자유 배치 유닛을 조건에 맞는 헥스에
  titleCommand(s, ctx, id, args) {
    if (id === ARRIVAL_SOUTH_CMD) { arrivalToSouthBox(s, String(args[0] ?? '')); return; } // 1.8b 6
    if (id === ARRIVAL_DECLINE_CMD) { arrivalDecline(s, String(args[0] ?? '')); return; } // 선택 증원 받지 않기
    if (id === MAIN_EFFORT_CMD) { cbPlanMainEffort(s, args[0] === 'axis' ? 'axis' : 'allied', String(args[1] ?? '')); return; } // 1.5a 다음 달 주공
    if (id === FROST_CMD) { frostSwap(s, String(args[0] ?? ''), String(args[1] ?? '')); return; } // 2.3c 동상 손실을 분견 연대로
    if (id === DORA_CMD) { doraDeploy(s, ctx); return; } // 1.12h 도라를 전투 모드로
    if (id === RAILGUN_CMD) { railGunMove(s, ctx, String(args[0] ?? ''), String(args[1] ?? '')); return; } // 1.12g 열차포의 철도 이동
    if (id === EMERGENCY_CMD) { emergencyRelease(s, String(args[0] ?? ''), String(args[1] ?? '')); return; } // 1.14 비상 증원 방출
    if (id !== FREE_AUTO_CMD) throw new RuleError(`모르는 명령: ${id}`);
    const side = args[0] === 'axis' ? 'axis' : 'allied';
    const ph = s.setupPhase;
    if (!ph || ph.order[ph.idx] !== side) throw new RuleError('지금은 그 진영의 배치 차례가 아님');
    // 둘째 인자 = 그 진영의 몇째 묶음인지 (배치 창의 묶음 옆 버튼). 없으면 그 진영의 것 전부
    const tray = args[1] === undefined ? undefined : freeSetupTrays(s, side)[Number(args[1])];
    if (args[1] !== undefined && !tray) throw new RuleError('그 묶음은 이미 다 놓았음');
    freeSetupAuto(s, ctx.map, side, tray ? new Set(tray.unitIds) : undefined);
  },
  autoSetupTitle: (s, side) => freeSetupAuto(s, cbMap(), side),
  // 시작 배치·도착 기지. 이 판의 지도에 닿지 않는 오프맵 기지(GBII만 쓰는 판의 니콜라예프, Case Blue 남쪽 끝이 없는 판의 남쪽 끝 박스)는 뺀다 —
  // 넣어 두면 자동 배치가 항공기를 닿을 수 없는 박스로 보낸다
  setupBases: (s, ctx, where, own, off) => {
    const live = off.filter((b) => (b === `off:${SOUTH_AIR}` ? southBoxInPlay(s) : b === `off:${NIKOLAYEV}` ? nikolayevInPlay(ctx.map, s) : true));
    // 모듈의 'Air units: GB II' 같은 묶음: 그 지도 세트의 기지에만. 오프맵 기지는 니콜라예프(EatG·Case Blue 쪽)·남쪽 끝(Case Blue 쪽)
    if (where.startsWith('set:')) {
      const sets = where.slice(4).split('+');
      const setOf = (h: string) => (h.startsWith('GB ') ? 'GBII' : h.startsWith('EatG ') ? 'EatG' : 'CB');
      const on = own.filter((h) => sets.includes(setOf(h)));
      const offOk = live.filter((b) => (b === `off:${NIKOLAYEV}` ? sets.includes('EatG') || sets.includes('CB') : b === `off:${SOUTH_AIR}` ? sets.includes('CB') : false));
      return on.length || offOk.length ? [...on, ...offOk] : [...live, ...own]; // 그 세트에 기지가 하나도 없으면 아무 곳 (막히지 않게)
    }
    const t = mmdSetupBases(s, ctx, where, own, live) ?? rivalsSetupBases(s, ctx, where, own, live); // 3.4c MMD 항공기의 배치·도착 기지
    if (t || where === 'carrier') return t;
    // 지도 위 기지를 먼저, 오프맵 기지(니콜라예프·남쪽 끝 박스)는 맨 뒤 — 자동 배치는 앞에서부터 채우는데 오프맵 기지는 한도가 없어,
    // 앞에 두면 항공기가 모두 박스로 간다
    return where === 'offmap' && live.length ? live : [...own, ...live];
  },
  railCap: cbRailCapOf,
  // 4.2 스탈린의 후퇴 금지: 초기에는 소련 공격 가능 유닛을 철도로 동쪽에 내릴 수 없다
  railHexUsable: gaugeUsable, // 1.12b·13.3f 자기 궤간의 철도만
  afterMove: gaugeAfterMove, // 13.3f B 철도 공병의 궤간 전환
  onGameStart: gaugeOnStart, // 시작 전선으로 궤간 고정
  railMarks: gaugeMarks, // 보기 메뉴의 '철도 궤간 경계' 하이라이트
  railBlocked: (s, m) => noRetreatBlocks(s, m) ?? stalingradWorkerRail(m.units, m.to), // + 3.5g 스탈린그라드 노동자 부대는 도시를 못 떠난다
  unitForbiddenHex: (s, u, hex) => stalingradWorkerBound(s, u, hex) || trainOffRail(u, hex, s) || rivalsForbidden(s, u, hex), // 3.5g, 2.6f, 2.6b
  afterRetreat: stalingradWorkerAfterRetreat, // 3.5g
  barrageBlocked: (s, m) => sovietArtilleryBlocked(s, m) ?? doraBarrageBlocked(s, m), // 3.5e, 1.12h
  barrageColumn: doraColumn, afterBarrage: doraAfterBarrage, orientBlocked: doraOrientBlocked, // 1.12h 도라
  seaCap: cbSeaCapOf,
  supplyCaches: cbSupplyCaches, // 21.10 (변경 노트: GBII 3, EatG 2, CB·주공 1)
  hipShootNationalities: ['German'], // 2.1 독일만. 3.4a 소련 공군은 불가
  // 지도 일부만 쓰는 시나리오: 구역 밖으로는 못 나간다 (1.4b: 지도 밖으로 밀려난 유닛은 제거 — 여기서는 진입 자체를 막음)
  forbiddenHex: (_side, hex, s) => cbOutsideArea(hex, s),
  // 상륙표: 이 게임은 소련 해상 강습(3.2)만 있고 표가 다르다 — 미구현. 엔진 기본 형식만 채움 (가정)
  alt: { open: [2, 4] },
  altModifiers: () => [],
  // 1.13 보충표는 표에 Eq 칸·연도 수정·세트 배정이 있어 증원 페이즈 훅(repls.ts)에서 직접 굴린다 → 엔진의 일반 보충 굴림은 끔
  replGroups: { axis: [], allied: [] },
  rollRepl: () => ({ air: 0, paxOrEq: 0, pax: 0 }),
  // 1.2d 공용 재건표. 'rebuilds two'(보충 1로 둘 재건)는 아직 하나씩 1을 낸다
  rebuildCost(u) {
    const r = cbRebuild(u);
    return { eq: r.eq, pax: r.pax };
  },
  replsExpireEndOfPhase: false,
  // 13.5 보충 카운터: 증원으로 도착한다 — 놓는 곳은 증원 진입 헥스(1.8: 지도 가장자리·열린 진입 도시).
  // 사령부 헥스에 바로 놓는 21.7(Revised Rebuilds)은 Case Blue에서 선택 규칙(6.1c) — 게임 시작 때 고름 (기본 꺼짐, optionalRules)
  replEntryHexes: (s, ctx, side) => cbSupplyEntryHexes(s, ctx.map, side),
  revisedRebuilds: true,
  optionalRules: [
    { id: '6.2a', group: 'title', default: false, text: '6.2a Better Winterized Locomotives — 독일 보급표가 1941년 12월–1942년 1월 칸 대신 1941년 10–11월 칸을 1942년 2월 1일 전까지 씀 (독일 +5)' },
    { id: '6.2d', group: 'title', default: false, text: '6.2d Spanish Blue Division — 스페인 250 보병 사단이 1941년 10월 12일 증원으로 옴 (켜지 않으면 오지 않음, 독일 +1)' },
    { id: '1.12b', group: 'title', default: true, text: '1.12b Rail Gauge — 두 진영 모두 자기 궤간의 철도에서만 철도 수송·철도 보급선. 시작 궤간은 시나리오의 독일 철도 종점과 시작 전선으로 정하고, 철도 공병이 이동 페이즈에 들어간 헥스를 자기 궤간으로 바꿈 (끄면 궤간을 따지지 않음)' },
    { id: '6.2c', group: 'title', default: false, text: '6.2c No Crete Disaster — 1941년에 시작하는 판: 독일 Ju-52 8기 추가, 7 공수사단이 비상 증원 풀이 아니라 처음부터 옴 (둘 다 첫 추축 증원 페이즈에 놓음)' },
    { id: '6.2e', group: 'title', default: false, text: '6.2e Hitler Hold on German Tank Production — 1941년에 시작하는 캠페인: 독일은 Eq 보충 6을 처음부터 갖고(원할 때 씀), 1942년 4월 1일 전의 도착표 Eq 보충은 받지 않음' },
    { id: '6.2f', group: 'title', default: false, text: '6.2f No Hip Shoots during Limited Flight — 제한 비행 때는 힙 샷 불가, 비행이 정상일 때만 (규칙서가 강하게 권함)' },
    { id: '6.3a', group: 'title', default: false, text: '6.3a Red God of War — 소련 포병의 제한(3.5e: 같은 헥스의 포병끼리만 한 포격에 합침)을 없앰 (소련 +2)' },
    { id: '6.3b', group: 'title', default: false, text: '6.3b VVS Restrictions — 1942년 5월 전: 소련 항공기의 소탕·포격·철도 차단은 기지에서 10헥스 안(그 뒤 20헥스, 장거리 폭격기·수송기 IL-4·TB.3·Pe.8·Li.2·G.2는 제한 없음), 소련 전투기는 기지 이동 뒤 활성으로 남지 못함 (독일 +2)' },
    { id: '6.3c', group: 'title', default: false, text: '6.3c Release of the MMD — 모스크바 군관구 항공기의 제한(3.4c·d: 모스크바에서 5헥스 안에서만 임무·기지 이동)을 없앰 (소련 +4)' },
    { id: '6.3d', group: 'title', default: false, text: "6.3d Soviets Don't Waste Flight Instructors — 시작 때의 소련 항공기 10기를 무작위로 제거, 그 대신 1942년 3월 1일부터 소련 항공기의 공중전 등급 +1" },
    { id: '21.7', group: 'core', default: false, feature: 'revisedRebuilds', text: '21.7 Revised Rebuilds — 보충을 증원 진입점뿐 아니라 일반 보급을 받는 아군 사령부 헥스에도 놓음 (Case Blue 6.1c)' },
  ],
  // 보충 카운터의 그림 (VASSAL 모듈의 Replacement 카운터)
  replTemplate: (side, kind) => ({
    nationality: side === 'axis' ? 'German' : 'Soviet',
    images: [side === 'axis' ? (kind === 'pax' ? 'German_Pax_Replacement.png' : 'German_EQ_Replacement.png') : (kind === 'pax' ? 'Sv_Replacement_Pax.png' : 'Sv_Replacement_EQ.png'), null],
  }),
  airStripsAllowed: true, // 가정값 (시리즈 규칙 15.3)
  portCapacityT: cbPortCapacityT,
  seaRouteBlocked, // 1.7: 같은 바다의 항구끼리만, 바다별 수송량, 남쪽 끝 박스 항구 3 SP
  afterSeaShip,
  hedgehogFloor: defenseLineFloor, // 4.3 인쇄된 진지는 파괴 불가
  freeDefenseSupply: fortressFreeDefense, // 2.4 4
  freeRefit: fortressFreeRefit, // 2.4 3
  railInterdicted: (s, side) => (side === 'axis' ? partisanRailCuts(s) : []), // 4.4 1: 파르티잔이 차단한 철도 헥스를 지나는 추축 철도 수송은 두 배
  // 3.3 남쪽 끝 박스: 소련 유닛이 별 헥스와 오가는 박스, 해상 수송의 출발·도착지
  // 박스 → 지도: 자유 배치 박스의 유닛은 게임 전 배치에서 고른 헥스에 (freeSetup.ts), 남쪽 끝 박스는 3.3
  boxes: {
    entryBoxes: southBoxes.entryBoxes,
    // 증원 박스의 유닛은 1.8의 진입 헥스로 (arrivals.ts)
    exitTargets: (s, ctx, unitIds, shipIds) => (shipIds.length ? null : freeSetupTargets(s, ctx.map, unitIds) ?? arrivalTargets(s, ctx.map, unitIds)) ?? southBoxes.exitTargets(s, ctx, unitIds, shipIds),
    exit: (s, ctx, unitIds, shipIds, hex) => (!shipIds.length && isFreeSetupPick(s, unitIds) ? freeSetupExit(s, ctx.map, unitIds, hex)
      : !shipIds.length && isArrivalPick(s, unitIds) && cbSupplyEntryHexes(s, ctx.map, s.units.find((u) => u.id === unitIds[0])!.side).length ? arrivalExit(s, ctx.map, unitIds, hex)
      : southBoxes.exit(s, ctx, unitIds, shipIds, hex)),
    enter: (s, ctx, unitIds, shipIds, box) => southBoxes.enter(s, ctx, unitIds, shipIds, box),
  },
  unlimitedSupplyBox: southBoxFriendly,
  placeNames: { ...SOUTH_BOX_NAMES, ...NIKOLAYEV_NAMES },
  placeHelp: { ...SOUTH_BOX_HELP, ...NIKOLAYEV_HELP },
  // 오프맵 항공 기지: 2.2a 니콜라예프 (추축), 3.3 남쪽 끝 박스 (소련)
  offMapBases: { axis: NIKOLAYEV_BASES.axis, allied: [SOUTH_AIR] },
  offMapBaseRange: (map, base, target) => (base === SOUTH_AIR ? southAirRange(map, base, target) : nikolayevRange(map, base, target)),
  offMapRefitLimit: { ...NIKOLAYEV_REFIT, [SOUTH_AIR]: SOUTH_AIR_REFIT },
  // 4.6 GBII 승리 점수
  victory: cbVictory,
};
