// Sicily II 게임별 규칙 수치.
// 출처가 확인된 것: ALT 표, 보충표·재건표 (VASSAL 모듈 이미지 'Sicily II ALT.png', 'Sicily II Repl and Rebuilds.png'),
//                   항구 피해 트랙·AEP 거리 (지도, data/sicily2/hexes.json).
// Sicily II 규칙서 v1.02 (MMP/OCS/시실리 II): 보급원 2.1a·3.1a, 항구 1.2c, 이탈리아 끝 1.2d, 박스 1.4, 철도 1.2a, 해상 2.2a·3.2a, 힙 샷 2.3a·3.3a.
// ⚠ 가정값: 19.0e 보급원 항구의 최소 용량(1 SP), 비행장 허용 여부.
// ⚠ MMP 저작물 수치 — 공개 저장소에서는 분리할 것.

import type { HexId } from '../../engine/hexgrid';
import { hexDistance } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { logp, RuleError, type GameRules, type GameState, type NoticeStep } from '../../engine/game';
import { enemyZoc, negatedHexes } from '../../engine/movement';
import { d6 } from '../../engine/rng';
import { currentStep } from '../../engine/sequence';
import * as V from './victory';
import { onCombatDeclared } from './loyalty';
import { outsideArea, sicilyPlayArea } from './area';
import { islandTodos, islandTrays, PLACE_HELP, PLACE_NAMES, setupBases, sicilyBoxes } from './boxes';
import { sicily, sicilyPeek } from './state';
import { airborneCommands, airborneTodos, checkUseItOrLoseIt, countDrop } from './airborne';
import { afterTitleAirCombat, scenario5Block, scenario5Commands, scenario5Todos, scenario5Trays } from './scenario5';
import { garrisonBlock, garrisonCommands, garrisonTodos } from './garrison';
import { emptyAttackChips, emptyAttackCommands, emptyAttackTodos, noteLanding } from './emptyattack';
import { buildLimit, carrierAllows, carrierRefitLimit, shipForbiddenHex, shipMoveLimit } from './construction';
import { mapFlak, noteFlakLoss } from './flak';
import { truckActions, truckHexActions } from './trucks';
import { breakdownLimit, paxBreakdown, paxBreakdownHexActions } from './breakdowns';
import { traceFormationOf } from './formations';
import { craftCutCommand, craftCutTodos, startCraftCut } from './craftcut';
import { FF_BOX as LC_BOX, lcCheck } from './landing';
import { setupMove } from './setupspread';
import { axisDeployAuto, axisDeployBlock, axisDeployCommands, axisDeploySetupBlock, axisDeployTodos, axisDeployTrays } from './axisdeploy';

const TITLE_COMMANDS: typeof scenario5Commands = { craftCut: (s, _ctx, args) => craftCutCommand(s, args), ...airborneCommands, ...scenario5Commands, ...garrisonCommands, ...emptyAttackCommands, ...axisDeployCommands };
const WAIT_ANSWERS = ['dropIntercept', 'craftCut'];
import { PORT_DAMAGE_PCT } from '../ocs43-charts';
import type { Side, Unit } from '../../engine/units';
import { isDukw } from '../../engine/units';
import { SICILY2_RULE_NAMES } from './ruleNames';

/** '4' → 16T, '2+2T' → 10T, '3T' → 3T */
function capToT(c: string): number {
  let t = 0;
  for (const part of c.split('+')) {
    const p = part.trim();
    if (p.endsWith('T')) t += Number(p.slice(0, -1)) || 0;
    else t += (Number(p) || 0) * 4;
  }
  return t;
}

function portCapacityT(map: MapData, hex: HexId, hits: number): number {
  const f = map.hex(hex)?.features;
  const port = f?.port ?? f?.ports?.[0];
  if (!port) return 0;
  const h = Math.max(0, Math.min(4, hits));
  if (port.damageTrack && port.damageTrack[h] !== undefined) return capToT(port.damageTrack[h]!);
  return Math.round(capToT(port.capacity) * PORT_DAMAGE_PCT[h]!);
}

/** 1.2c 사용 가능한 항구: 추축은 팔레르모에서 시계 방향으로 카타니아까지, 연합은 카타니아에서 시계 방향으로 팔레르모까지 (양쪽 끝 포함).
 *  이탈리아 끝(The Toe)의 항구는 본토 쪽이라 추축만 쓴다 (1.2d). */
export const USABLE_PORTS: Record<Side, HexId[]> = {
  axis: ['20.24', '26.22', '56.31', '57.33', '53.21', '52.18', '58.31', '58.32', '58.33'],
  allied: ['52.18', '56.13', '57.11', '56.07', '52.03', '43.05', '40.07', '34.07', '26.09', '17.12', '5.15', '6.19', '13.21', '20.24'],
};

/** 헥스 번호(열.행)만으로 이탈리아 끝 열인지 (지도 없이 부르는 훅용 — 이탈리아 끝 = 58열 이상) */
const toeCol = (hex: string): boolean => !hex.includes(':') && Number(hex.split('.')[0]) >= 58;

/** 이탈리아 끝(The Toe): 지도 북동쪽 이탈리아 본토 조각 (1.2d) — 58열 이상의 육지 */
export function isToe(map: MapData, hex: HexId): boolean {
  const h = map.hex(hex);
  return !!h && h.col >= 58 && map.isLand(hex);
}

/**
 * 보급원 (12.6, 19.0e).
 * 2.1a 추축: 작동하는 메시나 해협 페리 헥스 + 1.2c 조건을 만족하는 항구. 3.1a 연합: 1.2c 조건을 만족하는 항구.
 * 시나리오가 보급원을 정하면(6.0) 그것을 쓰고, '항구는 보급원 아님'이면 항구를 뺀다.
 * 19.0e 항구 용량 1 SP 이상만 보급원으로 본다 (가정: 1T 항구는 보급원이 아님).
 */
function supplySources(s: GameState, map: MapData, side: Side): HexId[] {
  const sc = s.scenario;
  const out: HexId[] = [...(sc?.supplySources?.[side] ?? [])];
  if (sc?.portsAreSources?.[side] === false) return out;
  // 4.5a F: 항구를 통한 일반 보급은 적 ZOC를 무효화할 수 있음 — 그 헥스에 아군 전투 유닛이 있으면 (4.5b). 페리(2.2b)만 무효화 불가
  const zocRaw = enemyZoc(s, map, side), neg = negatedHexes(s, side);
  const zoc = { has: (h: HexId) => zocRaw.has(h) && !neg.has(h) };
  for (const id of USABLE_PORTS[side]) {
    if (isToe(map, id)) continue; // 이탈리아 끝의 보급은 섬에서 못 씀 (1.2d) — 이탈리아 끝 유닛은 alwaysSupplied
    const owner = s.ports[id]?.owner ?? null;
    if (owner !== side) continue;
    if (portCapacityT(map, id, s.ports[id]?.hits ?? 0) < 4) continue;
    if (zoc.has(id)) continue;
    if (!out.includes(id)) out.push(id);
  }
  // 18.4f D: 작동하는 LST 항구는 1 SP 항구 = 보급원 (가정: 1.2c 범위 안으로 봄 — 상륙 해안은 모두 연합 범위)
  for (const x of s.ships) {
    if (!x.portDeployed || x.dead || x.side !== side || !x.hex || zoc.has(x.hex)) continue;
    if (x.deployedAt === `${s.pos.turn}:${s.pos.playerTurn}:${currentStep(s.pos).phase}`) continue;
    if (!out.includes(x.hex)) out.push(x.hex);
  }
  if (side === 'axis') {
    // 2.2b 페리: 시칠리아 쪽 페리 항구가 적 ZOC 밖이면 작동 (ZOC 무효화 불가)
    for (const [id, h] of map.hexes) {
      if (!h.features.ferryPort || isToe(map, id) || !map.isLand(id)) continue;
      if (zocRaw.has(id) || s.control[id] === 'allied') continue;
      if (!out.includes(id)) out.push(id);
    }
  }
  return out;
}

/** 1.2d 이탈리아 끝(The Toe)의 추축 유닛은 오프맵 박스의 개념상 보급을 받는다 */
function alwaysSupplied(_s: GameState, map: MapData, u: Unit): boolean {
  return u.side === 'axis' && !!u.hex && isToe(map, u.hex);
}

/** 1.4 오프맵 박스의 무제한 보급 저장소. 1.4c 소유: 추축 Sardinia·Central·South·The Toe, 연합 Tunisia·Pantelleria·Malta.
 *  Floating Forces 박스(3.2b)는 무제한이 아님 — 시나리오가 놓은 SP만 있다. */
export const BOX_OWNER: Record<string, Side> = {
  'box:Central Italy': 'axis', 'box:The Toe': 'axis', 'off:Sardinia': 'axis', 'off:Central': 'axis', 'off:South': 'axis',
  'box:Tunisia': 'allied', 'off:Tunisia': 'allied', 'off:Pantelleria': 'allied', 'off:Malta': 'allied',
};
function unlimitedSupplyBox(_s: GameState, place: string, side: Side): boolean {
  return BOX_OWNER[place] === side;
}

const ALT: Record<string, [number, number]> = {
  open: [2, 4],      // 2 이하 실패, 3–4 혼합, 5+ 성공
  village: [2, 4],
  lowhills: [3, 5],
  hills: [3, 6],
  rough: [3, 7],
  city: [2, 8],
  port: [1, 3],
};

function altModifiers(s: GameState, map: MapData, hex: HexId, side: Side, cargo: Unit[]): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  const cd = s.units.filter((u) => u.side !== side && u.coastal && u.orientation === 'combat' && u.hex && !u.dead && hexDistance(u.hex, hex) <= 2); // 2.6a 이동 모드면에는 파도 표시 없음
  for (const u of cd) out.push([`해안포 ${u.name}`, -1]);
  if (enemyZoc(s, map, side).has(hex)) out.push(['적 ZOC', -1]);
  const shipBp = s.ships.filter((x) => x.side === side && !x.dead && x.hex && hexDistance(x.hex, hex) <= x.range).reduce((a, x) => a + (x.damaged ? x.barrageDamaged : x.barrage), 0);
  // 사거리 안 함포 합: 25 이상이면 +1, 아니면 합계만 보여 줌 (왜 +1이 안 붙었는지 알 수 있게)
  if (shipBp >= 25) out.push([`사거리 안 함포 ${shipBp} (25 이상)`, 1]);
  else out.push([`사거리 안 함포 ${shipBp} (25 미만)`, 0]);
  // 짐이 모두 코만도·해병(과 SP)이면 +1 — 카운터 이름은 약자 (예: CW 2 Cdo, CW 40 RM).
  // 배치표에서 레인저(Cdo Bn (1 Rngr))·SAS/SRS(Cdo Co (2 SAS))도 코만도 카운터.
  // DUKW 수송 포인트는 SP를 실어 나르는 것이라 판정에서 뺀다 (해석: 배치표가 레인저·해병 짐에 DUKW를 함께 싣기 때문)
  const commando = (u: Unit) => /commando|\bcdo\b|marine|\bRM\b|ranger|\brngr\b|\bSAS\b|\bSRS\b|코만도|해병|레인저/i.test(`${u.type} ${u.name}`);
  const fighters = cargo.filter((u) => !isDukw(u));
  if (fighters.length && fighters.every(commando)) out.push(['코만도·해병만', 1]);
  // '7월 10일' +1: 시나리오 1턴 = 7월 10일로 가정
  if (s.pos.turn === 1) out.push(['7월 10일', 1]);
  return out;
}

/** 1.4b: 오프맵 기지는 쌓기·활성 한도 없음, 정비만 지도에 적힌 수까지 */
const OFFMAP_REFIT: Record<string, number> = { Tunisia: 24, Pantelleria: 4, Malta: 8, Sardinia: 4, Central: 12, South: 8 };
/** 1.9b Slow Refit (선택 규칙): 연합군 지도 위 기지는 레벨당 1기 */
export const SICILY2_OPTIONS = { slowRefit: true };

const AEP_BASES: Record<Side, string[]> = { allied: ['Tunisia', 'Pantelleria', 'Malta'], axis: ['Sardinia', 'Central', 'South'] };

function offMapBaseRange(map: MapData, base: string, target: HexId): number {
  let best = Infinity;
  for (const [id, h] of map.hexes) {
    const aep = h.features.aep as Record<string, number> | undefined;
    if (!aep || aep[base] === undefined) continue;
    best = Math.min(best, aep[base]! + hexDistance(id, target));
  }
  return best;
}

/** 도착표(규칙서 15쪽)의 '이 게임 턴이 끝나면' 이벤트. 턴 번호: 2 = 7월 14일, 7 = 7월 31일 */
function turnEndEvents(s: GameState, ended: number): string[] {
  const out: string[] = [];
  const withdraw = (side: Side, names: Array<[RegExp, number]>) => {
    for (const [re, n] of names) {
      let left = n;
      for (const a of [...s.aircraft]) {
        if (left <= 0) break;
        if (a.side !== side || !re.test(a.name)) continue;
        s.aircraft = s.aircraft.filter((x) => x !== a);
        left--;
        out.push(`${a.name} 영구 제거`);
      }
    }
  };
  // 시나리오 고유 턴 끝 이벤트가 있으면 도착표 대신 그것만 (예: 시나리오 3 — 7월 14일 끝 글라이더 수송기 2기 제거)
  const own = (s.scenario as { ownTurnEnd?: Record<number, string[]> } | undefined)?.ownTurnEnd;
  if (own) {
    for (const pat of own[ended] ?? []) for (const a of [...s.aircraft]) if (new RegExp(pat).test(a.name)) { s.aircraft = s.aircraft.filter((x) => x !== a); out.push(`${a.name} 영구 제거 (시나리오 특별 규칙)`); }
    return out;
  }
  if (ended === 2) {
    // 7월 14일 턴 끝
    withdraw('axis', [[/Ju\.?52\s*\+\s*Gldr/, 9], [/Me\.?323/, 9]]);
    withdraw('allied', [[/Halfx\+Gldr|Halifax \+ Gldr/, 1], [/B-17/, 2], [/B-24/, 1], [/C-47\+Gldr/, 2]]);
    // 상륙정 12포인트, DUKW 4포인트까지 줄임 (LST는 그대로). 어느 것을 줄일지는 연합이 고름 — 결정 대기 (craftcut.ts)
    out.push(...startCraftCut(s));
    out.push('양측 노새 2포인트는 다음 턴 증원 때 사령부와 함께 놓임');
    if (s.reserveMarkers) { for (const sd of ['axis', 'allied'] as const) s.reserveMarkers[sd] = (s.reserveMarkers[sd] ?? 0) + 8; out.push('양측 새 예비 마커 8개 (도착표 7월 14일)'); }
    out.push('연합: 이제 전투 유닛 공수 불가 (3.3c). 쓰지 않으면 잃는다·남는 BG 1:1 교환(3.3d)은 다음 턴 시작에 확인');
  }
  if (ended === 7) {
    // 7월 31일 턴 끝
    for (const re of [/Bf\.?109G/, /Bf\.?110/]) {
      const a = s.aircraft.find((x) => x.side === 'axis' && re.test(x.name) && !x.dead && x.arrivesTurn === undefined);
      if (a) { a.stepsLost = (a.stepsLost + 1) as 0 | 1 | 2; if (a.stepsLost >= 2) { a.dead = true; a.base = null; } out.push(`${a.name} 스텝 손실 (전출)`); }
    }
    (s.bonusRepls ??= {}).allied = { pax: 0, eq: 0, air: 2, choice: 2 };
    out.push('연합 미국·영연방 진영이 각각 Air 1 + Pax 또는 Eq 1 — 다음 연합 증원 페이즈에 지급');
    out.push('연합 철도 수송량 이제 2 SP (1.2a)');
  }
  // 5.1d 상황 점수 줄은 victory.ts가 7월 21일(4턴)·8월 3일(8턴) 끝에 점수와 함께 낸다
  return out;
}

/** 7월 17일 Do.217K 도착 상태: 1–3 데드 파일, 4–5 손상, 6 온전 */
function onAircraftArrival(s: GameState, a: import('../../engine/units').Aircraft): string | null {
  if (!/Do\.?217/.test(a.name)) return null;
  const r = d6(s.rng);
  if (r <= 3) { a.dead = true; a.base = null; return `도착 굴림 ${r} → 데드 파일`; }
  if (r <= 5) { a.stepsLost = 1; return `도착 굴림 ${r} → 손상 상태로 도착`; }
  return `도착 굴림 ${r} → 온전`;
}

/** 4.1 29 PG 사단 (선택 규칙): 7월 14일 추축 증원 페이즈부터 굴림, 5–6이면 본토 도착, 28일엔 자동 */
function beforeArrivals(s: GameState, side: Side): { title: string; lines: string[]; steps?: NoticeStep[] } | null {
  const peek = sicilyPeek(s).pg29;
  if (side !== 'axis' || !peek || peek.released || s.pos.turn < 2) return null;
  const auto = s.pos.turn >= 6;
  const r = auto ? 0 : d6(s.rng);
  const go = auto || r >= 5;
  if (go) {
    sicily(s).pg29 = { released: true };
    for (const u of s.units) if (u.formation === '29.PG' && u.arrivesTurn === 99) u.arrivesTurn = s.pos.turn;
  }
  logp(s, `29 PG 사단 방출 (4.1): ${auto ? '7월 28일 자동 방출' : `주사위 ${r} → ${go ? '방출, 이번 턴 본토 도착' : '히틀러 미결정, 다음 턴 다시'}`}`);
  return { title: '29 PG 사단 방출 굴림 (4.1)', lines: [auto ? '7월 28일 — 자동 방출' : `주사위 ${r}: 1–4 미결정, 5–6 방출`], steps: auto ? undefined : [{ place: '히틀러의 29 PG 사단 방출 결정', dice: [r], mod: '1–4 미결정, 5–6 방출 (28일 자동)', result: go ? '방출 — 이번 턴 본토 도착' : '미결정', severity: go ? 0 : 1 }] };
}

export const SICILY2_RULES: GameRules = {
  ruleNames: { label: 'Sicily II', short: '시칠리아', names: SICILY2_RULE_NAMES },
  id: 'sicily2',
  // 21.10 보급 캐시 — 에라타 (2019-09-06) 규칙 10: 시작 때는 양측 0개, 굴림 없이 고정 증원으로
  //  7월 14일(2턴)·7월 31일(7턴)에 추축 1개·연합 2개씩 (그 턴 자기 증원 페이즈에)
  supplyCaches: () => 0,
  supplyCacheArrivals: (s, side) => (s.pos.turn === 2 || s.pos.turn === 7 ? (side === 'axis' ? 1 : 2) : 0),
  name: 'Sicily II',
  supplySources,
  alwaysSupplied,
  unlimitedSupplyBox,
  supplyBoxes: BOX_OWNER,
  weatherHint: '날씨 굴림 없음 (Sicily II 1.1) · 지상 지원 횟수는 자동 굴림 (1.9a)',
  supplyPanelRefs: { side: { axis: '2.1a', allied: '3.1a' }, noRail: '1.2a' },
  portUsable: (hex, side) => USABLE_PORTS[side].includes(hex),
  airBaseBox: { 'off:Tunisia': 'box:Tunisia', 'off:Central': 'box:Central Italy' },
  onCombatDeclared, // 2.6b
  // 3.3d: 첫 두 턴(7월 10·14일)에 각 공수 사단에서 BG 5개(선택 규칙 4.3이면 6개) 강하 — airborne.ts
  onAirDrop: (s, u) => { countDrop(s, u); noteLanding(s, u); }, // 3.3f 빈 헥스 공격용 기록
  onTurnStart: (s, ctx) => { checkUseItOrLoseIt(s); noteFlakLoss(s, ctx.map); },
  mapFlak, // 2.2c 고유 대공
  afterTitleAirCombat, // 시나리오 5 공수 강하 요격 공중전 뒤 마무리
  unitChips: emptyAttackChips, // 3.3f 이번 턴 강하한 유닛의 빈 헥스 공격 가능 칩
  // 3.2c A: 연합 보병 사단은 시칠리아(지도)에 닿기 전엔 분견대를 못 뗌 — 박스·배 위에서는 불가, 상륙 후 이동부터는 됨
  breakdownBlock: (_s, u) => (u.side === 'allied' && u.transportRE !== undefined && (!u.hex || u.hex.startsWith('box:')) ? `${u.name}: 보병 사단은 시칠리아에 닿기 전엔 분견대를 뗄 수 없음 (3.2c A)` : null),
  breakdownLimit, // 1.7b 분견대 카운터 장수
  traceFormationOf, // 2.4 KG Ens·KG Flrd도 12.6f 편제 (연료 편제는 아님)
  noExtenders: true, // 카운터 시트에 확장기지가 없음 (코어 12.7을 쓰지 않음)
  // 1.6a 편제 트럭 되살리기 + 에라타 규칙 7 Pax로 분견대 (헥스 정보 칸 버튼)
  hexActions: (s, map, hex) => [...truckHexActions(s, map, hex), ...paxBreakdownHexActions(s, map, hex)],
  doHexAction(prev, ctx, id, hex) {
    const i = id.indexOf(':');
    const kind = id.slice(0, i), arg = id.slice(i + 1);
    const f = kind === 'paxBreakdown' ? (s: GameState, a: string, h: HexId) => paxBreakdown(s, ctx.map, a, h) : truckActions[kind];
    if (!f || i < 0 || !arg) throw new RuleError(`모르는 행동: ${id}`);
    if (prev.titleWait) throw new RuleError(prev.titleWait.text);
    const s = structuredClone(prev);
    f(s, arg, hex);
    return s;
  },
  titleCommand(s, ctx, id, args) {
    const f = TITLE_COMMANDS[id];
    if (!f) throw new RuleError(`모르는 행동: ${id}`);
    // 결정 대기(s.titleWait) 중엔 그 결정 명령만 (지금은 시나리오 5 요격 선택뿐)
    if (s.titleWait && !WAIT_ANSWERS.includes(id)) throw new RuleError(s.titleWait.text);
    f(s, ctx, args);
  },
  titleTodos: (s, ctx) => [...craftCutTodos(s), ...airborneTodos(s, ctx), ...scenario5Todos(s, ctx), ...islandTodos(s, ctx), ...garrisonTodos(s, ctx), ...emptyAttackTodos(s, ctx), ...axisDeployTodos(s, ctx)],
  titleTrays: (s, viewer) => [...scenario5Trays(s, viewer), ...islandTrays(s, viewer), ...axisDeployTrays(s, viewer)], // 시나리오 5 상륙·공수 대기, 섬 도착
  boxes: sicilyBoxes, // 1.2d·1.5b·2.1b 박스 ↔ 지도
  noSeaTransportBoxes: ['box:Floating Forces'], // 3.2d
  lcLoadBoxes: [LC_BOX], // 3.2b Floating Forces 박스에서 상륙정 적재
  lcCheck, // 3.2b 이동 페이즈 시작에만, 1.10b 7월 10일 미군·영연방 몫
  setupBases, // 6.0 배치표의 sicily·sicilyOrToe·toeOrOffmap
  buildLimit, // 1.3 공사 제한
  shipForbiddenHex, // 3.4a 기뢰 구역
  shipMoveLimit, // 시나리오 6: 7월 10일 전투 함선 NRP 두 곳
  carrierAllows, // 3.4b 항모 이름이 적힌 기체만
  carrierRefitLimit, // 3.4b 손상 항모 정비 0
  placeNames: PLACE_NAMES,
  placeHelp: PLACE_HELP,
  blockAdvance: (s, ctx) => scenario5Block(s, ctx) ?? garrisonBlock(s, ctx) ?? axisDeployBlock(s, ctx),
  setupBlock: axisDeploySetupBlock, // 4.4 추축 비밀 배치 헥스 기록
  setupMove, // 배치표 'within N hex' — 게임 전 배치 때 중심 헥스에서 N헥스 안으로
  autoSetupTitle: axisDeployAuto,
  // 1.2a 추축 철도 수송량 0, 연합 0 → 8월부터 2 (도착표 31 July 턴 끝). 8월 첫 턴 = 3 Aug = 8턴
  railCap: (s, side) => (side === 'axis' ? 0 : s.pos.turn >= 8 ? 2 : 0),
  seaCap: (_s, side) => (side === 'allied' ? 8 : 4), // 3.2a 연합 8 SP, 2.2a 추축 4 SP
  hipShootNationalities: ['German'], // 2.3a 독일만, 3.3a 연합 불가
  alt: ALT,
  altModifiers,
  // 1.2d: 이탈리아 끝(The Toe)의 기지는 박스의 개념상 보급으로 정비가 무료 (섬 쪽 기지는 해당 없음)
  // 1.2d: 이탈리아 끝에서는 건설도 박스 보급으로 무료, 포병 포격도 무료지만 늘 '관측 없음' 이동 (헥스 번호의 열 = 58 이상)
  freeConstruction: (_s, side, hex, _what) => (side === 'axis' && toeCol(hex) ? '이탈리아 끝 — 박스 보급 (1.2d)' : null),
  freeBarrage: (_s, side, firers, _hex) => (side === 'axis' && firers.length && firers.every((u) => !!u.hex && toeCol(u.hex)) ? { why: '이탈리아 끝 — 박스 보급, 늘 관측 없음 (1.2d)', noSpotter: true } : null),
  stackingEnforced: true, // 4.8a: 스텝·페이즈 끝에 10 RE 넘는 헥스가 있으면 다음 단계로 못 감 (소유자가 정리)
  freeRefit: (_s, ctx, side, base) => (side === 'axis' && !base.includes(':') && ctx.map.hex(base) && isToe(ctx.map, base) ? '이탈리아 끝 기지 — 박스 보급으로 무료 (1.2d)' : null),
  replGroups: { allied: ['American', 'Commonwealth'], axis: ['German', 'Italian'] },
  // 1.7a: 진영별로 굴리고, 받은 보충은 그 진영 유닛만 재건
  replGroupOf: (n) => SICILY2_RULES.factionOf!(n),
  rollRepl(side, _group, roll) {
    if (side === 'allied') {
      if (roll <= 6) return { air: 0, paxOrEq: 0, pax: 0 };
      if (roll === 7) return { air: 1, paxOrEq: 0, pax: 0 };
      return { air: 1, paxOrEq: 1, pax: 0 };
    }
    if (roll <= 8) return { air: 0, paxOrEq: 0, pax: 0 };
    if (roll === 9) return { air: 0, paxOrEq: 0, pax: 1 };
    return { air: 1, paxOrEq: 1, pax: 0 };
  },
  rebuildCost(u) {
    if (u.combatClass === 'armor' || u.combatClass === 'mech' || u.kind === 'artillery' || /^(at|flak|aa)$/i.test(u.type)) return { eq: 1, pax: 0 };
    return { eq: 0, pax: 1 }; // 스텝당
  },
  replsExpireEndOfPhase: true,
  // 보충 카운터를 쓰지 않음: 카운터 시트에 보충 카운터가 없고, 받은 턴에만 쓰며(보충표 '저장 불가'), 1.7a가 21.7(사령부에서 바로)을 정함 — 받은 수로 바로 재건
  replCounters: false,
  offMapBaseRange,
  offMapBases: AEP_BASES,
  offMapRefitLimit: OFFMAP_REFIT,
  gsLimit: true, // 1.9a (선택 규칙): 날씨 페이즈에 양측 주사위 1개 = 이번 턴 GS 횟수
  // 1.9 항공 선택 규칙 ('realistic, but non-essential') — 게임 시작 때 고름, 기본은 켜짐 (이 틀 전과 같음)
  optionalRules: [
    { id: '1.9a', group: 'title', default: true, feature: 'gsLimit', text: '1.9a 지상 지원 — 날씨 페이즈에 양측 주사위 1개 = 이번 턴 적 전투 유닛을 노리는 항공 폭격 횟수' },
    { id: '1.9b', group: 'title', default: true, feature: 'slowRefit', text: '1.9b Slow Refit — 연합 지도 위 항공 기지는 레벨당 1기만 정비' },
    { id: '1.9c', group: 'title', default: true, feature: 'facilityOnlyAircraft', text: '1.9c 전략 폭격기 — B-17·B-24·Wellington은 시설 포격/폭격만' },
  ],
  rollGs: (_side, roll) => roll,
  noStratMode: ['axis'], // 2.5
  turnEndEvents,
  beforeArrivals,
  victory: {
    evaluate: (s, ctx) => {
      const v = V.evaluateVictory(s, ctx as never);
      // 5.2 눈금: 5 이하 연합 승 · 6 무승부 · 7 이상 추축 승 (0–12 VP 폭으로 그린다)
      return { ...v, scale: { title: '5.2: 5 이하 연합 승 · 6 무승부 · 7 이상 추축 승', zones: [{ label: '≤5 연합', cls: 'allied' as const }, { label: '6', cls: 'draw' as const }, { label: '7+ 추축', cls: 'axis' as const }], pos: ((v.vp ?? 0) / 12) * 100 } };
    },
    atTurnEnd: (s, ctx, ended) => [...V.scenarioMarksAtTurnEnd(s, ended), ...V.situationalAtTurnEnd(s, ctx as never, ended)],
    earlyEnd: (s, ctx) => V.earlyEnd(s, ctx as never),
  },
  onAircraftArrival,
  shipReturns: (sh) => (/LST/.test(sh.name) ? { box: 'box:Floating Forces' } : null), // 3.2c C
  airDrop: {
    noPlanning: ['allied'], // 3.3b
    spOnly: (s, side) => side === 'axis' || s.pos.turn > 2, // 2.3b, 3.3c (7월 14일 턴 뒤)
    scatter: ['allied'], // 3.3e
    drm: { allied: -1 }, // 3.3e에 적힌 '표의 연합 −1' (항공 수송 성공표는 지도에 있음)
  },
  // 1.6b 정규 트럭만 노획 (노새·마차·편제 트럭은 노획분이 파괴), 1.6c 1포인트 단위, 2T 트럭(0.5포인트)이 있으면 0.5 단위
  transportCapture: {
    capturable: (u) => !u.organic && u.faces.move.mobility === 'truck' && u.faces.move.ma > 10, // 마차(MA 10 이하)·노새 제외
    roundUnit: (g) => (g.some((u) => (u.points ?? 1) === 0.5) ? 0.5 : 1),
  },
  // 1.2d 연합 지상 유닛은 이탈리아 끝(58열 이상)에 못 들어감 + 시나리오 1·2·3의 지도 구역 밖 (6.0 Map Area)
  forbiddenHex: (side, hex, s) => (side === 'allied' && /^(5[89]|6\d)\./.test(hex)) || outsideArea(s, hex),
  playArea: (s, map) => sicilyPlayArea(s, map),
  ferry: { side: 'axis', capT: 4 }, // 2.2b 노선마다 1 SP
  facilityOnlyAircraft: /B-17|B-24|Wellington/, // 1.9c
  // 1.8: 추축 = 독일(루프트바페 포함)·이탈리아, 연합 = 영연방(영국·캐나다·RN)·미국(미군·미 함선·프랑스)
  factionOf: (n) => (n === 'Canadian' || n === 'British' ? 'Commonwealth' : n === 'French' ? 'American' : n ?? ''),
  // 1.8c: 추축 HQ는 진영 무관, 연합 HQ는 자기 진영(미군·영연방) 유닛만 보급·재건
  hqServes: (hq, u) => hq.side === 'axis' || SICILY2_RULES.factionOf!(hq.nationality) === SICILY2_RULES.factionOf!(u.nationality),
  refitPerLevel: (side) => (side === 'allied' && SICILY2_OPTIONS.slowRefit ? 1 : 2),
  airStripsAllowed: false, // 가정값
  portCapacityT,
};
