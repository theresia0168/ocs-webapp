// Case Blue + GBII 3.4f Airdrop Restrictions. 순수 판정.
//   소련의 공수 강하는 가장 가까운 '보급 중인 소련 HQ'에서 10헥스 안에만 계획할 수 있다 —
//   계획할 때와 실제로 강하하는 턴에 모두 확인한다. 독일 공수에는 영향 없음.

import type { GameRules, GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { hexDistance } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { inTraceSupply, supplyCoverage } from '../../engine/supply';
import type { Side } from '../../engine/units';

export const SOVIET_DROP_RANGE = 10;

/** 이 헥스로 공수 강하를 계획·실행할 수 없는 이유 (없으면 null) */
export function sovietDropBlocked(s: GameState, ctx: { map: MapData; rules: GameRules }, side: Side, hex: HexId): string | null {
  if (side !== 'allied') return null;
  const near = s.units.filter((u) => u.side === 'allied' && u.kind === 'hq' && !u.dead && !!u.hex && !u.hex.startsWith('box:') && hexDistance(u.hex, hex) <= SOVIET_DROP_RANGE);
  if (!near.length) return `소련 공수 강하는 보급 중인 소련 HQ에서 ${SOVIET_DROP_RANGE}헥스 안에만 — 그 안에 소련 HQ가 없음 (3.4f)`;
  const cov = supplyCoverage(s, ctx, 'allied');
  return near.some((u) => inTraceSupply(s, ctx, u, cov)) ? null : `소련 공수 강하는 보급 중인 소련 HQ에서 ${SOVIET_DROP_RANGE}헥스 안에만 — 그 안의 HQ(${near.map((u) => u.name).join(', ')})는 보급선이 없음 (3.4f)`;
}
