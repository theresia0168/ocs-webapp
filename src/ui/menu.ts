// 첫 화면 메뉴: 새 게임(타이틀 → 시나리오 → 플레이 방식) · 불러오기 · 저장.

import { loadScenarioIndex, type ScenarioIndexEntry } from '../scenarios/vassal';
import { PLAY_MODES, TITLES, titleById, type PlayMode, type TitleDef } from '../titles';
import { deleteSave, listSaves, parseSave, readSave, saveFileName, AUTO_SLOT, type SaveFile, type SaveMeta } from '../saves';
import { CORE_OPTIONALS, type OptionalRule } from '../engine/options';

export interface NewGameOpts { titleId: string; scenarioId: string; optionals: string[]; mode: PlayMode; hostSide?: 'allied' | 'axis' }

type SeatKind = 'allied' | 'axis' | 'watch';
/** 온라인 방 (main이 HostRoom·GuestRoom을 감쌈) */
export interface OnlineHooks {
  status(): { role: 'host' | 'guest'; mySeat: SeatKind | null; seats: Array<{ seat: SeatKind; host?: boolean; connected: boolean }>; invite: string; connected: boolean } | null;
  invite(): Promise<string>;
  accept(code: string): Promise<void>;
  join(code: string): Promise<string>;
  leave(): void;
  sideNames(): { allied: string; axis: string };
}

export interface MenuHooks {
  start(o: NewGameOpts): Promise<void>;
  load(f: SaveFile): Promise<void>;
  /** 지금 열린 게임 (없으면 null) — 돌아가기·저장에 씀 */
  current(): { titleName: string; scenarioName: string; where: string } | null;
  /** 지금 게임을 칸에 저장 (slot 없으면 새 칸). 실패하면 오류 */
  save(slot: string | null, label: string): Promise<SaveMeta>;
  /** 지금 게임을 SaveFile로 (파일 내보내기용) */
  snapshot(): SaveFile;
  online: OnlineHooks;
  /** 저장의 기보로 리플레이 보기 */
  replay(f: SaveFile): Promise<void>;
  /** QA 점검 (기능을 하나씩 확인하는 점검 목록) 열기 */
  qa(): Promise<void>;
}

type Screen = 'home' | 'new' | 'load' | 'save' | 'room' | 'join';
const DEMO = 'demo';
const SIDE_KO = { allied: '연합', axis: '추축' } as const;
const MONTH: Record<string, number> = { June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12, January: 1, February: 2, March: 3, April: 4, May: 5 };
const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const koDate = (d: string) => { const m = /^(\w+)\s+(\d+)$/.exec(d.trim()); return m && MONTH[m[1]!] ? `${MONTH[m[1]!]}월 ${m[2]}일` : d; };
const when = (t: number) => { const d = new Date(t); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };

/** 이 타이틀·시나리오에서 고를 수 있는 선택 규칙: 규칙(GameRules.optionalRules)의 것 + 시나리오를 만들 때 쓰는 변형(TitleDef.optionals) */
export function optionalList(t: TitleDef, scenarioId: string): OptionalRule[] {
  const own = t.rules.optionalRules ?? [];
  const core = CORE_OPTIONALS.filter((c) => !own.some((x) => x.id === c.id));
  const all: OptionalRule[] = [...core, ...own, ...(t.optionals ?? []).map((x) => ({ ...x, group: 'title' as const, default: false }))];
  return all.filter((x) => !x.scenarios || x.scenarios.includes(scenarioId)).sort((a, b) => ruleIdCmp(a.id, b.id));
}

/** 규칙 번호 오름차순: '1.9a' < '3.4c' < '4.1' < '21.2' < '21.11' (점으로 나눈 숫자, 그다음 글자) */
function ruleIdCmp(a: string, b: string): number {
  const parts = (x: string) => x.split('.').map((p) => { const m = /^(\d+)([a-z]*)$/i.exec(p); return m ? [Number(m[1]), m[2]!.toLowerCase()] as const : [Infinity, p] as const; });
  const pa = parts(a), pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i], y = pb[i];
    if (!x) return -1; if (!y) return 1;
    if (x[0] !== y[0]) return x[0] - y[0];
    if (x[1] !== y[1]) return x[1] < y[1] ? -1 : 1;
  }
  return 0;
}

export class Menu {
  private screen: Screen = 'home';
  private titleId = TITLES[0]!.id;
  private scenarioId = '';
  private mode: PlayMode = 'hotseat';
  private optionals = new Set<string>();
  /** 기본으로 켜진 선택 규칙 중 끈 것 (규칙서 기본값을 따르지 않기로 한 것) */
  private optOff = new Set<string>();
  private index = new Map<string, ScenarioIndexEntry[] | 'error'>();
  private busy = '';
  private err = '';
  /** 메뉴 안에 띄우는 확인 창. 브라우저 confirm()은 Artifact 화면에서 늘 '취소'라 쓰지 않는다 */
  private asking: { text: string; ok: string; resolve: (yes: boolean) => void } | null = null;
  /** 저장을 글자로 옮기는 창: 'copy' = 이 저장을 복사, 'paste' = 붙여넣어 불러오기 (파일 내려받기가 막힌 화면용) */
  private textBox: { mode: 'copy'; text: string; name: string } | { mode: 'paste' } | null = null;
  private copied = false;
  /** 온라인: 방장 진영, 참가자의 응답 코드, 입력 중인 코드 칸 (다시 그려도 남게) */
  private hostSide: 'allied' | 'axis' = 'allied';
  private answerCode = '';
  private fields: Record<string, string> = {};
  private copiedId = '';

  constructor(private root: HTMLElement, private hooks: MenuHooks) {
    try {
      const last = JSON.parse(localStorage.getItem('ocs.lastNew') ?? 'null') as Partial<NewGameOpts> | null;
      if (last?.titleId && titleById(last.titleId)) { this.titleId = last.titleId; this.scenarioId = last.scenarioId ?? ''; this.optionals = new Set(last.optionals ?? []); this.optOff = new Set((last as { optOff?: string[] }).optOff ?? []); }
    } catch { /* 저장소 없음 */ }
    root.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-m]');
      if (!b || b.hasAttribute('disabled')) return;
      if (this.asking) { if (b.dataset.m === 'askyes' || b.dataset.m === 'askno') this.answer(b.dataset.m === 'askyes'); return; }
      void this.onClick(b.dataset.m!, b.dataset.v ?? '');
    });
    root.addEventListener('input', (e) => {
      const t = e.target as HTMLTextAreaElement;
      if (t.dataset.keep) this.fields[t.id] = t.value;
    });
    root.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset.opt) { const id = t.dataset.opt; if (t.checked) { this.optionals.add(id); this.optOff.delete(id); } else { this.optionals.delete(id); this.optOff.add(id); } }
      if (t.dataset.opt) { // 다시 그리지 않고 카드 표시·묶음의 켠 수만 고침 (목록 스크롤이 그대로 남게)
        t.closest('.mrule')?.classList.toggle('on', t.checked);
        const g = t.closest('.mrgroup'), c = g?.querySelector('.mrhead span');
        if (g && c) { const all = g.querySelectorAll<HTMLInputElement>('input[data-opt]'); c.textContent = `${[...all].filter((x) => x.checked).length}/${all.length} 켬`; }
      }
      if (t.id === 'mFile' && t.files?.[0]) void this.importFile(t.files[0]);
    });
    root.addEventListener('keydown', (e) => {
      if (this.asking) { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); this.answer(e.key === 'Enter'); } return; }
      if (this.textBox && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.textBox = null; this.render(); return; }
      if (e.key === 'Escape' && this.screen !== 'home') { e.stopPropagation(); this.go('home'); }
      else if (e.key === 'Escape' && this.hooks.current()) { e.stopPropagation(); this.hide(); }
      if (e.key === 'Enter' && (e.target as HTMLElement).id === 'mLabel') { e.preventDefault(); void this.onClick('dosave', ''); }
    });
  }

  get open(): boolean { return !this.root.hidden; }

  /** 체크칸 상태: 켠 것, 또는 규칙서 기본이면서 끄지 않은 것 */
  private optChecked(x: OptionalRule): boolean { return this.optionals.has(x.id) || (x.default && !this.optOff.has(x.id)); }

  show(screen: Screen = 'home'): void { this.root.hidden = false; this.go(screen); }
  hide(): void { this.root.hidden = true; }

  private go(s: Screen): void {
    if (s !== this.screen) this.copiedId = '';
    this.screen = s; this.err = '';
    if (s === 'new') void this.ensureIndex(this.titleId);
    this.render();
    (this.root.querySelector<HTMLElement>('#mLabel') ?? this.root.querySelector<HTMLElement>('.mprimary'))?.focus();
  }

  private async ensureIndex(id: string): Promise<void> {
    if (this.index.has(id)) return;
    const t = titleById(id)!;
    try { this.index.set(id, await loadScenarioIndex(t.data)); } catch { this.index.set(id, 'error'); }
    if (this.screen === 'new') this.render();
  }

  private scenarios(t: TitleDef): Array<{ id: string; name: string; sub: string }> | null {
    const ix = this.index.get(t.id);
    if (!ix) return null;
    const list = ix === 'error' ? [] : ix.filter((s) => !t.scenarioFilter || t.scenarioFilter(s.id)).map((s) => {
      const r = t.scenarios[s.id];
      const last = r?.lastTurn ?? s.startTurn;
      const first = r?.startTurn ?? s.startTurn;
      const turns = t.countTurnsOnly ? `${last - first + 1}턴` : last > s.startTurn ? `${s.startTurn}–${last}턴 (${last - s.startTurn + 1}턴)` : `${s.startTurn}턴 한 턴`;
      return { id: s.id, name: r?.name ?? s.title, sub: `${koDate(s.startDate)} 시작 · ${turns} · 유닛 ${s.units}` };
    });
    if (t.demo) list.push({ id: DEMO, name: '데모', sub: '실제 카운터, 가짜 배치 — 조작 연습용' });
    return list;
  }

  private async onClick(m: string, v: string): Promise<void> {
    if (this.busy) return;
    switch (m) {
      case 'home': case 'new': case 'load': case 'save': case 'room': case 'join': this.go(m); return;
      case 'qa': this.busy = 'QA 점검을 준비하는 중…'; this.render(); try { await this.hooks.qa(); } catch (e) { this.err = String((e as Error)?.message ?? e); this.render(); } finally { this.busy = ''; } return;
      case 'side': this.hostSide = v as 'allied' | 'axis'; this.render(); return;
      case 'mkinvite': {
        this.busy = '초대 코드를 만드는 중… (연결 주소를 찾느라 몇 초 걸립니다)'; this.err = ''; this.render();
        try { await this.hooks.online.invite(); this.copiedId = ''; } catch (e) { this.err = String((e as Error)?.message ?? e); }
        this.busy = ''; this.render(); return;
      }
      case 'accept': {
        const code = (this.fields.mAnswer ?? '').trim();
        if (!code) { this.err = '친구가 보낸 응답 코드를 붙여 넣으세요'; this.render(); return; }
        this.busy = '연결하는 중…'; this.err = ''; this.render();
        try { await this.hooks.online.accept(code); this.fields.mAnswer = ''; } catch (e) { this.err = String((e as Error)?.message ?? e); }
        this.busy = ''; this.render(); return;
      }
      case 'mkanswer': {
        const code = (this.fields.mInviteIn ?? '').trim();
        if (!code) { this.err = '방장이 보낸 초대 코드를 붙여 넣으세요'; this.render(); return; }
        if (this.hooks.current() && !this.hooks.online.status() && !(await this.ask('참가하면 지금 화면의 게임은 닫힙니다 (자동 저장은 남아 있음). 계속할까요?', '참가'))) return;
        this.busy = '응답 코드를 만드는 중… (몇 초)'; this.err = ''; this.render();
        try { this.answerCode = await this.hooks.online.join(code); this.copiedId = ''; } catch (e) { this.err = String((e as Error)?.message ?? e); }
        this.busy = ''; this.render(); return;
      }
      case 'copycode': {
        const ta = this.root.querySelector<HTMLTextAreaElement>(`#${v}`); if (!ta) return;
        try { await navigator.clipboard.writeText(ta.value); this.copiedId = v; this.render(); }
        catch { ta.focus(); ta.select(); this.err = '자동 복사가 막혀 있습니다 — 선택된 글자를 Ctrl+C로 복사하세요'; this.render(); this.root.querySelector<HTMLTextAreaElement>(`#${v}`)?.select(); }
        return;
      }
      case 'leave': {
        const st = this.hooks.online.status();
        if (st && !(await this.ask(st.role === 'host' ? '온라인 방을 닫을까요? 상대와의 연결이 끊깁니다. 판은 자동 저장에 남아 있어 나중에 불러와 다시 초대할 수 있습니다.' : '방에서 나갈까요?', '나가기'))) return;
        this.hooks.online.leave(); this.answerCode = ''; this.go('home'); return;
      }
      case 'resume': this.hide(); return;
      case 'title': this.titleId = v; this.scenarioId = ''; void this.ensureIndex(v); this.render(); return;
      case 'scen': this.scenarioId = v; this.render(); return;
      case 'mode': this.mode = v as PlayMode; this.render(); return;
      case 'start': {
        if (this.hooks.current() && !(await this.ask('새 게임을 시작하면 지금 게임의 자동 저장이 새 게임으로 바뀝니다. 계속할까요?\n(남기려면 취소하고 먼저 "저장"하세요)', '새 게임 시작'))) return;
        const t = titleById(this.titleId)!;
        const o: NewGameOpts = { titleId: t.id, scenarioId: this.scenarioId, optionals: optionalList(t, this.scenarioId).filter((x) => this.optChecked(x)).map((x) => x.id), mode: this.mode };
        try { localStorage.setItem('ocs.lastNew', JSON.stringify({ ...o, optOff: [...this.optOff] })); } catch { /* 저장소 없음 */ }
        if (o.mode === 'online') o.hostSide = this.hostSide;
        await this.run('게임을 준비하는 중…', () => this.hooks.start(o));
        if (o.mode === 'online' && !this.err) this.show('room');
        return;
      }
      case 'open': {
        const f = await readSave(v);
        if (!f) { this.err = '저장 칸을 읽지 못했습니다'; this.render(); return; }
        await this.run('불러오는 중…', () => this.hooks.load(f));
        if (!this.err && this.hooks.online.status()?.role === 'host') this.show('room');
        return;
      }
      case 'replay': {
        const f = await readSave(v);
        if (!f?.record) { this.err = '이 저장에는 기보가 없습니다'; this.render(); return; }
        if (this.hooks.online.status() && !(await this.ask('리플레이를 열면 지금 온라인 방이 닫힙니다 (상대 연결이 끊김). 계속할까요?', '리플레이'))) return;
        await this.run('리플레이를 준비하는 중…', () => this.hooks.replay(f));
        return;
      }
      case 'del': {
        const m0 = listSaves().find((s) => s.slot === v);
        if (m0 && (await this.ask(`"${m0.label || m0.scenarioName}" 저장을 지울까요? 되돌릴 수 없습니다.`, '지우기'))) { deleteSave(v); this.render(); }
        return;
      }
      case 'export': {
        const f = v ? await readSave(v) : this.hooks.snapshot();
        if (f) this.download(f);
        return;
      }
      case 'import': this.root.querySelector<HTMLInputElement>('#mFile')?.click(); return;
      case 'copy': {
        const f = v ? await readSave(v) : this.hooks.snapshot();
        if (!f) { this.err = '저장 칸을 읽지 못했습니다'; this.render(); return; }
        this.textBox = { mode: 'copy', text: JSON.stringify(f), name: saveFileName(f) }; this.copied = false; this.render();
        return;
      }
      case 'paste': this.textBox = { mode: 'paste' }; this.render(); this.root.querySelector<HTMLTextAreaElement>('#mText')?.focus(); return;
      case 'tbclose': this.textBox = null; this.render(); return;
      case 'tbcopy': {
        const ta = this.root.querySelector<HTMLTextAreaElement>('#mText');
        if (!ta) return;
        try { await navigator.clipboard.writeText(ta.value); this.copied = true; this.render(); }
        catch { ta.focus(); ta.select(); this.err = '자동 복사가 막혀 있습니다 — 선택된 글자를 Ctrl+C (휴대폰: 길게 눌러 복사)로 복사하세요'; this.render(); this.root.querySelector<HTMLTextAreaElement>('#mText')?.select(); }
        return;
      }
      case 'tbload': {
        const txt = (this.root.querySelector<HTMLTextAreaElement>('#mText')?.value ?? '').trim();
        if (!txt) { this.err = '붙여넣은 글자가 없습니다'; this.render(); return; }
        let f: SaveFile;
        try { f = parseSave(txt); } catch (e) { this.err = `불러오지 못했습니다: ${String((e as Error)?.message ?? e)}`; this.render(); return; }
        this.textBox = null;
        await this.run('불러오는 중…', () => this.hooks.load(f));
        return;
      }
      case 'dosave': case 'overwrite': {
        const label = (this.root.querySelector<HTMLInputElement>('#mLabel')?.value ?? '').trim();
        try {
          const meta = await this.hooks.save(m === 'overwrite' ? v : null, m === 'overwrite' ? (listSaves().find((s) => s.slot === v)?.label ?? label) : label);
          this.hide();
          this.onSaved?.(meta);
        } catch (e) { this.err = `저장하지 못했습니다: ${String((e as Error)?.message ?? e)} — 파일로 내보내기를 써 보세요`; this.render(); }
        return;
      }
    }
  }

  /** 밖(main)에서 오류를 보여 줄 때 (온라인 연결 끊김 등) */
  setError(msg: string): void { this.err = msg; if (this.open) this.render(); }

  /** 저장이 끝났을 때 (main이 알림 띄움) */
  onSaved?: (m: SaveMeta) => void;

  /** 메뉴 안 확인 창 (예/취소). Enter = 예, Esc = 취소 */
  private ask(text: string, ok = '예'): Promise<boolean> {
    return new Promise((resolve) => {
      this.asking = { text, ok, resolve };
      this.render();
      this.root.querySelector<HTMLElement>('[data-m="askno"]')?.focus();
    });
  }

  private answer(yes: boolean): void {
    const a = this.asking; if (!a) return;
    this.asking = null;
    this.render();
    a.resolve(yes);
  }

  private async run(msg: string, f: () => Promise<void>): Promise<void> {
    this.busy = msg; this.err = ''; this.render();
    try { await f(); this.busy = ''; this.hide(); } catch (e) {
      this.busy = ''; this.err = String((e as Error)?.message ?? e); this.render();
    }
  }

  private async importFile(file: File): Promise<void> {
    let f: SaveFile;
    try { f = parseSave(await file.text()); } catch (e) { this.err = `불러오지 못했습니다: ${String((e as Error)?.message ?? e)}`; this.render(); return; }
    if (f.record?.cmds?.length && (await this.ask(`이 파일에는 기보 ${f.record.cmds.length}수가 들어 있습니다. 리플레이로 볼까요? (취소 = 이어서 하기)`, '리플레이'))) {
      await this.run('리플레이를 준비하는 중…', () => this.hooks.replay(f));
      return;
    }
    await this.run('불러오는 중…', () => this.hooks.load(f));
  }

  private download(f: SaveFile): void {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(f)], { type: 'application/json' }));
    a.download = saveFileName(f);
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  render(): void {
    const body = this.screen === 'new' ? this.newHtml() : this.screen === 'load' ? this.loadHtml() : this.screen === 'save' ? this.saveHtml()
      : this.screen === 'room' ? this.roomHtml() : this.screen === 'join' ? this.joinHtml() : this.homeHtml();
    this.root.innerHTML = `<div class="mcard mcard-${this.screen}">${body}${this.err ? `<div class="merr">${esc(this.err)}</div>` : ''}${this.busy ? `<div class="mbusy">${esc(this.busy)}</div>` : ''}${this.textBox ? this.textBoxHtml() : ''}${this.asking ? `<div class="mask" role="alertdialog" aria-modal="true"><div class="maskbox"><div class="masktext">${esc(this.asking.text)}</div><div class="mfoot"><button data-m="askno">취소</button><button class="primary mprimary" data-m="askyes">${esc(this.asking.ok)}</button></div></div></div>` : ''}</div>`;
  }

  private head(title: string, back = true): string {
    return `<div class="mhead">${back ? '<button class="mback" data-m="home" aria-label="뒤로">←</button>' : ''}<h2>${esc(title)}</h2></div>`;
  }

  private homeHtml(): string {
    const cur = this.hooks.current();
    const saves = listSaves();
    return `<div class="mlogo"><div class="mbig">OCS</div><div class="msub">Operational Combat Series</div></div>
      ${cur ? `<button class="mitem mresume" data-m="resume"><b>게임으로 돌아가기</b><span>${esc(cur.titleName)} · ${esc(cur.scenarioName)} · ${esc(cur.where)}</span></button>` : ''}
      <button class="mitem ${cur ? '' : 'mprimary'}" data-m="new"><b>새 게임</b><span>타이틀 · 시나리오 · 선택 규칙 · 플레이 방식 고르기</span></button>
      <button class="mitem" data-m="load"><b>불러오기</b><span>${saves.length ? `저장 ${saves.length}개` : '저장된 게임 또는 파일'}</span></button>
      ${cur ? '<button class="mitem" data-m="save"><b>저장</b><span>지금 게임을 저장 칸이나 파일로</span></button>' : ''}
      ${this.hooks.online.status()?.role === 'host' ? '<button class="mitem" data-m="room"><b>온라인 방</b><span>초대 코드 · 연결 상태</span></button>'
        : `<button class="mitem" data-m="join"><b>온라인 참가</b><span>${this.hooks.online.status() ? '참가 중 — 연결 상태' : '친구가 연 방에 초대 코드로 들어가기'}</span></button>`}
      <button class="mlink" data-m="qa" title="기능을 하나씩 확인하는 점검 목록 — 항목마다 준비된 상황에서 시작 (Sicily II)">🔧 QA 점검 (개발·시험용)</button>`;
  }

  private seatChips(): string {
    const st = this.hooks.online.status(); if (!st) return '';
    const sn = this.hooks.online.sideNames();
    const name = (k: SeatKind) => (k === 'watch' ? '관전' : sn[k]);
    return `<div class="mseats">${st.seats.map((x) => `<span class="mseat ${x.connected ? 'on' : ''}">${esc(name(x.seat))}${x.host ? ' (방장)' : ''}${x.seat === st.mySeat && (st.role === 'host' ? x.host : !x.host) ? ' · 나' : ''} — ${x.connected ? '연결됨' : '비어 있음'}</span>`).join('')}</div>`;
  }

  private codeBox(id: string, value: string, readonly: boolean, placeholder = ''): string {
    return `<textarea id="${id}" class="mcode" spellcheck="false" ${readonly ? 'readonly' : 'data-keep="1"'} placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
      + (readonly ? `<div class="mrow"><button class="primary" data-m="copycode" data-v="${id}">${this.copiedId === id ? '복사했습니다 ✓' : '복사'}</button><span class="mmuted">카톡·메신저로 보내세요 (${value.length}자)</span></div>` : '');
  }

  private roomHtml(): string {
    const st = this.hooks.online.status();
    if (!st || st.role !== 'host') return `${this.head('온라인 방')}<div class="mnote">열린 온라인 방이 없습니다. 새 게임 → 플레이 방식 '온라인'으로 시작하거나, 온라인 판 저장을 불러오면 방이 열립니다.</div>`;
    const oppOn = st.seats.some((x) => !x.host && x.seat !== 'watch' && x.connected);
    return `${this.head('온라인 방')}
      <div class="mnote">이 브라우저가 <b>방장</b>입니다 — 판(주사위 포함)은 여기서 처리되고 자동 저장됩니다. 친구에게 초대 코드를 보내고, 친구가 돌려준 응답 코드를 붙여 넣으면 연결됩니다. 상대가 같은 버전의 게임 파일을 써야 합니다.</div>
      ${this.seatChips()}
      <section class="mstep"><h3><em>1</em>초대 코드 ${oppOn ? '(관전자 초대)' : ''}</h3>
        ${st.invite ? this.codeBox('mInvite', st.invite, true) : ''}
        <div class="mrow"><button class="${st.invite ? '' : 'primary mprimary'}" data-m="mkinvite">${st.invite ? '새 초대 코드 만들기' : '초대 코드 만들기'}</button></div></section>
      <section class="mstep"><h3><em>2</em>친구의 응답 코드</h3>
        ${this.codeBox('mAnswer', this.fields.mAnswer ?? '', false, '친구가 보낸 응답 코드를 여기에 붙여 넣기 (OCS1A-…)')}
        <div class="mrow"><button class="${st.invite ? 'primary mprimary' : ''}" data-m="accept" ${st.invite ? '' : 'disabled'}>연결</button></div></section>
      <div class="mnote">연결이 끊기면 다시 '초대 코드 만들기'부터. 나중에 이어서 하려면 불러오기 → 이 판의 자동 저장(또는 저장 칸)을 열면 방이 다시 열립니다.</div>
      <div class="mfoot"><button data-m="leave">방 닫기</button><button class="primary" data-m="resume">게임으로 돌아가기</button></div>`;
  }

  private joinHtml(): string {
    const st = this.hooks.online.status();
    const guest = st?.role === 'guest' ? st : null;
    const head = this.head('온라인 참가');
    if (guest?.connected && guest.mySeat) return `${head}<div class="mnote">방에 참가해 있습니다.</div>${this.seatChips()}<div class="mfoot"><button data-m="leave">방에서 나가기</button><button class="primary" data-m="resume">게임으로 돌아가기</button></div>`;
    return `${head}
      <div class="mnote">친구가 연 방에 들어갑니다. 판과 주사위는 방장 브라우저에서 처리되고, 저장도 방장 쪽에 남습니다. 방장과 같은 버전의 게임 파일이어야 합니다.</div>
      <section class="mstep"><h3><em>1</em>방장의 초대 코드</h3>
        ${this.codeBox('mInviteIn', this.fields.mInviteIn ?? '', false, '방장이 보낸 초대 코드를 여기에 붙여 넣기 (OCS1I-…)')}
        <div class="mrow"><button class="${this.answerCode ? '' : 'primary mprimary'}" data-m="mkanswer">응답 코드 만들기</button></div></section>
      ${this.answerCode ? `<section class="mstep"><h3><em>2</em>응답 코드를 방장에게</h3>${this.codeBox('mAns', this.answerCode, true)}
        <div class="mnote">${guest?.connected ? '연결됨 — 방장이 판을 보내는 중…' : '방장이 이 코드를 붙여 넣고 "연결"을 누르면 게임이 자동으로 열립니다. 이 화면을 닫지 마세요.'}</div></section>` : ''}
      <div class="mfoot">${guest ? '<button data-m="leave">취소</button>' : '<button data-m="home">취소</button>'}</div>`;
  }

  private newHtml(): string {
    const t = titleById(this.titleId)!;
    const scen = this.scenarios(t);
    if (scen && !scen.some((s) => s.id === this.scenarioId)) this.scenarioId = scen[0]?.id ?? '';
    const r = t.scenarios[this.scenarioId];
    const titles = TITLES.map((x) => `<button class="mopt ${x.id === t.id ? 'on' : ''}" data-m="title" data-v="${x.id}" aria-pressed="${x.id === t.id}"><b>${esc(x.name)}</b><span>${esc(x.blurb)}</span></button>`).join('')
      + '<div class="mopt mfuture"><b>다른 타이틀</b><span>데이터가 준비되면 여기에 추가됩니다</span></div>';
    const scenList = !scen ? '<div class="mnote">시나리오 목록을 읽는 중…</div>'
      : !scen.length ? '<div class="mnote">시나리오가 없습니다</div>'
      : scen.map((s) => `<button class="mopt ${s.id === this.scenarioId ? 'on' : ''}" data-m="scen" data-v="${s.id}" aria-pressed="${s.id === this.scenarioId}"><b>${esc(s.name)}</b><span>${esc(s.sub)}</span></button>`).join('');
    const detail = r ? `<div class="mdetail">
        <div><span class="mk">선공</span>${(t.sideNames ?? SIDE_KO)[r.firstPlayer]}${r.setupOrder ? ` · <span class="mk">배치 순서</span>${r.setupOrder.map((s) => (t.sideNames ?? SIDE_KO)[s]).join(' → ')}` : ''}</div>
        ${r.victory?.length ? `<div class="mk2">승리 조건</div><ul>${r.victory.map((v) => `<li>${esc(v)}</li>`).join('')}</ul>` : ''}
        ${r.special?.length ? `<details><summary>특별 규칙 ${r.special.length}개</summary><ul>${r.special.map((v) => `<li>${esc(v)}</li>`).join('')}</ul></details>` : ''}
      </div>` : this.scenarioId === DEMO ? '<div class="mdetail">실제 카운터를 가짜 위치에 놓은 연습판입니다. 규칙 판정은 그대로 작동합니다.</div>' : '';
    // 선택 규칙: OCS 21장 공용 선택 규칙과 타이틀 규칙서의 선택 규칙·변형을 나눠서. 규칙서가 기본으로 쓰는 것은 처음부터 켜짐
    const opts = this.scenarioId === DEMO ? [] : optionalList(t, this.scenarioId);
    // 한 규칙 = 한 카드: 번호 · 이름 (+ 규칙서 기본) / 설명 한 줄. 'id 이름 — 설명' 또는 'id 이름: 설명'을 나눔
    const ruleCard = (x: OptionalRule) => {
      const body = x.text.startsWith(x.id) ? x.text.slice(x.id.length).trim() : x.text;
      const cuts = [[body.indexOf(' — '), 3], [body.indexOf(': '), 2]].filter(([i]) => i! >= 0).sort((p, q) => p[0]! - q[0]!);
      const [cut, len] = cuts[0] ?? [-1, 0];
      const name = cut! >= 0 ? body.slice(0, cut) : body;
      const desc = cut! >= 0 ? body.slice(cut! + len!) : '';
      const on = this.optChecked(x);
      return `<label class="mrule ${on ? 'on' : ''}"><input type="checkbox" data-opt="${esc(x.id)}" ${on ? 'checked' : ''}><span class="mrid">${esc(x.id)}</span><span class="mrbody"><span class="mrname"><b>${esc(name)}</b>${x.default ? '<i class="mrdef">규칙서 기본</i>' : ''}</span>${desc ? `<span>${esc(desc)}</span>` : ''}</span></label>`;
    };
    const optGroup = (g: 'core' | 'title', head: string) => {
      const xs = opts.filter((x) => x.group === g);
      if (!xs.length) return '';
      const n = xs.filter((x) => this.optChecked(x)).length;
      return `<div class="mrgroup"><div class="mrhead">${head}<span>${n}/${xs.length} 켬</span></div>${xs.map(ruleCard).join('')}</div>`;
    };
    const opt = !this.scenarioId ? '<div class="mnote">시나리오를 먼저 고르세요</div>'
      : !opts.length ? '<div class="mnote">이 시나리오에서 고를 선택 규칙이 없습니다</div>'
      : optGroup('core', '공용 (OCS 21장)') + optGroup('title', `${esc(t.name)}`);
    const modes = PLAY_MODES.map((p) => `<button class="mopt ${p.id === this.mode ? 'on' : ''}" data-m="mode" data-v="${p.id}" aria-pressed="${p.id === this.mode}" ${p.ready ? '' : 'disabled'}><b>${esc(p.name)}${p.ready ? '' : ' <i>준비 중</i>'}</b><span>${esc(p.text)}</span></button>`).join('');
    const sn = t.sideNames ?? SIDE_KO;
    const sides = this.mode === 'online' ? `<div class="mk2">내 진영 (방장)</div><div class="mlist mrowlist">${(['allied', 'axis'] as const).map((k) => `<button class="mopt ${this.hostSide === k ? 'on' : ''}" data-m="side" data-v="${k}" aria-pressed="${this.hostSide === k}"><b>${esc(sn[k])}</b></button>`).join('')}</div><div class="mnote">시작하면 초대 코드를 만들어 친구에게 보냅니다. 친구는 상대 진영을 맡습니다.</div>` : '';
    const ready = !!this.scenarioId && PLAY_MODES.find((p) => p.id === this.mode)?.ready;
    return `${this.head('새 게임')}
      <div class="mgrid mgrid4">
        <section><h3><em>1</em>타이틀</h3><div class="mlist">${titles}</div></section>
        <section><h3><em>2</em>시나리오</h3><div class="mlist mscroll">${scenList}</div>${detail}</section>
        <section><h3><em>3</em>선택 규칙</h3><div class="mlist mscroll mrules">${opt}</div></section>
        <section><h3><em>4</em>플레이 방식</h3><div class="mlist">${modes}</div>${sides}</section>
      </div>
      <div class="mfoot"><button data-m="home">취소</button><button class="primary mprimary" data-m="start" ${ready ? '' : 'disabled'}>게임 시작 ▶</button></div>`;
  }

  /** 저장 글자 복사·붙여넣기 창 */
  private textBoxHtml(): string {
    const t = this.textBox!;
    if (t.mode === 'copy') {
      return `<div class="mask" role="dialog" aria-modal="true"><div class="maskbox mtextbox"><div class="masktext"><b>저장을 글자로 복사</b> — 다른 기기의 '붙여넣어 불러오기'에 붙이면 이어서 할 수 있습니다. (${(t.text.length / 1024).toFixed(0)} KB)</div>`
        + `<textarea id="mText" readonly spellcheck="false">${esc(t.text)}</textarea>`
        + `<div class="mfoot"><button data-m="tbclose">닫기</button><button class="primary mprimary" data-m="tbcopy">${this.copied ? '복사했습니다 ✓' : '클립보드에 복사'}</button></div></div></div>`;
    }
    return `<div class="mask" role="dialog" aria-modal="true"><div class="maskbox mtextbox"><div class="masktext"><b>붙여넣어 불러오기</b> — '복사'로 옮긴 저장 글자를 아래에 붙여 넣으세요.</div>`
      + `<textarea id="mText" spellcheck="false" placeholder="여기에 붙여넣기 (Ctrl+V)"></textarea>`
      + `<div class="mfoot"><button data-m="tbclose">취소</button><button class="primary mprimary" data-m="tbload">불러오기</button></div></div></div>`;
  }

  private row(s: SaveMeta, forSave = false): string {
    const name = s.slot === AUTO_SLOT ? '자동 저장' : s.label || s.scenarioName;
    const mode = PLAY_MODES.find((p) => p.id === s.mode)?.name ?? s.mode;
    return `<div class="msave">
      <div class="msinfo"><b>${esc(name)}</b><span>${esc(s.titleName)} · ${esc(s.scenarioName)} · ${esc(s.where)}</span><span class="mmuted">${esc(mode)}${s.optionals.length ? ' · 선택 규칙' : ''}${s.moves ? ` · 기보 ${s.moves}수` : ''} · ${when(s.savedAt)}</span></div>
      <div class="msbtn">${forSave
        ? (s.slot === AUTO_SLOT ? '' : `<button data-m="overwrite" data-v="${s.slot}">덮어쓰기</button>`)
        : `<button class="primary" data-m="open" data-v="${s.slot}">불러오기</button>${s.moves ? `<button data-m="replay" data-v="${s.slot}" title="처음부터 한 수씩 다시 보기 (기보 ${s.moves}수)">리플레이</button>` : ''}<button data-m="export" data-v="${s.slot}" title="JSON 파일로 내려받기">파일로</button><button data-m="copy" data-v="${s.slot}" title="글자로 복사 — 파일 내려받기가 안 되는 화면(비공개 웹 페이지 등)에서">복사</button>${s.slot === AUTO_SLOT ? '' : `<button data-m="del" data-v="${s.slot}" title="지우기" aria-label="지우기">✕</button>`}`}</div>
    </div>`;
  }

  private loadHtml(): string {
    const saves = listSaves();
    return `${this.head('불러오기')}
      <div class="mlist">${saves.length ? saves.map((s) => this.row(s)).join('') : '<div class="mnote">이 브라우저에 저장된 게임이 없습니다.</div>'}</div>
      <div class="mfoot"><button data-m="paste">붙여넣어 불러오기…</button><button data-m="import">파일에서 불러오기…</button><input type="file" id="mFile" accept=".json,application/json" hidden></div>
      <div class="mnote">저장은 이 브라우저에만 남습니다. 다른 기기로 옮기려면 "파일로" 또는 "복사"를 쓰세요. 파일 내려받기가 막힌 화면(비공개 웹 페이지 등)에서는 "복사" → 다른 기기에서 "붙여넣어 불러오기".</div>`;
  }

  private saveHtml(): string {
    const cur = this.hooks.current();
    if (!cur) return `${this.head('저장')}<div class="mnote">열린 게임이 없습니다.</div>`;
    const saves = listSaves().filter((s) => s.slot !== AUTO_SLOT);
    return `${this.head('저장')}
      <div class="mnote">${esc(cur.titleName)} · ${esc(cur.scenarioName)} · ${esc(cur.where)}</div>
      <div class="mnew"><input id="mLabel" type="text" maxlength="60" placeholder="저장 이름 (비우면 시나리오 이름)"><button class="primary mprimary" data-m="dosave">새 칸에 저장</button></div>
      ${saves.length ? `<h3>기존 칸에 덮어쓰기</h3><div class="mlist">${saves.map((s) => this.row(s, true)).join('')}</div>` : ''}
      <div class="mfoot"><button data-m="copy">글자로 복사</button><button data-m="export">파일로 내보내기</button><button data-m="resume">닫기</button></div>`;
  }
}
