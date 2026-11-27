// Case Blue + GBII 2.6h KG Scherer (GBII 지도만) — 1941년 11월에 편성된 보안 전투단.
//   도착표에서 쓸 수 있게 된 뒤(1941년 11월 1일), 소련이 보급선을 끊은 도시·마을 헥스 어디에든 만들 수 있다.
//   그 헥스의 방어를 굳히는 것이 전부 — 움직일 수 없고(카운터의 MA가 0) 재건할 수 없다.
// 전에는 도착표의 날에 보통 증원으로 들어왔다. 이제는 도착 때 따로 빼 두었다가 헥스 정보 칸의 버튼으로 놓는다.
// 가정: '소련이 보급선을 끊은 도시·마을'은 보급선이 끊긴 추축 전투 유닛이 있는 도시·마을 헥스로 본다.
//   놓는 때는 따로 정해져 있지 않아 어느 때든 (요새 선언처럼). 한 번 놓으면 끝 — 없어져도 다시 못 놓는다.

import type { GameState } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { inTraceSupply } from '../../engine/supply';
import type { Side, Unit } from '../../engine/units';
import { cbMarkers, cbPeek } from './state';
import type { CbCtx, CbFeature } from './feature';

export const SCHERER = 'Ge KG Scherer';
const settled = (map: MapData, hex: HexId): boolean => !!map.hex(hex)?.features.settlement;
/** 빼 둔 KG Scherer (아직 놓지 않았으면) */
export const schererWaiting = (s: GameState): Unit | undefined => { const id = cbPeek(s)?.scherer; return id ? s.units.find((u) => u.id === id && u.dead && !u.hex) : undefined; };
const cutOff = (s: GameState, ctx: CbCtx, hex: HexId): boolean =>
  s.units.some((u) => u.side === 'axis' && !u.dead && u.hex === hex && u.kind !== 'transport' && !ctx.rules.alwaysSupplied?.(s, ctx.map, u) && !inTraceSupply(s, ctx, u));

/** 지금 이 헥스에 KG Scherer를 못 놓는 이유 (null = 가능) */
export function schererProblem(s: GameState, ctx: CbCtx, hex: HexId): string | null {
  if (!schererWaiting(s)) return 'KG Scherer를 쓸 수 없음 (아직 도착하지 않았거나 이미 놓았음, 2.6h)';
  if (!settled(ctx.map, hex)) return '도시·마을 헥스에만 (2.6h)';
  if (s.units.some((u) => u.side === 'allied' && !u.dead && u.hex === hex)) return '소련 유닛이 있는 헥스';
  if (!cutOff(s, ctx, hex)) return '소련이 보급선을 끊은 곳에만 — 보급선이 끊긴 추축 유닛이 있는 도시·마을 (2.6h)';
  return null;
}

/** 증원 페이즈 시작: 도착한 KG Scherer를 보통 증원에서 빼 둔다 */
function hold(s: GameState, side: Side): string[] {
  if (side !== 'axis' || cbPeek(s)?.scherer) return [];
  const u = s.units.find((x) => x.name === SCHERER && x.arrivesTurn !== undefined && x.arrivesTurn <= s.pos.turn);
  if (!u) return [];
  u.arrivesTurn = undefined; u.dead = true; u.hex = null; u.noRebuild = true;
  cbMarkers(s).scherer = u.id;
  const line = '2.6h KG Scherer를 쓸 수 있음 — 보급선이 끊긴 추축 유닛이 있는 도시·마을 헥스의 정보 칸에서 놓는다 (움직일 수 없고 재건 불가)';
  logp(s, line);
  return [line];
}

export const schererFeature: CbFeature = {
  name: '2.6h KG Scherer',
  beforeArrivals: hold,
  hexActions(s, map, hex) {
    if (!schererWaiting(s) || !settled(map, hex) || !s.units.some((u) => u.side === 'axis' && !u.dead && u.hex === hex)) return [];
    return [{ id: 'scherer', label: 'KG Scherer 배치', title: '소련이 보급선을 끊은 이 도시·마을에 (10)-5-0 보안 전투단을 놓는다 — 움직일 수 없고 재건 불가, 한 번만 (2.6h)' }];
  },
  actions: {
    scherer(s, ctx, hex) {
      const bad = schererProblem(s, ctx, hex);
      if (bad) throw new RuleError(bad);
      const u = schererWaiting(s)!;
      u.dead = false; u.hex = hex; u.phaseStartHex = hex; u.noRebuild = true;
      logp(s, `추축: KG Scherer를 ${hex}에 배치 (2.6h) — 움직일 수 없고 재건 불가`);
    },
  },
};
