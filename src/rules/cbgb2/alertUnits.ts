// Case Blue + GBII 2.6e German Alert Units — 굴린 뒤 경보 대대와 Alarm KG HQ를 지도에 놓기.
//   굴림(대규모 공세가 시작된 뒤 추축의 첫 두 증원 페이즈에 2d6)은 massive.ts가 하고, 결과를 상태(cb.massive.alert)에 적어 둔다.
//   여기서는 그 수만큼 놓는다:
//   - 놓는 곳: 독일 HQ·추축 항공 기지·독일 유닛이 있는 마을/도시 헥스에서 3헥스 안. 한 '곳'에 하나씩
//     (HQ와 도시가 같은 헥스에 있으면 둘). 뻗어 나가는 길은 적이 있는 헥스나 금지 지형을 지나지 못한다.
//   - 지도 위 경보 대대는 동시에 20개까지 (GBII만 또는 Case Blue만 쓰면 7개). 없어진 대대는 다음 굴림 때 다시 나올 수 있다.
//   - 대규모 공세의 첫 턴에는 Alarm KG HQ 하나를 새로 놓은 경보 대대의 헥스에 더한다.
// 시나리오를 만들 때 카운터 둘을 본(template)으로 상태에 넣어 두고 복사해 놓는다 — 카운터 파일을 모른다.
// 가정: '금지 지형'은 전부 물인 헥스(바다·호수)로만 본다. 같은 헥스에 놓는 것은 3헥스 안에 안 쓴 '곳'이 남아 있으면 된다.
//   - 플레이어는 경보 대대를 언제든 스스로 치울 수 있다 (다음 굴림에 다시 쓰려고) — 그 헥스의 '경보 대대 치우기' 버튼.
// 가정: 치우는 것은 추축 플레이어 턴 중에, 전투가 진행 중이 아닐 때. 치운 대대는 데드 파일에 가지 않고 그냥 사라진다 (카운터가 풀로 돌아간다).

import type { GameState } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { currentStep, phasingSide } from '../../engine/sequence';
import type { Unit } from '../../engine/units';
import { cbMarkers, cbPeek, cbScenario } from './state';
import type { CbFeature } from './feature';

export const ALERT_RANGE = 3;
const isAlert = (u: Unit) => u.id.startsWith('alert-');
const liveAlerts = (s: GameState) => s.units.filter((u) => isAlert(u) && !u.dead && !!u.hex).length;
export const alertCap = (s: GameState): number => { const sets = cbScenario(s)?.mapSets ?? []; return sets.length === 1 && sets[0] !== 'EatG' ? 7 : 20; };

/** 이 헥스의 '곳'들: HQ·기지·독일이 있는 마을/도시 (열쇠 = 헥스|종류) */
function anchorsAt(s: GameState, map: MapData, hex: HexId): string[] {
  const here = s.units.filter((u) => u.hex === hex && !u.dead && u.side === 'axis' && (u.nationality ?? 'German') === 'German');
  const out: string[] = [];
  if (here.some((u) => u.kind === 'hq' && !u.id.startsWith('alarmkg-'))) out.push(`${hex}|hq`);
  if (s.airbases.some((b) => b.hex === hex && b.side === 'axis')) out.push(`${hex}|ab`);
  if (map.hex(hex)?.features.settlement && here.some((u) => u.kind !== 'transport')) out.push(`${hex}|town`);
  return out;
}

/** 이 헥스에서 3헥스 안(적 헥스·물을 지나지 않는 길)의 아직 안 쓴 '곳' 하나 — 가까운 것부터 */
export function freeAnchor(s: GameState, map: MapData, hex: HexId, used: readonly string[]): string | null {
  const enemy = new Set(s.units.filter((u) => u.side === 'allied' && !u.dead && u.hex).map((u) => u.hex!));
  const water = (h: HexId) => { const t = map.hex(h)?.terrains ?? []; return t.length > 0 && t.every((x) => x === 'sea' || x === 'lake'); };
  if (!map.hex(hex) || enemy.has(hex) || water(hex)) return null;
  let frontier = [hex];
  const seen = new Set<HexId>(frontier);
  for (let d = 0; d <= ALERT_RANGE; d++) {
    for (const h of frontier) { const a = anchorsAt(s, map, h).find((k) => !used.includes(k)); if (a) return a; }
    const next: HexId[] = [];
    for (const h of frontier) for (const n of map.neighbors(h)) if (!seen.has(n) && !enemy.has(n) && !water(n)) { seen.add(n); next.push(n); }
    frontier = next;
  }
  return null;
}

/** 지금 이 헥스에 경보 대대를 못 놓는 이유 (null = 가능) */
export function alertProblem(s: GameState, map: MapData, hex: HexId): string | null {
  const st = cbPeek(s), al = st?.massive?.alert;
  if (!st?.alertTpl) return '이 판에는 경보 대대가 없음';
  if (phasingSide(s.pos) !== 'axis' || currentStep(s.pos).id !== 'reinforcement') return '추축 증원 페이즈에만 (2.6e)';
  if (!al || al.turn !== s.pos.turn) return '이번 턴에는 경보 대대 굴림이 없음 — 대규모 공세가 시작된 뒤 첫 두 증원 페이즈에만 (2.6e)';
  if (al.left <= 0) return '이번 굴림으로 만들 수 있는 경보 대대를 다 놓았음 (2.6e)';
  if (liveAlerts(s) >= alertCap(s)) return `경보 대대는 지도 위 동시에 ${alertCap(s)}개까지 (2.6e)`;
  if (!freeAnchor(s, map, hex, al.anchors)) return '독일 HQ·추축 항공 기지·독일이 있는 마을/도시에서 3헥스 안이 아니거나, 그런 곳을 이번 굴림에 이미 다 썼음 (2.6e)';
  return null;
}

export const alertFeature: CbFeature = {
  name: '2.6e 독일 경보 부대 배치',
  hexActions(s, map, hex) {
    const al = cbPeek(s)?.massive?.alert;
    // 스스로 치우기: 추축 플레이어 턴 중 언제든
    const here = phasingSide(s.pos) === 'axis' && !s.pending ? s.units.filter((u) => isAlert(u) && !u.dead && u.hex === hex).length : 0;
    const remove = here ? [{ id: 'alert-remove', label: `경보 대대 치우기 (이 헥스 ${here}개 · 지도 위 ${liveAlerts(s)}/${alertCap(s)})`, title: '경보 대대 하나를 지도에서 치운다 — 다음 경보 대대 굴림 때 다시 나올 수 있다 (2.6e). 되돌릴 수 없음' }] : [];
    if (!cbPeek(s)?.alertTpl || !al || al.turn !== s.pos.turn || phasingSide(s.pos) !== 'axis' || currentStep(s.pos).id !== 'reinforcement') return remove;
    const out = [...remove];
    const bad = alertProblem(s, map, hex);
    if (al.left > 0) out.push({ id: 'alert-bn', label: `경보 대대 배치 (남은 ${al.left}개 · 지도 위 ${liveAlerts(s)}/${alertCap(s)})`, title: '독일 HQ·추축 항공 기지·독일이 있는 마을/도시에서 3헥스 안에 경보 대대 하나. 한 곳에 하나씩, 적 헥스를 지나 뻗지 못함 (2.6e)', ...(bad ? { disabled: bad } : {}) });
    if (al.kg && al.placed.includes(hex)) out.push({ id: 'alarm-kg', label: 'Alarm KG HQ 배치', title: '대규모 공세의 첫 턴: 새로 놓은 경보 대대의 헥스에 Alarm KG HQ 하나 (2.6e)' });
    return out;
  },
  actions: {
    'alert-remove'(s, _ctx, hex) {
      if (phasingSide(s.pos) !== 'axis' || s.pending) throw new RuleError('경보 대대는 추축 플레이어 턴 중, 전투가 진행 중이 아닐 때 치운다 (2.6e)');
      const i = s.units.findIndex((u) => isAlert(u) && !u.dead && u.hex === hex);
      if (i < 0) throw new RuleError('이 헥스에 경보 대대가 없음');
      const [u] = s.units.splice(i, 1);
      s.dumps = s.dumps.filter((d) => d.onUnitId !== u!.id);
      s.activeIds = s.activeIds.filter((id) => id !== u!.id);
      logp(s, `추축: 경보 대대를 ${hex}에서 치움 (2.6e — 다음 굴림에 다시 쓸 수 있음, 지도 위 ${liveAlerts(s)}/${alertCap(s)})`);
    },
    'alert-bn'(s, ctx, hex) {
      const bad = alertProblem(s, ctx.map, hex);
      if (bad) throw new RuleError(bad);
      const st = cbMarkers(s), al = st.massive!.alert!;
      const anchor = freeAnchor(s, ctx.map, hex, al.anchors)!;
      s.units.push({ ...structuredClone(st.alertTpl!.bn), id: `alert-${s.nextId++}`, hex, dead: false });
      al.left--; al.anchors.push(anchor); al.placed.push(hex);
      logp(s, `추축: 경보 대대를 ${hex}에 배치 (2.6e — ${anchor.split('|')[0]}의 ${anchor.endsWith('hq') ? 'HQ' : anchor.endsWith('ab') ? '항공 기지' : '마을/도시'}에서, 남은 ${al.left}개)`);
    },
    'alarm-kg'(s, _ctx, hex) {
      const st = cbMarkers(s), al = st.massive?.alert;
      if (phasingSide(s.pos) !== 'axis' || currentStep(s.pos).id !== 'reinforcement' || !al || al.turn !== s.pos.turn || !al.kg) throw new RuleError('Alarm KG HQ는 대규모 공세 첫 턴의 추축 증원 페이즈에 하나 (2.6e)');
      if (!al.placed.includes(hex)) throw new RuleError('이번에 새로 놓은 경보 대대의 헥스에만 (2.6e)');
      s.units.push({ ...structuredClone(st.alertTpl!.kg), id: `alarmkg-${s.nextId++}`, hex, dead: false });
      al.kg = false;
      logp(s, `추축: Alarm KG HQ를 ${hex}에 배치 (2.6e)`);
    },
  },
};
