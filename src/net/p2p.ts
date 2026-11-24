// P2P 연결 (WebRTC 데이터 채널) — 서버 없이 '초대 코드'를 주고받아 연결한다.
//
// 방장: createInvite() → 초대 코드(글자)를 친구에게 → 친구의 응답 코드를 acceptAnswer()에 붙여 넣으면 연결.
// 참가자: joinWithInvite(초대 코드) → 응답 코드를 방장에게 보냄 → 연결되면 onOpen.
// 코드 안에는 연결 정보(SDP: 접속 주소 후보)만 들어 있고 게임 내용은 없다.
// 주소 후보를 찾으려고 공개 STUN 서버에 한 번 물어본다 (내 공인 IP를 알아내는 용도, 게임 데이터는 보내지 않음).
// 메시지는 JSON → deflate 압축 → 60KB 조각으로 나눠 보낸다 (데이터 채널 한 번에 보낼 수 있는 크기 제한).

const ICE: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
const CODE_PREFIX = 'OCS1';
const CHUNK = 60 * 1024;
const HEAD = 12;

// ---------------- 코드 (SDP ↔ 글자) ----------------

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const cs = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(cs).arrayBuffer());
}
async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const ds = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(ds).arrayBuffer());
}
const b64 = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = (s: string) => { const t = atob(s.replace(/-/g, '+').replace(/_/g, '/')); const b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); return b; };

async function encodeCode(kind: 'I' | 'A', d: RTCSessionDescriptionInit): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify({ type: d.type, sdp: d.sdp }));
  return `${CODE_PREFIX}${kind}-${b64(await deflate(raw))}`;
}
async function decodeCode(kind: 'I' | 'A', code: string): Promise<RTCSessionDescriptionInit> {
  const c = code.replace(/\s+/g, '');
  const head = `${CODE_PREFIX}${kind}-`;
  if (!c.startsWith(head)) {
    if (c.startsWith(`${CODE_PREFIX}${kind === 'I' ? 'A' : 'I'}-`)) throw new Error(kind === 'I' ? '이것은 응답 코드입니다 — 방장이 보낸 초대 코드를 붙여 넣으세요' : '이것은 초대 코드입니다 — 친구가 보낸 응답 코드를 붙여 넣으세요');
    throw new Error('OCS 코드가 아닙니다 (복사가 잘렸는지 확인)');
  }
  try { return JSON.parse(new TextDecoder().decode(await inflate(unb64(c.slice(head.length))))) as RTCSessionDescriptionInit; } catch { throw new Error('코드가 깨졌습니다 — 처음부터 끝까지 다시 복사해 주세요'); }
}

/** 주소 후보를 다 모을 때까지 (최대 4초) — 코드 한 번에 모두 담으려고 */
function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((ok) => {
    const t = setTimeout(ok, 4000);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } });
  });
}

// ---------------- 연결 ----------------

export class PeerLink {
  readonly pc = new RTCPeerConnection({ iceServers: ICE });
  private ch: RTCDataChannel | null = null;
  private parts = new Map<number, { n: number; got: number; buf: Uint8Array[] }>();
  private nextId = 1;
  private sendQ: Promise<void> = Promise.resolve();
  private recvQ: Promise<void> = Promise.resolve();
  onOpen?: () => void;
  onMessage?: (m: unknown) => void;
  onClose?: () => void;
  closed = false;

  private bind(ch: RTCDataChannel): void {
    this.ch = ch;
    ch.binaryType = 'arraybuffer';
    ch.bufferedAmountLowThreshold = 1 << 20;
    ch.onopen = () => this.onOpen?.();
    ch.onclose = () => this.close();
    // 받은 순서대로 처리 (압축 풀기가 비동기라 순서가 바뀌지 않게)
    ch.onmessage = (e) => { const b = new Uint8Array(e.data as ArrayBuffer); this.recvQ = this.recvQ.then(() => this.receive(b)).catch(() => { /* 깨진 조각은 버림 */ }); };
    // 상대 브라우저가 갑자기 꺼지면 'disconnected'가 되고, 그대로 8초 지나면 끊긴 것으로 본다 (잠깐 끊겼다 돌아오는 경우는 그대로 둠)
    let lost: ReturnType<typeof setTimeout> | undefined;
    this.pc.onconnectionstatechange = () => {
      const st = this.pc.connectionState;
      if (st === 'failed' || st === 'closed') this.close();
      else if (st === 'disconnected') { clearTimeout(lost); lost = setTimeout(() => { if (this.pc.connectionState !== 'connected') this.close(); }, 8000); }
      else if (st === 'connected') clearTimeout(lost);
    };
  }

  get open(): boolean { return this.ch?.readyState === 'open'; }

  /** 방장: 초대 코드 */
  static async createInvite(): Promise<{ link: PeerLink; code: string }> {
    const link = new PeerLink();
    link.bind(link.pc.createDataChannel('ocs', { ordered: true }));
    await link.pc.setLocalDescription(await link.pc.createOffer());
    await gathered(link.pc);
    return { link, code: await encodeCode('I', link.pc.localDescription!) };
  }

  /** 방장: 참가자의 응답 코드로 연결 */
  async acceptAnswer(code: string): Promise<void> {
    const answer = await decodeCode('A', code);
    // 같은 초대 코드에 응답을 두 번 넣으면 브라우저가 'wrong state: stable'로 거부한다
    if (this.pc.signalingState !== 'have-local-offer') throw new Error('이 초대 코드에는 이미 응답 코드를 넣었습니다 — 연결되지 않으면 "새 초대 코드 만들기"부터 다시 하세요');
    await this.pc.setRemoteDescription(answer);
    // 실제로 채널이 열릴 때까지 (최대 15초). 다른(옛) 초대 코드로 만든 응답이거나 망이 막혀 있으면 여기서 실패
    const t0 = performance.now();
    while (!this.open) {
      const st = this.pc.connectionState;
      if (this.closed || st === 'failed' || st === 'closed' || performance.now() - t0 > 15000)
        throw new Error('연결되지 않았습니다 — 친구가 가장 최근 초대 코드로 응답 코드를 만들었는지 확인하고, "새 초대 코드 만들기"로 다시 해 보세요 (회사·학교망 등에서는 직접 연결이 막힐 수 있습니다)');
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  /** 참가자: 초대 코드 → 응답 코드 */
  static async joinWithInvite(code: string): Promise<{ link: PeerLink; answer: string }> {
    const offer = await decodeCode('I', code);
    const link = new PeerLink();
    link.pc.ondatachannel = (e) => link.bind(e.channel);
    await link.pc.setRemoteDescription(offer);
    await link.pc.setLocalDescription(await link.pc.createAnswer());
    await gathered(link.pc);
    return { link, answer: await encodeCode('A', link.pc.localDescription!) };
  }

  /** JSON 메시지 보내기 (압축·조각). 순서대로 */
  send(m: unknown): Promise<void> {
    this.sendQ = this.sendQ.then(() => this.sendNow(m)).catch(() => { /* 끊김: onClose가 처리 */ });
    return this.sendQ;
  }

  private async sendNow(m: unknown): Promise<void> {
    const ch = this.ch;
    if (!ch || ch.readyState !== 'open') return;
    const body = await deflate(new TextEncoder().encode(JSON.stringify(m)));
    const id = this.nextId++;
    const n = Math.max(1, Math.ceil(body.length / CHUNK));
    for (let i = 0; i < n; i++) {
      if (ch.bufferedAmount > 4 << 20) await new Promise<void>((ok) => { ch.addEventListener('bufferedamountlow', () => ok(), { once: true }); });
      const part = body.subarray(i * CHUNK, (i + 1) * CHUNK);
      const pkt = new Uint8Array(HEAD + part.length);
      const dv = new DataView(pkt.buffer);
      dv.setUint32(0, id); dv.setUint32(4, i); dv.setUint32(8, n);
      pkt.set(part, HEAD);
      ch.send(pkt);
    }
  }

  private async receive(pkt: Uint8Array): Promise<void> {
    const dv = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength);
    const id = dv.getUint32(0), i = dv.getUint32(4), n = dv.getUint32(8);
    let p = this.parts.get(id);
    if (!p) { p = { n, got: 0, buf: new Array<Uint8Array>(n) }; this.parts.set(id, p); }
    if (!p.buf[i]) { p.buf[i] = pkt.slice(HEAD); p.got++; }
    if (p.got < p.n) return;
    this.parts.delete(id);
    const all = new Uint8Array(p.buf.reduce((a, b) => a + b.length, 0));
    let o = 0; for (const b of p.buf) { all.set(b, o); o += b.length; }
    let m: unknown;
    try { m = JSON.parse(new TextDecoder().decode(await inflate(all))); } catch { return; }
    this.onMessage?.(m);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try { this.ch?.close(); } catch { /* 이미 닫힘 */ }
    try { this.pc.close(); } catch { /* 이미 닫힘 */ }
    this.onClose?.();
  }
}
