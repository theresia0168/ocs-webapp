// QA 점검: 항목마다 시험할 상황을 만드는 도구 (Sicily II 시나리오 6 상태를 바탕으로 유닛·단계를 옮겨 놓음)
// 엔진 상태만 고친다 — 규칙 판정은 건드리지 않음. 같은 함수가 화면(QA 점검)과 테스트(tests/qa.test.ts)에서 쓰인다.
import type { GameState } from '../engine/game';
import type { HexId } from '../engine/hexgrid';
import { hexDistance } from '../engine/hexgrid';
import { PLAYER_TURN } from '../engine/sequence';
import type { Ctx } from '../engine/supply';
import { isCombatUnit, type Aircraft, type Ship, type Side, type Unit } from '../engine/units';

/** 항목이 만든 상황에서 기억해 둘 것 (자동 확인에 씀): 고른 유닛·헥스의 이름 → id */
export interface QaRef { ids: Record<string, string>; hex: Record<string, string>; logFrom: number }

export class Kit {
  ref: QaRef = { ids: {}, hex: {}, logFrom: 0 };
  /** 정리한 유닛을 모아 두는 먼 헥스 */
  private far: HexId;
  constructor(public ctx: Ctx, public s: GameState) {
    const m = ctx.map;
    const used = new Set(s.units.map((u) => u.hex));
    this.far = [...m.hexes.keys()].filter((h) => m.isLand(h) && !used.has(h) && m.neighbors(h).every((n) => m.isLand(n))).sort()[0]!;
    // 화면 알림·대기·배치 단계는 비움 — 항목마다 그 단계에서 바로 시작
    s.notices = []; s.pending = null; s.pendingLoss = null; s.pendingDisplace = null; s.pendingIntercept = null;
    s.setupPhase = undefined; s.airActivation = undefined; s.supplyPlan = undefined; s.lastMission = null; s.lastBarrage = null; s.lastCombat = null;
  }

  get map() { return this.ctx.map; }

  /** 단계로: side = 그 단계에 행동하는 진영 (반응 단계 're.*'면 상대 차례의 반응측) */
  step(id: string, side: Side = 'allied'): this {
    const phasing: Side = id.startsWith('re.') ? (side === 'allied' ? 'axis' : 'allied') : side;
    const s = this.s;
    s.pos = { ...s.pos, playerTurn: phasing === s.pos.firstPlayer ? 1 : 2, stepIndex: PLAYER_TURN.findIndex((x) => x.id === id) };
    if (s.pos.stepIndex < 0) throw new Error(`단계 없음: ${id}`);
    for (const u of s.units) { u.mpSpent = 0; u.moved = false; u.attacked = false; u.fired = false; }
    for (const a of s.aircraft) a.flown = false;
    for (const sh of s.ships) { sh.mpSpent = 0; sh.firedPhase = false; sh.moveDone = false; }
    s.activeIds = []; s.attackedHexes = []; s.barragedHexes = [];
    return this;
  }

  opts(...ids: string[]): this { this.s.optionals = [...new Set([...(this.s.optionals ?? []), ...ids])]; return this; }

  /** 이 헥스들 둘레 r 안의 모든 유닛·함선을 먼 곳으로 (빈 시험장) */
  clear(center: HexId, r = 3): this {
    for (const u of this.s.units) if (u.hex && this.map.hex(u.hex) && hexDistance(u.hex, center) <= r) u.hex = this.far;
    for (const d of this.s.dumps) if (d.hex && this.map.hex(d.hex) && hexDistance(d.hex, center) <= r) d.tokens = 0;
    this.s.dumps = this.s.dumps.filter((d) => d.tokens > 0 || d.unlimited);
    this.s.hedgehogs = this.s.hedgehogs.filter((h) => hexDistance(h.hex, center) > r);
    return this;
  }

  land(h: HexId, i = 0): HexId {
    const l = this.map.neighbors(h).filter((n) => this.map.isLand(n) && this.map.hex(n));
    if (!l[i]) throw new Error(`${h} 옆에 육지 헥스 ${i + 1}번째 없음`);
    return l[i]!;
  }

  /** 조건에 맞는 유닛 하나를 그 헥스로 (상태 덮어쓰기) — 이름으로 기억 */
  take(name: string, pred: (u: Unit) => boolean, hex: HexId, props: Partial<Unit> = {}): Unit {
    const used = new Set(Object.values(this.ref.ids));
    const u = this.s.units.find((x) => !x.dead && !used.has(x.id) && pred(x));
    if (!u) throw new Error(`QA: '${name}' 유닛을 찾지 못함`);
    delete u.arrivesTurn;
    Object.assign(u, { hex, mode: null, orientation: u.faces.combat ? 'combat' : 'move', mpSpent: 0, moved: false, attacked: false, fired: false, internal: 'ok', outOfSupply: false, fuel: 'none' } as Partial<Unit>, props);
    this.ref.ids[name] = u.id;
    return u;
  }

  plane(name: string, pred: (a: Aircraft) => boolean, base: string, props: Partial<Aircraft> = {}): Aircraft {
    const used = new Set(Object.values(this.ref.ids));
    const a = this.s.aircraft.find((x) => !x.dead && !used.has(x.id) && pred(x));
    if (!a) throw new Error(`QA: '${name}' 항공기를 찾지 못함`);
    delete a.arrivesTurn; delete a.setup; delete a.carrierId; // 지도 기지로 옮기면 항모와 끊음 (항모 정비 18.2b로 잡히지 않게)
    Object.assign(a, { base, active: true, flown: false, stepsLost: 0 } as Partial<Aircraft>, props);
    this.ref.ids[name] = a.id;
    return a;
  }

  ship(name: string, pred: (x: Ship) => boolean, hex: HexId, props: Partial<Ship> = {}): Ship {
    const used = new Set(Object.values(this.ref.ids));
    const x = this.s.ships.find((y) => !y.dead && !used.has(y.id) && pred(y));
    if (!x) throw new Error(`QA: '${name}' 함선을 찾지 못함`);
    delete x.arrivesTurn;
    Object.assign(x, { hex, mpSpent: 0, firedPhase: false, firedGroundTurn: null, moveDone: false, damaged: false, slow: false } as Partial<Ship>, props);
    this.ref.ids[name] = x.id;
    return x;
  }

  dump(hex: HexId, tokens: number, side: Side = 'allied'): this {
    this.s.dumps.push({ id: `Dqa${this.s.nextId++}`, side, hex, tokens });
    return this;
  }

  base(hex: HexId, side: Side = 'allied', level = 2): this {
    this.s.airbases = this.s.airbases.filter((b) => b.hex !== hex);
    this.s.airbases.push({ hex, side, level });
    return this;
  }

  mark(name: string, hex: HexId): this { this.ref.hex[name] = hex; return this; }
}

/** 공용 조건 */
export const P = {
  allied: (u: Unit) => u.side === 'allied',
  axis: (u: Unit) => u.side === 'axis',
  /** 공격 가능 지상 전투 유닛 (1스텝, 포병·HQ 아님) */
  fighter: (side: Side) => (u: Unit) => u.side === side && isCombatUnit(u) && u.kind === 'combat' && !!u.faces.combat?.attackCapable && (u.faces.combat?.strength ?? 0) > 0,
  inf: (side: Side) => (u: Unit) => P.fighter(side)(u) && u.faces.move.mobility === 'leg' && u.steps === 1,
  motor: (side: Side) => (u: Unit) => P.fighter(side)(u) && u.faces.move.mobility !== 'leg',
  /** 바퀴(Truck MP) 전투 유닛 — 적 ZOC에 멈추는 것 (4.5a: Leg·Track은 ZOC 영향 없음) */
  wheeled: (side: Side) => (u: Unit) => P.fighter(side)(u) && u.faces.move.mobility === 'truck',
  arty: (side: Side) => (u: Unit) => u.side === side && u.kind === 'artillery' && (u.faces.combat?.barrage ?? 0) > 0 && (u.range ?? 0) >= 2,
  hq: (side: Side) => (u: Unit) => u.side === side && u.kind === 'hq',
  truck: (side: Side) => (u: Unit) => u.side === side && u.kind === 'transport' && !u.organic && /truck/i.test(u.name),
};
