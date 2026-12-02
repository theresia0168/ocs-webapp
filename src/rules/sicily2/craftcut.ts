// Sicily II 시나리오 5·6 도착표 7월 14일 턴 끝: 상륙정은 12포인트, DUKW는 4포인트까지 줄인다 (LST는 줄이지 않음).
// 어느 것을 줄일지는 연합이 고른다 (사용자 판정 2026-12-02 — 자기 수송 자산). 자동(cutLandingCraft)은 기보·자동 진행용.
// ⚠ 해석 (규칙서는 실린 짐을 말하지 않음):
//  - 자동으로 줄일 때는 박스에 있는 빈 것부터, 실린 짐이 있는 것·바다 위의 것은 마지막에.
//  - 줄여서 용량을 넘거나 없어진 상륙정·DUKW의 짐은 잃지 않고 내린다: 박스·육지에 있으면 그 자리에,
//    바다 위에 있으면 Floating Forces 박스로 (지상 유닛·SP 모두). 짐이 실린 채 사라진 수송 유닛이 남지 않게.

import { logp, notify, RuleError, type GameState, type TitleTodo } from '../../engine/game';
import { sicily, sicilyPeek } from './state';
import { transportEquivalent, type Ship, type Unit } from '../../engine/units';
import { FF_BOX } from './landing';

type OnShip = Unit & { onShip?: string };

function dropTokens(s: GameState, side: Unit['side'], hex: string | null, t: number): void {
  if (t <= 0) return;
  s.dumps.push({ id: `D${s.nextId++}`, side, hex: hex ?? FF_BOX, tokens: t });
}

/** 상륙정 짐을 용량 cap(포인트)에 맞춤: 넘치는 SP부터, 그다음 유닛을 내림 (cap 0이면 모두) */
function fitLc(s: GameState, lc: Ship, cap: number, where: string): void {
  const te = (id: string) => { const u = s.units.find((x) => x.id === id); return u ? transportEquivalent(u) : 0; };
  let used = (lc.cargoUnits ?? []).reduce((a, id) => a + te(id), 0) + (lc.cargoTokens ?? 0) / 4;
  if (used <= cap + 1e-9) return;
  const tok = lc.cargoTokens ?? 0;
  const dropT = Math.min(tok, Math.ceil((used - cap) * 4 - 1e-9));
  if (dropT) { lc.cargoTokens = tok - dropT; used -= dropT / 4; dropTokens(s, lc.side, where, dropT); }
  while (used > cap + 1e-9 && lc.cargoUnits?.length) {
    const id = lc.cargoUnits.pop()!;
    const u = s.units.find((x) => x.id === id) as OnShip | undefined;
    if (u) { u.onShip = undefined; u.hex = where; u.phaseStartHex = where; used -= te(id); }
  }
}

const loaded = (s: GameState, u: Unit) => s.dumps.some((d) => d.onUnitId === u.id && d.tokens > 0);
const order = (inBox: boolean, full: boolean, atSea: boolean) => (atSea ? 3 : 0) + (full ? 2 : 0) + (inBox ? 0 : 1);

const lcPool = (s: GameState) => s.ships.filter((x) => x.kind === 'landingCraft' && !/LST/.test(x.name) && !x.dead && !x.dukwUnitId && !x.portDeployed);
const seaOf = (s: GameState, u: Unit) => s.ships.find((x) => x.dukwUnitId === u.id && !x.dead);
const dukwPool = (s: GameState) => s.units.filter((u) => /DUKW/.test(u.name) && !u.dead && (u.hex || seaOf(s, u)));

/** 줄여야 할 포인트 (상륙정 maxLc, DUKW maxDukw 초과분) */
export function craftExcess(s: GameState, maxLc = 12, maxDukw = 4): { lc: number; dukw: number } {
  const lc = lcPool(s).reduce((a, x) => a + (x.capacity ?? 1), 0);
  const d = dukwPool(s).reduce((a, u) => a + (u.points ?? 1), 0);
  return { lc: Math.max(0, lc - maxLc), dukw: Math.max(0, d - maxDukw) };
}

/** 줄일 수 있는 것: 상륙정(함선 id)·DUKW(유닛 id), 지금 포인트와 자리 */
export function craftCutChoices(s: GameState): Array<{ id: string; kind: 'lc' | 'dukw'; name: string; points: number; where: string; cargo: boolean }> {
  return [
    ...lcPool(s).map((x) => ({ id: x.id, kind: 'lc' as const, name: x.name, points: x.capacity ?? 1, where: x.hex ?? '', cargo: !!(x.cargoUnits?.length || x.cargoTokens) })),
    ...dukwPool(s).map((u) => ({ id: u.id, kind: 'dukw' as const, name: u.name, points: u.points ?? 1, where: u.hex ?? seaOf(s, u)?.hex ?? '', cargo: loaded(s, u) || !!(seaOf(s, u)?.cargoTokens || seaOf(s, u)?.cargoUnits?.length) })),
  ];
}

/** 상륙정(함선 id) 하나를 cut포인트 줄임. 넘치는 짐은 내림 */
function cutLc(s: GameState, x: Ship, cut: number): string {
  x.capacity = (x.capacity ?? 1) - cut;
  const where = x.hex?.startsWith('box:') ? x.hex : FF_BOX;
  fitLc(s, x, x.capacity, where);
  if (!x.capacity) { x.dead = true; x.hex = null; }
  return `상륙정 ${x.name} ${cut}포인트 줄임${x.capacity ? ` → ${x.capacity}포인트` : ' — 없어짐'}`;
}

/** DUKW(유닛) 하나를 cut포인트 줄임. 넘치는 보급은 그 자리에 내림 */
function cutDukw(s: GameState, u: Unit, cut: number): string {
  u.points = (u.points ?? 1) - cut;
  const sh = seaOf(s, u);
  if (sh) {
    sh.capacity = u.points;
    fitLc(s, sh, u.points, FF_BOX);
    if (!u.points) { sh.dead = true; sh.hex = null; }
  } else {
    // 수송 포인트 1 = 4T. 넘치는 보급은 DUKW가 있던 자리(육지·박스)에 내림
    let room = u.points * 4;
    for (const d of s.dumps.filter((x) => x.onUnitId === u.id)) {
      const keep = Math.min(d.tokens, room); room -= keep;
      dropTokens(s, u.side, u.hex, d.tokens - keep); d.tokens = keep;
    }
    s.dumps = s.dumps.filter((d) => !(d.onUnitId === u.id && d.tokens <= 0));
  }
  if (!u.points) { u.dead = true; u.hex = null; u.noRebuild = true; (u as OnShip).onShip = undefined; }
  return `DUKW ${u.name} ${cut}포인트 줄임${u.points ? ` → ${u.points}포인트` : ' — 없어짐'}`;
}

/** 연합이 고른 하나를 줄임 (7월 14일 도착표). 줄여야 할 만큼만 — 초과분이 없는 종류는 줄일 수 없음 */
export function cutCraftChosen(s: GameState, id: string, points: number, maxLc = 12, maxDukw = 4): string {
  const ex = craftExcess(s, maxLc, maxDukw);
  const pts = Math.floor(points);
  if (!(pts >= 1)) throw new RuleError('줄일 포인트는 1 이상');
  const lc = lcPool(s).find((x) => x.id === id);
  if (lc) {
    if (pts > (lc.capacity ?? 1)) throw new RuleError(`${lc.name}은 ${lc.capacity ?? 1}포인트뿐`);
    if (pts > ex.lc) throw new RuleError(`상륙정은 ${ex.lc}포인트만 더 줄이면 됨 (${maxLc}포인트까지)`);
    return cutLc(s, lc, pts);
  }
  const u = dukwPool(s).find((x) => x.id === id);
  if (u) {
    if (pts > (u.points ?? 1)) throw new RuleError(`${u.name}은 ${u.points ?? 1}포인트뿐`);
    if (pts > ex.dukw) throw new RuleError(`DUKW는 ${ex.dukw}포인트만 더 줄이면 됨 (${maxDukw}포인트까지)`);
    return cutDukw(s, u, pts);
  }
  throw new RuleError('줄일 수 있는 상륙정·DUKW가 아님 (LST·항구로 쓰는 것은 제외)');
}

/** 자동으로 줄임: 박스의 빈 것부터, 짐이 실린 것·바다 위의 것은 마지막에 */
export function cutLandingCraft(s: GameState, maxLc = 12, maxDukw = 4): string[] {
  const out: string[] = [];
  const lc = lcPool(s).sort((a, b) => {
    const k = (x: Ship) => order(!!x.hex?.startsWith('box:'), !!(x.cargoUnits?.length || x.cargoTokens), !x.hex?.startsWith('box:'));
    return k(a) - k(b);
  });
  let lcPts = lc.reduce((a, x) => a + (x.capacity ?? 1), 0);
  for (const x of lc) {
    if (lcPts <= maxLc) break;
    const cut = Math.min(x.capacity ?? 1, lcPts - maxLc);
    lcPts -= cut;
    out.push(cutLc(s, x, cut));
  }
  const dukw = dukwPool(s).sort((a, b) => {
    const k = (u: Unit) => order(!!u.hex?.startsWith('box:'), loaded(s, u) || !!(seaOf(s, u)?.cargoTokens || seaOf(s, u)?.cargoUnits?.length), !!seaOf(s, u));
    return k(a) - k(b);
  });
  let dPts = dukw.reduce((a, u) => a + (u.points ?? 1), 0);
  for (const u of dukw) {
    if (dPts <= maxDukw) break;
    const cut = Math.min(u.points ?? 1, dPts - maxDukw);
    dPts -= cut;
    out.push(cutDukw(s, u, cut));
  }
  return out;
}

/** 7월 14일 턴 끝: 줄일 것이 있으면 연합 결정 대기 (s.titleWait) */
export function startCraftCut(s: GameState): string[] {
  const ex = craftExcess(s);
  if (!ex.lc && !ex.dukw) return [];
  sicily(s).craftCut = true;
  s.titleWait = { side: 'allied', text: craftWaitText(s) };
  return [`연합이 줄일 상륙정·DUKW를 고름 — ${[ex.lc ? `상륙정 ${ex.lc}포인트` : '', ex.dukw ? `DUKW ${ex.dukw}포인트` : ''].filter(Boolean).join(', ')} (12·4포인트까지)`];
}

function craftWaitText(s: GameState): string {
  const ex = craftExcess(s);
  return `연합 결정: 7월 14일 도착표 — 줄일 상륙정·DUKW를 고르세요 (남은 것: ${[ex.lc ? `상륙정 ${ex.lc}포인트` : '', ex.dukw ? `DUKW ${ex.dukw}포인트` : ''].filter(Boolean).join(', ')})`;
}

/** 결정 명령: craftCut [id, 포인트] 또는 ['auto'] (박스의 빈 것부터 자동) */
export function craftCutCommand(s: GameState, args: unknown[]): void {
  if (!sicilyPeek(s).craftCut) throw new RuleError('지금은 상륙정·DUKW를 줄이는 때가 아님 (7월 14일 턴 끝 도착표)');
  const lines = args[0] === 'auto' ? cutLandingCraft(s) : [cutCraftChosen(s, String(args[0]), Number(args[1] ?? 1))];
  for (const l of lines) logp(s, `7월 14일 도착표: ${l}`);
  const ex = craftExcess(s);
  if (ex.lc || ex.dukw) { s.titleWait = { side: 'allied', text: craftWaitText(s) }; return; }
  sicily(s).craftCut = undefined;
  s.titleWait = null;
  notify(s, '7월 14일 — 상륙정·DUKW 줄이기 끝', ['상륙정 12포인트, DUKW 4포인트 이하가 됐습니다 (LST는 그대로).']);
}

/** 할 일 칸: 줄일 것마다 '1포인트 줄이기' 버튼 */
export function craftCutTodos(s: GameState): TitleTodo[] {
  if (!sicilyPeek(s).craftCut || !s.titleWait) return [];
  const ex = craftExcess(s);
  const at = (w: string) => (w.startsWith('box:') ? w.slice(4) : w || '?');
  return [{
    side: 'allied',
    text: `▶ ${craftWaitText(s)}`,
    note: '실린 짐은 잃지 않고 그 자리(바다 위면 Floating Forces 박스)에 내립니다. LST는 줄이지 않습니다',
    buttons: [
      ...craftCutChoices(s).filter((c) => (c.kind === 'lc' ? ex.lc : ex.dukw) > 0).map((c) => ({
        label: `${c.name} @${at(c.where)} (${c.points}포인트${c.cargo ? ', 짐 있음' : ''}) −1`, cmd: 'craftCut', args: [c.id, 1],
        ...(c.where && !c.where.startsWith('box:') ? { hexes: [c.where] } : {}),
      })),
      { label: '자동 (박스의 빈 것부터)', cmd: 'craftCut', args: ['auto'] },
    ],
  }];
}
