// Case Blue + GBII 3.5f Worker Alert Units.
//   1941년에만 만들 수 있다. 소련은 자기 반응 페이즈에 노동자 경보 부대를 원하는 만큼 내놓는다 —
//   GBII 48.xx 동쪽(포함)·EatG A25.xx 동쪽(포함)의 도시·마을 헥스, 또는 Case Blue 지도의 도시 헥스.
//   독일 전투 유닛과 인접한 헥스는 안 되고, 한 헥스에 한 턴 하나만. 동시에 지도 위에 6개까지 (지도 세트 수와 무관).
//   없어진 부대는 나중 턴에 다시 나올 수 있다. 1942년 1월 1일 소련 증원 페이즈에 모두 제거.
// 시나리오를 만들 때 카운터 하나를 본(template)으로 상태에 넣어 두고, 여기서는 그 본을 복사해 놓는다 — 카운터 파일을 모른다.
// 3.5g Stalingrad Worker Alert Units: 위와 별개로 캠페인에 한 번, 독일 유닛이 스탈린그라드 도시 헥스에서 5헥스 안으로 다가오면
//   소련은 곧바로(어느 페이즈든) 노동자 경보 부대 여섯을 스탈린그라드 도시 헥스에 놓는다 (한 헥스에 둘까지).
//   이들은 보통 전투 유닛이다 (진지 레벨 제한·항공 기지 공사 없음). 스탈린그라드 도시 헥스를 떠날 수 없고, 밀려나면 제거.
//   1942년 1월 1일의 제거 대상이 아니고 3.5f의 6개 한도에도 세지 않는다.
//   3.5g 부대는 지상 이동으로도 철도로도 도시 헥스 밖으로 못 나간다 (stalingradWorkerBound, stalingradWorkerRail).
//   3.5f 부대만으로는 진지를 레벨 1 넘게 올리지 못한다 (workerBuildLimit — 엔진 훅 buildLimit의 작업 유닛).
// 아직 안 넣은 것: 3.5f 부대의 항공 기지 공사 가능(엔진은 공병 능력 유닛만 — 공병 표시를 주면 도하 지원까지 생겨 넣지 않음), (3.5g 부대가 후퇴로 도시 밖에 나가면 후퇴 직후 제거한다 — 엔진 훅 afterRetreat. 다른 경로로 나간 것은 다음 단계에 들어설 때).
// 가정: 'GBII 48.xx 동쪽'은 서쪽 지도 A·B·C의 48열부터와 동쪽 지도 D·E·F 전체, 'EatG A25.xx 동쪽'은 지도 A의 25열부터와 나머지 EatG 지도 전체.

import type { GameRules, GameState } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { actingSide, currentStep, phasingSide } from '../../engine/sequence';
import type { Unit } from '../../engine/units';
import { hexDistance } from '../../engine/hexgrid';
import { cbOutsideArea } from './area';
import { cbDate } from './calendar';
import { STALINGRAD } from './places';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

export const WORKER_LIMIT = 6;
const isWorker = (u: Unit): boolean => u.id.startsWith('worker-');
const onMapWorkers = (s: GameState): Unit[] => s.units.filter((u) => isWorker(u) && !u.dead && !!u.hex);

/** 이 헥스가 3.5f의 배치 구역인가 (정착지 종류까지) */
export function workerHexOk(map: MapData, hex: HexId): boolean {
  const st = map.hex(hex)?.features.settlement;
  if (!st) return false;
  const m = /^(GB|EatG|CB) ([A-Z])(\d+)\./.exec(hex);
  if (!m) return false;
  const [, set, board, col] = m;
  if (set === 'CB') return st !== 'village';
  if (set === 'GB') return 'DEF'.includes(board!) || Number(col) >= 48;
  return board !== 'A' || Number(col) >= 25;
}

/** 지금 이 헥스에 노동자 경보 부대를 못 놓는 이유 (null = 가능) */
export function workerProblem(s: GameState, map: MapData, hex: HexId): string | null {
  const w = cbPeek(s)?.workers;
  if (!w?.template || w.done) return '이 판에는 노동자 경보 부대가 없음 (3.5f — 1941년에 시작하는 판만)';
  const d = cbDate(s.pos.turn);
  if (!d || d[0] !== 1941) return '노동자 경보 부대는 1941년에만 만들 수 있음 (3.5f)';
  if (actingSide(s.pos) !== 'allied' || !currentStep(s.pos).id.startsWith('re.')) return '소련 반응 페이즈에만 (3.5f)';
  if (!workerHexOk(map, hex)) return 'GBII 48.xx·EatG A25.xx 동쪽의 도시·마을, 또는 Case Blue 지도의 도시 헥스에만 (3.5f)';
  if (onMapWorkers(s).length >= WORKER_LIMIT) return `노동자 경보 부대는 동시에 ${WORKER_LIMIT}개까지 (3.5f)`;
  if (w.turn === s.pos.turn && w.hexes?.includes(hex)) return '한 헥스에는 한 턴에 하나만 (3.5f)';
  if (s.units.some((u) => u.side === 'axis' && u.hex === hex && !u.dead)) return '추축 유닛이 있는 헥스';
  const near = new Set(map.neighbors(hex));
  if (s.units.some((u) => u.side === 'axis' && !u.dead && u.kind === 'combat' && !!u.hex && near.has(u.hex))) return '독일 전투 유닛과 인접한 헥스에는 놓을 수 없음 (3.5f)';
  return null;
}

/** 3.5g: 스탈린그라드 노동자 경보 부대는 도시 헥스를 떠날 수 없다 — 지상 이동 (엔진의 unitForbiddenHex 훅) */
export const stalingradWorkerBound = (_s: GameState, u: Unit, hex: HexId): boolean => u.id.startsWith('swork-') && !STALINGRAD.includes(hex);
/** 3.5g: 철도 수송으로도 도시 밖에 내릴 수 없다 (엔진의 railBlocked 훅에 더한다) */
export const stalingradWorkerRail = (units: Unit[], to: HexId): string | null =>
  units.some((u) => u.id.startsWith('swork-')) && !STALINGRAD.includes(to) ? '스탈린그라드 노동자 경보 부대는 도시 헥스를 떠날 수 없음 (3.5g)' : null;

/** 3.5f 1): 노동자 경보 부대만으로는 진지를 레벨 1 넘게 올리지 못한다 (엔진 훅 buildLimit — 작업 유닛이 모두 3.5f 부대일 때) */
export function workerBuildLimit(s: GameState, kind: string, hex: HexId, units?: Unit[]): string | null {
  if (kind !== 'hedgehog' || !units?.length || !units.every(isWorker)) return null;
  return s.hedgehogs.some((h) => h.hex === hex && h.level >= 1) ? '노동자 경보 부대만으로는 진지를 레벨 1 넘게 올릴 수 없음 (3.5f) — 다른 전투 유닛이나 공병과 함께' : null;
}

export const STALINGRAD_ALERT_RANGE = 5;
export const STALINGRAD_WORKERS = 6;
/** 지금 이 스탈린그라드 헥스에 3.5g 부대를 못 놓는 이유 (null = 가능) */
export function stalingradWorkerProblem(s: GameState, hex: HexId): string | null {
  const w = cbPeek(s)?.workers;
  if (!w?.template) return '이 판에는 노동자 경보 부대가 없음';
  if (!STALINGRAD.includes(hex) || cbOutsideArea(hex, s)) return '스탈린그라드 도시 헥스에만 (3.5g)';
  if ((w.stalingrad ?? 0) >= STALINGRAD_WORKERS) return '스탈린그라드 노동자 경보 부대는 캠페인에 한 번, 여섯 개까지 (3.5g)';
  // 이미 놓기 시작했으면 독일이 물러나도 나머지를 놓을 수 있다 (여섯을 한꺼번에 놓는 규칙이라)
  if (!w.stalingrad && !s.units.some((u) => u.side === 'axis' && !u.dead && !!u.hex && !u.hex.startsWith('box:') && STALINGRAD.some((h) => hexDistance(h, u.hex!) <= STALINGRAD_ALERT_RANGE))) return `독일 유닛이 스탈린그라드 도시 헥스에서 ${STALINGRAD_ALERT_RANGE}헥스 안에 없음 (3.5g)`;
  if (s.units.some((u) => u.side === 'axis' && u.hex === hex && !u.dead)) return '추축 유닛이 있는 헥스';
  if (s.units.filter((u) => u.id.startsWith('swork-') && !u.dead && u.hex === hex).length >= 2) return '한 헥스에 둘까지 (3.5g)';
  return null;
}

/** 3.5g: 스탈린그라드 노동자 경보 부대가 도시 헥스 밖에 있으면 제거 (제거한 수) */
function removeStrayed(s: GameState): number {
  const out = s.units.filter((u) => u.id.startsWith('swork-') && !u.dead && !!u.hex && !STALINGRAD.includes(u.hex));
  if (out.length) {
    logp(s, `3.5g 스탈린그라드 노동자 경보 부대 ${out.length}개 제거 — 도시 헥스를 떠나게 됨 (${out.map((u) => u.hex).join(', ')})`);
    for (const u of out) { u.dead = true; u.hex = null; }
  }
  return out.length;
}
/** 3.5g: 후퇴로 도시 밖에 나가면 그 자리에서 제거 (엔진 훅 afterRetreat) */
export const stalingradWorkerAfterRetreat: NonNullable<GameRules['afterRetreat']> = (s) => { removeStrayed(s); };

function onStepEnter(s: GameState): void {
  removeStrayed(s); // 후퇴가 아닌 경로로 나간 것까지
  const w = cbPeek(s)?.workers;
  if (!w?.template || w.done) return;
  const d = cbDate(s.pos.turn);
  // 1942년 1월 1일(또는 그 뒤 첫) 소련 증원 페이즈에 모두 제거
  if (!d || d[0] < 1942 || phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'reinforcement') return;
  const live = onMapWorkers(s);
  for (const u of live) { u.dead = true; u.hex = null; }
  cbMarkers(s).workers!.done = true;
  if (live.length || (cbDate(s.scenario?.startTurn ?? s.pos.turn)?.[0] ?? 1942) === 1941) logp(s, `3.5f 노동자 경보 부대: 1942년 1월 1일 소련 증원 페이즈 — 남은 ${live.length}개 모두 제거, 더는 만들 수 없음`);
}

export const workersFeature: CbFeature = {
  name: '3.5f 노동자 경보 부대',
  onStepEnter,
  hexActions(s, map, hex) {
    // 3.5g: 스탈린그라드 헥스에서, 조건이 되면 어느 페이즈든
    const sbad = STALINGRAD.includes(hex) ? stalingradWorkerProblem(s, hex) : 'x';
    const sg = sbad && !/둘까지/.test(sbad) ? [] : [{ id: 'worker-stalingrad', label: `스탈린그라드 노동자 경보 부대 (${cbPeek(s)?.workers?.stalingrad ?? 0}/${STALINGRAD_WORKERS})`, title: '독일 유닛이 스탈린그라드 도시 헥스에서 5헥스 안으로 왔다 — 소련은 곧바로 노동자 경보 부대 여섯을 스탈린그라드 도시 헥스에 놓는다 (한 헥스에 둘까지, 캠페인에 한 번). 이 부대는 도시 헥스를 떠날 수 없고 밀려나면 제거 (3.5g)', ...(sbad ? { disabled: sbad } : {}) }];
    const bad = workerProblem(s, map, hex);
    if (bad && !/동시에|한 턴에 하나|인접한/.test(bad)) return sg; // 때·장소가 아니면 버튼을 숨긴다
    return [...sg, { id: 'worker-alert', label: `노동자 경보 부대 배치 (지도 위 ${onMapWorkers(s).length}/${WORKER_LIMIT})`, title: '소련 반응 페이즈에 이 도시·마을 헥스에 노동자 경보 여단 하나를 놓는다. 독일 전투 유닛과 인접한 헥스 불가, 한 헥스에 한 턴 하나, 동시에 6개까지. 1942년 1월 1일에 모두 제거 (3.5f)', ...(bad ? { disabled: bad } : {}) }];
  },
  actions: {
    'worker-stalingrad'(s, _ctx, hex) {
      const bad = stalingradWorkerProblem(s, hex);
      if (bad) throw new RuleError(bad);
      const w = cbMarkers(s).workers!;
      s.units.push({ ...structuredClone(w.template!), id: `swork-${s.nextId++}`, hex, dead: false });
      w.stalingrad = (w.stalingrad ?? 0) + 1;
      logp(s, `소련: 스탈린그라드 노동자 경보 부대를 ${hex}에 배치 (3.5g — ${w.stalingrad}/${STALINGRAD_WORKERS}). 도시 헥스를 떠날 수 없음`);
    },
    'worker-alert'(s, ctx, hex) {
      const bad = workerProblem(s, ctx.map, hex);
      if (bad) throw new RuleError(bad);
      const w = cbMarkers(s).workers!;
      const u: Unit = { ...structuredClone(w.template!), id: `worker-${s.nextId++}`, hex, dead: false };
      s.units.push(u);
      if (w.turn !== s.pos.turn) { w.turn = s.pos.turn; w.hexes = []; }
      (w.hexes ??= []).push(hex);
      logp(s, `소련: 노동자 경보 부대를 ${hex}에 배치 (3.5f — 지도 위 ${onMapWorkers(s).length}/${WORKER_LIMIT})`);
    },
  },
};
