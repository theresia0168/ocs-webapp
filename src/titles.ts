// OCS 타이틀 목록 — 새 타이틀은 여기에 한 줄(데이터 폴더·규칙·시나리오 정보)을 더하면 메뉴에 나온다.

import type { GameRules, GameState, ScenarioRules } from './engine/game';
import type { CounterFile } from './scenarios/counters';
import { SICILY2_RULES } from './rules/sicily2';
import { SICILY2_SCENARIOS } from './scenarios/sicily2-scenarios';
import { demoFromCounters } from './scenarios/sicily2-demo';
import { buildSicily2Scenario } from './scenarios/sicily2-build';
import { CBGB2_RULES } from './rules/cbgb2';
import { buildCbgb2Scenario, CBGB2_SCENARIOS, type CbScenario } from './scenarios/cbgb2';
import type { MapData } from './engine/mapdata';
import type { BuildOpts, ScenarioFile } from './scenarios/vassal';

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
  optionals?: Array<{ id: string; text: string; /** 이 시나리오에서만 (없으면 모두) */ scenarios?: string[] }>;
  /** 시나리오 파일 → 게임 상태 */
  buildScenario: (sc: ScenarioFile, cf: CounterFile, map: MapData, o?: BuildOpts) => GameState;
  /** 같은 데이터 폴더를 여러 타이틀이 나눠 쓸 때: 이 타이틀에 보일 시나리오 */
  scenarioFilter?: (id: string) => boolean;
  /** 턴 번호가 날짜 순번이라 '몇 턴부터'가 뜻이 없는 타이틀: 메뉴에 턴 수만 보임 */
  countTurnsOnly?: boolean;
  /** 진영 이름 (없으면 연합·추축) */
  sideNames?: { allied: string; axis: string };
  /** QA 점검(src/qa)이 바탕으로 쓰는 시나리오 — 점검 항목이 이 타이틀의 지도·카운터로 상황을 만든다 */
  qaScenario?: string;
}

/** Case Blue + GBII: 지도·카운터·시나리오 데이터는 하나(data/cbgb2)이고, 메뉴에서는 게임별로 나눠 보인다 */
const cbgb2 = (id: string, name: string, blurb: string, game: CbScenario['game']): TitleDef => ({
  id, name, blurb,
  data: 'data/cbgb2/',
  counters: 'assets/counters/cbgb2/',
  rules: CBGB2_RULES,
  scenarios: Object.fromEntries(Object.entries(CBGB2_SCENARIOS).filter(([, s]) => s.game === game)),
  buildScenario: buildCbgb2Scenario,
  scenarioFilter: (sid) => CBGB2_SCENARIOS[sid]?.game === game,
  countTurnsOnly: true,
  sideNames: { allied: '소련', axis: '추축' },
});

const ALL_TITLES: TitleDef[] = [
  {
    id: 'sicily2',
    name: 'Sicily II',
    blurb: '1943년 7–8월 · 연합군의 시칠리아 상륙과 메시나 철수',
    data: 'data/sicily2/',
    counters: 'assets/counters/sicily2/',
    rules: SICILY2_RULES,
    scenarios: SICILY2_SCENARIOS,
    demo: demoFromCounters,
    qaScenario: 'sicily2-6b',
    buildScenario: buildSicily2Scenario,
    optionals: [
      { id: '4.1', text: '4.1 29 PG 사단 방출 굴림 (7월 14일부터, 28일 자동)', scenarios: ['sicily2-5b', 'sicily2-6b'] },
      { id: '4.2', text: '4.2 영연방 46 보병 사단·이탈리아 Alpi G 산악 사단 추가', scenarios: ['sicily2-5b', 'sicily2-6b'] },
      { id: '4.3', text: '4.3 공수 가정: 4 공수 여단 BG ×2, C-47+Gldr 완편, 3.3d 6개 강하', scenarios: ['sicily2-5b', 'sicily2-6b'] },
      { id: '4.4', text: '4.4 추축 배치: 독일 편제 셋(Schm·HG·Krnr — Ens·Flrd는 Krnr에 합침)을 다섯 후보 중 비밀로 고른 헥스에 7월 10일 추축 반응 페이즈에 배치', scenarios: ['sicily2-5b', 'sicily2-6b'] },
      { id: '4.5', text: '4.5 연합 항구 수비대: 8월부터 용량 1 이상인 연합 항구마다 전투 유닛 하나', scenarios: ['sicily2-5b', 'sicily2-6b'] },
      { id: 'E6', text: '에라타(2019) 시나리오 6: 시나리오 5 역사적 추축 항공 배치 — 섬 기지 기체를 정해진 기지에 (Bf.109G 셋은 49.17 옆 기지 49.16·49.18에서 고름)', scenarios: ['sicily2-5b'] },
      { id: '3.4c', text: '3.4c 북부 상륙: 18.28 NRP를 처음부터 사용, 구축함 4척·B-17 2·B-24 1·B-25 2 빼고 시작', scenarios: ['sicily2-5b', 'sicily2-6b'] },
    ],
  },
  cbgb2('gb2', "Guderian's Blitzkrieg II", '1941년 10월 – 1943년 5월 · 모스크바 전선 (태풍 작전, 소련 동계 반격, 화성 작전)', 'gb2'),
  cbgb2('caseblue', 'Case Blue', '1941년 9월 – 1943년 5월 · 남부 전선 (하리코프, 청색 작전, 스탈린그라드, 캅카스, 크림)', 'cb'),
  cbgb2('cbgb2', 'Case Blue + GBII (합본)', '두 게임의 지도를 이어 붙인 동부 전선 전체 캠페인', 'combined'),
];

/** 이 빌드에 넣은 타이틀만 (빌드 환경변수 VITE_TITLES='sicily2,gb2'…). 없으면 전부 — 개발 서버는 전부.
 * Artifact 빌드(tools/build_artifact.py)는 데이터를 넣은 타이틀만 적어서, 메뉴에 열 수 없는 타이틀이 보이지 않게 한다 */
const ONLY = (import.meta.env?.VITE_TITLES as string | undefined)?.split(',').map((x) => x.trim()).filter(Boolean);
export const TITLES: TitleDef[] = ONLY?.length ? ALL_TITLES.filter((t) => ONLY.includes(t.id)) : ALL_TITLES;

export const titleById = (id: string): TitleDef | undefined => TITLES.find((t) => t.id === id);

/** 플레이 방식. 'ai'는 아직 없음 */
export type PlayMode = 'hotseat' | 'online' | 'ai';
export const PLAY_MODES: Array<{ id: PlayMode; name: string; text: string; ready: boolean }> = [
  { id: 'hotseat', name: '핫시트', text: '한 화면에서 두 사람이 번갈아 진행 (전장의 안개 + 차례 가림)', ready: true },
  { id: 'online', name: '온라인 (P2P)', text: '다른 PC의 친구와 — 내가 방장, 초대 코드를 주고받아 연결 (서버 없음)', ready: true },
  { id: 'ai', name: 'vs AI', text: '컴퓨터 상대 — 추후 구현 예정', ready: false },
];
