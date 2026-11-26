// Case Blue + GBII: 규칙이 '가졌다(holds)'고 묻는 곳의 점유 추적. 바닥 모듈.
// 4.6: 한 헥스를 '가진' 쪽 = 지금 차지하고 있거나 마지막으로 차지한 쪽. 엔진은 헥스 주인을 기억하지 않으므로
// 이 타이틀 상태(s.cb.control)에 적어 둔다. 갱신은 턴 시작(날씨 단계)과 각 증원 페이즈에 — 그 사이에 지나가기만 한 헥스는 놓친다.

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { hexDistance } from '../../engine/hexgrid';
import type { Side } from '../../engine/units';
import { cbOutsideArea } from './area';
import { ASTRAKHAN, BASKUNCHAK, GB_VP_CITIES, KERCH_STRAIT_SIDES, KHARKOV, KONOTOP, KURSK, MOSCOW, NOVOROSSIYSK, TUAPSE, OIL_GROZNY, OIL_MAIKOP, ROSTOV, SEVASTOPOL, STALINGRAD } from './places';
import { cbMarkers, cbPeek, cbScenario } from './state';

/** 추적하는 헥스: GBII 승리 점수 도시(모스크바·스몰렌스크 포함)와 5.0 전략 승리 목표 */
const TRACKED: readonly HexId[] = [...new Set([...GB_VP_CITIES.flatMap((c) => c.hexes), ...KHARKOV, ...KONOTOP, ...KURSK, ...SEVASTOPOL, ...KERCH_STRAIT_SIDES, ...NOVOROSSIYSK, ...TUAPSE, ...ROSTOV, ...STALINGRAD, ...OIL_GROZNY, ...OIL_MAIKOP, ...ASTRAKHAN, BASKUNCHAK])];

/** 지금 그 헥스에 있는 쪽 (전투 유닛 기준). 없으면 null */
function occupier(s: GameState, hex: HexId): Side | null {
  for (const u of s.units) if (u.hex === hex && !u.dead && (u.kind === 'combat' || u.kind === 'artillery' || u.kind === 'hq')) return u.side;
  return null;
}

/**
 * 처음 주인: 아무도 없는 헥스는 가장 가까운 전투 유닛의 진영 (전선의 어느 쪽에 있는가). 시나리오 책에 처음 주인 표가 없어 쓰는 가정.
 * 모스크바는 늘 소련에서 시작
 */
function nearestSide(s: GameState, hex: HexId): Side {
  if (MOSCOW.includes(hex)) return 'allied';
  let best: Side = 'allied', bd = Infinity;
  for (const u of s.units) {
    if (!u.hex || u.dead || u.kind !== 'combat') continue;
    const d = hexDistance(u.hex, hex);
    if (d < bd) { bd = d; best = u.side; }
  }
  return best;
}

/** 점유 기록을 지금 지도에 맞춘다 (상태를 고친다). 첫 호출이 처음 주인을 정한다 */
export function updateControl(s: GameState): void {
  const cb = cbMarkers(s);
  const first = !cb.control;
  const c = (cb.control ??= {});
  // 시나리오 승리 조건이 '가졌는가'를 묻는 도시도 함께 추적
  const sc = cbScenario(s);
  for (const h of [...TRACKED, ...(sc?.hexVictory?.city.hexes ?? []), ...(sc?.cityVictory?.axisAll.flatMap((c) => c.hexes) ?? []), ...(sc?.areaVictory?.flatMap((a) => a.places.flatMap((c) => c.hexes)) ?? [])]) {
    if (cbOutsideArea(h, s)) continue;
    const o = occupier(s, h);
    if (o) c[h] = o;
    else if (first || !c[h]) c[h] = nearestSide(s, h);
  }
}

/** 그 헥스를 가진 쪽 (기록이 없으면 지금 있는 쪽, 그것도 없으면 소련) */
export const holder = (s: GameState, hex: HexId): Side => cbPeek(s)?.control?.[hex] ?? occupier(s, hex) ?? 'allied';

/** 모스크바가 이 판에 있는가 (지도 일부만 쓰는 시나리오) */
export const moscowInPlay = (s: GameState): boolean => !cbOutsideArea(MOSCOW[0]!, s);

/** 추축이 가진 모스크바 대도시 헥스 수 (0–7) */
export const moscowAxisHexes = (s: GameState): number => MOSCOW.filter((h) => holder(s, h) === 'axis').length;

/** 4.7: 독일이 모스크바의 절반 넘게(7개 가운데 4개) 가졌는가 — 효과는 헥스 주인이 바뀌는 대로 켜지고 꺼진다 */
export const moscowFallen = (s: GameState): boolean => moscowInPlay(s) && moscowAxisHexes(s) >= 4;

/** 4.7a: 반으로 (보통 반올림, 나머지는 잃음) */
export const halve = (n: number): number => Math.round(n / 2);

/** 4.6: 추축이 가진 승리 점수 도시 (도시의 모든 헥스를 가져야 한다) */
export function axisVpCities(s: GameState): Array<{ name: string; vp: number }> {
  return GB_VP_CITIES.filter((c) => c.hexes.every((h) => !cbOutsideArea(h, s) && holder(s, h) === 'axis')).map((c) => ({ name: c.name, vp: c.vp }));
}
