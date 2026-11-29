// Sicily II 시나리오 5·6 도착표 7월 14일 턴 끝: 상륙정은 12포인트, DUKW는 4포인트까지 줄인다 (LST는 줄이지 않음).
// ⚠ 해석 (규칙서는 실린 짐을 말하지 않음):
//  - 줄일 것은 박스에 있는 빈 것부터, 실린 짐이 있는 것·바다 위의 것은 마지막에.
//  - 줄여서 용량을 넘거나 없어진 상륙정·DUKW의 짐은 잃지 않고 내린다: 박스·육지에 있으면 그 자리에,
//    바다 위에 있으면 Floating Forces 박스로 (지상 유닛·SP 모두). 짐이 실린 채 사라진 수송 유닛이 남지 않게.

import type { GameState } from '../../engine/game';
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

export function cutLandingCraft(s: GameState, maxLc = 12, maxDukw = 4): string[] {
  const out: string[] = [];
  const lc = s.ships.filter((x) => x.kind === 'landingCraft' && !/LST/.test(x.name) && !x.dead && !x.dukwUnitId && !x.portDeployed)
    .sort((a, b) => {
      const k = (x: Ship) => order(!!x.hex?.startsWith('box:'), !!(x.cargoUnits?.length || x.cargoTokens), !x.hex?.startsWith('box:'));
      return k(a) - k(b);
    });
  let lcPts = lc.reduce((a, x) => a + (x.capacity ?? 1), 0);
  for (const x of lc) {
    if (lcPts <= maxLc) break;
    const cut = Math.min(x.capacity ?? 1, lcPts - maxLc);
    x.capacity = (x.capacity ?? 1) - cut; lcPts -= cut;
    const where = x.hex?.startsWith('box:') ? x.hex : FF_BOX;
    fitLc(s, x, x.capacity, where);
    if (!x.capacity) { x.dead = true; x.hex = null; }
    out.push(`상륙정 ${cut}포인트 줄임`);
  }
  const seaOf = (u: Unit) => s.ships.find((x) => x.dukwUnitId === u.id && !x.dead);
  const dukw = s.units.filter((u) => /DUKW/.test(u.name) && !u.dead && (u.hex || seaOf(u)))
    .sort((a, b) => {
      const k = (u: Unit) => order(!!u.hex?.startsWith('box:'), loaded(s, u) || !!(seaOf(u)?.cargoTokens || seaOf(u)?.cargoUnits?.length), !!seaOf(u));
      return k(a) - k(b);
    });
  let dPts = dukw.reduce((a, u) => a + (u.points ?? 1), 0);
  for (const u of dukw) {
    if (dPts <= maxDukw) break;
    const cut = Math.min(u.points ?? 1, dPts - maxDukw);
    u.points = (u.points ?? 1) - cut; dPts -= cut;
    const sh = seaOf(u);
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
    out.push(`DUKW ${cut}포인트 줄임`);
  }
  return out;
}
