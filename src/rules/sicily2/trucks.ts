// Sicily II 1.6a 편제 트럭의 크기 (6T·4T·2T): 부대 통합(13.9 3)으로 죽은 편제 트럭을 되살릴 때는
// 그 용량 이상만큼의 트럭(정규·편제 어느 쪽이든)을 지도에서 없앤다 — 6T는 2포인트(8T)면 되고, 2T는 1포인트로도 된다.
// 엔진 훅으로 꽂힌다: hexActions(헥스 정보 칸 버튼), doHexAction('organicTruck:<죽은 트럭 id>').
// ⚠ 해석: 13.9처럼 자기 증원 페이즈에, 같은 헥스의 트럭으로, 되살린 트럭은 그 헥스에 놓임.
//   DUKW는 트럭으로 세지 않음. 없앤 트럭에 실렸던 보급은 되살린 트럭에 실을 수 있는 만큼 싣고 나머지는 그 헥스에 내림.

import { logp, RuleError, unitById, type GameRules, type GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { currentStep, phasingSide } from '../../engine/sequence';
import type { Unit } from '../../engine/units';

const T = (u: Unit): number => Math.round((u.points ?? 1) * 4);
const isTruck = (u: Unit): boolean => u.kind === 'transport' && !/DUKW/.test(u.name) && u.faces.move.mobility === 'truck' && u.faces.move.ma > 10;

function deadOrganics(s: GameState): Unit[] {
  const side = phasingSide(s.pos);
  return s.units.filter((u) => u.dead && u.side === side && u.organic && u.arrivesTurn === undefined && !u.noRebuild);
}

/** 이 헥스에서 target T 이상을 채우는 트럭 묶음 (정규 트럭은 1포인트씩, 편제 트럭은 통째로 — 작은 것부터). 모자라면 null */
function pickTrucks(s: GameState, hex: HexId, target: number): Array<{ u: Unit; pts: number }> | null {
  const side = phasingSide(s.pos);
  const here = s.units.filter((u) => !u.dead && u.side === side && u.hex === hex && isTruck(u));
  const out: Array<{ u: Unit; pts: number }> = [];
  let got = 0;
  for (const u of here.filter((x) => !x.organic)) {
    let take = 0;
    while (got < target && take < (u.points ?? 1)) { take += 1; got += 4; }
    if (take) out.push({ u, pts: take });
  }
  for (const u of here.filter((x) => x.organic).sort((a, b) => T(a) - T(b))) {
    if (got >= target) break;
    out.push({ u, pts: u.points ?? 1 }); got += T(u);
  }
  return got >= target ? out : null;
}

const inReinforcement = (s: GameState): boolean => currentStep(s.pos).id === 'reinforcement';

export const truckHexActions: NonNullable<GameRules['hexActions']> = (s, _map, hex) => {
  if (!inReinforcement(s) || s.setupPhase) return [];
  return deadOrganics(s).map((d) => {
    const pick = pickTrucks(s, hex, T(d));
    const used = pick ? pick.map((p) => (p.u.organic ? `${p.u.name}` : `${p.u.name} ${p.pts}포인트`)).join(', ') : '';
    return {
      id: `organicTruck:${d.id}`,
      label: `편제 트럭 되살리기: ${d.name} (${T(d)}T)`,
      title: `1.6a·13.9: 이 헥스의 트럭을 ${T(d)}T 이상 없애고 ${d.name}을 이 헥스에 놓음${used ? ` — 없앨 것: ${used}` : ''}`,
      disabled: pick ? undefined : `이 헥스의 아군 트럭이 ${T(d)}T에 못 미침 (1.6a)`,
    };
  }).filter((a) => !a.disabled || s.units.some((u) => !u.dead && u.hex === hex && u.side === phasingSide(s.pos) && isTruck(u)));
};

export function rebuildOrganicTruck(s: GameState, deadId: string, hex: HexId): void {
  if (!inReinforcement(s)) throw new RuleError('자기 증원 페이즈에만 (13.9)');
  const d = unitById(s, deadId);
  if (!deadOrganics(s).some((u) => u.id === d.id)) throw new RuleError(`${d.name}: 되살릴 수 있는 죽은 편제 트럭이 아님`);
  const pick = pickTrucks(s, hex, T(d));
  if (!pick) throw new RuleError(`${hex}: 아군 트럭이 ${T(d)}T에 못 미침 (1.6a)`);
  let room = T(d);
  const spill: number[] = [];
  for (const { u, pts } of pick) {
    const left = (u.points ?? 1) - pts;
    const cap = Math.max(0, Math.round(left * 4));
    for (const dump of s.dumps.filter((x) => x.onUnitId === u.id)) {
      // 남은 용량을 넘는 보급은 되살린 트럭으로, 그래도 넘치면 헥스에
      const keepT = left > 0 ? Math.min(dump.tokens, cap) : 0;
      const move = dump.tokens - keepT;
      if (!move) continue;
      dump.tokens = keepT;
      const toNew = Math.min(move, room);
      room -= toNew;
      if (toNew) s.dumps.push({ id: `D${s.nextId++}`, side: d.side, hex: null, tokens: toNew, onUnitId: d.id });
      if (move - toNew) spill.push(move - toNew);
    }
    s.dumps = s.dumps.filter((x) => x.tokens > 0);
    if (left > 0) u.points = left;
    else { u.dead = true; u.hex = null; u.stackId = undefined; }
  }
  const spilled = spill.reduce((a, b) => a + b, 0);
  if (spilled) s.dumps.push({ id: `D${s.nextId++}`, side: d.side, hex, tokens: spilled });
  d.dead = false; d.hex = hex; d.phaseStartHex = hex; d.stepsLost = 0; d.mode = null; d.orientation = 'move'; d.selfLost = undefined;
  logp(s, `편제 트럭 되살리기 (1.6a, 13.9): ${d.name} (${T(d)}T) ← ${pick.map((p) => (p.u.organic ? p.u.name : `${p.u.name} ${p.pts}포인트`)).join(', ')} 제거 @ ${hex}${spilled ? ` (실을 곳이 없는 보급 ${spilled}T는 헥스에)` : ''}`);
}

export const truckActions: Record<string, (s: GameState, id: string, hex: HexId) => void> = {
  organicTruck: (s, id, hex) => rebuildOrganicTruck(s, id, hex),
};
