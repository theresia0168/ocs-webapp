// Sicily II 4.4 추축 배치 (선택 규칙, 시나리오 5·6):
//  독일 다단계 편제 다섯을 셋으로 — KG Schm·HG Pz 사단은 그대로, KG Ens·KG Flrd는 KG Krnr에 합침 (함께 연료를 받음).
//  A) 11.17, 34.14, 38.17, 43.12, 47.20 중 셋을 골라 편제마다 다른 헥스를 비밀로 기록.
//  B) 7월 10일 추축 반응 페이즈까지 배치하지 않음. 그때 기록한 헥스와 그 인접 헥스로 펼쳐 놓을 수 있음.
// 엔진 훅으로 꽂힌다: setupBlock·autoSetupTitle(추축 배치 마치기 전 기록), titleTodos·titleCommand('axisDeployPick'),
//  boxes(대기 칸 → 지도, boxes.ts가 이 파일의 함수를 부름), titleTrays, blockAdvance(반응 페이즈 이동 단계를 마치기 전 모두 배치).
// ⚠ 해석:
//  - 비밀 기록은 저장 파일 안에 있다 (핫시트에서는 화면·기록에 헥스를 보이지 않는 것으로 '비밀').
//  - '인접 헥스로 펼침' = 기록한 헥스 또는 인접한 육지 헥스, 적 전투 유닛이 없는 곳. 배치는 이동이 아니라 MP를 쓰지 않고, 그 페이즈에는 더 움직이지 않음.
//  - 시나리오 시작 때 이 세 편제의 지도 위 유닛을 모두 대기 칸으로 옮긴다 (시나리오 배치 헥스는 쓰지 않음).

import { logp, RuleError, unitById, type GameRules, type GameState, type TitleTodo } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { actingSide, currentStep } from '../../engine/sequence';
import type { Ctx } from '../../engine/supply';
import { isCombatUnit, type Unit } from '../../engine/units';
import { sicily, sicilyPeek } from './state';

export const AXIS_WAIT_BOX = 'box:추축 비밀 배치 (4.4)';
export const DEPLOY_HEXES = ['11.17', '34.14', '38.17', '43.12', '47.20'];
export const DEPLOY_FORMATIONS = ['HG.Pz', 'KG Schm', 'KG Krnr'];
const FORM_KO: Record<string, string> = { 'HG.Pz': 'HG 기갑 사단', 'KG Schm': 'KG Schmalz', 'KG Krnr': 'KG Körner (+Ens·Flrd)' };

/** 시나리오 생성: Ens·Flrd를 Krnr에 합치고, 세 편제를 대기 칸으로 */
export function setupAxisDeploy(s: GameState): string {
  for (const u of s.units) if (u.side === 'axis' && /^Ge (Ens|Flrd) /.test(u.name)) u.formation = 'KG Krnr';
  let n = 0;
  for (const u of s.units) {
    if (u.side !== 'axis' || !u.formation || !DEPLOY_FORMATIONS.includes(u.formation) || !u.hex || u.hex.startsWith('box:')) continue;
    u.hex = AXIS_WAIT_BOX; u.phaseStartHex = null; n++;
  }
  sicily(s).axisDeploy = { picks: {} };
  return `4.4 추축 배치: 독일 편제 셋(${DEPLOY_FORMATIONS.join('·')}, Ens·Flrd는 Krnr에) 유닛 ${n}개를 비밀 배치 대기 칸으로 — 추축 배치 때 헥스를 기록하고 7월 10일 추축 반응 페이즈에 놓음`;
}

const state = (s: GameState) => sicilyPeek(s).axisDeploy;
const waiting = (s: GameState): Unit[] => s.units.filter((u) => u.hex === AXIS_WAIT_BOX && !u.dead);
const isDeployTime = (s: GameState): boolean => {
  const st = currentStep(s.pos);
  return !!state(s) && !s.setupPhase && s.pos.turn === (s.scenario?.startTurn ?? 1) && st.id === 're.move' && actingSide(s.pos) === 'axis';
};

export function pickDeployHex(s: GameState, formation: string, hex: HexId): void {
  const st = sicily(s).axisDeploy;
  if (!st) throw new RuleError('4.4 추축 배치를 쓰지 않는 게임');
  if (!s.setupPhase) throw new RuleError('배치 헥스는 게임 전 추축 배치 때 기록 (4.4 A)');
  if (!DEPLOY_FORMATIONS.includes(formation)) throw new RuleError(`${formation}: 4.4 편제가 아님`);
  if (!DEPLOY_HEXES.includes(hex)) throw new RuleError(`${hex}: 후보 헥스(${DEPLOY_HEXES.join(', ')})가 아님 (4.4 A)`);
  if (Object.entries(st.picks).some(([f, h]) => f !== formation && h === hex)) throw new RuleError(`${hex}: 다른 편제가 이미 골랐음 — 편제마다 다른 헥스 (4.4 A)`);
  st.picks[formation] = hex;
  logp(s, `4.4 추축 비밀 배치: ${FORM_KO[formation] ?? formation} 헥스 기록 (비공개)`);
}

export const axisDeploySetupBlock: NonNullable<GameRules['setupBlock']> = (s, side) => {
  const st = state(s);
  if (!st || side !== 'axis') return null;
  const left = DEPLOY_FORMATIONS.filter((f) => !st.picks[f]);
  return left.length ? `4.4 추축 배치: ${left.map((f) => FORM_KO[f] ?? f).join(', ')}의 배치 헥스를 먼저 기록하세요 (헥스·유닛 탭의 '할 일')` : null;
};

export const axisDeployAuto: NonNullable<GameRules['autoSetupTitle']> = (s, side) => {
  const st = sicily(s).axisDeploy;
  if (!st || side !== 'axis') return;
  const free = DEPLOY_HEXES.filter((h) => !Object.values(st.picks).includes(h));
  for (const f of DEPLOY_FORMATIONS) if (!st.picks[f]) st.picks[f] = free.shift()!;
};

/** 대기 칸 유닛이 놓일 수 있는 헥스: 그 편제가 기록한 헥스와 인접한 육지, 적 전투 유닛 없는 곳 */
export function deployTargets(s: GameState, ctx: Ctx, u: Unit): HexId[] {
  const hex = u.formation ? state(s)?.picks[u.formation] : undefined;
  if (!hex) return [];
  return [hex, ...ctx.map.neighbors(hex)].filter((h) => ctx.map.isLand(h)
    && !s.units.some((x) => x.hex === h && x.side !== u.side && !x.dead && isCombatUnit(x))
    && !ctx.rules.forbiddenHex?.(u.side, h, s));
}

export function placeDeployed(s: GameState, ctx: Ctx, unitIds: string[], hex: HexId): void {
  if (!isDeployTime(s)) throw new RuleError('4.4 편제는 7월 10일 추축 반응 페이즈의 이동 단계에 배치 (4.4 B)');
  for (const id of unitIds) {
    const u = unitById(s, id);
    if (u.hex !== AXIS_WAIT_BOX) throw new RuleError(`${u.name}: 비밀 배치 대기 유닛이 아님`);
    if (!deployTargets(s, ctx, u).includes(hex)) throw new RuleError(`${u.name}: 기록한 헥스나 그 인접 헥스(적 전투 유닛 없는 육지)에만 (4.4 B)`);
    u.hex = hex; u.phaseStartHex = hex; u.moved = true;
  }
  logp(s, `4.4 추축 배치: ${unitIds.map((id) => unitById(s, id).name).join(', ')} → ${hex}`);
}

/** boxes.exitTargets 용: 고른 유닛이 모두 대기 칸이고 배치 때면 갈 수 있는 헥스 (편제별 교집합) */
export function deployExitTargets(s: GameState, ctx: Ctx, unitIds: string[]): HexId[] | null {
  const us = unitIds.map((id) => s.units.find((u) => u.id === id)).filter((u): u is Unit => !!u);
  if (!us.length || !us.every((u) => u.hex === AXIS_WAIT_BOX) || !isDeployTime(s)) return null;
  const lists = us.map((u) => new Set(deployTargets(s, ctx, u)));
  return [...lists[0]!].filter((h) => lists.every((l) => l.has(h)));
}

export const axisDeployTodos: NonNullable<GameRules['titleTodos']> = (s) => {
  const st = state(s);
  if (!st) return [];
  if (s.setupPhase && s.setupPhase.order[s.setupPhase.idx] === 'axis') {
    const used = new Set(Object.values(st.picks));
    const todo: TitleTodo = {
      side: 'axis',
      text: `▶ 4.4 추축 배치: 세 편제마다 다른 배치 헥스를 비밀로 기록 (후보 ${DEPLOY_HEXES.join(', ')}). 7월 10일 추축 반응 페이즈에 그 헥스와 인접 헥스로 배치`,
      buttons: DEPLOY_FORMATIONS.map((f) => ({
        label: `${FORM_KO[f] ?? f}: ${st.picks[f] ?? '미정'}`, cmd: 'axisDeployPick',
        args: [f, { pick: 'choice' as const, title: `${FORM_KO[f] ?? f} 배치 헥스 (4.4 A)`, choices: DEPLOY_HEXES.filter((h) => h === st.picks[f] || !used.has(h)).map((h): [string, string] => [h, h]) }],
      })),
    };
    return [todo];
  }
  const w = waiting(s);
  if (!w.length || !isDeployTime(s)) return [];
  return [{ side: 'axis', text: `▶ 4.4 추축 배치: 지도 아래 대기 칸의 유닛 ${w.length}개를 고르고, 편제마다 기록한 헥스 또는 그 인접 헥스(초록)를 클릭`, buttons: [] }];
};

export const axisDeployTrays: NonNullable<GameRules['titleTrays']> = (s) => {
  const w = waiting(s);
  return w.length ? [{ place: AXIS_WAIT_BOX, title: '추축 비밀 배치 대기 (4.4) — 7월 10일 추축 반응 페이즈에 배치', side: 'axis' as const, unitIds: w.map((u) => u.id) }] : [];
};

export const axisDeployBlock: NonNullable<GameRules['blockAdvance']> = (s) =>
  isDeployTime(s) && waiting(s).length ? `4.4 추축 배치: 대기 칸의 유닛 ${waiting(s).length}개를 먼저 배치하세요 (기록한 헥스와 인접 헥스)` : null;

export const axisDeployCommands: Record<string, (s: GameState, ctx: Ctx, args: unknown[]) => void> = {
  axisDeployPick: (s, _ctx, [f, hex]) => pickDeployHex(s, String(f), String(hex)),
};
