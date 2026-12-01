// Case Blue + GBII 1.12g Rail Artillery, 1.12h Dora (이동 부분).
//   열차포는 보통 포병처럼 쓰되:
//   1) 자기 이동 페이즈에만, 아군 철도 헥스를 따라 거리 제한 없이 움직인다. 철도 수송량을 쓰지 않는다.
//      움직이면 'RR' 면으로 뒤집고 (그 면으로는 포격 불가), 다음 정리 페이즈에 포격력이 있는 면으로 되돌린다.
//   2) 자기 헥스에 대한 전투로 후퇴해야 하면 파괴된다 — 카운터의 이동력이 양면 모두 0이라 엔진의 9.12b(움직일 수 없는 유닛은 후퇴 때 제거)로 이미 그렇게 된다.
//   1.12h 도라: 위 규칙을 쓰되 움직일 때 철도 수송량 1 RE를 쓴다. 전투 모드로 되돌리려면 조건이 따로 있다
//      (하차 가능 헥스 · 전투 모드 독일 RR 대대와 4턴 연속 같은 헥스 · 1 SP).
// 카운터의 이동력이 0이라 전에는 열차포를 전혀 옮길 수 없었다. 여기서는 할 일 패널의 버튼으로 옮긴다 (유닛 → 도착 헥스 고르기).
// 가정: '아군 철도 헥스'는 엔진의 철도망과 같다 — 지금 헥스에서 철도 헥스변으로 이어지고 적 전투 유닛·적 ZOC·적이 차지한 헥스를 지나지 않는 곳.
//   적 ZOC 안에 있는 열차포는 움직이지 못한다 (철도 수송 13.3e와 같게).
//   도라의 나머지 (1.12h 2–4)도 여기:
//   2) 전투 모드로는 할 일 칸의 버튼으로만 (엔진 훅 orientBlocked가 보통 뒤집기를 막는다) — 하차 가능 헥스 · 전투 모드 독일 RR 대대와 4턴 연속 같은 헥스 · 1 SP.
//   3) 전투 페이즈의 포격 단계에만 쏜다 (barrageBlocked). 4) 포격표 69-116 칸 고정·칸 이동 없음 (barrageColumn), 숫자 결과만큼 진지 레벨을 깎는다 (afterBarrage).
// 가정: '4턴 연속'은 함께 있기 시작한 턴에서 4턴이 지난 것 (턴 차 ≥ 4). 도라는 다른 포병과 한 포격에 섞지 못한다 (칸이 고정이라).
//   RR 대대 = 이름이 'RR Bn'으로 끝나는 독일 유닛. 1 SP는 도라의 헥스에서 끌어올 수 있는 보급에서.

import type { GameRules, GameState, TitleTodo } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { currentStep, phasingSide } from '../../engine/sequence';
import { lowerHedgehog } from '../../engine/logistics';
import { accessibleDumps, payTokens, railCargoNet, railNetwork, totalTokens } from '../../engine/supply';
import { onMap, type Side, type Unit } from '../../engine/units';
import { cbOutsideArea } from './area';
import { cbMarkers, cbPeek, cbRailBound } from './state';
import type { CbFeature } from './feature';

type Ctx = { map: MapData; rules: GameRules };
export const RAILGUN_CMD = 'cbRailGun';
export const isDora = (u: { name: string }): boolean => /\bDora\b/.test(u.name);

/** 지금 이 진영이 열차포를 움직일 수 있는 때인가 */
const inOwnMove = (s: GameState, side: Side): boolean => !s.over && !s.setupPhase && phasingSide(s.pos) === side && currentStep(s.pos).id === 'mv.move';

/** 아직 움직이지 않은 지도 위의 열차포 */
export const railGunsReady = (s: GameState, side: Side): Unit[] => s.units.filter((u) => u.side === side && !u.dead && onMap(u) && !u.moved && cbRailBound(u));

// 철도망 계산은 무겁다 — 같은 상태에서는 유닛마다 한 번만 (할 일 패널이 그릴 때마다 부른다)
const memo = new WeakMap<GameState, Map<string, HexId[]>>();
/** 이 열차포가 갈 수 있는 헥스 (1.12g 1) */
export function railGunTargets(s: GameState, ctx: Ctx, u: Unit): HexId[] {
  if (!u.hex || !cbRailBound(u)) return [];
  let m = memo.get(s);
  if (!m) memo.set(s, (m = new Map()));
  let out = m.get(u.id);
  if (!out) {
    out = [...railNetwork(s, ctx, u.side, [u.hex], false).reached].filter((h) => h !== u.hex && !cbOutsideArea(h, s));
    m.set(u.id, out);
  }
  return out;
}

/** 열차포를 철도로 옮긴다 (1.12g 1, 1.12h 1) */
export function railGunMove(s: GameState, ctx: Ctx, unitId: string, to: HexId): void {
  const u = s.units.find((x) => x.id === unitId);
  if (!u || !cbRailBound(u) || u.dead || !onMap(u)) throw new RuleError('지도 위의 열차포가 아님 (1.12g)');
  if (!inOwnMove(s, u.side)) throw new RuleError('열차포는 자기 이동 페이즈에만 움직인다 (1.12g)');
  if (u.moved) throw new RuleError(`${u.name}: 이번 페이즈에 이미 움직였음`);
  if (!railGunTargets(s, ctx, u).includes(to)) throw new RuleError(`${to}: 지금 헥스에서 아군 철도로 이어지지 않음 (1.12g — 적 유닛·적 ZOC·적이 차지한 헥스는 지나지 못함)`);
  let capNote = '철도 수송량 쓰지 않음';
  if (isDora(u)) {
    const left = ctx.rules.railCap(s, u.side) - s.railCapUsed[u.side];
    if (left < 1 - 1e-9) throw new RuleError(`도라는 움직일 때 철도 수송량 1 RE를 쓴다 — 남은 수송량 ${left} (1.12h)`);
    s.railCapUsed[u.side] += 1;
    capNote = '철도 수송량 1 RE 사용 (1.12h)';
  }
  const from = u.hex!;
  u.hex = to;
  u.moved = true;
  u.orientation = 'move'; // RR 면 — 포격 불가
  const cb = cbMarkers(s);
  if (!isDora(u)) (cb.railGunsMoved ??= []).push(u.id);
  logp(s, `열차포 이동: ${u.name} ${from} → ${to} (1.12g — ${capNote}). RR 면으로 뒤집음 — ${isDora(u) ? '전투 모드로 되돌리려면 1.12h의 조건을 채워야 함' : '다음 정리 페이즈에 되돌림'}`);
}

/** 할 일 패널: 자기 이동 페이즈에 움직일 수 있는 열차포마다 버튼 (도착 헥스는 지도에서 고른다) */
export function railGunTodo(s: GameState, ctx: Ctx): TitleTodo[] {
  const side = phasingSide(s.pos);
  if (!side || !inOwnMove(s, side)) return [];
  const guns = railGunsReady(s, side).filter((u) => railGunTargets(s, ctx, u).length);
  if (!guns.length) return [];
  const buttons = guns.map((u) => ({
    label: `${u.name} (${u.hex}) 철도 이동`,
    title: isDora(u) ? '아군 철도 헥스를 따라 거리 제한 없이. 철도 수송량 1 RE 사용 (1.12h)' : '아군 철도 헥스를 따라 거리 제한 없이. 철도 수송량을 쓰지 않는다',
    cmd: RAILGUN_CMD,
    args: [u.id, { pick: 'hex' as const, title: `${u.name}: 도착할 철도 헥스 고르기`, hexes: railGunTargets(s, ctx, u), empty: '아군 철도로 이어진 헥스가 없음' }],
    hexes: [u.hex!],
  }));
  return [{
    side,
    text: `열차포 ${guns.length}개를 철도로 옮길 수 있음 (1.12g) — 옮기지 않아도 됨`,
    note: '열차포는 자기 이동 페이즈에만, 아군 철도 헥스를 따라 움직인다. 움직이면 RR 면이 되어 이번 턴에는 포격할 수 없고, 다음 정리 페이즈에 되돌아온다.',
    buttons: [],
    more: { label: '열차포 이동', buttons },
  }];
}

// ---------------- 1.12h 도라 ----------------

export const DORA_CMD = 'cbDoraDeploy';
export const DORA_TURNS = 4;
const DORA_COL = 69; // 포격표 69-116 칸
const isRrBn = (u: Unit): boolean => u.side === 'axis' && /^Ge .* RR Bn$/.test(u.name);
const doraOf = (s: GameState): Unit | undefined => s.units.find((u) => isDora(u) && !u.dead && onMap(u));

/** 4) 포격표 칸 고정 (엔진 훅 barrageColumn) */
export const doraColumn: NonNullable<GameRules['barrageColumn']> = (_s, m) =>
  m.firers.length === 1 && isDora(m.firers[0]!) && m.firers[0]!.orientation === 'combat' ? { strength: DORA_COL, noShifts: true, why: '도라: 69-116 칸 고정, 칸 이동 없음 (1.12h)' } : null;

/** 3) 도라의 포격을 막는 이유 (엔진 훅 barrageBlocked에 더한다) */
export function doraBarrageBlocked(s: GameState, m: { firers: Unit[] }): string | null {
  const d = m.firers.find(isDora);
  if (!d) return null;
  if (m.firers.length > 1) return '도라는 다른 포병과 한 포격에 합치지 못함 — 혼자 쏜다 (1.12h: 69-116 칸 고정)';
  if (d.orientation !== 'combat') return '도라는 전투 모드일 때만 쏜다 (1.12h) — RR 면으로는 포격 불가';
  if (currentStep(s.pos).id !== 'cb.barrage') return '도라는 전투 페이즈에만 쏜다 — 반응·돌파 페이즈 불가 (1.12h)';
  return null;
}

/** 4) 숫자 결과만큼 목표 헥스의 진지 레벨을 깎는다 (엔진 훅 afterBarrage) */
export const doraAfterBarrage: NonNullable<GameRules['afterBarrage']> = (s, ctx, m) => {
  if (!m.firers.some(isDora) || m.steps < 1) return;
  const n = lowerHedgehog(s, ctx, m.hex, m.steps);
  return n > 0 ? [`도라: ${m.hex}의 진지 레벨 ${n} 깎음 (1.12h)`] : undefined;
};

/** 2) 보통 뒤집기로는 전투 모드가 못 된다 (엔진 훅 orientBlocked) */
export const doraOrientBlocked: NonNullable<GameRules['orientBlocked']> = (_s, u, to) =>
  isDora(u) && to === 'combat' ? "도라는 할 일 칸의 '도라 전투 모드로' 버튼으로만 전투 모드가 됨 (1.12h — 하차 가능 헥스, RR 대대와 4턴, 1 SP)" : null;

const cargoMemo = new WeakMap<GameState, Set<HexId>>();
const detrainable = (s: GameState, ctx: Ctx): Set<HexId> => {
  let d = cargoMemo.get(s);
  if (!d) cargoMemo.set(s, (d = railCargoNet(s, ctx, 'axis').detrainable));
  return d;
};

/** 도라를 지금 전투 모드로 못 바꾸는 이유 (null = 가능) */
export function doraProblem(s: GameState, ctx: Ctx): string | null {
  const d = doraOf(s);
  if (!d) return '지도 위에 도라가 없음';
  if (d.orientation === 'combat') return '도라는 이미 전투 모드';
  if (!inOwnMove(s, 'axis')) return '추축 이동 페이즈에만';
  if (d.moved) return '이번 페이즈에 움직인 도라는 전투 모드로 못 바꿈';
  if (!detrainable(s, ctx).has(d.hex!)) return '하차 가능 헥스가 아님 (보급원까지 철도로 이어져야 함)';
  const t = cbPeek(s)?.dora;
  const turns = t && t.hex === d.hex ? s.pos.turn - t.since : 0;
  if (!t || t.hex !== d.hex) return '전투 모드 독일 RR 대대가 같은 헥스에 없음';
  if (turns < DORA_TURNS) return `RR 대대와 함께 있은 지 ${turns}턴 — ${DORA_TURNS}턴 연속이어야 함`;
  if (totalTokens(accessibleDumps(s, ctx, 'axis', d.hex!, d)) < 4) return '쓸 수 있는 보급이 1 SP에 못 미침';
  return null;
}

/** 도라를 전투 모드로 (1 SP 지불) */
export function doraDeploy(s: GameState, ctx: Ctx): void {
  const why = doraProblem(s, ctx);
  if (why) throw new RuleError(`도라: ${why} (1.12h)`);
  const d = doraOf(s)!;
  if (!payTokens(accessibleDumps(s, ctx, 'axis', d.hex!, d), 4)) throw new RuleError('도라: 보급 1 SP를 낼 수 없음 (1.12h)');
  d.orientation = 'combat';
  logp(s, `도라를 전투 모드로 (${d.hex}) — 1 SP 지불 (1.12h). 전투 페이즈에 69-116 칸으로 포격`);
}

/** 할 일 칸: 추축 이동 페이즈에 RR 면의 도라가 지도에 있으면 조건과 버튼 */
export function doraTodo(s: GameState, ctx: Ctx): TitleTodo[] {
  const d = doraOf(s);
  if (!d || d.orientation === 'combat' || !inOwnMove(s, 'axis')) return [];
  const why = doraProblem(s, ctx);
  return [{
    side: 'axis',
    text: why ? `도라(${d.hex})는 아직 전투 모드로 못 바꿈 — ${why} (1.12h)` : `도라(${d.hex})를 전투 모드로 바꿀 수 있음 — 1 SP (1.12h)`,
    note: '도라가 전투 모드가 되려면: 하차 가능 헥스에 있고, 전투 모드 독일 RR 대대와 그 헥스에 4턴 연속 쌓여 있었고, 1 SP를 낸다. 전투 모드의 도라는 전투 페이즈에만 포격표 69-116 칸으로 쏘고, 숫자 결과만큼 목표의 진지 레벨을 깎는다.',
    buttons: why ? [] : [{ label: '도라 전투 모드로 (1 SP)', cmd: DORA_CMD, args: [], hexes: [d.hex!] }],
  }];
}

export const railGunsFeature: CbFeature = {
  name: '1.12g 열차포',
  onStepEnter(s) {
    // 1.12h 2: 도라가 전투 모드 독일 RR 대대와 같은 헥스에 있기 시작한 턴을 적어 둔다 (헥스가 바뀌거나 대대가 없으면 처음부터)
    const d = doraOf(s);
    if (d || cbPeek(s)?.dora) {
      const ok = !!d && s.units.some((x) => x.hex === d.hex && !x.dead && isRrBn(x) && x.orientation === 'combat');
      const cur = cbPeek(s)?.dora;
      if (!ok) { if (cur) cbMarkers(s).dora = undefined; }
      else if (!cur || cur.hex !== d!.hex) cbMarkers(s).dora = { hex: d!.hex!, since: s.pos.turn };
    }
    // 정리 페이즈: 움직인 열차포를 포격력이 있는 면으로 되돌린다 (도라는 조건이 따로 있어 목록에 넣지 않는다)
    const ids = cbPeek(s)?.railGunsMoved;
    if (!ids?.length || currentStep(s.pos).id !== 'cleanup') return;
    const back = s.units.filter((u) => ids.includes(u.id) && !u.dead && u.orientation === 'move');
    for (const u of back) u.orientation = 'combat';
    cbMarkers(s).railGunsMoved = [];
    if (back.length) logp(s, `열차포 ${back.length}개를 포격 면으로 되돌림 (1.12g): ${back.map((u) => u.name).join(', ')}`);
  },
};
