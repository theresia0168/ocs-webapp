// Case Blue + GBII 3.5c Soviet Tank Corps Coordination.
//   소련 전차 군단은 모여 있어야 한다: 소련 이동 페이즈가 끝날 때, 지도 위의 군단 유닛이 서로 모두 인접(또는 같은 헥스)해야 한다.
//   못 지키면 그 군단의 모든 유닛(과 함께 쌓인 유닛)이 DG. 이 DG는 다시 모인 소련 이동 페이즈 끝에야 풀린다.
//   기병·기계화·공수 군단에는 적용하지 않는다.
// 엔진은 정리 페이즈에 DG를 풀기 때문에, 흩어진 군단의 DG는 단계가 바뀔 때마다 다시 건다.

import type { GameState } from '../../engine/game';
import { logp, notify } from '../../engine/game';
import { hexDistance } from '../../engine/hexgrid';
import { currentStep, phasingSide } from '../../engine/sequence';
import { onMap, type Unit } from '../../engine/units';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

/** 전차 군단 편제인가 ('3.Tk', '1.GdTk', '15.Tk(II)') */
export const isTankCorps = (formation: string | undefined): boolean => !!formation && /^\d+\.(Gd)?Tk(\(II\))?$/.test(formation);

/** 지도 위의 전차 군단 → 그 유닛들 (수송 유닛 제외) */
function corpsOnMap(s: GameState): Map<string, Unit[]> {
  const m = new Map<string, Unit[]>();
  for (const u of s.units) {
    if (u.side !== 'allied' || u.dead || !onMap(u) || u.kind === 'transport' || !isTankCorps(u.formation)) continue;
    (m.get(u.formation!) ?? m.set(u.formation!, []).get(u.formation!)!).push(u);
  }
  return m;
}

/** 군단이 모여 있는가: 모든 유닛이 서로 1헥스 안 */
export const compact = (units: Unit[]): boolean => units.every((a) => units.every((b) => hexDistance(a.hex!, b.hex!) <= 1));

/** 흩어진 군단의 유닛과 함께 쌓인 소련 전투 유닛을 DG로. 이 규칙이 DG로 만든 유닛을 적어 둔다 (이미 DG였던 유닛은 적지 않는다) */
function applyDg(s: GameState, units: Unit[]): void {
  const hexes = new Set(units.map((u) => u.hex!));
  const mine = new Set(cbMarkers(s).tankDgUnits ?? []);
  for (const u of s.units) {
    if (u.side !== 'allied' || u.dead || !u.hex || !hexes.has(u.hex) || u.kind === 'transport') continue;
    if (u.mode !== 'dg') { u.mode = 'dg'; mine.add(u.id); }
  }
  cbMarkers(s).tankDgUnits = [...mine];
}

/** 소련 이동 페이즈 끝의 검사 (상태를 고친다). 반환 = 새로 흩어진 군단, 다시 모인 군단 */
export function checkTankCorps(s: GameState): { broken: string[]; restored: string[] } {
  const st = cbMarkers(s);
  const was = new Set(st.tankDg ?? []);
  const now: string[] = [], broken: string[] = [], restored: string[] = [];
  for (const [f, units] of corpsOnMap(s)) {
    if (compact(units)) {
      if (was.has(f)) {
        restored.push(f);
        // 이 규칙으로 생긴 DG만 푼다: 흩어지기 전부터 DG였던 유닛은 그대로 둔다 (흩어진 동안 새로 받은 DG는 구분하지 못한다)
        const mine = new Set(st.tankDgUnits ?? []);
        for (const u of units) if (u.mode === 'dg' && mine.has(u.id)) u.mode = null;
      }
    } else {
      now.push(f);
      if (!was.has(f)) broken.push(f);
      applyDg(s, units);
    }
  }
  st.tankDg = now;
  // 흩어진 군단이 하나도 없으면, 함께 쌓였다가 DG가 된 다른 유닛도 풀고 목록을 비운다
  if (!now.length && st.tankDgUnits?.length) {
    const mine = new Set(st.tankDgUnits);
    for (const u of s.units) if (mine.has(u.id) && u.mode === 'dg') u.mode = null;
    st.tankDgUnits = [];
  }
  return { broken, restored };
}

function onStepEnter(s: GameState): void {
  // 소련 이동 페이즈가 끝나고 보급 페이즈로 들어설 때 검사
  if (phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'supply') {
    const r = checkTankCorps(s);
    if (r.broken.length) {
      logp(s, `3.5c 전차 군단 밀집: ${r.broken.join(', ')} — 유닛이 흩어져 군단 전체(와 함께 쌓인 유닛) DG`);
      notify(s, '소련 전차 군단이 흩어짐 (3.5c)', [`${r.broken.join(', ')}: 지도 위의 군단 유닛이 서로 모두 인접해 있지 않음 → 군단 전체와 함께 쌓인 유닛이 DG`, '다시 모인 소련 이동 페이즈 끝에야 풀림 (정리 페이즈에는 풀리지 않음)'], 'warn');
    }
    if (r.restored.length) logp(s, `3.5c 전차 군단 밀집: ${r.restored.join(', ')} — 다시 모여 DG 해제`);
    return;
  }
  // 그 밖의 단계: 흩어진 채인 군단의 DG를 유지한다 (엔진의 정리 페이즈가 풀어 버리므로)
  const flagged = cbPeek(s)?.tankDg;
  if (!flagged?.length) return;
  const corps = corpsOnMap(s);
  for (const f of flagged) { const units = corps.get(f); if (units) applyDg(s, units); }
}

export const tankCorpsFeature: CbFeature = { name: '3.5c 소련 전차 군단 밀집', onStepEnter };
