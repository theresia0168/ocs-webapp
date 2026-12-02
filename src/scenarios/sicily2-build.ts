// Sicily II: VASSAL 시나리오 파일 → GameState.
// 시나리오 규칙(첫 플레이어·종료 턴·보급원·승리 조건)은 sicily2-scenarios.ts (규칙서 6.0).
// 증원 도착 위치: 연합 = Tunisia 박스(3.1b), 추축 본토 = Central Italy 박스(2.1b, 다른 박스·이탈리아 끝도 가능), 추축 섬 = '섬 도착' 대기 → 항구 배치.
// ⚠ 가정: 철도 통제(13.3h)·항구 소유는 시작 시 가장 가까운 전투 유닛의 진영으로 나눔

import { splitLandingCraftNationality } from '../rules/sicily2/landing';
import { setupAxisDeploy } from '../rules/sicily2/axisdeploy';
import { recordSetupSpread } from '../rules/sicily2/setupspread';
import type { HexId } from '../engine/hexgrid';
import { hexDistance } from '../engine/hexgrid';
import type { MapData } from '../engine/mapdata';
import type { GameState } from '../engine/game';
import { newGame } from '../engine/state';
import { isCombatUnit, isMultiShip, onMap, type Aircraft, type Dump, type Ship, type Side, type Unit, type UnitDef } from '../engine/units';
import { ISLAND_ARRIVAL_BOX } from '../rules/sicily2/boxes';
import { BOX_OWNER } from '../rules/sicily2';
import { SICILY2_SCENARIOS } from './sicily2-scenarios';
import { sicily } from '../rules/sicily2/state';
import type { SetupGroup } from '../engine/game';
import { aircraftFromCounter, shipFromCounter, unitFromCounter, type CounterFile } from './counters';
import type { BuildOpts, ScenarioFile } from './vassal';

type Loc = ScenarioFile['units'][number]['loc'];

/**
 * 선택 규칙(규칙서 v1.02 4.0 Variants) 유닛: VASSAL 파일의 태그('4.3', '4.3/4.4')는 옛 번호라 이름으로 다시 나눈다.
 *  4.2 = CW 46 보병 사단·이탈리아 Alpi G 산악 사단, 4.3 = 4 공수 여단 BG ×2 (+ C-47+Gldr 완편, 3.3d 6개)
 */
function variantOf(name: string): string | null {
  if (/46 ID|Alpi G/.test(name)) return '4.2';
  if (/\b4 Para/.test(name)) return '4.3';
  return null;
}

const ARRIVAL_BOX: Record<string, string> = { allied: 'box:Tunisia', mainland: 'box:Central Italy', island: ISLAND_ARRIVAL_BOX };

function placeOf(loc: Loc): string | null {
  if (loc.hex) return loc.hex;
  if (loc.box) return `box:${loc.box}`;
  if (loc.zone) return `box:${loc.zone}`;
  return null;
}

export function buildSicily2Scenario(sc: ScenarioFile, cf: CounterFile, map: MapData, o: BuildOpts = {}): GameState {
  const byN = new Map(cf.units.map((c) => [c.n, c]));
  const airN = new Map(cf.aircraft.map((c) => [c.n, c]));
  const shipN = new Map(cf.ships.map((c) => [c.n, c]));
  const opts = new Set(o.optionals ?? []);
  const notes = [...sc.notes];
  const rules = SICILY2_SCENARIOS[sc.id];
  const units: Unit[] = [];
  const dumps: Dump[] = [];
  let skippedOptional = 0;

  for (const r of sc.units) {
    const c = byN.get(r.counter);
    if (!c) continue;
    if (r.loc.optional && !opts.has(variantOf(c.name) ?? r.loc.optional)) { skippedOptional++; continue; }
    const u = unitFromCounter(c, placeOf(r.loc));
    u.id = r.id;
    if (r.stepsLost) u.stepsLost = Math.min(r.stepsLost, u.steps - 1);
    if (r.orientation === 'move') u.orientation = 'move';
    if (r.mode === 'reserve') u.mode = 'reserve';
    if (r.points) u.points = u.organic ? r.points / 4 : r.points; // 편제 트럭은 T 단위로 적혀 있음
    if (r.loc.dead) { u.dead = true; u.hex = null; }
    if (r.loc.arrives && rules?.noReinforcements) continue;
    if (r.loc.arrives) {
      u.arrivesTurn = r.loc.arrives;
      u.hex = ARRIVAL_BOX[r.loc.entry ?? 'allied'] ?? 'box:Tunisia';
      // 도착표: 7월 14일 턴 끝 '노새 2포인트를 아무 사령부와 함께' → 다음 턴(17일) 증원 때 사령부 헥스에
      if (u.kind === 'transport' && u.faces.move.mobility === 'leg' && r.loc.arrivesDate === 'July 17') u.arriveWithHq = true;
    }
    u.phaseStartHex = u.hex;
    units.push(u);
    if (r.loadedT) dumps.push({ id: `D_${u.id}`, side: u.side, hex: null, tokens: Math.min(r.loadedT, Math.round((u.points ?? 1) * 4)), onUnitId: u.id });
  }
  // 20.0 분견대 형판: 카운터 목록의 Brkdwn/Breakdown 카운터를 국적별로 (AR이 다른 것이 여럿 — 엔진이 부모 AR 이하에서 고름)
  const tpls: Record<string, Array<Omit<UnitDef, 'id' | 'side'>>> = {};
  for (const c of cf.units.filter((x) => x.breakdown)) {
    const u = unitFromCounter(c, null);
    (tpls[c.nationality ?? ''] ??= []).push({ name: u.name, type: u.type, kind: u.kind, nationality: u.nationality, combatClass: u.combatClass, at: u.at, ar: u.ar, re: u.re, steps: u.steps, faces: u.faces, images: u.images, breakdown: true });
  }
  // 3.2c B: 연합 보병 사단은 해상 수송·수송·ALT·해안 강습에서 3 RE로만 센다 (Unit.transportRE)
  //  ⚠ 해석: '수송(transporting)'은 상륙정·항공·철도 등 수송 전반으로 봄. 대상은 이름이 'ID'로 끝나는 연합 보병 사단
  for (const u of units) if (u.side === 'allied' && /\bID$/.test(u.name) && u.re > 3) u.transportRE = 3;
  // 에라타 (2019-09-06) 규칙 6: 3.2c B에 추가 — 미 2기갑사단 편제 트럭(6T)은 해상 수송 등에서 1 RE로만 셈
  for (const u of units) if (u.kind === 'transport' && u.organic && /^US 2\.Arm Truck$/.test(u.name)) u.transportRE = 1;
  // 6.0 b): 편제 트럭과 노새는 언제나 가득 실은 채로 배치 (추가 보급). VASSAL 기록에 짐이 없거나 모자라면 채움 (증원·죽은 유닛 제외)
  {
    let filled = 0;
    for (const u of units) {
      if (u.kind !== 'transport' || u.dead || u.arrivesTurn !== undefined || !(u.organic || /Mule/.test(u.name))) continue;
      const cap = Math.round((u.points ?? 1) * 4);
      const have = dumps.filter((d) => d.onUnitId === u.id).reduce((a, d) => a + d.tokens, 0);
      if (have < cap) { dumps.push({ id: `D_full_${u.id}`, side: u.side, hex: null, tokens: cap - have, onUnitId: u.id }); filled++; }
    }
    if (filled) notes.push(`6.0 b) 편제 트럭·노새 ${filled}개를 가득 채워 배치 (VASSAL 기록에 짐이 모자람)`);
  }
  // 시나리오 고유 증원 (예: 시나리오 3 — 7월 14일 끝에 Gldr BG 1개가 적 ZOC 밖 사용 가능 항구에, 1.2c): 다음 턴 증원 페이즈의 '섬 도착'
  for (const x of rules?.extraArrivals ?? []) {
    const c = cf.units.find((k) => k.name === x.name);
    if (!c) { notes.push(`시나리오 증원 ${x.name}: 카운터를 찾지 못함`); continue; }
    const u = unitFromCounter(c, ISLAND_ARRIVAL_BOX);
    u.id = `${sc.id}-extra-${units.length}`;
    u.arrivesTurn = x.turn;
    u.phaseStartHex = u.hex;
    units.push(u);
  }
  if (skippedOptional) notes.push(`선택 규칙 유닛 ${skippedOptional}개 제외 (켜려면 선택 규칙 지정)`);

  const aircraft: Aircraft[] = [];
  for (const r of sc.aircraft) {
    const c = airN.get(r.counter);
    if (!c) continue;
    if (r.loc?.optional && !opts.has(variantOf(c.name) ?? r.loc.optional)) continue;
    const a = aircraftFromCounter(c, r.base);
    a.id = r.id;
    a.stepsLost = r.reduced && !(opts.has('4.3') && /C-47\s*\+\s*Gldr/.test(c.name)) ? 1 : 0; // 4.3: C-47+Gldr는 완편으로
    a.active = !r.inactive;
    if (rules?.activeAirOnly) a.active = new RegExp(rules.activeAirOnly).test(c.name); // 예: 시나리오 3 — Ju.88만 활성
    if (r.loc?.dead) { a.dead = true; a.base = null; }
    if (r.loc?.arrives) { a.arrivesTurn = r.loc.arrives; a.base = c.side === 'allied' ? 'off:Tunisia' : 'off:South'; }
    if (r.setup) { a.base = null; a.setup = r.setup; }
    if (!a.base && !a.setup && !a.dead && a.arrivesTurn === undefined) a.base = c.side === 'allied' ? 'off:Tunisia' : 'off:South';
    aircraft.push(a);
  }

  const ships: Ship[] = [];
  for (const r of sc.ships) {
    const c = shipN.get(r.counter);
    if (!c) continue;
    const s = shipFromCounter(c, placeOf(r.loc));
    s.id = r.id;
    if (r.damaged) { s.damaged = true; if (s.kind !== 'landingCraft' && !isMultiShip(s)) s.slow = true; } // 18.1f: 여러 척 카운터(구축함·순양함)는 손상돼도 정상 속도
    if (r.capacity) s.capacity = r.capacity;
    if (r.deployed && /LST/.test(c.name)) s.portDeployed = true; // 시나리오의 'Deployed LST Port'
    if (r.loc.dead) { s.dead = true; s.hex = null; }
    if (r.loc.arrives) s.arrivesTurn = r.loc.arrives;
    ships.push(s);
  }

  // 1.4 오프맵 박스의 무제한 보급 저장소
  for (const [place, side] of Object.entries(BOX_OWNER)) dumps.push({ id: `BOX_${place}`, side, hex: place, tokens: 0, unlimited: true });
  for (const d of sc.dumps) {
    const h = placeOf(d.loc);
    if (!h) continue;
    dumps.push({ id: `D${dumps.length}`, side: d.side, hex: h, tokens: d.tokens });
  }

  // 철도 통제·항구 소유: 가장 가까운 전투 유닛의 진영 (가정)
  const control: Record<HexId, Side> = {};
  const fighters = units.filter((u) => onMap(u) && isCombatUnit(u));
  if (fighters.length) {
    for (const [id] of map.hexes) {
      if (!map.isLand(id)) continue;
      let best: Unit | null = null, bd = Infinity;
      for (const u of fighters) { const d = hexDistance(id, u.hex!); if (d < bd) { bd = d; best = u; } }
      if (best) control[id] = best.side;
    }
  }
  const ports: GameState['ports'] = {};
  for (const [id, h] of map.hexes) {
    if (!h.features.port && !h.features.ports) continue;
    ports[id] = { owner: control[id] ?? null, hits: sc.ports[id]?.hits ?? 0, usedT: 0 };
  }

  const s = newGame({
    scenarioId: sc.id, rulesId: 'sicily2', firstPlayer: rules?.firstPlayer ?? 'allied', turn: sc.startTurn, lastTurn: rules?.lastTurn ?? sc.lastTurn, seed: o.seed,
    units, aircraft, ships, dumps, airbases: sc.airbases.map((b) => ({ ...b })), control, ports, breakdownTemplates: tpls,
  });
  if (rules) s.scenario = rules;
  if (rules?.reserveMarkers) {
    // 이미 예비 모드로 놓인 스택이 쓰는 마커를 뺀다
    s.reserveMarkers = {};
    for (const side of ['axis', 'allied'] as const) {
      const used = new Set(s.units.filter((u) => u.side === side && u.mode === 'reserve' && u.hex).map((u) => u.hex)).size;
      s.reserveMarkers[side] = Math.max(0, (rules.reserveMarkers[side] ?? 0) - used);
    }
  }
  // 3.4c 북부 상륙 (선택 규칙, 시나리오 5·6): 18.28 NRP를 처음부터 쓰고, 구축함 4척·B-17 2·B-24 1·B-25 2를 뺀다
  //  ⚠ '아무 구축함 4척'은 플레이어 선택 — 여기서는 미군·영연방 2척씩 뺀다 (가정)
  if (opts.has('3.4c') && (sc.id === 'sicily2-5b' || sc.id === 'sicily2-6b')) {
    sicily(s).northernInvasion = true;
    const cut = (list: string[], n: number, re: RegExp) => { const out: string[] = []; for (const id of list) if (out.length < n && re.test(id)) out.push(id); return out; };
    const dd = s.ships.filter((x) => x.side === 'allied' && /Destroyers/.test(x.name));
    const drop = new Set([...cut(dd.filter((x) => /^US/.test(x.name)).map((x) => x.id), 2, /./), ...cut(dd.filter((x) => !/^US/.test(x.name)).map((x) => x.id), 2, /./)]);
    s.ships = s.ships.filter((x) => !drop.has(x.id));
    const air = new Set<string>();
    for (const [re, n] of [[/B-17/, 2], [/B-24/, 1], [/B-25/, 2]] as Array<[RegExp, number]>) for (const a of s.aircraft.filter((x) => x.side === 'allied' && re.test(x.name)).slice(0, n)) air.add(a.id);
    s.aircraft = s.aircraft.filter((a) => !air.has(a.id));
    notes.push(`3.4c 북부 상륙: 구축함 ${drop.size}척(미군·영연방 2척씩 — 원문은 아무 4척), 항공기 ${air.size}기(B-17 2·B-24 1·B-25 2) 뺌, 18.28 NRP 처음부터 사용`);
  }
  // 4.4 추축 배치 (선택 규칙, 시나리오 5·6): 독일 편제 셋을 비밀 배치 대기 칸으로 — axisdeploy.ts
  if (opts.has('4.4') && (sc.id === 'sicily2-5b' || sc.id === 'sicily2-6b')) notes.push(setupAxisDeploy(s));
  // 배치표 'within N hex': 중심 헥스의 유닛을 게임 전 배치 때 N헥스 안으로 옮길 수 있게 — setupspread.ts
  recordSetupSpread(s, sc.id);
  // 1.10b 상륙정 나눔 (시나리오 6): 상륙정·LST·DUKW 포인트를 미군·영연방 반씩 — landing.ts
  if (rules?.lcSplit) notes.push(`1.10b 상륙정 나눔: ${splitLandingCraftNationality(s, rules.lcSplit.turn).join(', ')}`);
  sicily(s).startAirbases = s.airbases.map((b) => b.hex); // 1.3 새로 지은 기지 세기
  // 4.5 연합 항구 수비대 (선택 규칙, 시나리오 5·6): 8월부터 — garrison.ts
  if (opts.has('4.5') && (sc.id === 'sicily2-5b' || sc.id === 'sicily2-6b')) sicily(s).portGarrison = true;
  // 4.1 (선택 규칙, 시나리오 5·6): 29 PG 사단 본대는 7월 14일 증원 페이즈부터 굴림으로 방출 (28일 자동)
  if (opts.has('4.1') && (sc.id === 'sicily2-5b' || sc.id === 'sicily2-6b')) {
    sicily(s).pg29 = { released: false };
    for (const u of s.units) if (u.formation === '29.PG' && u.arrivesTurn !== undefined && u.arrivesTurn > 2) u.arrivesTurn = 99;
  }
  // 시나리오 5: 공수 임무가 '이미 놓인' 상태로 지도에 있는 공수 BG는 강하한 것으로 센다 (3.3d) — 임무 판정은 생략됨
  // (대기 중인 공수 강하는 판정할 때 센다 — resolvePendingDrop → onAirDrop)
  // 시나리오 4: 연합 유닛 2헥스 안의 이탈리아 해안 방어 유닛은 충성도 검사 통과
  if (rules?.cdPassedNear) {
    const allied = s.units.filter((u) => u.side === 'allied' && onMap(u));
    for (const u of s.units) if (u.coastal && onMap(u) && allied.some((a) => hexDistance(a.hex!, u.hex!) <= rules.cdPassedNear!)) u.loyalty = 'passed';
  }
  s.setupGroups = sc.setupGroups ?? {};
  // 에라타 (2019-09-06) 시나리오 6 (선택): 시나리오 5 역사적 추축 항공 배치 — '섬에 배치' 기체를 정해진 기지에.
  //  * 표시(감소)는 VASSAL 기록의 감소 상태와 같음. Bf.109G 셋은 '49.17 옆 기지' — 그 옆 추축 기지(49.16·49.18) 중에서 플레이어가 고름
  if (opts.has('E6') && sc.id === 'sicily2-5b') {
    const pool = s.aircraft.filter((a) => a.setup === 'axis:sicily');
    const take = (re: RegExp, reduced: boolean) => { const i = pool.findIndex((a) => re.test(a.name) && (a.stepsLost > 0) === reduced); return i < 0 ? null : pool.splice(i, 1)[0]!; };
    const plan: Array<[RegExp, boolean, string]> = [
      [/^Ge Bf\.109G$/, false, '17.12'], [/^Ge Bf\.109G$/, false, '7.19'], [/^Ge Fw\.190/, false, '46.06'],
      [/^It MC\.202$/, false, '7.19'], [/^It Ju\.87$/, true, '7.19'], [/^It MC\.202$/, false, '12.14'],
      [/^It MC\.202$/, true, '52.19'], [/^It MC\.205$/, true, '21.24'], [/^It Bf\.109$/, true, '17.12'],
    ];
    const missing: string[] = [];
    for (const [re, red, base] of plan) { const a = take(re, red); if (a) { a.base = base; a.setup = undefined; } else missing.push(`${re.source}${red ? '*' : ''}`); }
    const near = map.neighbors('49.17').filter((h) => s.airbases.some((b) => b.hex === h && b.side === 'axis')).sort();
    s.setupGroups['axis:hist4917'] = { side: 'axis', where: `hexes:${near.join(',')}`, label: '49.17 옆 기지 (에라타 시나리오 6 역사적 배치)' };
    for (const a of pool.filter((x) => /^Ge Bf\.109G$/.test(x.name)).slice(0, 3)) a.setup = 'axis:hist4917';
    if (missing.length) notes.push(`에라타 시나리오 6: 배치표와 맞는 기체를 못 찾음 — ${missing.join(', ')}`);
  }
  // 3.4b 항모 탑재기는 자기 항모에 (CV-F = Formidable, CV-I = Indomitable)
  for (const a of s.aircraft) {
    if (a.setup !== 'carrier') continue;
    const cv = s.ships.find((x) => x.kind === 'carrier' && !x.dead && x.name.startsWith(/CV-F/.test(a.name) ? 'Formidable' : 'Indomitable'));
    if (cv?.hex && !cv.hex.startsWith('box:')) { a.base = cv.hex; a.setup = undefined; }
  }
  if (rules?.startStep === 'mv.move' && sc.id === 'sicily2-5b') {
    // 상륙정(LC·LST)이나 DUKW가 있는 해안 헥스의 연합 짐 = ALT 굴림만 남은 상륙 (규칙서 6.0 시나리오 5)
    const pendLand: NonNullable<ReturnType<typeof sicily>['pendingLandings']> = (sicily(s).pendingLandings = []);
    sicily(s).s5 = { shipsDone: false }; // 함선 이동을 마쳤다고 확인한 뒤 ALT (scenario5.ts)
    const landHexes = new Set<string>();
    for (const sh of s.ships) if (sh.side === 'allied' && sh.kind === 'landingCraft' && sh.hex && map.isLand(sh.hex)) landHexes.add(sh.hex);
    for (const u of s.units) if (u.side === 'allied' && /DUKW/.test(u.name) && u.hex && map.isLand(u.hex) && map.hex(u.hex)?.coastal) landHexes.add(u.hex);
    for (const h of landHexes) {
      const cargo = s.units.filter((u) => u.side === 'allied' && u.hex === h && !u.dead);
      if (!cargo.length) continue;
      const lcs = s.ships.filter((x) => x.side === 'allied' && x.kind === 'landingCraft' && x.hex === h).sort((a, b) => (b.capacity ?? 0) - (a.capacity ?? 0));
      const here = s.dumps.filter((d) => d.side === 'allied' && d.hex === h && !d.onUnitId);
      const tokens = here.reduce((a, d) => a + d.tokens, 0);
      s.dumps = s.dumps.filter((d) => !here.includes(d));
      for (const u of cargo) { u.hex = null; u.onShip = lcs[0]?.id ?? 'DUKW'; }
      pendLand.push({ hex: h, side: 'allied', unitIds: cargo.map((u) => u.id), tokens, lcIds: lcs.map((x) => x.id) });
    }
    // 공수 임무 헥스(수송기 더미가 있던 곳)의 공수 유닛 = 판정만 남은 강하
    const pendDrop: NonNullable<ReturnType<typeof sicily>['pendingDrops']> = (sicily(s).pendingDrops = []);
    const dropPiles = new Map<string, string[]>();
    for (const r of sc.aircraft) if (r.pile && r.setup) (dropPiles.get(r.pile) ?? dropPiles.set(r.pile, []).get(r.pile)!).push(r.id);
    for (const [h, airIds] of dropPiles) {
      const paras = s.units.filter((u) => u.side === 'allied' && u.hex === h && (u.para || /Gldr/.test(u.name)) && !u.dead);
      if (!paras.length) continue;
      for (const u of paras) u.hex = null;
      pendDrop.push({ hex: h, side: 'allied', unitIds: paras.map((u) => u.id), aircraftIds: airIds });
    }
  }
  s.trainbusting = sc.trainbusting.map((t) => ({ hex: t.hex, bySide: t.bySide }));
  s.scenarioTitle = `${rules?.name ?? sc.title} (${sc.turnNames[sc.startTurn - 1] ?? ''} 시작)`;
  s.victoryHexes = sc.victoryHexes;
  s.scenarioNotes = notes;
  // GS 트랙 (Sicily II 1.9a): 시나리오에 놓인 값
  const gs = (k: string) => { const v = (sc.markers[k] as Array<{ value: number | null }> | undefined)?.[0]?.value; return typeof v === 'number' ? v : undefined; };
  const ga = gs('Allied GS Avail'), gx = gs('Axis GS Avail');
  if (ga !== undefined || gx !== undefined) s.gsAvail = { ...(ga !== undefined ? { allied: ga } : {}), ...(gx !== undefined ? { axis: gx } : {}) };
  s.log.push(`시나리오: ${s.scenarioTitle} — ${sc.source}`);
  for (const n of notes) s.log.push(`  ⚠ ${n}`);
  return s;
}
