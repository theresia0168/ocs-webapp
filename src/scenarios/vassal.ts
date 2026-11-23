// VASSAL 시나리오(.vsav)에서 변환한 data/<game>/scenarios/<id>.json → GameState.
// 생성 도구: tools/scenarios/build_scenarios.py
//
// 시나리오 규칙(첫 플레이어·종료 턴·보급원·승리 조건)은 sicily2-scenarios.ts (규칙서 6.0).
// 증원 도착 위치: 연합 = Tunisia 박스(3.1b), 추축 본토 = Central Italy 박스(2.1b, 다른 박스·이탈리아 끝도 가능), 추축 섬 = '섬 도착' 대기 → 항구 배치.
// ⚠ 가정: 철도 통제(13.3h)·항구 소유는 시작 시 가장 가까운 전투 유닛의 진영으로 나눔

import type { HexId } from '../engine/hexgrid';
import { hexDistance } from '../engine/hexgrid';
import type { MapData } from '../engine/mapdata';
import type { GameState } from '../engine/game';
import { newGame } from '../engine/state';
import { isCombatUnit, onMap, type Aircraft, type Dump, type Ship, type Side, type Unit } from '../engine/units';
import { ISLAND_ARRIVAL_BOX } from '../engine/state';
import { BOX_OWNER, SICILY2_RULES } from '../rules/sicily2';
import { SICILY2_SCENARIOS } from './sicily2-scenarios';
import type { SetupGroup } from '../engine/game';
import { aircraftFromCounter, shipFromCounter, unitFromCounter, type CounterFile } from './counters';

export interface ScenarioIndexEntry { id: string; title: string; startTurn: number; startDate: string; units: number; aircraft: number; ships: number }

type Loc = { hex?: string; box?: string; zone?: string; dead?: boolean; arrives?: number; arrivesDate?: string; entry?: string; optional?: string; pool?: string };

export interface ScenarioFile {
  id: string; title: string; source: string; startTurn: number; lastTurn: number; turnNames: string[];
  units: Array<{ counter: number; id: string; loc: Loc; stepsLost?: number; orientation?: 'move'; mode?: 'reserve'; points?: number; loadedT?: number }>;
  aircraft: Array<{ counter: number; id: string; base: string | null; reduced: boolean; inactive: boolean; loc?: Loc; setup?: string; pile?: string }>;
  setupGroups?: Record<string, SetupGroup>;
  ships: Array<{ counter: number; id: string; loc: Loc; damaged?: boolean; capacity?: number; deployed?: boolean }>;
  dumps: Array<{ side: Side; loc: Loc; tokens: number }>;
  airbases: Array<{ hex: string; side: Side; level: number }>;
  ports: Record<string, { hits: number; name: string }>;
  victoryHexes: string[];
  trainbusting: Array<{ hex: string; bySide: Side }>;
  markers: Record<string, unknown>;
  notes: string[];
}

export async function loadScenarioIndex(base: string): Promise<ScenarioIndexEntry[]> {
  const r = await fetch(base + 'scenarios/index.json', { cache: 'no-store' });
  if (!r.ok) throw new Error('시나리오 목록을 읽지 못함');
  return (await r.json()) as ScenarioIndexEntry[];
}

export async function loadScenario(base: string, id: string): Promise<ScenarioFile> {
  const r = await fetch(`${base}scenarios/${id}.json`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`시나리오 ${id}를 읽지 못함`);
  return (await r.json()) as ScenarioFile;
}

const ARRIVAL_BOX: Record<string, string> = { allied: 'box:Tunisia', mainland: 'box:Central Italy', island: ISLAND_ARRIVAL_BOX };

function placeOf(loc: Loc): string | null {
  if (loc.hex) return loc.hex;
  if (loc.box) return `box:${loc.box}`;
  if (loc.zone) return `box:${loc.zone}`;
  return null;
}

export interface BuildOpts {
  /** 켤 선택 규칙 (예: '4.3', '4.4', '4.3/4.4') */
  optionals?: string[];
  seed?: number;
}

export function buildScenario(sc: ScenarioFile, cf: CounterFile, map: MapData, o: BuildOpts = {}): GameState {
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
    if (r.loc.optional && !opts.has(r.loc.optional)) { skippedOptional++; continue; }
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
  if (skippedOptional) notes.push(`선택 규칙 유닛 ${skippedOptional}개 제외 (켜려면 선택 규칙 지정)`);

  const aircraft: Aircraft[] = [];
  for (const r of sc.aircraft) {
    const c = airN.get(r.counter);
    if (!c) continue;
    if (r.loc?.optional && !opts.has(r.loc.optional)) continue;
    const a = aircraftFromCounter(c, r.base);
    a.id = r.id;
    a.stepsLost = r.reduced ? 1 : 0;
    a.active = !r.inactive;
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
    if (r.damaged) { s.damaged = true; if (s.kind === 'ship') s.slow = true; }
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
    units, aircraft, ships, dumps, airbases: sc.airbases.map((b) => ({ ...b })), control, ports,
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
  // 4.1 (선택 규칙, 시나리오 5·6): 29 PG 사단 본대는 7월 14일 증원 페이즈부터 굴림으로 방출 (28일 자동)
  if (opts.has('4.1') && (sc.id === 'sicily2-5b' || sc.id === 'sicily2-6b')) {
    s.pg29 = { released: false };
    for (const u of s.units) if (u.formation === '29.PG' && u.arrivesTurn !== undefined && u.arrivesTurn > 2) u.arrivesTurn = 99;
  }
  // 시나리오 5: 공수 임무가 '이미 놓인' 상태로 지도에 있는 공수 BG는 강하한 것으로 센다 (3.3d) — 임무 판정은 생략됨
  const uil = SICILY2_RULES.airDrop?.useItOrLoseIt;
  void uil; // 대기 중인 공수 강하는 판정할 때 센다 (resolvePendingDrop)
  // 시나리오 4: 연합 유닛 2헥스 안의 이탈리아 해안 방어 유닛은 충성도 검사 통과
  if (rules?.cdPassedNear) {
    const allied = s.units.filter((u) => u.side === 'allied' && onMap(u));
    for (const u of s.units) if (u.coastal && onMap(u) && allied.some((a) => hexDistance(a.hex!, u.hex!) <= rules.cdPassedNear!)) u.loyalty = 'passed';
  }
  s.setupGroups = sc.setupGroups ?? {};
  // 3.4b 항모 탑재기는 자기 항모에 (CV-F = Formidable, CV-I = Indomitable)
  for (const a of s.aircraft) {
    if (a.setup !== 'carrier') continue;
    const cv = s.ships.find((x) => x.kind === 'carrier' && !x.dead && x.name.startsWith(/CV-F/.test(a.name) ? 'Formidable' : 'Indomitable'));
    if (cv?.hex && !cv.hex.startsWith('box:')) { a.base = cv.hex; a.setup = undefined; }
  }
  if (rules?.startStep === 'mv.move' && sc.id === 'sicily2-5b') {
    // 상륙정(LC·LST)이나 DUKW가 있는 해안 헥스의 연합 짐 = ALT 굴림만 남은 상륙 (규칙서 6.0 시나리오 5)
    s.pendingLandings = [];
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
      s.pendingLandings.push({ hex: h, side: 'allied', unitIds: cargo.map((u) => u.id), tokens, lcIds: lcs.map((x) => x.id) });
    }
    // 공수 임무 헥스(수송기 더미가 있던 곳)의 공수 유닛 = 판정만 남은 강하
    s.pendingDrops = [];
    const dropPiles = new Map<string, string[]>();
    for (const r of sc.aircraft) if (r.pile && r.setup) (dropPiles.get(r.pile) ?? dropPiles.set(r.pile, []).get(r.pile)!).push(r.id);
    for (const [h, airIds] of dropPiles) {
      const paras = s.units.filter((u) => u.side === 'allied' && u.hex === h && (u.para || /Gldr/.test(u.name)) && !u.dead);
      if (!paras.length) continue;
      for (const u of paras) u.hex = null;
      s.pendingDrops.push({ hex: h, side: 'allied', unitIds: paras.map((u) => u.id), aircraftIds: airIds });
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
