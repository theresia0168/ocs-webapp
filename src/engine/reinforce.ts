// 턴 준비 (2.3: 날씨, 첫 플레이어), 증원 (13.6), 보충·재건 (13.5), 분견대 (20.0).

import { coreOn, featureOn } from './options';
const featureTempo = (s: GameState): boolean => coreOn(s, '21.6');
import type { HexId } from './hexgrid';
import { hexDistance } from './hexgrid';
import { activeAirAt, activeAirLimit, combatUnitsAt, rebaseLeft, useRebase, logp, notify, RuleError, unitById, type GameState, type NoticeStep } from './game';
import { enemyZoc } from './movement';
import { d6, roll2d6 } from './rng';
import { currentStep, phasingSide } from './sequence';
import { inTraceSupply, supplyCoverage, type Ctx } from './supply';
import { isCombatUnit, makeUnit, onMap, type Side, type Unit, type UnitDef } from './units';

/** 1.9a: 날씨 페이즈에 양측이 이번 턴 지상 지원(GS) 폭격 횟수를 정함. 남은 횟수는 이월되지 않음 */
export function rollGroundSupport(s: GameState, ctx: Ctx): void {
  s.gsAvail = {};
  if (!ctx.rules.gsLimit || !featureOn(s, ctx.rules, 'gsLimit')) return; // 1.9a 등 선택 규칙을 끈 판이면 제한 없음
  if (!ctx.rules.rollGs) { logp(s, '지상 지원 폭격 횟수: 표 값 미입력 — 지도의 Available Air Barrages 트랙에서 직접 정하세요 (1.9a)'); return; }
  const sc = s.scenario;
  const steps: NoticeStep[] = [];
  for (const side of ['allied', 'axis'] as const) {
    const ko = side === 'allied' ? '연합' : '추축';
    const fixed = sc?.gs?.[side];
    if (typeof fixed === 'number' && (sc!.gsEveryTurn || s.pos.turn === sc!.startTurn)) {
      s.gsAvail[side] = fixed;
      logp(s, `${ko} 지상 지원 폭격 ${fixed}회 (시나리오 지정, 1.9a)`);
      steps.push({ place: `${ko} 지상 지원(GS)`, dice: [], result: `${fixed}회`, detail: '시나리오가 정한 값', severity: 0 });
      continue;
    }
    const r = d6(s.rng);
    s.gsAvail[side] = ctx.rules.rollGs(side, r);
    logp(s, `${ko} 지상 지원 폭격 굴림 ${r} → ${s.gsAvail[side]}회 (1.9a)`);
    steps.push({ place: `${ko} 지상 지원(GS)`, dice: [r], result: `${s.gsAvail[side]}회`, detail: '적 전투 유닛 대상 항공 폭격 횟수, 남은 것은 이월 안 됨', severity: s.gsAvail[side]! <= 2 ? 2 : 0 });
  }
  notify(s, '지상 지원(GS) 횟수 (1.9a)', [`연합 ${s.gsAvail.allied}회 · 추축 ${s.gsAvail.axis}회`], 'roll', steps);
}

export function rollWeather(s: GameState, ctx: Ctx): void {
  if (!ctx.rules.rollWeather) { s.weather = '맑음'; logp(s, '날씨: 이 게임에는 날씨 표 없음 (17.0)'); return; }
  const r = roll2d6(s.rng).total;
  const at = s.notices?.length ?? 0;
  s.weather = ctx.rules.rollWeather(s, r);
  // 타이틀이 제 주사위를 쓰면 (결과 글에 '주사위'가 있음) 엔진의 2d6 값은 보이지 않는다 — 쓰이지 않은 숫자라 헷갈림
  const own = /주사위/.test(s.weather);
  logp(s, own ? `날씨: ${s.weather}` : `날씨 굴림 ${r} → ${s.weather}`);
  // 날씨 결정 단계 (2.3): 결과를 알림으로 — 날씨에 딸린 사건 알림보다 먼저
  const tn = ctx.rules.turnName?.(s.pos.turn) ?? `${s.pos.turn}턴`;
  const lines = [`날씨 → ${s.weather.replace(/\s*\((?:[^()]*주사위[^()]*)\)\s*$/, '')}`, ...(own ? [`※ ${(/\(([^()]*주사위[^()]*)\)\s*$/.exec(s.weather)?.[1]) ?? ''}`] : [`※ 2d6 ${r}`]), ...(ctx.rules.flightAllowed && !ctx.rules.flightAllowed(s.weather, 'reaction') ? ['· 비행 제한: 항공 작전은 자기 이동 페이즈에만'] : [])];
  (s.notices ??= []).splice(at, 0, { title: `${tn} 날씨 (날씨 결정 단계)`, lines, tone: 'roll' });
}

/** 첫 플레이어 결정 (2.3): 각자 2d6, 높은 쪽이 선택. 동점 재굴림 */
export function rollFirstPlayer(s: GameState, ctx?: Ctx): Side {
  let a = 0, b = 0;
  do { a = roll2d6(s.rng).total; b = roll2d6(s.rng).total; } while (a === b);
  s.firstPlayerRolls = { axis: a, allied: b };
  const winner: Side = a > b ? 'axis' : 'allied';
  s.pos.firstPlayer = winner;
  logp(s, `첫 플레이어 결정: 추축 ${a}, 연합 ${b} → ${winner === 'axis' ? '추축' : '연합'}이 선택 (기본: 먼저 진행)`);
  notify(s, `${ctx?.rules.turnName?.(s.pos.turn) ?? `${s.pos.turn}턴`} 첫 플레이어 결정 (2.3)`, [`추축 ${a} : 연합 ${b} → ${winner === 'axis' ? '추축' : '연합'}이 이김`, '이긴 쪽이 먼저 할지 나중에 할지 고름 (헥스·유닛 탭의 할 일 버튼, 기본은 먼저)'], 'roll');
  return winner;
}

export function chooseFirstPlayer(s: GameState, side: Side): void {
  if (currentStep(s.pos).id !== 'firstPlayer') throw new RuleError('첫 플레이어 결정 단계가 아님');
  // 시나리오(Sicily II 6.0 a)·타이틀 규칙이 정한 턴에는 굴림이 없고 고를 수 없음 — 같은 쪽을 고르면 그대로 (옛 기록 리플레이용)
  if (!s.firstPlayerRolls) {
    if (side === s.pos.firstPlayer) return;
    throw new RuleError(`이번 턴 첫 플레이어는 ${s.pos.firstPlayer === 'axis' ? '추축' : '연합'}으로 정해져 있음 (시나리오·타이틀 규칙) — 고를 수 없음`);
  }
  s.pos.firstPlayer = side;
  logp(s, `${side === 'axis' ? '추축' : '연합'}이 먼저 진행`);
}

// ---------------- 증원 (13.6) ----------------

export interface SupplyArrival { turn: number; side: Side; hex: HexId; tokens: number }

export function placeArrivals(s: GameState, ctx: Ctx, side: Side, schedule: SupplyArrival[]): void {
  const turn = s.pos.turn;
  const logStart = s.log.length;
  const hqGot = new Map<string, number>();
  for (const u of s.units) {
    if (u.side !== side || u.arrivesTurn === undefined || u.arrivesTurn > turn) continue;
    u.arrivesTurn = undefined; u.dead = false;
    if (u.arriveWithHq) {
      // 'any HQ': 같은 국적 사령부를 먼저, 그다음 이번 턴에 아직 받지 않은 사령부 (한 곳에 몰리지 않게)
      const hqs = s.units.filter((x) => x.side === side && x.kind === 'hq' && onMap(x));
      const got = (h: Unit) => (hqGot.get(h.id) ?? 0);
      const hq = [...hqs].sort((a, b) => Number(b.nationality === u.nationality) - Number(a.nationality === u.nationality) || got(a) - got(b))[0];
      if (hq) { u.hex = hq.hex; hqGot.set(hq.id, got(hq) + 1); logp(s, `${u.name}: 사령부(${hq.name})와 함께 배치`); }
    }
    if (!u.hex) { logp(s, `${u.name}: 진입 헥스 미지정 — 배치 필요`); continue; }
    // 13.6b: 지도 가장자리 진입 헥스가 적 유닛으로 막혔으면 가장 가까운 막히지 않은 지도 가장자리 헥스 (가장자리가 아닌 진입 헥스면 가장 가까운 빈 헥스)
    if (combatUnitsAt(s, u.hex).some((x) => x.side !== side)) {
      const edge = (h: HexId) => (ctx.map.hex(h)?.neighbors.length ?? 6) < 6;
      const wantEdge = edge(u.hex);
      const from = u.hex;
      const alt = [...ctx.map.hexes.keys()].filter((h) => ctx.map.isLand(h) && (!wantEdge || edge(h)) && !combatUnitsAt(s, h).some((x) => x.side !== side))
        .sort((a, b) => hexDistance(a, from) - hexDistance(b, from) || a.localeCompare(b))[0];
      if (alt) { u.hex = alt; logp(s, `${u.name}: 진입 헥스 ${from}가 적에게 막혀 ${alt}로 (13.6b)`); }
    }
    // 13.6c: 편제(Organic) 트럭은 가득 실은 채 도착
    if (u.kind === 'transport' && u.organic && !s.dumps.some((d) => d.onUnitId === u.id)) {
      const t = Math.round((u.points ?? 1) * 4);
      if (t > 0) { s.dumps.push({ id: `D${s.nextId++}`, side, hex: null, tokens: t, onUnitId: u.id }); logp(s, `${u.name}: 가득 실은 채 도착 ${t}T (13.6c)`); }
    }
    u.phaseStartHex = u.hex;
    logp(s, `증원: ${u.name} → ${u.hex}`);
  }
  for (const a of s.aircraft) {
    if (a.side !== side || a.arrivesTurn === undefined || a.arrivesTurn > turn) continue;
    a.arrivesTurn = undefined; a.active = true; // 13.6: 아군 항공 기지 아무 곳에 활성으로 도착
    // 13.6a: 항공 증원도 쌓기 한도(14.2a)를 지킨다. 적힌 기지에 활성 자리가 없으면 활성 자리가 남은 가장 가까운 아군 기지로,
    // 그런 기지가 하나도 없을 때만 적힌 기지에 비활성으로 (원문에 없는 경우 — 비활성은 한도 없음)
    let note = '';
    const want = a.base;
    if (want && activeAirAt(s, want) > activeAirLimit(s, want)) {
      const alt = s.airbases
        .filter((b) => b.side === side && b.hex !== want && activeAirAt(s, b.hex) < activeAirLimit(s, b.hex))
        .sort((x, y) => hexDistance(x.hex, want) - hexDistance(y.hex, want) || x.hex.localeCompare(y.hex))[0];
      if (alt) { a.base = alt.hex; note = ` (${want}는 활성 한도 ${activeAirLimit(s, want)}기가 차서 가장 가까운 자리 있는 기지로, 13.6a)`; }
      else { a.active = false; note = ` (활성 자리가 남은 아군 기지가 없어 비활성, 13.6a)`; }
    }
    // 21.5 Re-Basing Limits: 한 기지에 활성으로 도착하는 증원은 턴에 기지 레벨마다 1기
    if (a.active && a.base) {
      if (rebaseLeft(s, a.base) <= 0) { a.active = false; note += ` (이번 턴 ${a.base}의 활성 도착 몫(기지 레벨마다 1)을 다 써 비활성, 21.5)`; }
      else useRebase(s, a.base);
    }
    const extra = ctx.rules.onAircraftArrival?.(s, a);
    // 기지가 없거나(타이틀 규칙이 도착하지 못하게 한 경우 등) 죽었으면 '→ null'을 쓰지 않음
    const where = a.dead ? '' : a.base ? ` → ${a.base}` : ' → 기지 없음';
    logp(s, `항공 증원: ${a.name}${where}${note}${extra ? ` — ${extra}` : ''}`);
  }
  for (const sh of s.ships) {
    if (sh.side !== side || sh.arrivesTurn === undefined || sh.arrivesTurn > turn) continue;
    sh.arrivesTurn = undefined;
    logp(s, `함선 도착: ${sh.name} → ${sh.hex}`);
  }
  const entry = ctx.rules.supplyEntryHexes?.(s, ctx, side) ?? null;
  for (const a of schedule) {
    if (a.side !== side || a.turn !== turn) continue;
    if (entry && entry.length > 1) { queueSupply(s, side, a.tokens, '도착표 보급 (13.6)', entry); continue; }
    s.dumps.push({ id: `D${s.nextId++}`, side, hex: entry?.[0] ?? a.hex, tokens: a.tokens });
    logp(s, `보급 도착: ${a.tokens}T → ${entry?.[0] ?? a.hex}`);
  }
  const arrived = s.log.slice(logStart).filter((l) => /^(증원|항공 증원|함선 도착|보급 도착)/.test(l) || l.includes('배치 필요'));
  if (arrived.length) notify(s, `${side === 'allied' ? '연합' : '추축'} 증원 도착 (${arrived.length})`, arrived.map((l) => l.replace('box:', '').replace(/box:/g, '')));
}

// ---------------- 받은 보급 놓기 (13.6) ----------------

const tk = (t: number) => (t % 4 === 0 ? `${t / 4} SP` : t > 4 ? `${Math.floor(t / 4)} SP ${t % 4}T` : `${t}T`);

/** 받은 보급: 놓을 곳이 하나면 바로, 둘 이상이면 플레이어가 고를 때까지 기다림 (증원 페이즈) — 타이틀 규칙도 이것으로 */
export function queueSupply(s: GameState, side: Side, tokens: number, why: string, hexes: HexId[]): void {
  if (tokens <= 0) return;
  if (hexes.length <= 1) {
    if (!hexes[0]) { logp(s, `보급 도착: ${tk(tokens)} — 놓을 곳이 없어 잃음 (${why})`); return; }
    s.dumps.push({ id: `D${s.nextId++}`, side, hex: hexes[0], tokens });
    logp(s, `보급 도착: ${tk(tokens)} → ${hexes[0]} (${why})`);
    return;
  }
  (s.supplyToPlace ??= []).push({ id: `SA${s.nextId++}`, side, tokens, why, hexes: [...hexes] });
  logp(s, `보급 도착: ${tk(tokens)} — 놓을 곳을 고름 (${why}, ${hexes.length}곳)`);
}

/** 받은 보급을 고른 헥스에 놓음 — 나눠서 여러 곳에 놓아도 됨 (tokens 생략 = 남은 것 전부) */
export function placeArrivedSupply(s: GameState, id: string, hex: HexId, tokens?: number, ctx?: Ctx): void {
  if (currentStep(s.pos).id !== 'reinforcement') throw new RuleError('받은 보급은 증원 페이즈에 놓음 (13.6)');
  const it = s.supplyToPlace?.find((x) => x.id === id);
  if (!it) throw new RuleError('놓을 보급이 없음');
  if (it.side !== phasingSide(s.pos)) throw new RuleError('자기 증원 페이즈에만');
  if (!it.hexes.includes(hex)) throw new RuleError(`놓을 수 있는 곳이 아님 — ${it.hexes.length}곳 중에서 (지도의 초록 헥스)`);
  const n = tokens ?? it.tokens;
  if (!(n >= 1 && n <= it.tokens) || n % 1) throw new RuleError(`1T 단위로, ${tk(it.tokens)} 안에서`);
  { const why = ctx?.rules.supplyPlaceProblem?.(s, ctx, it.side, hex, n); if (why) throw new RuleError(why); } // 타이틀의 한도 (예: 진입점의 턴당 RE)
  const d = s.dumps.find((x) => x.side === it.side && x.hex === hex && !x.onUnitId && !x.movedBy && !x.unlimited);
  if (d) d.tokens += n; else s.dumps.push({ id: `D${s.nextId++}`, side: it.side, hex, tokens: n });
  it.tokens -= n;
  logp(s, `보급 배치: ${tk(n)} → ${hex} (${it.why})${it.tokens ? ` — 남은 ${tk(it.tokens)}` : ''}`);
  ctx?.rules.onSupplyPlaced?.(s, ctx, it.side, hex, n);
  if (!it.tokens) s.supplyToPlace = s.supplyToPlace!.filter((x) => x !== it);
  if (!s.supplyToPlace!.length) delete s.supplyToPlace;
}

/** 자동 진행·테스트: 남은 것을 첫째 곳에 */
export function autoPlaceSupply(s: GameState, side?: Side): void {
  for (const it of [...(s.supplyToPlace ?? [])]) if (!side || it.side === side) {
    s.dumps.push({ id: `D${s.nextId++}`, side: it.side, hex: it.hexes[0]!, tokens: it.tokens });
    logp(s, `보급 배치: ${tk(it.tokens)} → ${it.hexes[0]} (${it.why}, 자동)`);
    s.supplyToPlace = s.supplyToPlace!.filter((x) => x !== it);
  }
  if (s.supplyToPlace && !s.supplyToPlace.length) delete s.supplyToPlace;
}

// ---------------- 보충·재건 (13.5) ----------------

/** 보충 풀: 국적 그룹별로 받는 타이틀이면 그 그룹 풀, 아니면 진영 풀 */
export function replPool(s: GameState, ctx: Ctx, side: Side, nationality?: string): GameState['repls'][Side] {
  if (!ctx.rules.replGroupOf || !nationality) return s.repls[side]; // 국적 없는 유닛(시험용 등)은 진영 풀
  const g = ctx.rules.replGroupOf(nationality);
  return ((s.replsGroup ??= {})[g] ??= { pax: 0, eq: 0, air: 0, choice: 0 });
}

export function rollRepls(s: GameState, ctx: Ctx, side: Side): void {
  const groups = ctx.rules.replGroups[side];
  const byGroup = !!ctx.rules.replGroupOf;
  const poolOf = (g: string) => (byGroup ? ((s.replsGroup ??= {})[g] ??= { pax: 0, eq: 0, air: 0, choice: 0 }) : s.repls[side]);
  const lines: string[] = [];
  const bonus = s.bonusRepls?.[side];
  if (bonus) {
    // 그룹별 풀이면 그룹마다 나눠 받음 (예: Sicily II 도착표 7월 31일 — 미군·영연방이 각각 Air 1 + Pax/Eq 1)
    const k = byGroup ? groups.length : 1;
    groups.slice(0, k).forEach((g, i) => {
      const part = (n: number) => Math.floor(n / k) + (i < n % k ? 1 : 0);
      const p = poolOf(g); p.pax += part(bonus.pax); p.eq += part(bonus.eq); p.air += part(bonus.air); p.choice += part(bonus.choice);
    });
    lines.push(`도착표 보너스: Air ${bonus.air}, Pax/Eq 선택 ${bonus.choice}${byGroup ? ` (${groups.join('·')}에 나눔)` : ''}`);
    delete s.bonusRepls![side];
  }
  const times = featureTempo(s) ? 2 : 1; // 21.6d Convention Tempo: 보충 표를 두 번
  for (const g of groups) for (let k = 0; k < times; k++) {
    const r = roll2d6(s.rng).total;
    const res = ctx.rules.rollRepl(side, g, r);
    const pool = poolOf(g);
    pool.air += res.air; pool.choice += res.paxOrEq; pool.pax += res.pax;
    const txt = `${g}${times > 1 ? ` (${k + 1}/2, 21.6d)` : ''} 2d6 = ${r} → ${[res.air && `Air ${res.air}`, res.paxOrEq && `Pax/Eq 선택 ${res.paxOrEq}`, res.pax && `Pax ${res.pax}`].filter(Boolean).join(', ') || '없음'}`;
    logp(s, `보충 굴림 (${g}) ${r} → ${txt.split('→ ')[1]}`);
    lines.push(txt);
  }
  notify(s, `${side === 'allied' ? '연합' : '추축'} 보충 굴림 (13.5)`, [...lines, ...(byGroup ? ['보충은 받은 진영의 유닛만 재건할 수 있음 (Sicily II 1.7a)'] : []), '받은 보충은 이번 페이즈에만 쓸 수 있음 (저장 불가)'], 'roll');
}

function spend(pool: GameState['repls'][Side], kind: 'pax' | 'eq', n: number): boolean {
  const direct = Math.min(pool[kind], n);
  const rest = n - direct;
  if (rest > pool.choice) return false;
  pool[kind] -= direct; pool.choice -= rest;
  return true;
}

/** 재건 비용 지불: Eq와 Pax를 함께 요구하는 유닛(Case Blue 재건표의 'Eq 1 + Pax 1')도 한 번에. 모자라면 아무것도 쓰지 않는다 */
function payRebuild(pool: GameState['repls'][Side], need: { eq: number; pax: number }): string {
  const eqShort = Math.max(0, need.eq - pool.eq), paxShort = Math.max(0, need.pax - pool.pax);
  const text = [need.eq && `eq ${need.eq}`, need.pax && `pax ${need.pax}`].filter(Boolean).join(' + ');
  if (eqShort + paxShort > pool.choice) throw new RuleError(`보충 부족: ${text} 필요`);
  if (need.eq) spend(pool, 'eq', need.eq);
  if (need.pax) spend(pool, 'pax', need.pax);
  return text;
}

// ---------------- 보충 카운터 (13.5, 21.7) ----------------

export type ReplKind = 'pax' | 'eq';
const replCountersOn = (ctx: Ctx) => ctx.rules.replCounters !== false;

/**
 * 보충 카운터를 놓을 수 있는 헥스: 그 타이틀의 증원 진입점(13.5, GameRules.replEntryHexes)
 * + 선택 규칙 21.7을 쓰는 타이틀(GameRules.revisedRebuilds)이면 일반 보급을 받는 아군 사령부 헥스 (보충 그룹이 있으면 그 그룹을 맡는 사령부)
 */
export function replEntryHexes(s: GameState, ctx: Ctx, side: Side, group?: string): HexId[] {
  const out = new Set<HexId>(ctx.rules.replEntryHexes?.(s, ctx, side, group) ?? []);
  if (!ctx.rules.revisedRebuilds || !featureOn(s, ctx.rules, 'revisedRebuilds')) return [...out].sort();
  const cov = supplyCoverage(s, ctx, side);
  for (const hq of s.units) {
    if (hq.side !== side || hq.kind !== 'hq' || !onMap(hq) || !hq.hex || hq.hex.startsWith('box:')) continue;
    if (group && ctx.rules.replGroupOf && ctx.rules.replGroupOf(hq.nationality) !== group) continue;
    if (!inTraceSupply(s, ctx, hq, cov)) continue; // 21.7: SP로 먹은 것은 안 됨
    out.add(hq.hex);
  }
  return [...out].sort();
}

/** 받은 보충 하나를 카운터로 놓음 (증원 페이즈). 'choice'(Pax/Eq 선택)는 kind로 정함 */
export function placeRepl(s: GameState, ctx: Ctx, kind: ReplKind, hex: HexId, group?: string): void {
  if (currentStep(s.pos).id !== 'reinforcement') throw new RuleError('보충은 증원 페이즈에 놓음 (13.5, 13.6)');
  const side = phasingSide(s.pos)!;
  const pool = group ? (s.replsGroup ??= {})[group] : s.repls[side];
  if (!pool) throw new RuleError('받은 보충이 없음');
  if (!replCountersOn(ctx)) throw new RuleError('이 타이틀은 보충 카운터를 놓지 않음 — 받은 보충으로 증원 페이즈에 바로 재건 (유닛 칸·할 일 칸의 "재건", 13.5)');
  if (!replEntryHexes(s, ctx, side, group).includes(hex)) throw new RuleError(`보충은 증원 진입점에 놓음 (13.5)${ctx.rules.revisedRebuilds && featureOn(s, ctx.rules, 'revisedRebuilds') ? ' — 또는 일반 보급을 받는 아군 사령부 헥스 (선택 규칙 21.7)' : ''}`);
  if (pool[kind] > 0) pool[kind] -= 1;
  else if (pool.choice > 0) pool.choice -= 1;
  else throw new RuleError(`받은 ${kind === 'pax' ? 'Pax' : 'Eq'} 보충이 없음`);
  const nat = s.units.find((u) => u.side === side && u.hex === hex && u.kind === 'hq' && (!group || !ctx.rules.replGroupOf || ctx.rules.replGroupOf(u.nationality) === group))?.nationality;
  const label = kind === 'pax' ? 'Pax' : 'Eq';
  const def: Partial<UnitDef> & Pick<UnitDef, 'id' | 'side' | 'name' | 'faces'> = {
    id: `R${s.nextId++}`, side, name: `${label} 보충${group ? ` (${group})` : ''}`, kind: 'repl', type: kind, nationality: nat,
    combatClass: 'other', at: 'none', ar: 0, steps: 1,
    faces: { move: { strength: 0, attackCapable: true, ma: 5, mobility: 'leg' } },
    ...ctx.rules.replTemplate?.(side, kind, group),
  };
  const u = makeUnit(def, hex, 'move');
  u.replGroup = group; u.phaseStartHex = hex; u.moved = true; // 들어온 페이즈에는 움직이지 않음
  s.units.push(u);
  logp(s, `보충 배치: ${u.name} → ${hex} (13.5)`);
}

/** 재건에 쓸 이 헥스의 보충 카운터 (13.5a: 이동 모드, 같은 헥스). 그룹이 있으면 그 그룹 것만 */
export function replCountersAt(s: GameState, side: Side, hex: HexId, group?: string): { pax: Unit[]; eq: Unit[] } {
  const here = s.units.filter((r) => r.kind === 'repl' && !r.dead && r.side === side && r.hex === hex && r.orientation === 'move' && (r.mode === null || r.mode === 'dg') && (!group || r.replGroup === group));
  return { pax: here.filter((r) => r.type !== 'eq'), eq: here.filter((r) => r.type === 'eq') };
}

/** 보충 카운터로 재건 비용 지불 — 모자라면 아무것도 쓰지 않음. 쓴 카운터는 지도에서 없앰 */
function payRebuildCounters(s: GameState, side: Side, hex: HexId, group: string | undefined, need: { eq: number; pax: number }): string {
  const c = replCountersAt(s, side, hex, group);
  const text = [need.eq && `Eq ${need.eq}`, need.pax && `Pax ${need.pax}`].filter(Boolean).join(' + ');
  if (c.eq.length < need.eq || c.pax.length < need.pax) throw new RuleError(`${hex}에 보충 카운터 ${text} 필요 — 지금 Pax ${c.pax.length}·Eq ${c.eq.length} (13.5a: 보충은 재건할 헥스에, 사령부 2헥스 안)`);
  const used = new Set([...c.eq.slice(0, need.eq), ...c.pax.slice(0, need.pax)].map((u) => u.id));
  s.units = s.units.filter((u) => !used.has(u.id));
  return text;
}

/** 재건: 죽은 유닛을 hex에 다시 놓거나, 그 헥스의 감소 유닛 스텝 복구 (13.5a) */
export function rebuildUnit(s: GameState, ctx: Ctx, unitId: string, hex: HexId, steps = 1): void {
  if (currentStep(s.pos).id !== 'reinforcement') throw new RuleError('증원 페이즈에만 (13.5a)');
  const side = phasingSide(s.pos)!;
  const u = unitById(s, unitId);
  if (u.side !== side) throw new RuleError('아군 유닛만');
  if (u.noRebuild) throw new RuleError('재건 불가 유닛 (13.5c)');
  { const why = ctx.rules.rebuildBlocked?.(s, u); if (why) throw new RuleError(why); }
  // 재건한 유닛을 놓을 수 있는 헥스: 지도 위 육지, 적 전투 유닛 없음 (13.5a)
  if (!ctx.map.hex(hex) || !ctx.map.isLand(hex)) throw new RuleError('지도 위 육지 헥스에만 재건 (13.5a)');
  if (combatUnitsAt(s, hex, side === 'axis' ? 'allied' : 'axis').length) throw new RuleError('적 유닛이 있는 헥스에는 재건 불가');
  if (enemyZoc(s, ctx.map, side).has(hex)) throw new RuleError('적 ZOC 안에서는 재건 불가 (4.5a K)');
  const hq = s.units.find((h) => h.side === side && h.kind === 'hq' && onMap(h) && hexDistance(h.hex!, hex) <= 2
    && h.orientation === 'combat' && (h.mode === null || h.mode === 'dg') && (!ctx.rules.hqServes || ctx.rules.hqServes(h, u, s)));
  const alt = hq ? null : ctx.rules.rebuildHqHexes?.(s, side, u).find((x) => hexDistance(x.hex, hex) <= 2) ?? null; // 타이틀이 HQ처럼 치는 곳
  if (alt) logp(s, `  재건 HQ 대신: ${alt.name} (${alt.hex})`);
  if (!hq && !alt) throw new RuleError(`2헥스 안에 전투 모드 HQ 필요 (13.5a)${ctx.rules.hqServes ? ctx.rules.hqServesNote ?? ' — 연합은 같은 진영(미군·영연방) HQ만 (Sicily II 1.8c)' : ''}`);
  // 13.5e: 수송 유닛 중 트럭(편제 트럭 포함)만 재건, 트럭 하나에 Eq 1. 수레·노새 등(MA 10 이하, 9.14c와 같은 구분)은 재건 불가
  if (u.kind === 'transport' && u.dead && u.selfLost) throw new RuleError('적의 행동으로 잃은 트럭만 재건할 수 있음 — 스스로 없애거나 소모로 잃은 트럭은 불가 (13.5e)');
  if (u.kind === 'transport' && u.faces.move.ma <= 10) throw new RuleError('수송 유닛은 트럭만 재건할 수 있음 — 수레·노새 등은 불가 (13.5e)');
  const cost = u.kind === 'transport' ? { eq: 1, pax: 0 } : ctx.rules.rebuildCost(u);
  const pool = replPool(s, ctx, side, u.nationality);
  const group = ctx.rules.replGroupOf && u.nationality ? ctx.rules.replGroupOf(u.nationality) : undefined;
  const pay = (need: { eq: number; pax: number }) => (replCountersOn(ctx) ? payRebuildCounters(s, side, hex, group, need) : payRebuild(pool, need));
  if (u.dead) {
    const n = u.steps > 1 ? Math.min(steps, u.steps) : 1;
    const paid = pay({ eq: cost.eq * n, pax: cost.pax * n });
    u.dead = false; u.hex = hex; u.stepsLost = u.steps - n; u.mode = null; u.internal = 'ok'; u.outOfSupply = false; u.selfLost = undefined;
    logp(s, `재건: ${u.name} → ${hex} (${n}스텝, ${paid})`);
  } else {
    if (u.hex !== hex || u.stepsLost <= 0) throw new RuleError('그 헥스의 감소한 유닛이어야 함 (13.5a 2)');
    const n = Math.min(steps, u.stepsLost);
    pay({ eq: cost.eq * n, pax: cost.pax * n });
    u.stepsLost -= n;
    logp(s, `재건: ${u.name} +${n}스텝`);
  }
}

/** 항공 재건: Air 1 = 2스텝 (Sicily II Rebuild Table) */
export function rebuildAircraft(s: GameState, aircraftId: string, base: string, ctx?: Ctx): void {
  if (currentStep(s.pos).id !== 'reinforcement') throw new RuleError('증원 페이즈에만');
  const side = phasingSide(s.pos)!;
  const a = s.aircraft.find((x) => x.id === aircraftId);
  if (!a || a.side !== side) throw new RuleError('아군기 아님');
  const pool = ctx ? replPool(s, ctx, side, a.nationality) : s.repls[side];
  if (!a.dead && a.stepsLost === 0) throw new RuleError('손상 없음');
  const barred = ctx?.rules.airRebuildBlocked?.(s, a); // 타이틀이 막음
  if (barred) throw new RuleError(barred);
  // 13.5f: Air 1개 = 항공기 2스텝 — 죽은 항공기는 2스텝, 1스텝 손실기는 1스텝. 헐어 쓰고 남은 스텝(airStep)은 이 페이즈에 다른 항공기에
  const need = a.dead ? 2 : a.stepsLost;
  const have = pool.air * 2 + (pool.airStep ?? 0);
  if (have < need) throw new RuleError(`Air 보충 없음${have ? ` (남은 항공기 ${have}스텝, 필요 ${need}스텝)` : ''}${ctx?.rules.replGroupOf ? ` (${ctx.rules.replGroupOf(a.nationality)} 진영 보충만, Sicily II 1.7a)` : ''}`);
  let left = need;
  const fromStep = Math.min(pool.airStep ?? 0, left); pool.airStep = (pool.airStep ?? 0) - fromStep; left -= fromStep;
  while (left > 0) { pool.air -= 1; const use = Math.min(2, left); left -= use; pool.airStep = (pool.airStep ?? 0) + (2 - use); }
  if (!pool.airStep) delete pool.airStep;
  if (a.dead) {
    if (activeAirAt(s, base) + 1 > activeAirLimit(s, base)) throw new RuleError(`${base}: 활성 항공기 한도 ${activeAirLimit(s, base)}기(14.2a) — 다른 기지를 고르세요`);
    a.dead = false; a.base = base; a.active = true; a.stepsLost = 0; // 13.5f: 활성으로
  }
  else a.stepsLost = 0;
  logp(s, `항공 재건: ${a.name} (${need}스텝${pool.airStep ? ` — 남은 항공기 1스텝은 이 페이즈에 다른 항공기에` : ''}, 13.5f)`);
}

// ---------------- 부대 통합 (13.9) ----------------

/** 13.9: 앞뒤 값이 같은 카운터인가 (종류·국적·스텝·RE·AR·대전차·전투 등급·양면 수치·사거리) */
function sameCounter(a: Unit, b: Unit): boolean {
  const k = (u: Unit) => JSON.stringify([u.type, u.kind, u.nationality ?? '', u.steps, u.re, u.ar, u.at, u.combatClass, u.faces, u.range ?? 0]);
  return k(a) === k(b);
}

/** 13.9 (1)에 걸리는 이유 (없으면 null): 자기 증원 페이즈, 같은 헥스·박스의 같은 카운터 다단계 유닛 두 개, 탄약 부족·고갈·DG 아님 */
export function consolidateIssue(s: GameState, keep: Unit, other: Unit): string | null {
  if (currentStep(s.pos).id !== 'reinforcement') return '증원 페이즈에만 (13.9)';
  if (keep.side !== phasingSide(s.pos) || other.side !== keep.side) return '자기 증원 페이즈의 자기 유닛만 (13.9)';
  if (keep.id === other.id || keep.dead || other.dead || !keep.hex || keep.hex !== other.hex) return '같은 헥스(또는 오프맵 박스)의 두 유닛만 (13.9 1)';
  if (keep.steps < 2 || !isCombatUnit(keep)) return '다단계 전투 유닛만 (13.9 1)';
  if (!sameCounter(keep, other)) return '앞뒤 수치가 같은 카운터끼리만 (13.9)';
  if (keep.stepsLost <= 0) return '남길 유닛이 이미 완편 (13.9 1)';
  for (const u of [keep, other]) {
    if (u.internal !== 'ok') return `${u.name}: 탄약 부족·고갈이면 통합 불가 (13.9)`;
    if (u.mode === 'dg') return `${u.name}: DG면 통합 불가 (13.9)`;
    if (u.onShip) return `${u.name}: 함선에 실려 있음`;
  }
  return null;
}

/** 13.9 (1): other를 없애고 그 남은 스텝을 keep에 더한다 (완편을 넘는 스텝은 잃음). other는 죽은 유닛 더미로 (나중에 재건 가능) */
export function consolidateUnits(s: GameState, keepId: string, otherId: string): void {
  const keep = unitById(s, keepId), other = unitById(s, otherId);
  const why = consolidateIssue(s, keep, other);
  if (why) throw new RuleError(why);
  const add = other.steps - other.stepsLost;
  const before = keep.stepsLost;
  keep.stepsLost = Math.max(0, keep.stepsLost - add);
  const lost = add - (before - keep.stepsLost);
  // 실려 있던 보급은 남는 유닛으로
  for (const d of s.dumps) if (d.onUnitId === other.id) d.onUnitId = keep.id;
  other.dead = true; other.hex = null; other.stepsLost = 0; other.mode = null;
  logp(s, `통합 (13.9): ${other.name}의 ${add}스텝 → ${keep.name} (손실 ${before} → ${keep.stepsLost}${lost ? `, 넘친 ${lost}스텝은 잃음` : ''}), ${other.name}은 죽은 유닛 더미로`);
}

/** 13.9 (2)·(3)에 걸리는 이유 (없으면 null): 지도·박스의 유닛을 다른 편제의 같은 카운터(죽은 유닛 더미)와 맞바꿈 */
export function formationSwapIssue(s: GameState, live: Unit, dead: Unit): string | null {
  if (currentStep(s.pos).id !== 'reinforcement') return '증원 페이즈에만 (13.9)';
  if (live.side !== phasingSide(s.pos) || dead.side !== live.side) return '자기 증원 페이즈의 자기 유닛만 (13.9)';
  if (live.dead || !live.hex || live.arrivesTurn !== undefined) return '지도나 박스에 있는 유닛만';
  if (!dead.dead || dead.arrivesTurn !== undefined) return '맞바꿀 유닛은 죽은 유닛 더미에 있어야 함 (13.9 2)';
  if (!dead.formation) return '편제 유닛을 독립 유닛으로 바꿀 수는 없음 (13.9 3)';
  if (dead.formation === live.formation) return '다른 편제의 유닛과만 (13.9 2)';
  if (!sameCounter(live, dead) || !!live.organic !== !!dead.organic) return '앞뒤 수치가 같은 카운터끼리만 (13.9)';
  if (live.internal !== 'ok') return `${live.name}: 탄약 부족·고갈이면 불가 (13.9)`;
  if (live.mode === 'dg') return `${live.name}: DG면 불가 (13.9)`;
  if (live.onShip) return `${live.name}: 함선에 실려 있음`;
  return null;
}

/**
 * 13.9 (2) 다른 편제의 같은 유닛과 맞바꾸기 / (3) 독립 유닛을 편제에 넣기:
 * 죽은 유닛 더미의 dead가 live의 자리·모드·손실·마커를 그대로 이어받고, live는 죽은 유닛 더미로. 편제 트럭에 실린 보급도 그대로 넘어감
 */
export function swapFormationUnit(s: GameState, liveId: string, deadId: string): void {
  const live = unitById(s, liveId), dead = unitById(s, deadId);
  const why = formationSwapIssue(s, live, dead);
  if (why) throw new RuleError(why);
  const keep: Array<keyof Unit> = ['hex', 'orientation', 'mode', 'exploitAr', 'stepsLost', 'internal', 'outOfSupply', 'mpSpent', 'moved', 'phaseStartHex', 'released', 'fuel', 'attacked', 'fired', 'constructed', 'stackId', 'loyalty'];
  for (const k of keep) (dead as unknown as Record<string, unknown>)[k] = live[k];
  dead.dead = false; dead.selfLost = undefined;
  for (const d of s.dumps) if (d.onUnitId === live.id) d.onUnitId = dead.id;
  live.dead = true; live.hex = null; live.stepsLost = 0; live.mode = null; live.stackId = undefined;
  logp(s, `편제 교환 (13.9 ${live.formation ? '2' : '3'}): ${live.name} ↔ ${dead.name} (${dead.formation}) — ${dead.name}이 그 자리에, ${live.name}은 죽은 유닛 더미로`);
}

// ---------------- 분견대 (20.0) ----------------

export function createBreakdown(s: GameState, unitId: string, template: Omit<UnitDef, 'id' | 'side'>): Unit {
  const u = unitById(s, unitId);
  if (u.steps <= 1 || u.combatClass !== 'other') throw new RuleError('Other 등급 다단계 유닛만 (20.0)');
  if (u.steps - u.stepsLost <= 1) throw new RuleError('마지막 스텝은 분견대로 못 만듦 (20.0)');
  // ALT로 막 상륙해 상륙 후 이동을 시작하지 않은 유닛은 '움직이기 시작할 때'로 봄 (18.5h — 모드 변경과 같게)
  const landed = u.landedMp !== undefined && u.mpSpent === u.landedMp && !u.moved;
  if (u.mpSpent > 0 && !landed) throw new RuleError('움직이기 시작할 때만 (20.0a)');
  if (template.ar > u.ar) throw new RuleError('AR이 같거나 낮은 분견대만 (20.0b)');
  u.stepsLost += 1;
  const b = makeUnit({ ...template, id: `B${s.nextId++}`, side: u.side, breakdown: true, steps: 1, re: 1 }, u.hex, u.orientation, u.mode);
  b.internal = u.internal; b.outOfSupply = u.outOfSupply;
  if (landed) { b.mpSpent = u.mpSpent; b.landedMp = u.landedMp; b.fuel = u.fuel; b.transportUsed = u.transportUsed; } // 같은 상륙 후 이동 (18.5h)
  s.units.push(b);
  logp(s, `${u.name}: 분견대 생성 (20.0)`);
  return b;
}

/** 페이즈 끝: 감소한 다단계 유닛은 같이 있는 적격 분견대를 흡수 (20.0d) */
export function absorbBreakdowns(s: GameState): void {
  for (const u of s.units) {
    if (!onMap(u) || u.steps <= 1 || u.stepsLost <= 0 || u.combatClass !== 'other') continue;
    const b = s.units.find((x) => x.breakdown && onMap(x) && x.hex === u.hex && x.side === u.side && x.ar >= u.ar && x.mode === u.mode && x.internal === u.internal);
    if (!b) continue;
    u.stepsLost -= 1; b.dead = true; b.hex = null;
    logp(s, `${u.name}: 분견대 흡수 (20.0d)`);
  }
}

export function isCombat(u: Unit): boolean { return isCombatUnit(u); }

