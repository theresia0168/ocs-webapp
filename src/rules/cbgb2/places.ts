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
/** 지도 J 남쪽 끝의 별 헥스 (둘 다 원 안의 별 = 항공·지상 연결) — 지도 그림의 남쪽 끝 띠에서 빨간 별을 찾아 확인 */
export const SOUTH_EDGE_STARS_J: readonly HexId[] = ['CB J47.01', 'CB J51.01'];
/** 남쪽 끝의 별 헥스 전부 (3.3 남쪽 끝 박스와 이어지는 헥스, 1.6a 소련 보급원) */
export const SOUTH_EDGE_STARS: readonly HexId[] = [...SOUTH_EDGE_STARS_J, ...SOUTH_EDGE_STARS_K];
/** 그 가운데 원 안의 별 (항공·지상 연결): 박스의 항공기는 여기서 거리를 센다 */
export const SOUTH_EDGE_AIR_STARS: readonly HexId[] = ['CB J47.01', 'CB J51.01', 'CB K50.01', 'CB K55.01'];
/** 1.8 증원 진입 도시 (지도 그림에서 마을 기호의 헥스를 읽음): 코노토프·쿠르스크는 C1.11로 나가는 복선 위, 벨리키예 루키·보로네시는 지도 점수 도시와 같은 헥스 */
export const KONOTOP: readonly HexId[] = ['GB C10.08'];
/** 폴타바 (EatG 지도 A): 대도시 헥스 A11.19와 소도시 헥스 A10.18 — 지도 그림으로 확인 */
export const POLTAVA: readonly HexId[] = ['EatG A11.19', 'EatG A10.18'];
/** 드네프로페트롭스크 (지도 그림으로 확인): 붉은 대도시 두 헥스(A13.02·A13.03)와 회색 소도시 세 헥스(A12.02·A14.02·A14.01) */
export const DNEPROPETROVSK: readonly HexId[] = ['EatG A13.02', 'EatG A13.03', 'EatG A12.02', 'EatG A14.02', 'EatG A14.01'];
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
/** 슬로보다: 스탈린그라드 맞은편 볼가강 동안의 마을 — 동쪽으로 가는 철도가 여기서 시작한다 (지도 그림으로 확인) */
export const SLOBODA: HexId = 'EatG C54.01';
/** 마이코프: J31.30 (시나리오 책 7.12의 'K31.30'은 오기 — K31.30은 빈 초원) */
export const MAIKOP: readonly HexId[] = ['CB J31.30'];
/** 유전 헥스 여섯 (지도의 유전 탑 그림을 찾아 정함): 그로즈니 근처 셋, 마이코프 근처 셋 */
/** 1.9 4·5: 베르흐니 바스쿤차크(북쪽으로 가는 소련 철도의 기점)와 아스트라한 */
export const BASKUNCHAK: HexId = 'EatG E14.10';
export const ASTRAKHAN: readonly HexId[] = ['CB H59.18', 'CB H60.18']; // 1.8b 9: 두 헥스
export const OIL_GROZNY: readonly HexId[] = ['CB K30.08', 'CB K31.10', 'CB K33.10'];
export const OIL_MAIKOP: readonly HexId[] = ['CB J32.30', 'CB J27.31', 'CB J26.28'];
const OTHER_CITIES: ReadonlyArray<{ hexes: readonly HexId[]; kind: VpCity['kind']; /** 지도 그림으로 늪이 없음을 확인한 소도시 헥스 (자동 분류가 회색 시가지를 늪으로 읽음) */ noSwamp?: boolean }> = [
  { hexes: ROSTOV, kind: 'majorCity' }, { hexes: STALINGRAD_MAJOR, kind: 'majorCity' }, { hexes: ['EatG D51.33'], kind: 'minorCity' }, { hexes: MAIKOP, kind: 'minorCity' },
  { hexes: KHARKOV_MAJOR, kind: 'majorCity' }, { hexes: ['EatG A28.21', 'EatG A31.22'], kind: 'minorCity' }, { hexes: SEVASTOPOL, kind: 'minorCity' },
  { hexes: GROZNY, kind: 'minorCity' }, { hexes: ['CB G19.03'], kind: 'majorCity' }, { hexes: ['CB G18.03', 'CB G20.02'], kind: 'minorCity' }, { hexes: TUAPSE, kind: 'village' },
  // 지도 그림으로 확인: 폴타바의 붉은 대도시 헥스(자동 분류는 늪), 아스트라한의 회색 시가지 두 헥스
  { hexes: ['EatG A11.19'], kind: 'majorCity' }, { hexes: ASTRAKHAN, kind: 'minorCity' },
  { hexes: ['EatG A13.02', 'EatG A13.03'], kind: 'majorCity' }, { hexes: ['EatG A12.02', 'EatG A14.02', 'EatG A14.01'], kind: 'minorCity', noSwamp: true }, // 드네프로페트롭스크
];

/** 자동 분류가 놓친 정착지를 메모리의 지도에 덧씌운다 (지도마다 한 번) */
const patched = new WeakSet<MapData>();
/** 항구가 면한 바다 (1.7의 제한이 바다마다 다르다) */
export type CbSea = 'blackF' | 'blackJ' | 'azov' | 'caspian';
/** 항구: 용량은 토큰(T, 1 SP = 4T). byHits = 피해 수마다의 용량(SP) — 세바스토폴만 지도에 표가 있다 */
export interface CbPort { name: string; hex: HexId; capT: number; sea: CbSea; byHitsSp?: readonly number[] }
const P = (name: string, hex: string, cap: number | '1T' | '2T', sea: CbSea, byHitsSp?: readonly number[]): CbPort =>
  ({ name, hex: `CB ${hex}`, capT: cap === '1T' ? 1 : cap === '2T' ? 2 : cap * 4, sea, ...(byHitsSp ? { byHitsSp } : {}) });
/**
 * Case Blue 지도의 항구 28곳. 지도 그림에서 닻 표시를 찾고(tools/cbgb2/find_ports.py) 'Port Cap: N'을 눈으로 읽었다.
 * 헥스는 닻에서 가장 가까운 육지 헥스 (마하치칼라만 규칙서 1.8b의 K54.03). 바다 구분: 케르치 해협의 항구(케르치·키시 부룬·타만)는
 * 흑해로 친다 (1.7 주: 해협은 흑해의 일부). 헤르손은 드네프르 하구라 흑해(지도 F).
 */
export const CB_PORTS: readonly CbPort[] = [
  P('Kherson', 'F13.33', 3, 'blackF'), P('Novosofiyevka', 'F8.27', 1, 'blackF'), P('Khorly', 'F19.25', 1, 'blackF'), P('Yevpatoriya', 'F17.13', 1, 'blackF'),
  P("Sevastopol'", 'F17.04', 8, 'blackF', [8, 6, 5, 3, 2]), P('Yalta', 'F24.01', 1, 'blackF'), P('Alushta', 'F29.04', '1T', 'blackF'), P('Sudak', 'F35.06', '1T', 'blackF'),
  P('Feodosiya', 'F40.07', 1, 'blackF'), P('Kamysh Burun', 'F51.09', '2T', 'blackF'), P('Kerch', 'F52.10', 2, 'blackF'), P("Taman'", 'F55.08', 1, 'blackF'),
  P('Temryuk', 'F62.08', 1, 'azov'), P('Osypenko', 'F59.29', 1, 'azov'), P("Mariupol'", 'G6.33', 2, 'azov'), P('Kamenevatskaya', 'G9.23', 1, 'azov'),
  P('Primorsko-Akhtarskaya', 'G11.18', 1, 'azov'), P('Taganrog', 'G21.34', 2, 'azov'), P('Azov', 'G27.31', 1, 'azov'), P('Rostov', 'G29.33', 4, 'azov'),
  P('Novorossiysk', 'J4.33', 3, 'blackJ'), P('Tuapse', 'J18.23', 1, 'blackJ'), P('Sochi', 'J25.16', 2, 'blackJ'), P('Sukhumi', 'J39.07', 1, 'blackJ'),
  P('Bryansk', 'K47.23', '2T', 'caspian'), P('Prist Senokrakovskiy', 'K46.28', '2T', 'caspian'), P('Makhachkala', 'K54.03', 2, 'caspian'), P("Astrakhan'", 'H59.18', 6, 'caspian'),
];
const PORT_AT = new Map(CB_PORTS.map((p) => [p.hex, p]));
export const cbPortAt = (hex: HexId): CbPort | undefined => PORT_AT.get(hex);
/** 케르치 해협의 줄무늬 헥스 여섯 (1.1h, 지도 F의 그림에서 읽음). 아조프해 항구를 쓰려면 이 헥스를 모두 차지(또는 마지막으로 지나감)해야 한다 (1.7 2) */
/** 로스토프의 항구 헥스 (1.1i: 돈 강 하구의 물길이 열려 있어야 쓸 수 있다) */
export const ROSTOV_PORT: HexId = 'CB G29.33';
export const KERCH_STRAIT_SIDES: readonly HexId[] = ['CB F54.10', 'CB F55.10', 'CB F56.10', 'CB F54.09', 'CB F56.09', 'CB F57.10'];
export const NOVOROSSIYSK: readonly HexId[] = ['CB J4.33'];

export function applyCbPlaces(map: MapData): void {
  if (patched.has(map)) return;
  patched.add(map);
  for (const c of [...GB_VP_CITIES, ...OTHER_CITIES]) {
    for (const id of c.hexes) {
      const h = map.hex(id);
      if (!h) continue;
      h.features.settlement = c.kind;
      // 자동 분류는 붉은 대도시 그림을 '늪'으로 읽었다 (모스크바·하리코프·스탈린그라드·보로네시 … — 지도 그림에는 늪이 없다).
      // 대도시 헥스의 늪은 지운다: 남겨 두면 도시가 '다른 지형을 따름'이라 이동 비용이 늪으로 계산된다. 회색 소도시 헥스는 그대로 둔다 (실제 늪과 섞인 곳이 있다)
      if ((c.kind === 'majorCity' || ('noSwamp' in c && c.noSwamp)) && h.terrains.includes('swamp')) {
        const rest = h.terrains.filter((t) => t !== 'swamp');
        h.terrains.splice(0, h.terrains.length, ...(rest.length ? rest : (['open'] as typeof rest)));
      }
    }
  }
  // 항구: 헥스 데이터에 없으므로 여기서 덧씌운다 (엔진은 features.port가 있는 헥스를 항구로 본다)
  for (const p of CB_PORTS) {
    const h = map.hex(p.hex);
    if (h && !h.features.port) h.features.port = { name: p.name, capacity: p.capT % 4 ? `${p.capT}T` : String(p.capT / 4) };
  }
}

export const isMoscow = (hex: HexId): boolean => MOSCOW.includes(hex);
