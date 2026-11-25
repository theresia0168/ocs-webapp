// Case Blue + GBII: 규칙이 이름으로 부르는 곳의 헥스. 바닥 모듈 (엔진 타입만 본다).
// 지도 데이터(data/cbgb2/hexes.json)는 색으로 자동 분류한 것이라 큰 도시를 놓친 곳이 있다 — 규칙에 꼭 필요한 곳은 여기 적고,
// 지도를 이 타이틀에 묶을 때(area.ts bindCbMap) 메모리의 지도에 덧씌운다. 데이터 파일은 고치지 않는다.

import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';

/**
 * 모스크바의 대도시 헥스 7개 (4.6 '모스크바의 대도시 헥스 일곱', 4.7 '7개 가운데 4개').
 * 근거: GBII 시나리오 책 배치 'E2.27: Stalin' (4.5 스탈린은 크렘린에) + 지도의 대도시 색이 E2.27과 둘레 여섯 헥스에 몰려 있음.
 * VASSAL 시나리오 파일 25개 모두 스탈린 카운터가 GB E2.27에 있고, 화면에서 붉은 시가지 그림의 한가운데임을 확인. 둘레 여섯 헥스는 그림으로 본 것
 */
export const KREMLIN: HexId = 'GB E2.27';
export const MOSCOW: readonly HexId[] = ['GB E2.27', 'GB E1.27', 'GB E1.28', 'GB E2.26', 'GB E2.28', 'GB E3.27', 'GB E3.28'];

/**
 * 4.6 GBII 승리 점수 도시: 지도에 인쇄된 '[N]' 표시 (tools/cbgb2/find_vp_labels.py로 찾고, 숫자·이름·도시 헥스는 지도 그림을 보고 읽음).
 * kind = 지도 그림의 도시 종류 (붉은 시가지 = 대도시, 회색 시가지 = 소도시, 집 몇 채 = 마을). 한 도시가 여러 헥스면 모두 가져야 점수 (4.6).
 * 표시가 없는 도시 그림(키므리·알렉산드로프·키르자치·랴시스크·말로야로슬라베츠·리빈스크 등)도 훑어 놓친 표시가 없음을 확인. 로스토프 [10]은 Case Blue 지도라 4.6(GBII 독립 플레이)에는 안 들어간다
 */
export interface VpCity { name: string; vp: number; hexes: HexId[]; kind: 'majorCity' | 'minorCity' | 'village' }
const C = (name: string, vp: number, kind: VpCity['kind'], ...hexes: string[]): VpCity => ({ name, vp, kind, hexes: hexes.map((h) => `GB ${h}`) });
export const GB_VP_CITIES: readonly VpCity[] = [
  { name: 'Moscow', vp: 50, kind: 'majorCity', hexes: [...MOSCOW] },
  C('Kalinin', 10, 'majorCity', 'A52.10', 'A52.09'), C('Smolensk', 10, 'majorCity', 'B12.23', 'B12.22'), C('Yaroslavl', 10, 'majorCity', 'D25.17', 'D25.16'),
  C('Staraya Russa', 5, 'majorCity', 'A15.33'), C('Rzhev', 5, 'majorCity', 'A38.05'), C('Tula', 5, 'majorCity', 'B59.07'), C('Voronezh', 5, 'majorCity', 'F6.05', 'F7.05'),
  C('Klin', 5, 'minorCity', 'A58.02'), C('Pushkino', 5, 'minorCity', 'E3.30'), C('Noginsk', 5, 'minorCity', 'E9.26'), C('Ramenskoye', 5, 'minorCity', 'E6.24'),
  C('Domodedovo', 5, 'minorCity', 'E2.23'), C("Podol'sk", 5, 'minorCity', 'B62.21'), C('Bryansk', 5, 'minorCity', 'C28.32'), C('Ryazan', 5, 'minorCity', 'E16.10', 'E17.10'),
  C('Nelidovo', 3, 'minorCity', 'A27.07'), C('Kubinka', 3, 'minorCity', 'B58.26'), C('Vyazma', 3, 'minorCity', 'B34.25'), C('Serpukhov', 3, 'minorCity', 'B60.16'),
  C('Aleksino', 3, 'minorCity', 'B56.11'), C('Roslavl', 3, 'minorCity', 'B16.10'),
  C('Valday', 2, 'village', 'A31.31'), C('Demyansk', 2, 'village', 'A23.27'), C('Istra', 2, 'village', 'B59.30'), C("Yeln'ya", 2, 'village', 'B21.19'),
  C('Spas Demyansk', 2, 'village', 'B30.14'), C('Mtsensk', 2, 'village', 'C48.29'), C('Yelets', 2, 'minorCity', 'F2.18'),
];

/**
 * 그 밖에 규칙·시나리오가 이름으로 부르는 도시 (지도 그림을 보고 헥스를 정함). 자동 분류가 놓친 곳이라 함께 덧씌운다.
 * 그로즈니: 시나리오 6.1·7.9의 승리 조건 ('either hex of Grozny' — 두 헥스)
 */
export const GROZNY: readonly HexId[] = ['CB K32.08', 'CB K32.09'];
/** 크라스노다르: 규칙서 '도시 헥스 15개' 목록의 'Krasnodar (3)' — 붉은 시가지 G19.03과 회색 시가지 G18.03·G20.02. 시나리오 7.9 승리 조건 */
export const KRASNODAR: readonly HexId[] = ['CB G19.03', 'CB G18.03', 'CB G20.02'];
/** 투압세: 흑해 항구(용량 1) 마을. 시나리오 7.9 승리 조건 */
export const TUAPSE: readonly HexId[] = ['CB J18.23'];
/** 하리코프: 붉은 시가지 넷(A29.23·A28.22·A29.22·A30.22)과 붙은 회색 시가지 둘(A28.21·A31.22). 5.0 전략 승리·시나리오 6.2·7.11·7.14 ('도시에 붙은 대·소도시 헥스를 모두') */
export const KHARKOV_MAJOR: readonly HexId[] = ['EatG A29.23', 'EatG A28.22', 'EatG A29.22', 'EatG A30.22'];
export const KHARKOV: readonly HexId[] = [...KHARKOV_MAJOR, 'EatG A28.21', 'EatG A31.22'];
/** 세바스토폴: 규칙서의 F17.04(3.5k)와 붙은 F18.04 — 회색 시가지 두 헥스, 항구는 F17.04 쪽 */
export const SEVASTOPOL: readonly HexId[] = ['CB F17.04', 'CB F18.04'];
/**
 * 지도 K 남쪽 가장자리의 별 표시 헥스 (지도 밖 이동 연결 — 'Ground (only) Movement Connection' / 'Air & Ground …').
 * 지도 그림에서 붉은 별을 찾아 정하고, 맨 아랫줄(K1.01–K62.01)을 통째로 잘라 보아 이 여섯이 전부임을 확인. 시나리오 6.1의 소련 보급원이고, 선택 규칙의 목표 헥스(K11.01·K38.01)도 여기 있다
 */
export const SOUTH_EDGE_STARS_K: readonly HexId[] = ['CB K11.01', 'CB K20.01', 'CB K31.01', 'CB K38.01', 'CB K50.01', 'CB K55.01'];
/** 1.8 증원 진입 도시 (지도 그림에서 마을 기호의 헥스를 읽음): 코노토프·쿠르스크는 C1.11로 나가는 복선 위, 벨리키예 루키·보로네시는 지도 점수 도시와 같은 헥스 */
export const KONOTOP: readonly HexId[] = ['GB C10.08'];
export const KURSK: readonly HexId[] = ['GB C40.10'];
export const VELIKIYE_LUKI: readonly HexId[] = ['GB A4.11'];
export const VORONEZH: readonly HexId[] = ['GB F6.05', 'GB F7.05'];
/** 스몰렌스크 (GBII 지도 점수 도시와 같은 헥스) */
export const SMOLENSK: readonly HexId[] = ['GB B12.23', 'GB B12.22'];
/** 로스토프: 붉은 시가지 두 헥스 (지도의 [10] 표시) */
export const ROSTOV: readonly HexId[] = ['CB G29.33', 'CB G30.33'];
/** 스탈린그라드: 볼가강 서안의 붉은 시가지 다섯(C54.02·C53.02·C53.01·D52.34·D51.34)과 붙은 회색 시가지 D51.33 */
export const STALINGRAD_MAJOR: readonly HexId[] = ['EatG C54.02', 'EatG C53.02', 'EatG C53.01', 'EatG D52.34', 'EatG D51.34'];
export const STALINGRAD: readonly HexId[] = [...STALINGRAD_MAJOR, 'EatG D51.33'];
/** 마이코프: J31.30 (시나리오 책 7.12의 'K31.30'은 오기 — K31.30은 빈 초원) */
export const MAIKOP: readonly HexId[] = ['CB J31.30'];
/** 유전 헥스 여섯 (지도의 유전 탑 그림을 찾아 정함): 그로즈니 근처 셋, 마이코프 근처 셋 */
export const OIL_GROZNY: readonly HexId[] = ['CB K30.08', 'CB K31.10', 'CB K33.10'];
export const OIL_MAIKOP: readonly HexId[] = ['CB J32.30', 'CB J27.31', 'CB J26.28'];
const OTHER_CITIES: ReadonlyArray<{ hexes: readonly HexId[]; kind: VpCity['kind'] }> = [
  { hexes: ROSTOV, kind: 'majorCity' }, { hexes: STALINGRAD_MAJOR, kind: 'majorCity' }, { hexes: ['EatG D51.33'], kind: 'minorCity' }, { hexes: MAIKOP, kind: 'minorCity' },
  { hexes: KHARKOV_MAJOR, kind: 'majorCity' }, { hexes: ['EatG A28.21', 'EatG A31.22'], kind: 'minorCity' }, { hexes: SEVASTOPOL, kind: 'minorCity' },
  { hexes: GROZNY, kind: 'minorCity' }, { hexes: ['CB G19.03'], kind: 'majorCity' }, { hexes: ['CB G18.03', 'CB G20.02'], kind: 'minorCity' }, { hexes: TUAPSE, kind: 'village' },
];

/** 자동 분류가 놓친 정착지를 메모리의 지도에 덧씌운다 (지도마다 한 번) */
const patched = new WeakSet<MapData>();
export function applyCbPlaces(map: MapData): void {
  if (patched.has(map)) return;
  patched.add(map);
  for (const c of [...GB_VP_CITIES, ...OTHER_CITIES]) {
    for (const id of c.hexes) {
      const h = map.hex(id);
      if (h) h.features.settlement = c.kind;
    }
  }
}

export const isMoscow = (hex: HexId): boolean => MOSCOW.includes(hex);
