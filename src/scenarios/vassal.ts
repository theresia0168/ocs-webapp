// VASSAL 시나리오(.vsav)에서 변환한 data/<game>/scenarios/<id>.json의 꼴과 읽기 (타이틀 공용).
// 생성 도구: tools/scenarios/build_scenarios.py. 게임 상태로 바꾸는 것은 타이틀별 (Sicily II: sicily2-build.ts, Case Blue: cbgb2.ts).

import { loadJSON } from '../loadData';
import type { Side } from '../engine/units';
import type { SetupGroup } from '../engine/game';


export interface ScenarioIndexEntry { id: string; title: string; startTurn: number; startDate: string; units: number; aircraft: number; ships: number }

type Loc = { hex?: string; box?: string; zone?: string; dead?: boolean; arrives?: number; arrivesDate?: string; entry?: string; optional?: string; pool?: string };

export interface ScenarioFile {
  id: string; title: string; source: string; startTurn: number; lastTurn: number; turnNames: string[];
  units: Array<{ counter: number; id: string; loc: Loc; stepsLost?: number; orientation?: 'move'; mode?: 'reserve'; points?: number; loadedT?: number }>;
  aircraft: Array<{ counter: number; id: string; base: string | null; reduced: boolean; inactive: boolean; loc?: Loc; setup?: string; pile?: string }>;
  setupGroups?: Record<string, SetupGroup>;
  ships: Array<{ counter: number; id: string; loc: Loc; damaged?: boolean; capacity?: number; deployed?: boolean }>;
  dumps: Array<{ side: Side; loc: Loc; tokens: number }>;
  airbases: Array<{ hex: string; side: Side; level: number }>;
  ports: Record<string, { hits: number; name: string }>;
  victoryHexes: string[];
  trainbusting: Array<{ hex: string; bySide: Side }>;
  markers: Record<string, unknown>;
  notes: string[];
}

export async function loadScenarioIndex(base: string): Promise<ScenarioIndexEntry[]> {
  try { return await loadJSON<ScenarioIndexEntry[]>(base + 'scenarios/index.json'); } catch { throw new Error('시나리오 목록을 읽지 못함'); }
}

export async function loadScenario(base: string, id: string): Promise<ScenarioFile> {
  try { return await loadJSON<ScenarioFile>(`${base}scenarios/${id}.json`); } catch { throw new Error(`시나리오 ${id}를 읽지 못함`); }
}

export interface BuildOpts {
  /** 켤 선택 규칙 (예: '4.3', '4.4', '4.3/4.4') */
  optionals?: string[];
  seed?: number;
}

