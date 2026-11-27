// Case Blue + GBII 2.4 Fortresses — 추축의 요새 선언.
//   추축은 대도시·소도시가 있는 지역에서 보급선이 끊겼을 때 '요새'를 선언할 수 있다 (어느 때·어느 페이즈든).
//   요새는 그 도시 헥스에서 10헥스 안의 헥스만 포함한다. 보급선이 다시 이어지면 요새는 없어진다.
//   요새 안의 추축 유닛이 얻는 것:
//   1) 내부 비축을 억지로 다시 채우지 않아도 된다.
//   2) 포병이 내부 비축으로 포격할 수 있다.
//   3) 항공 기지마다 전투기 하나를 공짜로 정비한다.
//   4) 방어 전투 보급이 공짜다 (내부 비축도 쓰지 않는다).
// 넣은 것: 선언·해제, 4) 공짜 방어 보급(엔진 훅 freeDefenseSupply), 3) 전투기 하나 공짜 정비(엔진 훅 freeRefit).
//   1)은 보급 페이즈의 '보급 제외'로 플레이어가 직접 한다.
// 가정: 선언하려면 그 도시에서 10헥스 안에 보급선이 끊긴 추축 전투 유닛이 있어야 한다. 요새의 효과는 쓸 때마다 다시 본다 —
//   도시 헥스의 추축 유닛에게 보급선이 다시 이어져 있으면 그 요새는 그 자리에서 없어지고 효과도 없다.
//   공짜 정비는 그 기지에서 전투기 하나만 정비할 때 (여럿을 한꺼번에 정비하면 평소대로 1T).
//   Kor 대대: 요새가 선언돼 있으면 독일은 (3)-3-3 Kor 대대(531·550·580·585·593)를 보급선이 끊긴 독일 HQ의 헥스에 하나씩 줄 수 있다
//   (HQ마다 하나). 끊긴 HQ에 하나 줄 때마다 보급선이 이어진 HQ에도 하나 줄 수 있다. 이미 지도에 있는 대대는 다시 주지 않는다.
// 아직 안 넣은 것: 2) 포병의 내부 비축 포격, 요새 범위의 지도 표시.

import type { GameRules, GameState } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import { hexDistance, type HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { inTraceSupply } from '../../engine/supply';
import { isFighter, type Unit } from '../../engine/units';
import { cbMarkers, cbPeek } from './state';
import type { CbCtx, CbFeature } from './feature';

export const FORTRESS_RANGE = 10;
const isCity = (map: MapData, hex: HexId): boolean => { const k = map.hex(hex)?.features.settlement; return k === 'majorCity' || k === 'minorCity'; };
const axisCombat = (s: GameState): Unit[] => s.units.filter((u) => u.side === 'axis' && !u.dead && !!u.hex && !u.hex.startsWith('box:') && u.kind !== 'transport');

/** 보급선이 이어져 있는가 (타이틀 규칙이 늘 보급으로 치는 유닛 포함) */
const traced = (s: GameState, ctx: CbCtx, u: Unit): boolean => !!ctx.rules.alwaysSupplied?.(s, ctx.map, u) || inTraceSupply(s, ctx, u);
export const fortresses = (s: GameState): HexId[] => cbPeek(s)?.fortresses ?? [];
/** 이 헥스가 선언된 요새 안인가 (그 요새의 도시 헥스, 아니면 null) */
export function fortressOf(s: GameState, hex: HexId): HexId | null {
  return fortresses(s).find((c) => hexDistance(c, hex) <= FORTRESS_RANGE) ?? null;
}

/** 지금 이 도시에 요새를 선언하지 못하는 이유 (null = 가능) */
export function fortressProblem(s: GameState, ctx: CbCtx, hex: HexId): string | null {
  if (!isCity(ctx.map, hex)) return '대도시·소도시 헥스에서만 선언 (2.4)';
  if (fortresses(s).includes(hex)) return '이미 요새로 선언한 도시';
  const near = axisCombat(s).filter((u) => hexDistance(hex, u.hex!) <= FORTRESS_RANGE);
  if (!near.length) return `이 도시에서 ${FORTRESS_RANGE}헥스 안에 추축 유닛이 없음 (2.4)`;
  if (!near.some((u) => !traced(s, ctx, u))) return '보급선이 끊긴 추축 유닛이 있어야 요새를 선언할 수 있음 (2.4)';
  return null;
}

/** 요새가 아직 살아 있는지 본다: 도시 헥스의 추축 유닛에게 보급선이 이어져 있으면 요새를 없앤다. 반환 = 살아 있는가 */
function alive(s: GameState, ctx: CbCtx, city: HexId): boolean {
  const here = axisCombat(s).filter((u) => u.hex === city);
  if (here.length && here.some((u) => traced(s, ctx, u))) {
    cbMarkers(s).fortresses = fortresses(s).filter((c) => c !== city);
    logp(s, `2.4 요새 ${city}: 보급선이 다시 이어져 요새가 없어짐`);
    return false;
  }
  return true;
}

/** 2.4 4): 요새 안에서 방어하면 방어 전투 보급이 공짜 (엔진 훅). 공짜면 알림 글 */
export const fortressFreeDefense: NonNullable<GameRules['freeDefenseSupply']> = (s, ctx, defenders) => {
  const d = defenders[0];
  if (!d || d.side !== 'axis' || !d.hex) return null;
  const city = fortressOf(s, d.hex);
  if (!city || !alive(s, ctx, city) || defenders.some((u) => traced(s, ctx, u))) return null;
  return `요새(${city}) 안 — 방어 전투 보급 공짜 (2.4 4)`;
};

/** 2.4 3): 요새 안의 항공 기지는 전투기 하나를 공짜로 정비 (엔진 훅) */
export const fortressFreeRefit: NonNullable<GameRules['freeRefit']> = (s, ctx, side, base, planes) => {
  if (side !== 'axis' || planes.length !== 1 || !isFighter(planes[0]!)) return null;
  const city = fortressOf(s, base);
  if (!city || !alive(s, ctx, city)) return null;
  return `요새(${city}) 안 — 전투기 하나 공짜 정비 (2.4 3)`;
};

export const KOR_BNS = ['Ge 531 Koruck Bn', 'Ge 550 Koruck Bn', 'Ge 580 Koruck Bn', 'Ge 585 Koruck Bn', 'Ge 593 Koruck Bn'];
/** 아직 줄 수 있는 Kor 대대 (지도에 살아 있지 않은 것) */
export function korAvailable(s: GameState): string[] {
  const tpl = cbPeek(s)?.kor?.tpl ?? {};
  return KOR_BNS.filter((n) => tpl[n] && !s.units.some((u) => u.name === n && !u.dead && (!!u.hex || u.arrivesTurn !== undefined)));
}
const germanHq = (s: GameState, hex: HexId): Unit | undefined => s.units.find((u) => u.side === 'axis' && !u.dead && u.hex === hex && u.kind === 'hq' && u.name.startsWith('Ge '));
/** 지금 이 헥스의 독일 HQ에 Kor 대대를 못 주는 이유 (null = 가능) */
export function korProblem(s: GameState, ctx: CbCtx, hex: HexId): string | null {
  const k = cbPeek(s)?.kor;
  if (!k) return '이 판에는 Kor 대대가 없음';
  if (!fortresses(s).length) return '요새가 선언돼 있어야 함 (2.4)';
  const hq = germanHq(s, hex);
  if (!hq) return '독일 HQ가 있는 헥스에만 (2.4)';
  if (k.hq.includes(hq.id)) return '이 HQ는 이미 Kor 대대를 받았음 — HQ마다 하나 (2.4)';
  if (!korAvailable(s).length) return '줄 수 있는 Kor 대대가 없음 (다섯 개)';
  if (traced(s, ctx, hq) && k.linked >= k.cut) return '보급선이 이어진 HQ에는, 끊긴 HQ에 준 수만큼만 줄 수 있음 (2.4)';
  return null;
}

export const fortressFeature: CbFeature = {
  name: '2.4 요새',
  hexActions(s, map, hex) {
    const inside = fortressOf(s, hex);
    const info: Array<{ id: string; label: string; title?: string; disabled?: string }> = inside ? [{ id: 'fortress-info', label: `요새(${inside}) 안`, title: '추축 유닛: 방어 전투 보급 공짜, 기지마다 전투기 하나 공짜 정비, 내부 비축을 억지로 채우지 않아도 됨 (2.4)', disabled: '표시' }] : [];
    // Kor 대대: 요새가 있고 이 헥스에 아직 받지 않은 독일 HQ가 있으면 (보급선 조건은 누를 때 본다)
    const k = cbPeek(s)?.kor, hq = germanHq(s, hex);
    if (k && hq && fortresses(s).length && !k.hq.includes(hq.id) && korAvailable(s).length) info.push({ id: 'fortress-kor', label: `Kor 대대 지급 (남은 ${korAvailable(s).length})`, title: '요새 선언에 따라 이 독일 HQ의 헥스에 (3)-3-3 Kor 대대 하나 — 보급선이 끊긴 HQ마다 하나, 끊긴 HQ에 준 수만큼 이어진 HQ에도 (2.4)' });
    if (fortresses(s).includes(hex)) return [...info.filter((x) => x.id !== 'fortress-info'), { id: 'fortress-end', label: '요새 해제', title: '이 도시의 요새 선언을 거둔다 (보급선이 다시 이어지면 요새는 없어진다, 2.4)' }];
    if (!isCity(map, hex) || !axisCombat(s).some((u) => hexDistance(hex, u.hex!) <= FORTRESS_RANGE)) return info;
    return [...info, { id: 'fortress', label: '요새 선언 (추축)', title: `이 도시에서 ${FORTRESS_RANGE}헥스 안을 요새로 — 보급선이 끊긴 추축 유닛이 있어야 함. 방어 전투 보급 공짜, 기지마다 전투기 하나 공짜 정비 (2.4)` }];
  },
  actions: {
    fortress(s, ctx, hex) {
      const bad = fortressProblem(s, ctx, hex);
      if (bad) throw new RuleError(bad);
      (cbMarkers(s).fortresses ??= []).push(hex);
      logp(s, `추축: ${hex}에 요새 선언 (2.4) — ${FORTRESS_RANGE}헥스 안의 추축 유닛은 방어 전투 보급 공짜, 기지마다 전투기 하나 공짜 정비, 내부 비축 재비축은 선택`);
    },
    'fortress-kor'(s, ctx, hex) {
      const bad = korProblem(s, ctx, hex);
      if (bad) throw new RuleError(bad);
      const k = cbMarkers(s).kor!, hq = germanHq(s, hex)!;
      const name = korAvailable(s)[0]!;
      const cut = !traced(s, ctx, hq);
      s.units = s.units.filter((u) => !(u.name === name && u.dead)); // 죽은 같은 이름의 카운터는 치우고 새로 놓는다
      s.units.push({ ...structuredClone(k.tpl[name]!), id: `kor-${s.nextId++}`, hex, dead: false });
      k.hq.push(hq.id);
      if (cut) k.cut += 1; else k.linked += 1;
      logp(s, `추축: ${name}를 ${hq.name}(${hex})에 지급 (2.4 요새 — 보급선이 ${cut ? '끊긴' : '이어진'} HQ)`);
    },
    'fortress-end'(s, _ctx, hex) {
      if (!fortresses(s).includes(hex)) throw new RuleError('요새로 선언한 도시가 아님');
      cbMarkers(s).fortresses = fortresses(s).filter((c) => c !== hex);
      logp(s, `추축: ${hex}의 요새 해제 (2.4)`);
    },
  },
};
