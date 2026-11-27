// Case Blue + GBII 2.6g RONA (GBII 지도만) — 브랸스크 지역의 러시아 의용 보안 대대 넷.
//   추축이 브랸스크를 차지한 다음 달부터, 달마다 첫 턴에 브랸스크에서 대대 하나씩 편성된다 — 넷이 모두 나올 때까지.
//   RONA 유닛에서 5헥스 안에는 파르티잔 공격을 할 수 없다 (이 부분은 partisans.ts가 유닛 이름으로 본다).
// 추축 증원 페이즈 시작에 자동으로 놓는다 (고를 것이 없는 규칙). 시나리오를 만들 때 카운터 넷을 본으로 상태에 넣어 둔다.
// 가정: 판이 시작할 때 이미 추축이 브랸스크를 갖고 있으면 그 전 달에 차지한 것으로 본다 (첫 '달의 첫 턴'부터 편성).
//   그 달의 첫 턴에 브랸스크를 추축이 갖고 있지 않으면 그 달에는 편성되지 않는다. 이미 지도에 나온 적 있는 대대는 다시 편성하지 않는다.
// 아직 안 넣은 것: 2.6h KG Scherer(보급선이 끊긴 도시·마을에만 놓고 움직이지 못함 — 지금은 도착표대로 보통 증원).

import type { GameState } from '../../engine/game';
import { logp } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { Side } from '../../engine/units';
import { cbOutsideArea } from './area';
import { cbDate, ym } from './calendar';
import { holder } from './control';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

export const BRYANSK: HexId = 'GB C28.32';
export const RONA_BNS = ['Ge I RONA Sec Bn', 'Ge II RONA Sec Bn', 'Ge III RONA Sec Bn', 'Ge IV RONA Sec Bn'];

/** 아직 편성되지 않은 RONA 대대 (지도에 나온 적 없는 것) */
export function ronaLeft(s: GameState): string[] {
  const r = cbPeek(s)?.rona;
  if (!r) return [];
  return RONA_BNS.filter((n) => r.tpl[n] && !r.formed.includes(n) && !s.units.some((u) => u.name === n && (u.dead || !!u.hex || u.arrivesTurn !== undefined)));
}

/** 추축 증원 페이즈 시작: 브랸스크를 차지한 다음 달부터 달의 첫 턴마다 하나씩 */
function form(s: GameState, side: Side): string[] {
  const r = cbPeek(s)?.rona, d = cbDate(s.pos.turn);
  if (side !== 'axis' || !r || !d || cbOutsideArea(BRYANSK, s)) return [];
  const cb = cbMarkers(s).rona!;
  const now = ym(d[0], d[1]);
  const held = holder(s, BRYANSK) === 'axis';
  if (held && cb.capturedYm === undefined) cb.capturedYm = s.pos.turn === (s.scenario?.startTurn ?? s.pos.turn) ? now - 1 : now;
  if (!held || d[2] !== 1 || cb.capturedYm === undefined || now <= cb.capturedYm || cb.lastYm === now) return [];
  const name = ronaLeft(s)[0];
  if (!name) return [];
  s.units.push({ ...structuredClone(cb.tpl[name]!), id: `rona-${s.nextId++}`, hex: BRYANSK, dead: false });
  cb.formed.push(name); cb.lastYm = now;
  const line = `2.6g RONA: ${name.replace(/^Ge /, '')}가 브랸스크(${BRYANSK})에서 편성됨 — 남은 ${ronaLeft(s).length}개. RONA 유닛에서 5헥스 안에는 파르티잔 공격 불가`;
  logp(s, line);
  return [line];
}

export const ronaFeature: CbFeature = { name: '2.6g RONA', beforeArrivals: form };
