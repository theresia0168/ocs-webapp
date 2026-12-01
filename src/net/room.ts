// 온라인 방 (P2P, 방장 = 권한자). docs/multiplayer.md 1단계.
//
// 방장 브라우저가 진짜 상태(주사위 시드 포함)를 갖고 명령을 검사·실행한다.
// 참가자는 명령만 보내고, 방장이 보낸 상태(시드를 뺀 것)로 화면을 그린다 → 주사위를 미리 알거나 바꿀 수 없다.
// 자리: 첫 참가자 = 상대 진영, 그다음부터는 관전.

import type { GameState, Notice } from '../engine/game';
import type { Command, EachItem } from '../engine/commands';
import type { Side } from '../engine/units';
import { PeerLink } from './p2p';
import { CHAT_LEN, type ChatMsg } from '../record';

declare const __APP_VERSION__: string;
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

export type Seat = Side | 'watch';

/** 주사위 굴림 대기 (직접 굴리기): 누가 굴려야 하는지, 누가 굴렸는지 */
export interface GateView {
  label: string;
  /** 'either' = 아무나 한 사람 */
  rollers: Array<Side | 'either'>;
  pressed: Side[];
  /** 행동을 낸 진영 (취소할 수 있음) */
  issuer: Side | null;
  rolling?: boolean;
  /** 굴림 대상 헥스 (굴리기 전에 지도를 거기로 옮겨 강조) */
  hexes?: string[];
  /** 무엇을 굴리는지 (결과는 빼고, 예: '해안 방어 충성도 검사 (2.6b) — It 206 Div 122 CD') */
  why?: string[];
  /** 굴리는 주사위 수 */
  dice?: number;
  /** 굴림 묶음 (알림 제목 → 굴림마다 대상·주사위 수). 있으면 빈 주사위를 굴림별로 묶어 보여 줌 */
  groups?: Array<{ title: string; items: Array<{ place: string; n: number }> }>;
  /** 하나씩 굴리기 (방장이 진행): 지금까지 굴린 줄·전체 수·단계 */
  each?: { shown: EachItem[]; n: number; phase: 'ready' | 'result' | 'summary' };
}

export interface Welcome {
  titleId: string;
  scenarioId: string;
  optionals: string[];
  hostSide: Side;
}

/** 참가자 → 방장 */
type ToHost =
  | { k: 'hello'; app: string }
  | { k: 'cmd'; base: number; cmd: Command }
  | { k: 'undo'; base: number }
  | { k: 'roll'; salt: number }
  | { k: 'rollcancel' }
  | { k: 'chat'; text: string };

/** 방장 → 참가자 */
export type ToGuest =
  | { k: 'welcome'; app: string; seat: Seat; info: Welcome; ver: number; game: GameState; gate: GateView | null; chat: ChatMsg[] }
  | { k: 'chat'; msg: ChatMsg }
  | { k: 'gate'; gate: GateView | null }
  | { k: 'state'; ver: number; game: GameState; notices: Notice[]; undo?: boolean }
  | { k: 'err'; msg: string }
  | { k: 'reject'; msg: string }
  | { k: 'seats'; list: SeatInfo[] };

export interface SeatInfo { seat: Seat; host?: boolean; connected: boolean }

/**
 * 상대에게 보내는 상태: 주사위 시드를 빼고, 상대 진영의 비밀 정보(공수 강하 계획 — 14.10b 비밀로 적어 두는 기록)를 뺀다.
 * seat가 없거나 관전이면 계획은 그대로 (관전은 양쪽을 다 봄)
 */
export const stripState = (g: GameState, seat?: Seat | null): GameState => {
  const side = seat === 'allied' || seat === 'axis' ? seat : null;
  const dropPlans = side ? g.dropPlans.filter((p) => g.units.find((u) => u.id === p.unitId)?.side === side) : g.dropPlans;
  return { ...g, rng: { seed: 0 }, notices: [], dropPlans };
};

// ---------------- 방장 ----------------

export interface HostHooks {
  info(): Welcome;
  /** 지금 상태와 버전 */
  current(): { ver: number; game: GameState; gate: GateView | null; chat: ChatMsg[] };
  /** 채팅 (관전자도 가능) */
  onChat(from: Seat, text: string): void;
  /** 참가자 명령: 실패하면 이유 */
  onCmd(seat: Side, base: number, cmd: Command): string | null;
  onUndo(seat: Side, base: number): string | null;
  /** 직접 굴리기: 참가자가 주사위 버튼을 누름 / 취소 */
  onRoll(seat: Side, salt: number): string | null;
  onRollCancel(seat: Side): string | null;
  /** 연결·자리가 바뀜 (화면 갱신) */
  onChange(note?: string): void;
}

interface Guest { id: number; link: PeerLink; seat: Seat | null }

export class HostRoom {
  private guests: Guest[] = [];
  private nextId = 1;
  /** 초대 코드를 만들었지만 아직 응답을 받지 않은 연결 */
  private pending: PeerLink | null = null;
  inviteCode = '';

  constructor(readonly side: Side, private hooks: HostHooks) {}

  /** 새 초대 코드 (이전에 만든, 아직 안 붙은 코드는 버림) */
  async invite(): Promise<string> {
    if (this.pending && !this.pending.open) this.pending.close();
    const { link, code } = await PeerLink.createInvite();
    this.pending = link;
    this.inviteCode = code;
    const g: Guest = { id: this.nextId++, link, seat: null };
    link.onOpen = () => { this.guests.push(g); if (this.pending === link) { this.pending = null; this.inviteCode = ''; } this.hooks.onChange(); };
    link.onMessage = (m) => this.onMessage(g, m as ToHost);
    link.onClose = () => {
      const had = this.guests.includes(g);
      this.guests = this.guests.filter((x) => x !== g);
      if (had) { this.hooks.onChange(g.seat && g.seat !== 'watch' ? '상대의 연결이 끊겼습니다 — 메뉴 → 온라인 방에서 새 초대 코드를 보내 다시 연결하세요' : undefined); this.sendSeats(); }
    };
    return code;
  }

  async accept(answer: string): Promise<void> {
    if (!this.pending) throw new Error('먼저 초대 코드를 만드세요');
    const link = this.pending;
    try { await link.acceptAnswer(answer); } catch (e) {
      // 실패한 초대는 버린다 — 같은 코드로 다시 '연결'을 눌러도 되지 않으므로 새 초대 코드를 만들게
      if (this.pending === link && !link.open && link.pc.signalingState !== 'have-local-offer') { link.close(); this.pending = null; this.inviteCode = ''; this.hooks.onChange(); }
      throw e;
    }
  }

  private opponentTaken(): boolean { return this.guests.some((g) => g.seat && g.seat !== 'watch'); }

  private onMessage(g: Guest, m: ToHost): void {
    if (m.k === 'hello') {
      if (m.app !== APP_VERSION) {
        void g.link.send({ k: 'reject', msg: `게임 버전이 다릅니다 — 방장 v${APP_VERSION}, 내 것 v${m.app}. 같은 버전의 게임 파일로 다시 접속하세요.` } satisfies ToGuest);
        setTimeout(() => g.link.close(), 1500);
        this.hooks.onChange(`버전이 다른 참가자 접속을 거절했습니다 (상대 v${m.app}, 나 v${APP_VERSION})`);
        return;
      }
      g.seat = this.opponentTaken() ? 'watch' : this.side === 'allied' ? 'axis' : 'allied';
      const { ver, game, gate, chat } = this.hooks.current();
      void g.link.send({ k: 'welcome', app: APP_VERSION, seat: g.seat, info: this.hooks.info(), ver, game: stripState(game, g.seat), gate, chat } satisfies ToGuest);
      this.hooks.onChange(g.seat === 'watch' ? '관전자가 들어왔습니다' : '상대가 들어왔습니다');
      this.sendSeats();
      return;
    }
    if (!g.seat) return;
    if (m.k === 'chat') { const t = String(m.text ?? '').trim().slice(0, CHAT_LEN); if (t) this.hooks.onChat(g.seat, t); return; }
    if (g.seat === 'watch') { void g.link.send({ k: 'err', msg: '관전 중에는 조작할 수 없습니다' } satisfies ToGuest); return; }
    const err = m.k === 'cmd' ? this.hooks.onCmd(g.seat, m.base, m.cmd) : m.k === 'undo' ? this.hooks.onUndo(g.seat, m.base)
      : m.k === 'roll' ? this.hooks.onRoll(g.seat, Number(m.salt) | 0) : m.k === 'rollcancel' ? this.hooks.onRollCancel(g.seat) : '알 수 없는 메시지';
    if (err) void g.link.send({ k: 'err', msg: err } satisfies ToGuest);
  }

  /** 상태가 바뀔 때마다 모든 참가자에게 */
  broadcast(ver: number, game: GameState, notices: Notice[], undo = false): void {
    for (const g of this.guests) if (g.seat) void g.link.send({ k: 'state', ver, game: stripState(game, g.seat), notices, undo } satisfies ToGuest);
  }

  /** 채팅 한 줄을 모든 참가자에게 */
  broadcastChat(msg: ChatMsg): void {
    for (const g of this.guests) if (g.seat) void g.link.send({ k: 'chat', msg } satisfies ToGuest);
  }

  /** 주사위 굴림 대기가 바뀜 */
  broadcastGate(gate: GateView | null): void {
    for (const g of this.guests) if (g.seat) void g.link.send({ k: 'gate', gate } satisfies ToGuest);
  }

  seats(): SeatInfo[] {
    const opp: Side = this.side === 'allied' ? 'axis' : 'allied';
    return [
      { seat: this.side, host: true, connected: true },
      { seat: opp, connected: this.guests.some((g) => g.seat === opp) },
      ...this.guests.filter((g) => g.seat === 'watch').map((): SeatInfo => ({ seat: 'watch', connected: true })),
    ];
  }

  private sendSeats(): void { const list = this.seats(); for (const g of this.guests) if (g.seat) void g.link.send({ k: 'seats', list } satisfies ToGuest); }

  close(): void { this.pending?.close(); for (const g of [...this.guests]) g.link.close(); this.guests = []; }
}

// ---------------- 참가자 ----------------

export interface GuestHooks {
  onWelcome(m: Extract<ToGuest, { k: 'welcome' }>): void;
  onState(m: Extract<ToGuest, { k: 'state' }>): void;
  onError(msg: string): void;
  onSeats(list: SeatInfo[]): void;
  onGate(gate: GateView | null): void;
  onChat(msg: ChatMsg): void;
  onClose(reason: string): void;
}

export class GuestRoom {
  seat: Seat | null = null;
  seatList: SeatInfo[] = [];
  connected = false;
  private rejected = '';

  private constructor(private link: PeerLink, private hooks: GuestHooks) {
    link.onOpen = () => { this.connected = true; void link.send({ k: 'hello', app: APP_VERSION } satisfies ToHost); };
    link.onMessage = (raw) => {
      const m = raw as ToGuest;
      if (m.k === 'welcome') { this.seat = m.seat; hooks.onWelcome(m); }
      else if (m.k === 'state') hooks.onState(m);
      else if (m.k === 'err') hooks.onError(m.msg);
      else if (m.k === 'seats') { this.seatList = m.list; hooks.onSeats(m.list); }
      else if (m.k === 'gate') hooks.onGate(m.gate);
      else if (m.k === 'chat') hooks.onChat(m.msg);
      else if (m.k === 'reject') { this.rejected = m.msg; }
    };
    link.onClose = () => { this.connected = false; hooks.onClose(this.rejected || '방장과의 연결이 끊겼습니다 — 방장에게 새 초대 코드를 받아 다시 참가하세요'); };
  }

  /** 초대 코드 → (방, 방장에게 보낼 응답 코드) */
  static async join(invite: string, hooks: GuestHooks): Promise<{ room: GuestRoom; answer: string }> {
    const { link, answer } = await PeerLink.joinWithInvite(invite);
    return { room: new GuestRoom(link, hooks), answer };
  }

  send(m: ToHost): void { void this.link.send(m); }
  close(): void { this.link.close(); }
}
