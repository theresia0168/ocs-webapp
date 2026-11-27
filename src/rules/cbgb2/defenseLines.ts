// Case Blue + GBII 4.3 Soviet Defense Lines — 지도에 인쇄된 레벨 1 진지는 소련 방어선이다.
//   모든 면에서 보통의 레벨 1 진지이지만 파괴할 수 없다.
// 헥스 목록은 지도 그림에서 진지 표시를 찾아 얻었다 (tools/cbgb2/find_hedgehogs.py → hedgehogs_found.json, 범례의 것은 뺌).
//   59곳 모두 VASSAL 시나리오 파일(GBII 7.1)의 진지 카운터 자리와 일치한다 — 시나리오가 이미 놓아 주므로 여기서는 놓지 않는다.
// 엔진 훅 hedgehogFloor: 이 헥스의 진지는 레벨 1 아래로 낮출 수 없다 (레벨 2 이상으로 올린 것을 1까지 낮추는 것은 된다).
// 가정: '파괴할 수 없다'는 어느 쪽이 차지하고 있든 적용한다 (독일이 점령한 뒤에도 레벨 1은 남는다).

import type { GameRules } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { CbFeature } from './feature';

/** 지도에 인쇄된 레벨 1 진지의 헥스 */
export const DEFENSE_LINE_HEXES: readonly HexId[] = [
  'GB A36.04', 'GB A36.05', 'GB A36.06', 'GB A37.03', 'GB A37.04', 'GB A37.07', 'GB A37.08', 'GB A37.09',
  'GB B27.25', 'GB B27.26', 'GB B28.14', 'GB B28.15', 'GB B28.21', 'GB B28.26', 'GB B29.14', 'GB B29.20',
  'GB B29.21', 'GB B30.09', 'GB B30.10', 'GB B31.26', 'GB B31.27', 'GB B31.28', 'GB B31.29', 'GB B32.22',
  'GB B32.23', 'GB B32.24', 'GB B32.25', 'GB B34.31', 'GB B34.32', 'GB B34.33', 'GB B47.24', 'GB B47.25',
  'GB B47.26', 'GB B47.27', 'GB B47.28', 'GB B47.29', 'GB B47.30', 'GB B47.31', 'GB B47.32', 'GB B47.33',
  'GB B47.34', 'GB B48.22', 'GB B48.23', 'GB B49.19', 'GB B49.20', 'GB B49.21', 'GB B49.22', 'GB B50.18',
  'GB B51.18', 'GB B52.17', 'GB B61.26', 'GB B61.27', 'GB B61.28', 'GB B61.29', 'GB B61.30', 'GB B62.21',
  'GB B62.30', 'GB E1.31', 'GB E2.31',
];
const LINE = new Set(DEFENSE_LINE_HEXES);
export const isDefenseLine = (hex: HexId): boolean => LINE.has(hex);

/** 4.3: 인쇄된 진지는 레벨 1 아래로 낮출 수 없다 (엔진 훅) */
export const defenseLineFloor: NonNullable<GameRules['hedgehogFloor']> = (_s, hex) => (LINE.has(hex) ? 1 : 0);

export const defenseLinesFeature: CbFeature = {
  name: '4.3 소련 방어선',
  hexActions: (_s, _map, hex) => (LINE.has(hex) ? [{ id: 'defense-line-info', label: '소련 방어선 (인쇄된 진지)', title: '지도에 인쇄된 레벨 1 진지 — 보통의 진지와 같지만 파괴할 수 없음 (4.3)', disabled: '표시' }] : []),
};
