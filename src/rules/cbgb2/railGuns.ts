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
// 아직 안 넣은 것: 도라를 전투 모드로 되돌리는 조건(정리 페이즈에 자동으로 되돌리지 않는다 — 직접 뒤집을 것),
//   도라의 포격 제한·포격표 칸·진지 레벨 깎기 (1.12h 3·4).

import type { GameRules, GameState, TitleTodo } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { currentStep, phasingSide } from '../../engine/sequence';
import { railNetwork } from '../../engine/supply';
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

export const railGunsFeature: CbFeature = {
  name: '1.12g 열차포',
  onStepEnter(s) {
    // 정리 페이즈: 움직인 열차포를 포격력이 있는 면으로 되돌린다 (도라는 조건이 따로 있어 목록에 넣지 않는다)
    const ids = cbPeek(s)?.railGunsMoved;
    if (!ids?.length || currentStep(s.pos).id !== 'cleanup') return;
    const back = s.units.filter((u) => ids.includes(u.id) && !u.dead && u.orientation === 'move');
    for (const u of back) u.orientation = 'combat';
    cbMarkers(s).railGunsMoved = [];
    if (back.length) logp(s, `열차포 ${back.length}개를 포격 면으로 되돌림 (1.12g): ${back.map((u) => u.name).join(', ')}`);
  },
};
