// Case Blue + GBII 1.14 Emergency Pools — 비상 증원 풀.
//   두 진영 모두 작은 비상 증원 풀을 가진다. 보충표(1.13)의 'Emergency' 칸이 나온 수만큼 카운터를 (크기·종류·소속과 상관없이)
//   들여올 수 있다 — 어느 카운터를 고를지는 플레이어 마음이고, 하나도 안 들여와도 된다. 도착표가 풀의 유닛을 방출시키기도 한다.
//   GBII와 달리 쓰는 데 승리 점수가 들지 않는다.
// 넣은 것: 풀의 유닛(모듈의 Offboard 'Emergency' 구역)을 본으로 갖고 있다가, 자기 증원 페이즈에 할 일 칸의 버튼으로 골라 방출한다.
//   방출한 유닛은 증원 박스에 도착한 증원이 되어 보통 증원처럼 놓는다 (1.8 진입 헥스 — arrivals.ts).
//   보충표로 받은 수는 그 증원 페이즈에만 쓸 수 있다 (가정: 표가 '부를 때' 들여온다 — 모아 둘 수 없음).
//   도착표가 방출시킨 유닛은 수의 제한 없이 꺼낼 수 있다 (접어 둔 버튼 — 어느 유닛인지는 도착표를 보고 플레이어가 고른다).
//   도착표가 방출시키는 날짜에는 (보충표의 수가 없어도) 방출 버튼이 뜬다 — 그 날짜의 항목은 index.ts가 ooa.ts의 것을 이어 준다.
//   도착표의 'Add to Emergency Reinforcements': 그 유닛들은 그 날짜에 증원으로 오지 않고 풀에 더해진다 (시나리오를 만들 때 따로 떼어 둔다 — later).
// 아직 안 넣은 것: 풀의 항공기.

import type { GameState } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import { currentStep, phasingSide } from '../../engine/sequence';
import type { Side, Unit } from '../../engine/units';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

/** 방출한 유닛이 가는 증원 박스 (src/scenarios/cbgb2.ts의 CB_ARRIVAL_BOX와 같다) */
const ARRIVAL_BOX: Record<Side, string> = { axis: 'box:추축 증원', allied: 'box:소련 증원' };
const WHO: Record<Side, string> = { axis: '추축', allied: '소련' };

/** 할 일 칸의 '비상 증원 방출' 버튼이 내는 타이틀 명령 (인자: 'table' | 'ooa', 유닛 id) */
export const EMERGENCY_CMD = 'emergencyRelease';

/** 그 진영의 풀에 남은 유닛 (본) */
export const emergencyPool = (s: GameState, side: Side): Unit[] => cbPeek(s)?.emergency?.tpl[side] ?? [];

/** 보충표로 이번 증원 페이즈에 방출할 수 있는 수 */
export function emergencyCredit(s: GameState, side: Side): number {
  const c = cbPeek(s)?.emergency?.credit;
  return c && c.side === side && c.turn === s.pos.turn ? c.n : 0;
}

let ooaDue: (s: GameState, side: Side) => string[] = () => [];
/** 이번 턴에 도착표가 풀에서 방출시키는 유닛의 글 — index.ts가 ooa.ts의 것을 넣는다 (기능 모듈은 서로를 모른다) */
export const setEmergencyOoaDue = (f: typeof ooaDue): void => { ooaDue = f; };

const ownReinforcement = (s: GameState, side: Side): boolean => !s.setupPhase && currentStep(s.pos).id === 'reinforcement' && phasingSide(s.pos) === side;

/**
 * 풀의 유닛 하나를 방출한다 — 증원 박스에 도착한 증원이 된다.
 * mode 'table' = 보충표로 받은 수에서 하나 쓴다, 'ooa' = 도착표가 방출시킨 유닛 (수의 제한 없음)
 */
export function emergencyRelease(s: GameState, mode: string, unitId: string): void {
  const side = phasingSide(s.pos);
  if (!side || !ownReinforcement(s, side)) throw new RuleError('비상 증원은 자기 증원 페이즈에만 방출 (1.14)');
  const e = cbMarkers(s).emergency;
  const i = e?.tpl[side].findIndex((u) => u.id === unitId) ?? -1;
  if (!e || i < 0) throw new RuleError('비상 증원 풀에 그 유닛이 없음');
  if (mode === 'table') {
    if (emergencyCredit(s, side) < 1) throw new RuleError('보충표로 받은 비상 증원 수를 다 썼음 (1.14) — 도착표가 방출시킨 유닛이면 접어 둔 버튼으로');
    e.credit!.n -= 1;
  } else if (mode !== 'ooa') throw new RuleError('모르는 방출 방식');
  const [u] = e.tpl[side].splice(i, 1);
  u!.hex = ARRIVAL_BOX[side]; u!.phaseStartHex = ARRIVAL_BOX[side]; u!.dead = false; u!.arrivesTurn = undefined;
  s.units.push(u!);
  logp(s, `[비상 증원 1.14] ${u!.name} 방출 (${mode === 'table' ? `보충표 — 남은 ${emergencyCredit(s, side)}개` : '도착표'}) → 증원 배치`);
}

/** 할 일 칸: 자기 증원 페이즈에 보충표로 받은 수가 남아 있으면 방출 버튼. 도착표의 방출은 접어 둔 버튼으로 */
export function emergencyTodo(s: GameState): Array<{ text: string; note?: string; side?: Side; buttons: Array<{ label: string; title?: string; cmd: string; args: Array<string | { pick: 'choice'; title: string; choices: Array<[string, string]> }> }>; more?: { label: string; buttons: Array<{ label: string; title?: string; cmd: string; args: Array<string | { pick: 'choice'; title: string; choices: Array<[string, string]> }> }> } }> {
  const side = phasingSide(s.pos);
  if (!side || s.over || !ownReinforcement(s, side)) return [];
  const pool = emergencyPool(s, side), n = emergencyCredit(s, side), due = ooaDue(s, side);
  if (!pool.length || (n < 1 && !due.length)) return [];
  const choices = pool.map((u): [string, string] => [u.name.replace(/^(Ge|Sv|Axis) /, ''), u.id]);
  const pick = (title: string) => ({ pick: 'choice' as const, title, choices });
  const ooaBtn = { label: '도착표의 방출 (수 제한 없음)', title: "도착표에 'Release from Emergency Reinforcements' 등으로 적힌 유닛을 꺼낸다 — 보충표의 수를 쓰지 않는다", cmd: EMERGENCY_CMD, args: ['ooa', pick('도착표가 방출시킨 유닛')] };
  const out: ReturnType<typeof emergencyTodo> = [];
  if (n >= 1) out.push({
    side,
    text: `${WHO[side]} 비상 증원: 풀의 ${pool.length}개 가운데 ${n}개까지 들여올 수 있음 (1.14) — 하나씩 골라 방출, 안 들여와도 됨`,
    note: '보충표의 Emergency 결과. 크기·종류와 상관없이 카운터 수로 센다. 방출한 유닛은 증원 배치 창에 나와 보통 증원처럼 놓는다. 이번 증원 페이즈에만',
    buttons: [{ label: `비상 증원 방출 (남은 ${n}개)`, title: '풀에서 들여올 유닛 하나를 고른다', cmd: EMERGENCY_CMD, args: ['table', pick(`방출할 비상 증원 (남은 ${n}개)`)] }],
    ...(due.length ? {} : { more: { label: '도착표가 방출시킨 유닛', buttons: [ooaBtn] } }),
  });
  // 도착표가 이번 턴에 방출시키는 유닛: 보충표의 수와 상관없이 꺼낸다 (이미 꺼냈으면 그대로 둔다)
  if (due.length) out.push({
    side,
    text: `${WHO[side]} 비상 증원: 도착표가 이번 턴에 방출 — ${due.join(' / ')} (1.14)`,
    note: '아직 풀에 있으면 꺼낸다 (보충표의 수를 쓰지 않음). 어느 카운터인지는 도착표의 이름을 보고 고른다. 이미 꺼냈으면 할 일이 없다',
    buttons: [ooaBtn],
  });
  return out;
}

export const emergencyFeature: CbFeature = {
  name: '1.14 비상 증원 풀',
  onStepEnter(s) {
    // 도착표가 풀에 더하는 유닛: 그 턴이 되면 풀로
    const e = cbPeek(s)?.emergency;
    if (!e?.later?.some((x) => x.turn <= s.pos.turn)) return;
    const em = cbMarkers(s).emergency!;
    const due = em.later!.filter((x) => x.turn <= s.pos.turn);
    em.later = em.later!.filter((x) => x.turn > s.pos.turn);
    for (const side of ['axis', 'allied'] as const) {
      const us = due.filter((x) => x.side === side).map((x) => x.unit);
      if (!us.length) continue;
      em.tpl[side].push(...us);
      logp(s, `[비상 증원 1.14] 도착표: ${WHO[side]} 비상 풀에 추가 — ${us.map((u) => u.name).join(', ')} (보충표의 Emergency 결과로 들여옴)`);
    }
  },
};
