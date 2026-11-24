// 시나리오 시작 전 배치: 시나리오 배치표(Sicily II 규칙서 6.0)가 '어디든'으로 둔 항공기의 기지를 플레이어가 고른다.

import type { HexId } from './hexgrid';
import type { MapData } from './mapdata';
import { logp, notify, RuleError, type GameRules, type GameState, type NoticeStep, type SetupGroup } from './game';
import { d6 } from './rng';
import type { Aircraft } from './units';

export type Ctx = { map: MapData; rules: GameRules };

const clone = <T>(x: T): T => structuredClone(x);

/** 이탈리아 끝(The Toe) 헥스인가: 규칙 모듈이 알려 주지 않으면 없음 */
function toe(ctx: Ctx, hex: HexId): boolean {
  const h = ctx.map.hex(hex);
  return !!h && h.col >= 58 && ctx.map.isLand(hex);
}

/** 이 배치 묶음이 갈 수 있는 기지: 'off:<이름>' 또는 지도 헥스 */
export function allowedBases(s: GameState, ctx: Ctx, g: SetupGroup): string[] {
  const off = (ctx.rules.offMapBases?.[g.side] ?? []).map((n) => `off:${n}`);
  const own = s.airbases.filter((b) => b.side === g.side).map((b) => b.hex);
  switch (g.where) {
    case 'offmap': return off;
    case 'sicily': return own.filter((h) => !toe(ctx, h));
    case 'sicilyOrToe': return own;
    case 'toeOrOffmap': return [...off, ...own.filter((h) => toe(ctx, h))];
    case 'carrier': return s.ships.filter((x) => x.side === g.side && x.kind === 'carrier' && !x.dead && x.hex && !x.hex.startsWith('box:')).map((x) => x.hex!);
    default: return [...off, ...own];
  }
}

export function setupPending(s: GameState): Aircraft[] {
  return s.aircraft.filter((a) => a.setup && !a.dead);
}

/** 고른 항공기를 기지에 놓는다 (시작 전에만) */
export function assignSetupBase(ctx: Ctx, prev: GameState, ids: string[], base: string): GameState {
  const s = clone(prev);
  if (!ids.length) throw new RuleError('배치할 항공기를 고르세요');
  for (const id of ids) {
    const a = s.aircraft.find((x) => x.id === id);
    if (!a?.setup) throw new RuleError('배치 대기 중인 항공기가 아님');
    const g = s.setupGroups?.[a.setup];
    if (!g) throw new RuleError('배치 묶음 정보 없음');
    const ph = s.setupPhase;
    if (ph && ph.idx < ph.order.length && g.side !== ph.order[ph.idx]) throw new RuleError(`지금은 ${ph.order[ph.idx] === 'axis' ? '추축' : '연합'} 배치 차례 (시나리오 배치 순서)`);
    const ok = allowedBases(s, ctx, g);
    if (!ok.includes(base)) throw new RuleError(`${a.name}: '${g.label}' — 여기에는 놓을 수 없음`);
    a.base = base; a.setup = undefined;
  }
  // 14.2a: 기지의 활성 한도를 넘는 만큼은 비활성으로 (비활성은 몇 기든 쌓을 수 있음)
  const lim = setupActiveLimit(s, base);
  const act = s.aircraft.filter((a) => !a.dead && a.base === base && a.active);
  if (act.length > lim) {
    const over = act.filter((a) => ids.includes(a.id)).slice(-(act.length - lim));
    for (const a of over) a.active = false;
    if (over.length) logp(s, `  ${base}: 활성 한도 ${lim}기(4 + 기지 레벨, 14.2a)를 넘어 ${over.length}기 비활성 — ${over.map((a) => a.name).join(', ')}`);
  }
  // 기록은 한 번에 한 줄 (항공기마다 한 줄이면 기록이 수십 줄로 길어짐)
  const names = ids.map((id) => s.aircraft.find((x) => x.id === id)!.name);
  const side = s.aircraft.find((x) => x.id === ids[0])!.side;
  logp(s, `[시작 배치] ${side === 'axis' ? '추축' : '연합'} ${ids.length}기 → ${base}: ${names.join(', ')}`);
  if (!s.setupPhase && !setupPending(s).length) { notify(s, '시작 항공기 배치 완료', ['배치 대기 항공기를 모두 놓았습니다.']); maybeStartAirActivation(s); }
  return s;
}

/** 남은 배치 대기 항공기를 첫 번째 허용 기지(오프맵 우선)에 놓는다 */
export function autoAssignSetup(ctx: Ctx, prev: GameState, side?: 'allied' | 'axis'): GameState {
  let s = prev;
  // 묶음마다 허용 기지에 나눠 놓는다: 오프맵 기지(한도 없음)가 있으면 거기, 아니면 기지 순서대로 활성 한도(14.2a)까지 채우고,
  // 모두 차면 항공기가 가장 적은 기지로 (넘친 활성기는 assignSetupBase에서 비활성). 기록은 기지별 한 줄
  const byGroup = new Map<string, string[]>();
  for (const a of setupPending(prev)) {
    const g = prev.setupGroups?.[a.setup!];
    if (!g || (side && g.side !== side)) continue;
    (byGroup.get(a.setup!) ?? byGroup.set(a.setup!, []).get(a.setup!)!).push(a.id);
  }
  for (const [k, ids] of byGroup) {
    const g = prev.setupGroups![k]!;
    const bases = allowedBases(s, ctx, g);
    if (!bases.length) throw new RuleError(`'${g.label}': 놓을 수 있는 기지가 없음`);
    const off = bases.find((b) => b.startsWith('off:'));
    if (off) { s = assignSetupBase(ctx, s, ids, off); continue; }
    // 기지 순서대로 한도(4 + 레벨)까지 채운다 — 비활성기도 한 자리로 쳐서 한 기지에 몰리지 않게
    const count = new Map(bases.map((b) => [b, s.aircraft.filter((a) => !a.dead && a.base === b).length]));
    const plan = new Map<string, string[]>();
    for (const id of ids) {
      const pick = bases.find((b) => count.get(b)! < setupActiveLimit(s, b))
        ?? [...bases].sort((x, y) => count.get(x)! - count.get(y)!)[0]!;
      count.set(pick, count.get(pick)! + 1);
      (plan.get(pick) ?? plan.set(pick, []).get(pick)!).push(id);
    }
    for (const [b, list] of plan) s = assignSetupBase(ctx, s, list, b);
  }
  return s;
}

/** 시작 배치 때의 기지 활성 한도 (14.2a: 4 + 레벨, 공중 활주로 4 — 15.2D). 오프맵·항공모함은 한도 없음 */
function setupActiveLimit(s: GameState, base: string): number {
  if (base.startsWith('off:')) return Infinity;
  const ab = s.airbases.find((b) => b.hex === base);
  if (!ab) return Infinity;
  return ab.strip ? 4 : 4 + ab.level;
}

/** Sicily II 2.1b: '섬' 도착 유닛은 적 ZOC 밖의 사용 가능한 항구(1.2c)에 놓는다 */
export function islandArrivalPorts(s: GameState, ctx: Ctx, side: 'axis' | 'allied', zoc: Set<HexId>): HexId[] {
  const out: HexId[] = [];
  for (const [id, h] of ctx.map.hexes) {
    if (!h.features.port && !h.features.ports) continue;
    if (toe(ctx, id)) continue;
    if (ctx.rules.portUsable && !ctx.rules.portUsable(id, side)) continue;
    if (s.ports[id]?.owner !== side || zoc.has(id)) continue;
    out.push(id);
  }
  return out;
}

// ---------------- 시나리오 시작 굴림 (Sicily II 1.10a, 시나리오 4~6 특별 규칙) ----------------

const PORT_DAMAGE_ROLL = (r: number) => (r <= 2 ? 1 : r <= 4 ? 2 : 3); // 1.10a

/** 시작 굴림: 1.10a 항구 피해. 한 번만 */
export function scenarioStartRolls(s: GameState, ctx: Ctx): void {
  if (s.startRollsDone) return;
  s.startRollsDone = true;
  const sc = s.scenario;
  if (sc?.portDamage) {
    const lines: string[] = [];
    const steps: NoticeStep[] = [];
    for (const [id, h] of ctx.map.hexes) {
      const p = h.features.port ?? h.features.ports?.[0];
      if (!p?.damageTrack) continue;
      const r = d6(s.rng);
      let hits = PORT_DAMAGE_ROLL(r);
      const owner = s.ports[id]?.owner ?? null;
      let mod = '';
      if (sc.portDamage === 'byControl' && owner) { const d = owner === 'axis' ? 1 : -1; hits += d; mod = d > 0 ? ' +1 (추축 항구)' : ' −1 (연합 항구)'; }
      hits = Math.max(0, Math.min(4, hits));
      const ps = s.ports[id] ?? (s.ports[id] = { owner, hits: 0, usedT: 0 });
      ps.hits = hits;
      lines.push(`${p.name ?? id} (${id}): 굴림 ${r}${mod} → 피해 ${hits}`);
      const cap0 = p.damageTrack[0] ?? p.capacity, cap = p.damageTrack[hits] ?? '0';
      steps.push({ hex: id, place: `${p.name ?? id} 항구 (${id})`, dice: [r], mod: mod.trim() || undefined, result: `피해 ${hits}`, detail: `항구 용량 ${cap0} → ${cap}`, severity: Math.min(3, hits) });
    }
    for (const l of lines) logp(s, `항구 피해 (1.10a) ${l}`);
    notify(s, '시작 항구 피해 굴림 (1.10a)', ['주사위 1–2 = 1, 3–4 = 2, 5–6 = 3 피해' + (sc.portDamage === 'byControl' ? ' · 시나리오 4: 추축 항구 +1, 연합 항구 −1' : ''), ...lines], 'roll', steps);
  }
  maybeStartAirActivation(s);
}

const AIR_NAT = ['German', 'Italian'] as const;
const NAT_KO: Record<string, string> = { German: '독일', Italian: '이탈리아' };

function axisAir(s: GameState, nat: string): Aircraft[] {
  return s.aircraft.filter((a) => a.side === 'axis' && !a.dead && a.arrivesTurn === undefined && a.nationality === nat && !!a.base);
}

/** 시작 배치가 끝나면 활성 항공 유닛 수 굴림 (시나리오 4~6 특별 규칙) */
export function maybeStartAirActivation(s: GameState): void {
  if (!s.scenario?.axisAirActivation || s.airActivation || setupPending(s).length) return;
  if (s.setupPhase && s.setupPhase.idx < s.setupPhase.order.length) return; // 두 진영 배치가 끝난 뒤
  const rolls: Record<string, number> = {};
  const lines: string[] = [];
  const steps: NoticeStep[] = [];
  for (const n of AIR_NAT) {
    const r = d6(s.rng);
    rolls[n] = r;
    const avail = axisAir(s, n).length;
    lines.push(`${NAT_KO[n]}: 굴림 ${r} → ${Math.min(r, avail)}기 활성 (보유 ${avail}기)`);
    steps.push({ place: `${NAT_KO[n]} 항공 유닛 (보유 ${avail}기)`, dice: [r], result: `${Math.min(r, avail)}기 활성`, detail: `나머지 ${avail - Math.min(r, avail)}기 비활성`, severity: 0 });
  }
  for (const a of s.aircraft) if (a.side === 'axis' && !a.dead && a.arrivesTurn === undefined) a.active = false;
  s.airActivation = { rolls, done: false };
  for (const l of lines) logp(s, `활성 추축 항공 유닛 굴림: ${l}`);
  notify(s, '활성 추축 항공 유닛 굴림 (시나리오 특별 규칙)', [...lines, '나머지는 비활성. 활성으로 할 항공기를 지도에서 고른 뒤 왼쪽 "활성으로" 또는 "자동 선택" → "확정" (오프맵·시칠리아 어디든 플레이어 선택)'], 'roll', steps);
}

export function airActivationLeft(s: GameState): Record<string, { allowed: number; active: number }> {
  const out: Record<string, { allowed: number; active: number }> = {};
  for (const n of AIR_NAT) {
    const list = axisAir(s, n);
    out[n] = { allowed: Math.min(s.airActivation?.rolls[n] ?? 0, list.length), active: list.filter((a) => a.active).length };
  }
  return out;
}

export const natKo = (n: string) => NAT_KO[n] ?? n;

/** 고른 추축 항공기를 활성/비활성으로 (굴림 수까지) */
export function setStartActive(prev: GameState, ids: string[], active: boolean): GameState {
  const s = clone(prev);
  if (!s.airActivation || s.airActivation.done) throw new RuleError('활성 항공 유닛 선택 중이 아님');
  for (const id of ids) {
    const a = s.aircraft.find((x) => x.id === id);
    if (!a || a.side !== 'axis') throw new RuleError('추축 항공기만');
    a.active = active;
  }
  for (const [n, v] of Object.entries(airActivationLeft(s))) if (v.active > v.allowed) throw new RuleError(`${natKo(n)} 활성은 ${v.allowed}기까지 (굴림 ${s.airActivation.rolls[n]})`);
  return s;
}

/** 남은 활성 칸을 차례로 채운다 */
export function autoStartActive(prev: GameState): GameState {
  const s = clone(prev);
  const left = airActivationLeft(s);
  for (const n of AIR_NAT) {
    let need = left[n]!.allowed - left[n]!.active;
    for (const a of axisAir(s, n)) { if (need <= 0) break; if (!a.active) { a.active = true; need--; } }
  }
  return s;
}

export function confirmStartActive(prev: GameState): GameState {
  const s = clone(prev);
  if (!s.airActivation) throw new RuleError('확정할 것이 없음');
  const left = airActivationLeft(s);
  for (const [n, v] of Object.entries(left)) if (v.active < v.allowed) throw new RuleError(`${natKo(n)} 항공기를 ${v.allowed - v.active}기 더 활성으로 고르세요`);
  s.airActivation.done = true;
  s.setupPhase = undefined; // 게임 전 배치 끝
  const msg = Object.entries(left).map(([n, v]) => `${natKo(n)} ${v.active}기`).join(', ');
  logp(s, `활성 추축 항공 유닛 확정: ${msg}`);
  notify(s, '활성 항공 유닛 확정', [msg + ' 활성, 나머지 비활성. 이제 "다음 단계"로 진행할 수 있습니다.']);
  return s;
}
