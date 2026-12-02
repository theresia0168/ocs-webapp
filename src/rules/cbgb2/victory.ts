// Case Blue + GBII 4.6 GBII 독립 플레이 승리 점수: 독일만 점수를 센다 — 가진 도시의 지도 점수 합.
// 시나리오마다 '독일 VP 합계가 N보다 크면 독일 승리' (src/scenarios/cbgb2.ts의 승리 조건 글에서 N을 읽는다).
// 헥스 점유로 가리는 시나리오(6.1)는 시나리오의 hexVictory를 읽어 판정한다.
// EatG·Case Blue 지도를 쓰는 캠페인은 5.0 전략 승리 (strategic.ts).
// 스탈린 피난의 독일 +1은 전략 승리 점수(5.0)라 strategic.ts가 센다. 포획은 점수가 없다 (4.5 '자랑거리').
// 아직 안 넣은 것: 선택 규칙 비용.

import type { GameRules, GameState } from '../../engine/game';
import { logp } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { enemyZoc } from '../../engine/movement';
import { inTraceSupply, supplyCoverage } from '../../engine/supply';
import type { Side, Unit } from '../../engine/units';
import { axisVpCities, holder, updateControl } from './control';
import { cbMarkers, cbPeek, cbScenario } from './state';
import type { CbFeature } from './feature';
import { strategicAtTurnEnd, strategicTotals, usesStrategic } from './strategic';

/** 시나리오 승리 조건 글에서 기준 점수 */
function threshold(s: GameState): number | null {
  for (const line of s.scenario?.victory ?? []) {
    const m = /VP 합계가 (\d+)보다 크면/.exec(line);
    if (m) return Number(m[1]);
  }
  return null;
}

/** 이 판이 4.6으로 승패를 가리는가: GBII 지도만 쓰는 시나리오 */
const usesGbVp = (s: GameState): boolean => { const sets = cbScenario(s)?.mapSets; return !!sets && sets.length === 1 && sets[0] === 'GBII'; };

/** 그 헥스에 있는 이 진영의 공격 가능 유닛 */
const attackersAt = (s: GameState, side: Side, hex: HexId) => s.units.filter((u) => u.side === side && u.hex === hex && !u.dead && (u.kind === 'combat' || u.kind === 'artillery') && (u.faces.combat ?? u.faces.move).attackCapable);

/** 헥스 점유 승리 (시나리오의 hexVictory) */
function hexVictory(s: GameState, ctx: { map: MapData; rules: GameRules }): { lines: string[]; verdict: string; winner: Side | 'draw' } {
  const hv = cbScenario(s)!.hexVictory!;
  const short = (h: HexId) => h.replace(/^CB /, '');
  const axisOk: HexId[] = [], axisMiss: HexId[] = [], sovietOn: HexId[] = [];
  for (const h of hv.axisAll) {
    if (attackersAt(s, 'axis', h).some((u) => inTraceSupply(s, ctx, u))) axisOk.push(h); else axisMiss.push(h);
    if (attackersAt(s, 'allied', h).length) sovietOn.push(h);
  }
  const cityHeld = hv.city.hexes.every((h) => holder(s, h) === 'allied');
  const german = axisMiss.length === 0;
  const soviet = !german && sovietOn.length > 0 && cityHeld;
  return {
    lines: [
      `독일: 보급선 있는 공격 가능 유닛이 차지한 목표 ${axisOk.length}/${hv.axisAll.length}${axisMiss.length ? ` — 못 차지한 곳 ${axisMiss.map(short).join(', ')}` : ''}`,
      `소련: 공격 가능 유닛이 있는 목표 ${sovietOn.length ? sovietOn.map(short).join(', ') : '없음'} · ${hv.city.name} ${cityHeld ? '소련이 가짐' : '소련이 못 가짐'}`,
      '게임 끝의 상태로 판정 (지금 상태 기준으로 보인 것). 선택 규칙을 쓰면 추가 헥스도 직접 확인',
    ],
    verdict: german ? '독일 승리' : soviet ? '소련 승리' : '무승부',
    winner: german ? 'axis' as const : soviet ? 'allied' as const : 'draw' as const,
  };
}

/** 도시 보유 승리 (시나리오의 cityVictory) */
function cityVictory(s: GameState): { lines: string[]; verdict: string; winner: Side } {
  const cv = cbScenario(s)!.cityVictory!;
  const held = cv.axisAll.filter((c) => c.hexes.every((h) => holder(s, h) === 'axis'));
  const miss = cv.axisAll.filter((c) => !held.includes(c));
  return {
    lines: [
      `독일이 가진 목표 도시 ${held.length}/${cv.axisAll.length}: ${held.map((c) => c.name).join(', ') || '없음'}${miss.length ? ` — 못 가진 곳 ${miss.map((c) => c.name).join(', ')}` : ''}`,
      '게임 끝의 상태로 판정 (지금 상태 기준으로 보인 것). 도시의 모든 헥스를 가져야 하고, 주인은 턴 시작과 증원 페이즈에 확인한 것',
    ],
    verdict: miss.length ? '소련 승리' : '독일 승리',
    winner: miss.length ? 'allied' as const : 'axis' as const,
  };
}

// ---------------- 공격하다 잃은 RE (placeVp.attackLoss — 6.2: 추축 3 RE마다 −1) ----------------
// 전투를 선언할 때 공격 유닛의 RE를 적어 두고, 다음 전투 선언이나 단계가 바뀔 때 그 유닛들이 잃은 RE를 더한다.
// 가정: 한 스텝 = 1 RE (여러 스텝 유닛), 한 스텝 유닛은 제거될 때 제 RE. 공격 유닛이 그 전투의 후퇴로 잃은 것도 센다.
const reNow = (u: Unit): number => (u.dead ? 0 : u.steps > 1 ? Math.max(0, u.re - u.stepsLost) : u.re);
function attackLossOpen(s: GameState): number {
  let n = 0;
  for (const o of cbPeek(s)?.attackLoss?.open ?? []) { const u = s.units.find((x) => x.id === o.id); n += Math.max(0, o.re - (u ? reNow(u) : 0)); }
  return n;
}
/** 열어 둔 공격의 손실을 합계에 넣고 닫는다 */
function attackLossSettle(s: GameState): void {
  const al = cbPeek(s)?.attackLoss;
  if (!al?.open?.length) return;
  const lost = attackLossOpen(s);
  const st = cbMarkers(s).attackLoss!;
  st.re += lost; st.open = [];
  if (lost) logp(s, `승리 점수: 공격하다 잃은 RE ${lost} (합계 ${st.re})`);
}
/** 전투 선언 때 (엔진 훅 onCombatDeclared에서 부른다): 그 진영의 공격이면 공격 유닛의 RE를 적어 둔다 */
export function attackLossDeclared(s: GameState, attackers: Unit[]): void {
  const cfg = cbScenario(s)?.placeVp?.attackLoss;
  if (!cfg || !attackers.length || attackers[0]!.side !== cfg.side) return;
  attackLossSettle(s);
  const st = (cbMarkers(s).attackLoss ??= { re: 0 });
  st.open = attackers.map((u) => ({ id: u.id, re: reNow(u) }));
}
/** 지금까지 공격하다 잃은 RE (열려 있는 공격 포함) */
export const attackLossRe = (s: GameState): number => (cbPeek(s)?.attackLoss?.re ?? 0) + attackLossOpen(s);

/**
 * 자동 승리 (placeVp.autoWin — 6.2: 소련이 하리코프를 점령하거나, 하리코프에서 나가는 철도를 보급선 있는 유닛으로 모두 차지).
 * 가정: '점령' = 도시의 모든 헥스를 그 진영이 차지 (마지막으로 들어간 쪽). '나가는 철도를 모두 차지' = 도시 헥스에서 철도를 따라
 *   어느 진영의 보급원(지도 가장자리)에도 닿지 못함 — 보급선 있는 그 진영 전투 유닛이 있는 헥스는 지나지 못한다고 보고 따진다.
 * 돌려주는 것: 자동 승리의 이유 (없으면 null)
 */
export function autoWinReason(s: GameState, ctx: { map: MapData; rules: GameRules }): string | null {
  const aw = cbScenario(s)?.placeVp?.autoWin;
  if (!aw) return null;
  const who = aw.side === 'axis' ? '독일' : '소련';
  if (aw.hexes.every((h) => holder(s, h) === aw.side)) return `${who}이 ${aw.name}의 모든 헥스를 차지`;
  const cov = supplyCoverage(s, ctx, aw.side);
  const block = new Set<HexId>();
  for (const u of s.units) if (u.side === aw.side && !u.dead && u.hex && (u.kind === 'combat' || u.kind === 'artillery' || u.kind === 'hq') && inTraceSupply(s, ctx, u, cov)) block.add(u.hex);
  const goals = new Set<HexId>([...ctx.rules.supplySources(s, ctx.map, 'axis'), ...ctx.rules.supplySources(s, ctx.map, 'allied')]);
  const seen = new Set<HexId>(aw.hexes.filter((h) => !block.has(h))), q = [...seen];
  let rails = false;
  while (q.length) {
    const h = q.pop()!;
    if (goals.has(h)) return null; // 열린 철도가 하나라도 있다
    for (const n of ctx.map.neighbors(h)) {
      if (!ctx.map.side(h, n)?.railroad) continue;
      rails = true;
      if (seen.has(n) || block.has(n)) continue;
      seen.add(n); q.push(n);
    }
  }
  return rails || !seen.size ? `${who}이 보급선 있는 유닛으로 ${aw.name}에서 나가는 철도를 모두 차지` : null;
}

/** 차지한 곳으로 세는 승리 점수 (시나리오의 placeVp) — 자동으로 셀 수 있는 부분만 */
export function placeVpCount(s: GameState, ctx: { map: MapData; rules: GameRules }): { vp: Record<Side, number>; lines: string[] } {
  const pv = cbScenario(s)!.placeVp!;
  const vp: Record<Side, number> = { axis: 0, allied: 0 };
  const lines: string[] = [];
  for (const side of ['allied', 'axis'] as const) {
    const cov = supplyCoverage(s, ctx, side);
    const got: string[] = [];
    // 둘러싸기 (surround): 보급선 있는 그 진영 유닛이 있는 헥스와, 그 유닛들의 ZOC — 필요할 때 한 번만 센다
    let ring: { on: Set<HexId>; zoc: Set<HexId> } | null = null;
    const ringOf = () => {
      if (ring) return ring;
      const mine = s.units.filter((u) => u.side === side && !u.dead && !!u.hex && inTraceSupply(s, ctx, u, cov));
      const other = side === 'axis' ? 'allied' as const : 'axis' as const;
      return (ring = { on: new Set(mine.map((u) => u.hex!)), zoc: enemyZoc({ ...s, units: [...mine, ...s.units.filter((u) => u.side === other)] }, ctx.map, other) });
    };
    for (const p of pv.sides[side]) {
      let n = 0;
      for (const h of p.hexes) {
        const here = s.units.filter((u) => u.side === side && u.hex === h && !u.dead && (u.kind === 'combat' || u.kind === 'artillery' || u.kind === 'hq'));
        if (!here.length) {
          if (p.surround) { const r = ringOf(), nb = ctx.map.neighbors(h).filter((x) => ctx.map.isLand(x)); if (nb.length && nb.every((x) => r.on.has(x) || r.zoc.has(x))) n += p.surround; }
          continue;
        }
        n += here.some((u) => inTraceSupply(s, ctx, u, cov)) ? p.vp : p.noTrace ?? 0;
      }
      if (n) { vp[side] += n; got.push(`${p.name} ${n}`); }
    }
    lines.push(`${side === 'axis' ? '독일' : '소련'} ${vp[side]} VP (차지한 곳만 센 부분 합계): ${got.join(', ') || '없음'}`);
  }
  // 한 번이라도 점령한 헥스 (끝까지 지킬 필요 없음) — placeVpFeature가 단계마다 적어 둔 것
  if (pv.taken) {
    const got = (cbPeek(s)?.takenVp ?? []).filter((h) => pv.taken!.hexes.includes(h));
    vp[pv.taken.side] += got.length * pv.taken.vp;
    lines.push(`${pv.taken.side === 'axis' ? '독일' : '소련'} +${got.length * pv.taken.vp} VP: 시나리오 동안 점령한 ${pv.taken.name} 헥스 ${got.length}/${pv.taken.hexes.length} (끝까지 지킬 필요 없음)`);
  }
  // 6.2: 24 전차 군단을 증원 페이즈에 값을 치르고 들여왔으면 소련 −2
  if (cbPeek(s)?.tk24?.used === 'bought') { vp.allied -= 2; lines.push('소련 −2 VP: 24 전차 군단을 증원 페이즈에 투입'); }
  if (pv.attackLoss) {
    const re = attackLossRe(s), n = Math.floor(re / pv.attackLoss.per) * pv.attackLoss.vp;
    vp[pv.attackLoss.side] += n;
    lines.push(`${pv.attackLoss.side === 'axis' ? '독일' : '소련'} ${n} VP: 공격하다 잃은 ${re} RE (${pv.attackLoss.per} RE마다 ${pv.attackLoss.vp})`);
  }
  lines.push('앱이 세지 않는 항목 (위 점수에 들어 있지 않음):', ...pv.manual.map((m) => `· ${m}`));
  return { vp, lines };
}

/**
 * 시나리오 동안 '한 번이라도 점령'으로 세는 헥스를 단계마다 확인해 적어 둔다 (끝까지 지킬 필요가 없어, 게임 끝의 상태만 봐서는 셀 수 없다).
 * 가정: 점령 = 그 진영의 전투·포병·HQ 유닛이 그 헥스에 있음. 한 단계 안에서 들어갔다 나온 것은 잡지 못한다.
 */
export const placeVpFeature: CbFeature = {
  name: '시나리오 승리 점수 — 한 번이라도 점령한 헥스',
  onStepEnter(s) {
    attackLossSettle(s);
    const t = cbScenario(s)?.placeVp?.taken;
    if (!t) return;
    const got = cbPeek(s)?.takenVp ?? [];
    const fresh = t.hexes.filter((h) => !got.includes(h) && s.units.some((u) => u.side === t.side && u.hex === h && !u.dead && (u.kind === 'combat' || u.kind === 'artillery' || u.kind === 'hq')));
    if (!fresh.length) return;
    cbMarkers(s).takenVp = [...got, ...fresh];
    for (const h of fresh) logp(s, `승리 점수: ${t.side === 'axis' ? '독일' : '소련'}이 ${t.name} 헥스 ${h} 점령 — +${t.vp} VP (끝까지 지킬 필요 없음)`);
  },
};

/** 합본 시나리오의 구역별 독립 승리 조건을 지금 상태로 (시나리오의 areaVictory). 줄만 돌려준다 — 승패는 바꾸지 않는다 */
export function areaVictoryLines(s: GameState): string[] {
  const av = cbScenario(s)?.areaVictory;
  if (!av?.length) return [];
  const ko = (x: Side) => (x === 'axis' ? '독일' : '소련');
  const out = ['구역별 독립 승리 조건 (지금 세면 — 합본의 승패는 위의 전략 승리):'];
  for (const a of av) {
    const who = a.places.map((p) => { const h = new Set(p.hexes.map((x) => holder(s, x))); return { name: p.name, side: h.size === 1 ? [...h][0]! : null }; });
    const all = (x: Side) => who.every((w) => w.side === x);
    const verdict = a.rule === 'holdAll' ? (all('axis') ? '독일 승리' : all('allied') ? '소련 승리' : '무승부')
      : a.rule === 'sovietAll' ? (all('allied') ? '소련 승리' : '독일 승리') : null;
    out.push(`· ${a.area}: ${who.map((w) => `${w.name} ${w.side ? ko(w.side) : '나뉨'}`).join(', ')}${verdict ? ` → ${verdict}` : ''}${a.note ? ` (${a.note})` : ''}`);
  }
  return out;
}

export const cbVictory: NonNullable<GameRules['victory']> = {
  evaluate(s, ctx) {
    if (cbScenario(s)?.hexVictory) return hexVictory(s, ctx);
    if (cbScenario(s)?.cityVictory) return cityVictory(s);
    if (cbScenario(s)?.placeVp) {
      const c = placeVpCount(s, ctx);
      const aw = cbScenario(s)!.placeVp!.autoWin, why = autoWinReason(s, ctx);
      if (aw && why) return { lines: [`자동 승리 조건 충족: ${why} (게임 끝의 상태로 판정 — 지금 상태 기준)`, ...c.lines], verdict: `${aw.side === 'axis' ? '독일' : '소련'} 자동 승리`, winner: aw.side };
      return { lines: c.lines, verdict: `부분 합계 — 독일 ${c.vp.axis} : 소련 ${c.vp.allied} VP (앱이 세지 않는 항목 제외)` };
    }
    if (usesStrategic(s)) {
      // 5.0 전략 승리: 2점 이상 앞서야 승리
      const t = strategicTotals(s);
      const diff = t.axis - t.allied;
      const winner = diff >= 2 ? 'axis' as const : diff <= -2 ? 'allied' as const : 'draw' as const;
      return {
        lines: [...t.lines, '목표의 모든 헥스를 가진 쪽이 1 SVP, 상대보다 2점 이상 많아야 승리 (5.0). 주인은 턴 시작·증원 페이즈·턴 끝에 확인한 것', ...areaVictoryLines(s)],
        verdict: `${winner === 'axis' ? '독일 승리' : winner === 'allied' ? '소련 승리' : '무승부'} (독일 ${t.axis} : 소련 ${t.allied} SVP)`, winner,
      };
    }
    if (!usesGbVp(s)) return { lines: ['이 시나리오에는 자동 판정이 없음 — 승리 조건 글을 보세요'], verdict: '판정 없음' };
    const held = axisVpCities(s);
    const vp = held.reduce((n, c) => n + c.vp, 0);
    const need = threshold(s);
    const lines = [
      `독일 승리 점수 ${vp} (4.6): ${held.length ? held.map((c) => `${c.name} ${c.vp}`).join(', ') : '가진 도시 없음'}`,
      need === null ? '이 시나리오의 기준 점수를 읽지 못함 — 합계만 보임 (승패는 판정하지 않음)' : `기준: ${need}보다 크면 독일 승리`,
      '선택 규칙 비용과 스탈린 점수(4.5)는 포함하지 않음. 도시 주인은 턴 시작과 증원 페이즈에 확인한 것',
    ];
    // 눈금: 기준 점수의 두 배 폭 (기준이 한가운데)
    const scale = need === null ? undefined : { title: `4.6: ${need}보다 크면 독일 승리`, zones: [{ label: `≤${need} 소련`, cls: 'allied' as const }, { label: `${need + 1}+ 독일`, cls: 'axis' as const }], pos: (vp / (need * 2)) * 100 };
    return { lines, vp, scale, winner: need === null ? undefined : vp > need ? 'axis' as const : 'allied' as const, verdict: need === null ? `독일 ${vp}점` : vp > need ? `독일 승리 (${vp} > ${need})` : `소련 승리 (${vp} ≤ ${need})` };
  },
  // 턴 끝마다 도시 주인을 다시 확인하고, 12월 말이면 5.0 전략 승리 점수를 기록한다
  atTurnEnd(s, _ctx, ended) { updateControl(s); return strategicAtTurnEnd(s, ended); },
};
