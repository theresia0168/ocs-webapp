// Case Blue + GBII 4.5 Stalin and the Government.
//   - 스탈린(과 정부)은 모스크바 크렘린에서 시작한다. 보통 이동은 못 하고, 소련이 철도 수송량 5 SP를 써서 도시 헥스에서 도시 헥스로 피난시킬 수 있다.
//     피난할 때마다 독일이 전략 승리 점수 1점.
//   - 전투력이 없고 보급도 쓰지 않는다. 독일 공격 가능 유닛이 그 헥스에 들어가면 포획.
//   - 유닛 재건 때 사령부 노릇을 할 수 있다 (stalinRebuildHq — 엔진 훅 rebuildHqHexes. 보충표의 포병·싼 소총 사단 재건은 repls.ts가 같은 헥스를 본다).
// 스탈린은 유닛이 아니라 이 타이틀 상태(s.cb.stalin)와 지도 마커로 둔다 — 엔진의 이동·전투·보급이 건드리지 않게.

import type { GameRules, GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { logp, notify, RuleError } from '../../engine/game';
import { enemyZoc } from '../../engine/movement';
import { currentStep, phasingSide } from '../../engine/sequence';
import { cbOutsideArea, cbStalinHex } from './area';
import { cbMarkers, cbPeek, setCbMapMarkers } from './state';
import type { CbFeature } from './feature';

export const STALIN_RAIL_COST = 5;

/** 4.5: 스탈린은 소련 유닛을 재건할 때 사령부 노릇을 한다 (엔진 훅 rebuildHqHexes) */
export const stalinRebuildHq: NonNullable<GameRules['rebuildHqHexes']> = (s, side) => {
  const hex = side === 'allied' ? cbStalinHex(s) : null;
  return hex ? [{ hex, name: '스탈린 (4.5)' }] : [];
};
const IMAGE = 'GB2_10_22_S3-R03-C06.png';

/** 스탈린 마커를 지도에 (포획·지도 밖이면 지운다) */
export function syncStalinMarker(s: GameState): void {
  const st = cbPeek(s)?.stalin;
  setCbMapMarkers(s, 'Stalin', st?.hex && !st.captured && !st.offMap ? [{ hex: st.hex, image: IMAGE, side: 'allied', label: 'Stalin' }] : []);
}

const isCity = (map: MapData, hex: HexId) => { const k = map.hex(hex)?.features.settlement; return k === 'majorCity' || k === 'minorCity'; };
const axisAttackerAt = (s: GameState, hex: HexId) => s.units.some((u) => u.side === 'axis' && u.hex === hex && !u.dead && (u.kind === 'combat' || u.kind === 'artillery') && (u.faces.combat ?? u.faces.move).attackCapable);

// 스탈린의 헥스에서 철도로 이어진 헥스 (피난은 철도로만 — 적 유닛·적 ZOC·적이 차지한 헥스는 지나지 못한다, 13.3e와 같게). 같은 상태에서는 한 번만 센다
const railMemo = new WeakMap<GameState, { from: HexId; reached: Set<HexId> }>();
function railFrom(s: GameState, map: MapData, from: HexId): Set<HexId> {
  const m = railMemo.get(s);
  if (m && m.from === from) return m.reached;
  const zoc = enemyZoc(s, map, 'allied');
  const enemy = new Set(s.units.filter((u) => u.side === 'axis' && !u.dead && !!u.hex).map((u) => u.hex!));
  const blocked = (h: HexId) => zoc.has(h) || enemy.has(h) || s.control[h] === 'axis' || cbOutsideArea(h, s); // 이 판이 쓰지 않는 지도로는 못 지난다
  const reached = new Set<HexId>([from]), q = [from];
  while (q.length) {
    const h = q.pop()!;
    for (const n of map.neighbors(h)) {
      if (reached.has(n) || !map.side(h, n)?.railroad || blocked(n)) continue;
      reached.add(n); q.push(n);
    }
  }
  railMemo.set(s, { from, reached });
  return reached;
}

/** 피난을 못 하는 이유 (null = 가능) */
export function evacuateProblem(s: GameState, map: MapData, railLeft: number, to: HexId): string | null {
  const st = cbPeek(s)?.stalin;
  if (!st?.hex || st.captured || st.offMap) return '스탈린이 지도에 없음';
  if (phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'mv.move') return '소련 이동 단계에만 (철도 수송)';
  if (to === st.hex) return '이미 이 헥스에 있음';
  if (!isCity(map, to)) return '도시 헥스로만 피난 (4.5)';
  if (cbOutsideArea(to, s)) return '이 시나리오가 쓰지 않는 지도의 헥스';
  if (s.units.some((u) => u.side === 'axis' && u.hex === to && !u.dead)) return '추축 유닛이 있는 헥스';
  if (!railFrom(s, map, st.hex).has(to)) return `${st.hex}에서 철도로 이어지지 않음 — 피난은 철도로만, 적 유닛·적 ZOC·적이 차지한 헥스는 지나지 못함 (4.5)`;
  if (railLeft < STALIN_RAIL_COST) return `철도 수송량 부족: ${STALIN_RAIL_COST} SP 필요, 남은 ${railLeft}`;
  return null;
}

/** 포획 확인: 독일 공격 가능 유닛이 스탈린의 헥스에 있으면 */
function checkCapture(s: GameState): string[] {
  const st = cbPeek(s)?.stalin;
  if (!st?.hex || st.captured || st.offMap || !axisAttackerAt(s, st.hex)) return [];
  st.captured = true;
  syncStalinMarker(s);
  logp(s, `4.5 스탈린 포획: 독일 공격 가능 유닛이 ${st.hex}에 들어감`);
  return [`스탈린 포획 (4.5): 독일 공격 가능 유닛이 ${st.hex}에 들어감`, '· 승리 점수는 없음 — 독일의 자랑거리일 뿐 (4.5)'];
}

export const stalinFeature: CbFeature = {
  name: '4.5 스탈린과 정부',
  afterWeather: (s) => checkCapture(s),
  beforeArrivals: (s) => checkCapture(s),
  hexActions(s, map, hex) {
    const st = cbPeek(s)?.stalin;
    if (!st?.hex || st.captured || st.offMap || phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'mv.move') return [];
    // 스탈린의 헥스에서: 지도 밖으로 피난 (조건은 실행할 때 본다 — 여기서는 규칙 객체가 없어 보급원을 모른다)
    if (hex === st.hex) return [{ id: 'stalin-off', label: `스탈린을 지도 밖으로 피난 (철도 ${STALIN_RAIL_COST} SP)`, title: `지도 가장자리의 소련 보급원까지 철도로 이어져 있어야 한다. 지도 밖으로 나가면 돌아오지 않는다 — 포획되지 않지만 재건의 사령부 노릇도 못 한다. 독일 전략 승리 점수 +1 (4.5)` }];
    if (!isCity(map, hex) || cbOutsideArea(hex, s)) return [];
    // 철도 수송량은 실행할 때 다시 본다 (여기서는 규칙 객체가 없어 남은 양을 모른다)
    const bad = evacuateProblem(s, map, Infinity, hex);
    return [{ id: 'stalin', label: `스탈린을 이 도시로 피난 (철도 ${STALIN_RAIL_COST} SP)`, title: `지금 ${st.hex}. 도시 헥스에서 도시 헥스로 철도로만. 피난할 때마다 독일 전략 승리 점수 +1 (4.5)`, disabled: bad ?? undefined }];
  },
  actions: {
    'stalin-off'(s, ctx, hex) {
      const st = cbMarkers(s).stalin;
      if (!st?.hex || st.captured || st.offMap || hex !== st.hex) throw new RuleError('스탈린이 이 헥스에 없음');
      if (phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'mv.move') throw new RuleError('소련 이동 단계에만 (철도 수송)');
      const reached = railFrom(s, ctx.map, st.hex);
      if (!ctx.rules.supplySources(s, ctx.map, 'allied').some((h) => reached.has(h))) throw new RuleError(`${st.hex}에서 지도 가장자리의 소련 보급원까지 철도로 이어지지 않음 — 지도 밖으로 피난할 수 없음 (4.5)`);
      const left = ctx.rules.railCap(s, 'allied') - s.railCapUsed.allied;
      if (left < STALIN_RAIL_COST) throw new RuleError(`철도 수송량 부족: ${STALIN_RAIL_COST} SP 필요, 남은 ${left}`);
      s.railCapUsed.allied += STALIN_RAIL_COST;
      st.offMap = true;
      st.evacuations = (st.evacuations ?? 0) + 1;
      syncStalinMarker(s);
      logp(s, `소련: 스탈린과 정부를 지도 밖으로 피난 (${st.hex}에서, 철도 수송량 ${STALIN_RAIL_COST} SP, 4.5) — 독일 전략 승리 점수 +1 (누적 ${st.evacuations})`);
      notify(s, '스탈린 피난 (4.5)', [`${st.hex} → 지도 밖 · 철도 수송량 ${STALIN_RAIL_COST} SP 사용`, `독일 전략 승리 점수 +1 (피난 누적 ${st.evacuations}회)`, '스탈린은 돌아오지 않는다 — 포획되지 않지만 재건의 사령부 노릇도 못 함'], 'warn');
    },
    stalin(s, ctx, hex) {
      const left = ctx.rules.railCap(s, 'allied') - s.railCapUsed.allied;
      const bad = evacuateProblem(s, ctx.map, left, hex);
      if (bad) throw new RuleError(bad);
      const st = cbMarkers(s).stalin!;
      const from = st.hex;
      s.railCapUsed.allied += STALIN_RAIL_COST;
      st.hex = hex;
      st.evacuations = (st.evacuations ?? 0) + 1;
      syncStalinMarker(s);
      logp(s, `소련: 스탈린과 정부 피난 ${from} → ${hex} (철도 수송량 ${STALIN_RAIL_COST} SP, 4.5) — 독일 전략 승리 점수 +1 (누적 ${st.evacuations})`);
      notify(s, '스탈린 피난 (4.5)', [`${from} → ${hex} · 철도 수송량 ${STALIN_RAIL_COST} SP 사용`, `독일 전략 승리 점수 +1 (피난 누적 ${st.evacuations}회)`], 'warn');
    },
  },
};
