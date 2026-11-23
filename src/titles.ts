// OCS 타이틀 목록 — 새 타이틀은 여기에 한 줄(데이터 폴더·규칙·시나리오 정보)을 더하면 메뉴에 나온다.

import type { GameRules, GameState, ScenarioRules } from './engine/game';
import type { CounterFile } from './scenarios/counters';
import { SICILY2_RULES } from './rules/sicily2';
import { SICILY2_SCENARIOS } from './scenarios/sicily2-scenarios';
import { demoFromCounters } from './scenarios/sicily2-demo';

export interface TitleDef {
  id: string;
  /** 상자에 적힌 이름 */
  name: string;
  /** 한 줄 소개 (전역·시기) */
  blurb: string;
  /** 지도·헥스·카운터·시나리오 JSON 폴더 */
  data: string;
  /** 카운터 그림 폴더 */
  counters: string;
  rules: GameRules;
  /** 시나리오별 규칙 (이름·턴·승리 조건) — 시나리오 고르기 화면 설명용 */
  scenarios: Record<string, ScenarioRules & { lastTurn?: number }>;
  /** 연습용 데모 배치 (없으면 메뉴에 안 나옴) */
  demo?: (cf: CounterFile) => GameState;
  /** 선택 규칙(변형) 묶음 — 켜면 ids를 시나리오 생성에 넘김 */
  optionals?: { ids: string[]; text: string };
}

export const TITLES: TitleDef[] = [
  {
    id: 'sicily2',
    name: 'Sicily II',
    blurb: '1943년 7–8월 · 연합군의 시칠리아 상륙과 메시나 철수',
    data: 'data/sicily2/',
    counters: 'assets/counters/sicily2/',
    rules: SICILY2_RULES,
    scenarios: SICILY2_SCENARIOS,
    demo: demoFromCounters,
    optionals: { ids: ['4.1', '4.3', '4.4', '4.3/4.4'], text: '4.1 29 PG 방출 굴림 · 4.3 공수 가정 · 4.4 46사단·Alpi G 포함' },
  },
];

export const titleById = (id: string): TitleDef | undefined => TITLES.find((t) => t.id === id);

/** 플레이 방식. 'ai'는 아직 없음 */
export type PlayMode = 'hotseat' | 'ai';
export const PLAY_MODES: Array<{ id: PlayMode; name: string; text: string; ready: boolean }> = [
  { id: 'hotseat', name: '핫시트', text: '한 화면에서 두 사람이 번갈아 진행 (전장의 안개 + 차례 가림)', ready: true },
  { id: 'ai', name: 'vs AI', text: '컴퓨터 상대 — 추후 구현 예정', ready: false },
];
