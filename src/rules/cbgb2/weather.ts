// Case Blue + GBII 1.3 날씨표 (VASSAL 모듈 CB Weather Table.jpg)와 날씨의 지형 효과.

import type { GameState } from '../../engine/game';
import type { MapData, Mobility, MoveEntry } from '../../engine/mapdata';
import type { Side } from '../../engine/units';
import { d6 } from '../../engine/rng';
import { cbDate } from './calendar';

/** 지면 상태. 북부(GBII·EatG 지도) 기준 — 남부(Case Blue 지도)는 같은 주사위로 한 단계 가벼운 칸 */
export const CB_GROUND = ['Dry', 'Lt Mud', 'Mud', 'Lt Freeze', 'Mod Freeze', 'Deep Freeze'] as const;
const GROUND_KO = ['건조', '약한 진창', '진창', '약한 결빙', '보통 결빙', '강한 결빙'];
/** 남부 지면 상태: 북부 칸 → 남부 칸 (표 머리줄: Dry/Dry, Lt Mud/Dry, Mud/Lt Mud, Lt Frze/Lt Mud, Mod Frze/Lt Frze, Dp Frze/Mod Frze) */
const SOUTH_OF = [0, 0, 1, 1, 3, 4];
/** [월, 시작 일, 끝 일, 주사위 1–6의 북부 지면 상태, 제한 비행이 되는 비행 주사위 최댓값] */
const WEATHER_ROWS: Array<[number, number, number, number[], number]> = [
  [1, 1, 8, [5, 5, 5, 5, 5, 5], 3], [1, 12, 19, [4, 4, 5, 5, 5, 5], 3], [1, 22, 29, [3, 3, 4, 4, 5, 5], 3],
  [2, 1, 8, [3, 3, 4, 4, 4, 5], 3], [2, 12, 19, [3, 3, 3, 4, 4, 4], 4], [2, 22, 26, [3, 3, 3, 3, 3, 4], 4],
  [3, 1, 8, [3, 3, 3, 3, 3, 3], 3], [3, 12, 19, [1, 2, 2, 3, 3, 3], 3], [3, 22, 29, [1, 1, 1, 2, 2, 3], 3],
  [4, 1, 8, [1, 1, 1, 1, 2, 2], 2], [4, 12, 19, [0, 1, 1, 1, 2, 2], 2], [4, 22, 29, [0, 0, 0, 1, 1, 1], 2],
  [5, 1, 29, [0, 0, 0, 0, 0, 0], 1], [6, 1, 29, [0, 0, 0, 0, 0, 0], 1], [7, 1, 29, [0, 0, 0, 0, 0, 0], 1], [8, 1, 29, [0, 0, 0, 0, 0, 0], 1], [9, 1, 29, [0, 0, 0, 0, 0, 0], 1],
  [10, 1, 8, [0, 0, 0, 0, 0, 0], 1], [10, 12, 19, [0, 0, 0, 0, 1, 1], 1], [10, 22, 29, [0, 0, 1, 1, 1, 2], 2],
  [11, 1, 8, [1, 1, 1, 2, 3, 3], 3], [11, 12, 15, [1, 1, 2, 3, 3, 3], 3], [11, 19, 29, [3, 3, 3, 3, 4, 5], 4],
  [12, 1, 8, [3, 3, 4, 4, 5, 5], 4], [12, 12, 19, [3, 4, 4, 5, 5, 5], 4], [12, 22, 29, [5, 5, 5, 5, 5, 5], 4],
];

export interface CbWeather { north: number; south: number; limited: boolean }

/** 날씨표 한 번 읽기: 지면 주사위·비행 주사위 → 북부·남부 지면 상태와 비행 */
export function cbWeather(month: number, day: number, groundDie: number, flightDie: number): CbWeather {
  const row = WEATHER_ROWS.find((r) => r[0] === month && day >= r[1] && day <= r[2]);
  if (!row) throw new Error(`날씨표에 없는 날짜: ${month}월 ${day}일`);
  const north = row[3][groundDie - 1]!;
  return { north, south: SOUTH_OF[north]!, limited: flightDie <= row[4] };
}

/** s.weather 문자열 ↔ 구조 (엔진은 날씨를 문자열 하나로 들고 있다) */
export function cbWeatherText(w: CbWeather): string {
  return `북부 ${GROUND_KO[w.north]} · 남부 ${GROUND_KO[w.south]} · 비행 ${w.limited ? '제한' : '정상'}`;
}
/** 선택 규칙 6.2f No Hip Shoots during Limited Flight: 비행이 정상일 때만 힙 샷 (엔진의 '임무를 막는 이유' 훅에 더한다) */
export function hipShootInLimitedFlight(s: GameState, m: { type: string }): string | null {
  return m.type === 'hipshoot' && !!s.optionals?.includes('6.2f') && /비행 제한/.test(s.weather ?? '') ? '제한 비행 때는 힙 샷 불가 — 비행이 정상일 때만 (선택 규칙 6.2f)' : null;
}

export function cbWeatherParse(text: string): CbWeather | null {
  const m = /북부 (.+?) · 남부 (.+?) · 비행 (제한|정상)/.exec(text);
  if (!m) return null;
  return { north: GROUND_KO.indexOf(m[1]!), south: GROUND_KO.indexOf(m[2]!), limited: m[3] === '제한' };
}

/** 그 헥스의 지면 상태 번호 (CB_GROUND 순서). 남부 = Case Blue 지도 구역(zone 'CB …'), 그 밖은 북부. 날씨 문자열이 없거나 CB 날씨가 아니면 null */
export function cbGroundAt(map: MapData, at: string, weather: string | undefined): number | null {
  const w = weather ? cbWeatherParse(weather) : null;
  if (!w) return null;
  return (map.hex(at)?.zone ?? '').startsWith('CB') ? w.south : w.north;
}

type WeatherRows = Record<string, Record<string, Partial<Record<Mobility, MoveEntry>>>>;

/** 진창 칸의 '8—3'(독일 궤도—소련 궤도) 같은 값에서 진영 몫을 고른다 */
function sideValue(v: MoveEntry | undefined, side: Side | undefined): MoveEntry | undefined {
  if (typeof v !== 'string' || !v.includes('—')) return v;
  const part = v.split('—')[side === 'allied' ? 1 : 0]!;
  return /^\d+$/.test(part) ? Number(part) : part;
}

/**
 * 날씨에 따른 이동 칸 (Terrain Effects on Movement의 Lt Mud·Mud·Frozen 칸). 값은 data/cbgb2/terrain_types.json의 weather.
 *  - 북부 = GBII·EatG 지도 구역, 남부 = Case Blue 지도 구역 (날씨표 North vs South)
 *  - 약한 진창·진창: 그 칸에 값이 있는 지형만 바뀜 (산악·대하천 등은 보통 칸과 같음). 마른 호수 = 개활지 칸
 *  - 보통 결빙: 소하천·늪 결빙 / 강한 결빙: 모든 하천·늪·큰 호수 헥스(1.1g, Frozen Lake 칸) 결빙
 *  - 호수 헥스변·작은 호수(1.1f)의 결빙과 큰 호수 헥스에 들어가는 것 자체는 water.ts (엔진의 물 훅)
 *  - 약한 결빙은 이동 칸이 보통과 같다 (볼가급 하천의 유빙은 통과 불가로 같음)
 */
export function installCbWeatherTerrain(map: MapData): void {
  if (map.moveLookup) return;
  const W = (map.terrain as unknown as { weather?: WeatherRows }).weather;
  if (!W) return;
  map.moveLookup = (_kind, key0, m, at, c) => {
    const g = cbGroundAt(map, at, c.weather);
    if (g === null) return undefined;
    const key = key0 === 'drylake' ? 'open' : key0;
    if (g === 1 || g === 2) return sideValue(W[g === 1 ? 'ltMud' : 'mud']?.[key]?.[m], c.side);
    if (g === 4 && (key === 'minorRiver' || key === 'swamp')) return W['frozen']?.[key]?.[m];
    if (g === 5 && (key === 'minorRiver' || key === 'majorRiver' || key === 'volgaRiver' || key === 'swamp' || key === 'lake')) return W['frozen']?.[key]?.[m];
    return undefined;
  };
}

/**
 * 날씨 굴림. chooseFlight = 비행 굴림 없이 소련이 고르는 턴(3.1 특별 날씨 — 대규모 공세 기능이 알려 준다)
 */
export function rollCbWeather(s: GameState, chooseFlight: boolean): string {
  const d = cbDate(s.pos.turn);
  if (!d) return '맑음';
  const g = d6(s.rng), f = d6(s.rng);
  const w = cbWeather(d[1], d[2], g, f);
  // GBII 시나리오 5.1·5.2·5.3·7.1: 1941년 10월 1일은 비행 굴림 없이 항상 비행 가능
  const freeFlight = d[0] === 1941 && d[1] === 10 && d[2] === 1 && s.scenario?.startTurn === s.pos.turn;
  if (freeFlight) w.limited = false;
  if (chooseFlight) {
    w.limited = false;
    return `${cbWeatherText(w)} (지면 주사위 ${g}, 비행은 소련이 고름 — 3.1)`;
  }
  return `${cbWeatherText(w)} (지면 주사위 ${g}${freeFlight ? ', 첫 턴은 비행 굴림 없음' : `, 비행 주사위 ${f}`})`;
}
