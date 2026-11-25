// Case Blue + GBII 규칙 묶음(기능)의 꼴. 기능 하나 = 규칙서의 한 항목(대규모 공세, 마커, 보충표 …).
// index.ts가 기능들을 모아 엔진의 GameRules 훅으로 내놓는다 — 기능끼리는 서로를 모르고 state.ts·calendar.ts만 본다.

import type { GameRules, GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import type { Side, Unit } from '../../engine/units';
import type { CbWeather } from './weather';

export interface HexAction { id: string; label: string; title?: string; disabled?: string }
export interface CbCtx { map: MapData; rules: GameRules }

export interface CbFeature {
  /** 규칙서 항목 (문서·오류 문구용) */
  name: string;
  /** 헥스 정보 칸에 보일 버튼 */
  hexActions?(s: GameState, map: MapData, hex: HexId): HexAction[];
  /** 버튼 id → 실행. s는 이미 복사본이라 그대로 고친다. 규칙 위반이면 RuleError */
  actions?: Record<string, (s: GameState, ctx: CbCtx, hex: HexId) => void>;
  /** 날씨 결정 단계에 날씨가 정해진 직후 (그 날씨에 딸린 사건). 반환 = 알림 줄 */
  afterWeather?(s: GameState, w: CbWeather): string[];
  /** 증원 페이즈 시작 때 굴림·알림 줄 */
  beforeArrivals?(s: GameState, side: Side): string[];
  /** 이번 보급 페이즈에만 더해지는 보급원 */
  extraSupplySources?(s: GameState, map: MapData, side: Side): HexId[];
  /** 보급선 없이도 보급으로 치는 유닛 */
  alwaysSupplied?(s: GameState, map: MapData, u: Unit): boolean;
  /** 새 단계에 들어섰을 때 (엔진의 단계 건너뛰기 훅이 불리는 시점 — 상태를 고칠 수 있다) */
  onStepEnter?(s: GameState): void;
  /** 지금 단계를 건너뛰는 이유 */
  skipStep?(s: GameState): string | null;
  /** 이번 턴 첫 플레이어 고정 */
  fixedFirstPlayer?(s: GameState): { side: Side; why: string } | null;
}
