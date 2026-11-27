// Case Blue + GBII 1.7 Ports — 항구가 보급원이 되는 조건. 순수 판정 (점유는 control.ts).
//   용량 1 SP 이상인 쓸 수 있는 항구는 그 항구를 가진 쪽의 보급원이다. 다만 바다마다 제한이 있다:
//   1) 지도 F의 흑해: 독일은 세바스토폴을 차지한 뒤에만. 소련은 늘.
//   2) 아조프해: 케르치 해협의 양쪽을 모두 가진 쪽만.
//   3) 지도 J의 흑해: 독일은 세바스토폴·노보로시스크·투압세를 모두 가진 뒤에만. 소련은 늘.
//   4) 카스피해: 소련만.
// 위 제한은 '보급원' 판정에 쓴다 (해상 수송 용량은 그대로).
// 해상 수송 경로 (seaRouteBlocked): 두 항구가 같은 바다여야 한다 — 흑해(지도 F·J)끼리, 카스피해끼리. 아조프해 항구를 드나드는
// 수송은 케르치 해협을 지나야 하므로 해협 양쪽을 가진 쪽만 (1.7 2를 수송에도 적용하는 가정).
// 케르치 해협의 통제 = 줄무늬 해협 헥스 여섯(places.ts KERCH_STRAIT_SIDES)을 모두 차지하거나 마지막으로 지나간 쪽 (1.7 2).
// 가정: 아무도 들어간 적 없는 해협 헥스는 소련 것으로 본다 (control.ts의 기본값) — 독일이 케르치를 가진 채 시작하는 판은 직접 확인.
// 해상 수송량은 바다마다 따로 센다 (표의 'Rail and Sea Caps'): 소련 흑해 4/2 SP·카스피해 3 SP, 독일 흑해 1 SP.
// 남쪽 끝 박스(3.3)는 흑해·카스피해에 3 SP 항구가 하나씩 — 박스를 드나드는 수송은 상대편 항구의 바다로 치고 그 항구 용량을 센다.
// 케르치 해협이 얼면 아조프해 항구는 쓸 수 없다 (1.7의 Important Note) — 보급원도, 해상 수송도.
// 가정: 해협은 큰 호수처럼 남부 날씨가 강한 결빙(Deep Freeze)일 때 언다 (1.1h '얼면 Frozen Lake처럼' — 어는 조건은 규칙에 따로 없음).

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { Side } from '../../engine/units';
import { cbDate } from './calendar';
import { holder } from './control';
import { cbPortAt, KERCH_STRAIT_SIDES, NOVOROSSIYSK, SEVASTOPOL, TUAPSE } from './places';
import { cbMarkers, cbPeek } from './state';
import { cbWeatherParse } from './weather';

/** 케르치 해협이 얼었는가 (가정: 남부 날씨가 강한 결빙일 때) */
export const kerchFrozen = (s: GameState): boolean => cbWeatherParse(s.weather)?.south === 5;
const FROZEN = '케르치 해협이 얼어 아조프해 항구는 쓸 수 없음 (1.7)';

export type SeaBody = 'black' | 'caspian';
const body = (sea: string): SeaBody => (sea === 'caspian' ? 'caspian' : 'black'); // 아조프해는 해협으로 흑해와 이어진다
const BODY_KO: Record<SeaBody, string> = { black: '흑해', caspian: '카스피해' };
/** 남쪽 끝 박스(3.3): 흑해와 카스피해에 각각 3 SP 항구가 있는 것으로 친다 */
export const SOUTH_BOX_ID = 'box:South Edge';
export const SOUTH_BOX_PORT_T = 12;

/** 이 경로가 지나는 바다 (박스는 양쪽 바다에 다 항구가 있으므로 상대편 항구의 바다). 모르면 null */
export function routeBody(from: string, to: string): SeaBody | null {
  const a = cbPortAt(from), b = cbPortAt(to);
  if (a && b) return body(a.sea) === body(b.sea) ? body(a.sea) : null;
  const p = a ?? b;
  return p && (from === SOUTH_BOX_ID || to === SOUTH_BOX_ID) ? body(p.sea) : null;
}

/** 바다별 해상 수송량 (SP, 표의 'Rail and Sea Caps'): 소련 흑해 4(1941)/2, 카스피해 3. 독일 흑해 1 — 세바스토폴을 가진 뒤에만 */
export function seaCapBy(s: GameState, side: Side, b: SeaBody, year: number): number {
  if (side === 'allied') return b === 'caspian' ? 3 : year <= 1941 ? 4 : 2;
  return b === 'black' && all(s, SEVASTOPOL, 'axis') ? 1 : 0;
}

const usedT = (s: GameState, key: string): number => { const u = cbPeek(s)?.sea; return u && u.turn === s.pos.turn ? u.used[key] ?? 0 : 0; };
/** 이번 턴에 이 진영이 이 바다에서 쓴 해상 수송량(T) */
export const seaUsedT = (s: GameState, side: Side, b: SeaBody): number => usedT(s, `${side}:${b}`);

/**
 * 해상 수송 경로를 막는 이유 (엔진의 seaRouteBlocked 훅). 표에 없는 항구가 끼면 간섭하지 않는다.
 * 바다가 같아야 하고, 그 바다의 수송량(흑해·카스피해를 따로 센다)과 남쪽 끝 박스의 그 바다 항구 용량(3 SP)을 넘지 못한다.
 */
export function seaRouteBlocked(s: GameState, side: Side, from: string, to: string, loadT = 0): string | null {
  const a = cbPortAt(from), b = cbPortAt(to);
  if (a && b && body(a.sea) !== body(b.sea)) return `${a.name}와 ${b.name}는 다른 바다 — 흑해·아조프해와 카스피해는 배로 이어져 있지 않음`;
  if ((a?.sea === 'azov' || b?.sea === 'azov') && kerchFrozen(s)) return FROZEN;
  if ((a?.sea === 'azov' || b?.sea === 'azov') && !all(s, KERCH_STRAIT_SIDES, side)) return '아조프해 항구를 드나드는 해상 수송은 케르치 해협의 양쪽을 모두 가진 쪽만 (1.7 2)';
  const rb = routeBody(from, to);
  if (!rb) return null;
  const d = cbDate(s.pos.turn);
  const capT = seaCapBy(s, side, rb, d?.[0] ?? 1942) * 4, left = capT - seaUsedT(s, side, rb);
  if (loadT > left) return `${BODY_KO[rb]} 해상 수송량 부족 — 남음 ${Math.max(0, left)}T / ${capT}T, 필요 ${loadT}T (흑해와 카스피해는 따로 셈)`;
  if (from === SOUTH_BOX_ID || to === SOUTH_BOX_ID) {
    const used = usedT(s, `box:${rb}`);
    // 19.0a처럼 큰 유닛 하나는 항구를 아직 안 썼으면 용량을 넘어도 된다
    if (used > 0 && used + loadT > SOUTH_BOX_PORT_T) return `남쪽 끝 박스의 ${BODY_KO[rb]} 항구 용량 부족 — 3 SP 가운데 ${used}T 씀, 필요 ${loadT}T (3.3)`;
  }
  return null;
}

/** 해상 수송 뒤: 바다별 수송량과 박스 항구 사용량을 적는다 (엔진의 afterSeaShip 훅) */
export function afterSeaShip(s: GameState, side: Side, from: string, to: string, loadT: number): void {
  const rb = routeBody(from, to);
  if (!rb) return;
  const cb = cbMarkers(s);
  if (cb.sea?.turn !== s.pos.turn) cb.sea = { turn: s.pos.turn, used: {} };
  const add = (k: string) => { cb.sea!.used[k] = (cb.sea!.used[k] ?? 0) + loadT; };
  add(`${side}:${rb}`);
  if (from === SOUTH_BOX_ID || to === SOUTH_BOX_ID) add(`box:${rb}`);
}

const all = (s: GameState, hexes: readonly HexId[], side: Side): boolean => hexes.every((h) => holder(s, h) === side);

/** 이 항구를 이 진영이 보급원으로 쓰지 못하는 이유 (쓸 수 있으면 null). 항구가 아닌 헥스는 null */
export function portSourceBlocked(s: GameState, hex: HexId, side: Side): string | null {
  const p = cbPortAt(hex);
  if (!p) return null;
  switch (p.sea) {
    case 'caspian': return side === 'allied' ? null : '카스피해 항구는 소련만 (1.7 4)';
    case 'blackF': return side === 'allied' || all(s, SEVASTOPOL, 'axis') ? null : '지도 F의 흑해 항구: 독일은 세바스토폴을 차지한 뒤에만 (1.7 1)';
    case 'blackJ': return side === 'allied' || (all(s, SEVASTOPOL, 'axis') && all(s, NOVOROSSIYSK, 'axis') && all(s, TUAPSE, 'axis')) ? null : '지도 J의 흑해 항구: 독일은 세바스토폴·노보로시스크·투압세를 모두 가진 뒤에만 (1.7 3)';
    case 'azov': return kerchFrozen(s) ? FROZEN : all(s, KERCH_STRAIT_SIDES, side) ? null : '아조프해 항구: 케르치 해협의 양쪽을 모두 가진 쪽만 (1.7 2)';
  }
}
