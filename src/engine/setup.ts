// 시나리오 시작 전 배치: 시나리오 배치표(예: Sicily II 규칙서 6.0)가 '어디든'으로 둔 항공기의 기지를 플레이어가 고른다.

import type { HexId } from './hexgrid';
import type { MapData } from './mapdata';
import { activeAirAt, activeAirLimit, logp, notify, RuleError, type GameRules, type GameState, type NoticeStep, type SetupGroup } from './game';
import { d6 } from './rng';
import type { Aircraft } from './units';

export type Ctx = { map: MapData; rules: GameRules };

const clone = <T>(x: T): T => structuredClone(x);

/** 이 배치 묶음이 갈 수 있는 기지: 'off:<이름>' 또는 지도 헥스 */
export function allowedBases(s: GameState, ctx: Ctx, g: SetupGroup): string[] {
  const off = (ctx.rules.offMapBases?.[g.side] ?? []).map((n) => `off:${n}`);
  const own = s.airbases.filter((b) => b.side === g.side).map((b) => b.hex);
  const title = ctx.rules.setupBases?.(s, ctx, g.where, own, off);
  if (title) return title;
  switch (g.where) {
    case 'offmap': return off;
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
  assignInto(s, ctx, ids, base);
  return s;
}

/** assignSetupBase의 본체 (복사 없이 s를 바꿈) — 자동 배치가 기지마다 큰 상태를 통째로 복사하지 않게 */
function assignInto(s: GameState, ctx: Ctx, ids: string[], base: string): void {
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
  // 14.2a·13.6a: 기지의 활성 한도를 넘게는 놓을 수 없음 (비활성은 몇 기든)
  const lim = activeAirLimit(s, base), act = activeAirAt(s, base);
  if (act > lim) throw new RuleError(`${base}: 활성 항공기 한도 ${lim}기(4 + 기지 레벨, 14.2a) — 활성 ${act}기가 됨. 다른 기지에 나눠 놓으세요`);
  // 기록은 한 번에 한 줄 (항공기마다 한 줄이면 기록이 수십 줄로 길어짐)
  const names = ids.map((id) => s.aircraft.find((x) => x.id === id)!.name);
  const side = s.aircraft.find((x) => x.id === ids[0])!.side;
  logp(s, `[시작 배치] ${side === 'axis' ? '추축' : '연합'} ${ids.length}기 → ${base}: ${names.join(', ')}`);
  if (!s.setupPhase && !setupPending(s).length) { notify(s, '시작 항공기 배치 완료', ['배치 대기 항공기를 모두 놓았습니다.']); maybeStartAirActivation(s); }
}

/** 남은 배치 대기 항공기를 첫 번째 허용 기지(오프맵 우선)에 놓는다 */
export function autoAssignSetup(ctx: Ctx, prev: GameState, side?: 'allied' | 'axis'): GameState {
  const s = clone(prev);
  // 묶음마다 허용 기지에 나눠 놓는다: 오프맵 기지(한도 없음)가 있으면 거기, 아니면 기지 순서대로 활성 한도(14.2a)까지 채우고,
  // 모두 차면 비활성기만 가장 덜 찬 기지로 (활성기는 놓을 곳이 없으면 오류). 기록은 기지별 한 줄
  const byGroup = new Map<string, string[]>();
  for (const a of setupPending(prev)) {
    const g = prev.setupGroups?.[a.setup!];
    if (!g || (side && g.side !== side)) continue;
    (byGroup.get(a.setup!) ?? byGroup.set(a.setup!, []).get(a.setup!)!).push(a.id);
  }
  // 갈 곳이 정해진 묶음(where가 'any'가 아닌 것)부터 — 아무 데나 가도 되는 묶음이 그 자리를 먼저 채우지 않게
  const order = [...byGroup].sort((a, b) => Number(prev.setupGroups![a[0]]!.where === 'any') - Number(prev.setupGroups![b[0]]!.where === 'any'));
  for (const [k, ids] of order) {
    const g = prev.setupGroups![k]!;
    const bases = allowedBases(s, ctx, g);
    if (!bases.length) throw new RuleError(`'${g.label}': 놓을 수 있는 기지가 없음`);
    const off = bases.find((b) => b.startsWith('off:'));
    // 타이틀이 '지도 위 기지 먼저'를 고르면(autoSetupMapFirst) 오프맵 기지는 지도 위 기지가 없거나 다 찼을 때만 쓴다
    const mapFirst = !!ctx.rules.autoSetupMapFirst;
    const onMap = mapFirst ? bases.filter((b) => !b.startsWith('off:')) : bases;
    if (off && (!mapFirst || !onMap.length)) { assignInto(s, ctx, ids, off); continue; }
    // 기지 순서대로 한도(4 + 레벨)까지 채운다 — 비활성기도 한 자리로 쳐서 한 기지에 몰리지 않게
    // 나중에 도착할 항공 증원(arrivesTurn)은 아직 지도에 없으니 자리를 차지하지 않는다 — 도착 기지만 고르게 나눠 정해 두고,
    // 한도는 도착할 때 본다 (13.6a, reinforce.ts)
    const here = (a: { dead?: boolean; base: string | null; arrivesTurn?: number }, b: string) => !a.dead && a.base === b && a.arrivesTurn === undefined;
    const count = new Map(onMap.map((b) => [b, s.aircraft.filter((a) => here(a, b)).length]));
    const later = new Map(onMap.map((b) => [b, 0]));
    const plan = new Map<string, string[]>();
    for (const id of ids) {
      const a = s.aircraft.find((x) => x.id === id)!;
      if (a.arrivesTurn !== undefined) {
        const b = [...onMap].sort((x, y) => later.get(x)! - later.get(y)!)[0]!;
        later.set(b, later.get(b)! + 1);
        (plan.get(b) ?? plan.set(b, []).get(b)!).push(id);
        continue;
      }
      const pick = onMap.find((b) => count.get(b)! < activeAirLimit(s, b))
        ?? (mapFirst && off ? off : undefined) // 지도 위 기지가 다 찼으면 오프맵 기지로 (한도 없음)
        ?? (a.active ? undefined : [...onMap].sort((x, y) => count.get(x)! - count.get(y)!)[0]);
      if (!pick) throw new RuleError(`'${g.label}': 활성 항공기를 더 놓을 기지가 없음 (기지마다 4 + 레벨, 14.2a)`);
      count.set(pick, (count.get(pick) ?? 0) + 1);
      (plan.get(pick) ?? plan.set(pick, []).get(pick)!).push(id);
    }
    for (const [b, list] of plan) assignInto(s, ctx, list, b);
  }
  return s;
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

/** 시작 활성 굴림 대상 국적 (화면이 묶음 순서로 씀) */
export const activationNations: readonly string[] = AIR_NAT;
/** 시작 활성을 정할 추축 항공기 (그 국적, 지금 기지에 있는 것) */
export function axisAir(s: GameState, nat: string): Aircraft[] {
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
    // 시작 활성 굴림은 시작 때 기지에 있는 기체만 — 아직 오지 않은 증원기는 도착할 때 활성 (axisAir와 같은 조건)
    if (a.dead || a.arrivesTurn !== undefined || !a.base) throw new RuleError(`${a.name}: 증원기·기지에 없는 항공기는 시작 활성 굴림 대상이 아님 (시나리오 특별 규칙)`);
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
