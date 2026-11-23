// 첫 화면 메뉴: 새 게임(타이틀 → 시나리오 → 플레이 방식) · 불러오기 · 저장.

import { loadScenarioIndex, type ScenarioIndexEntry } from '../scenarios/vassal';
import { PLAY_MODES, TITLES, titleById, type PlayMode, type TitleDef } from '../titles';
import { deleteSave, listSaves, parseSave, readSave, saveFileName, AUTO_SLOT, type SaveFile, type SaveMeta } from '../saves';

export interface NewGameOpts { titleId: string; scenarioId: string; optionals: string[]; mode: PlayMode }

export interface MenuHooks {
  start(o: NewGameOpts): Promise<void>;
  load(f: SaveFile): Promise<void>;
  /** 지금 열린 게임 (없으면 null) — 돌아가기·저장에 씀 */
  current(): { titleName: string; scenarioName: string; where: string } | null;
  /** 지금 게임을 칸에 저장 (slot 없으면 새 칸). 실패하면 오류 */
  save(slot: string | null, label: string): SaveMeta;
  /** 지금 게임을 SaveFile로 (파일 내보내기용) */
  snapshot(): SaveFile;
}

type Screen = 'home' | 'new' | 'load' | 'save';
const DEMO = 'demo';
const SIDE_KO = { allied: '연합', axis: '추축' } as const;
const MONTH: Record<string, number> = { June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12, January: 1, February: 2, March: 3, April: 4, May: 5 };
const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const koDate = (d: string) => { const m = /^(\w+)\s+(\d+)$/.exec(d.trim()); return m && MONTH[m[1]!] ? `${MONTH[m[1]!]}월 ${m[2]}일` : d; };
const when = (t: number) => { const d = new Date(t); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };

export class Menu {
  private screen: Screen = 'home';
  private titleId = TITLES[0]!.id;
  private scenarioId = '';
  private mode: PlayMode = 'hotseat';
  private optionals = false;
  private index = new Map<string, ScenarioIndexEntry[] | 'error'>();
  private busy = '';
  private err = '';
  /** 메뉴 안에 띄우는 확인 창. 브라우저 confirm()은 Artifact 화면에서 늘 '취소'라 쓰지 않는다 */
  private asking: { text: string; ok: string; resolve: (yes: boolean) => void } | null = null;
  /** 저장을 글자로 옮기는 창: 'copy' = 이 저장을 복사, 'paste' = 붙여넣어 불러오기 (파일 내려받기가 막힌 화면용) */
  private textBox: { mode: 'copy'; text: string; name: string } | { mode: 'paste' } | null = null;
  private copied = false;

  constructor(private root: HTMLElement, private hooks: MenuHooks) {
    try {
      const last = JSON.parse(localStorage.getItem('ocs.lastNew') ?? 'null') as Partial<NewGameOpts> | null;
      if (last?.titleId && titleById(last.titleId)) { this.titleId = last.titleId; this.scenarioId = last.scenarioId ?? ''; this.optionals = !!last.optionals?.length; }
    } catch { /* 저장소 없음 */ }
    root.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-m]');
      if (!b || b.hasAttribute('disabled')) return;
      if (this.asking) { if (b.dataset.m === 'askyes' || b.dataset.m === 'askno') this.answer(b.dataset.m === 'askyes'); return; }
      void this.onClick(b.dataset.m!, b.dataset.v ?? '');
    });
    root.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.id === 'mOpt') this.optionals = t.checked;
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

  show(screen: Screen = 'home'): void { this.root.hidden = false; this.go(screen); }
  hide(): void { this.root.hidden = true; }

  private go(s: Screen): void {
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
      case 'home': case 'new': case 'load': case 'save': this.go(m); return;
      case 'resume': this.hide(); return;
      case 'title': this.titleId = v; this.scenarioId = ''; void this.ensureIndex(v); this.render(); return;
      case 'scen': this.scenarioId = v; this.render(); return;
      case 'mode': this.mode = v as PlayMode; this.render(); return;
      case 'start': {
        if (this.hooks.current() && !(await this.ask('새 게임을 시작하면 지금 게임의 자동 저장이 새 게임으로 바뀝니다. 계속할까요?\n(남기려면 취소하고 먼저 "저장"하세요)', '새 게임 시작'))) return;
        const t = titleById(this.titleId)!;
        const o: NewGameOpts = { titleId: t.id, scenarioId: this.scenarioId, optionals: this.optionals && t.optionals ? t.optionals.ids : [], mode: this.mode };
        try { localStorage.setItem('ocs.lastNew', JSON.stringify(o)); } catch { /* 저장소 없음 */ }
        await this.run('게임을 준비하는 중…', () => this.hooks.start(o));
        return;
      }
      case 'open': {
        const f = readSave(v);
        if (!f) { this.err = '저장 칸을 읽지 못했습니다'; this.render(); return; }
        await this.run('불러오는 중…', () => this.hooks.load(f));
        return;
      }
      case 'del': {
        const m0 = listSaves().find((s) => s.slot === v);
        if (m0 && (await this.ask(`"${m0.label || m0.scenarioName}" 저장을 지울까요? 되돌릴 수 없습니다.`, '지우기'))) { deleteSave(v); this.render(); }
        return;
      }
      case 'export': {
        const f = v ? readSave(v) : this.hooks.snapshot();
        if (f) this.download(f);
        return;
      }
      case 'import': this.root.querySelector<HTMLInputElement>('#mFile')?.click(); return;
      case 'copy': {
        const f = v ? readSave(v) : this.hooks.snapshot();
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
          const meta = this.hooks.save(m === 'overwrite' ? v : null, m === 'overwrite' ? (listSaves().find((s) => s.slot === v)?.label ?? label) : label);
          this.hide();
          this.onSaved?.(meta);
        } catch (e) { this.err = `저장하지 못했습니다: ${String((e as Error)?.message ?? e)} — 파일로 내보내기를 써 보세요`; this.render(); }
        return;
      }
    }
  }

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
    const body = this.screen === 'new' ? this.newHtml() : this.screen === 'load' ? this.loadHtml() : this.screen === 'save' ? this.saveHtml() : this.homeHtml();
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
      <button class="mitem ${cur ? '' : 'mprimary'}" data-m="new"><b>새 게임</b><span>타이틀 · 시나리오 · 플레이 방식 고르기</span></button>
      <button class="mitem" data-m="load"><b>불러오기</b><span>${saves.length ? `저장 ${saves.length}개` : '저장된 게임 또는 파일'}</span></button>
      ${cur ? '<button class="mitem" data-m="save"><b>저장</b><span>지금 게임을 저장 칸이나 파일로</span></button>' : ''}`;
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
    const opt = t.optionals && this.scenarioId !== DEMO ? `<label class="mcheck"><input type="checkbox" id="mOpt" ${this.optionals ? 'checked' : ''}> 선택 규칙 사용 <span>${esc(t.optionals.text)}</span></label>` : '';
    const modes = PLAY_MODES.map((p) => `<button class="mopt ${p.id === this.mode ? 'on' : ''}" data-m="mode" data-v="${p.id}" aria-pressed="${p.id === this.mode}" ${p.ready ? '' : 'disabled'}><b>${esc(p.name)}${p.ready ? '' : ' <i>준비 중</i>'}</b><span>${esc(p.text)}</span></button>`).join('');
    const ready = !!this.scenarioId && PLAY_MODES.find((p) => p.id === this.mode)?.ready;
    return `${this.head('새 게임')}
      <div class="mgrid">
        <section><h3><em>1</em>타이틀</h3><div class="mlist">${titles}</div></section>
        <section><h3><em>2</em>시나리오</h3><div class="mlist mscroll">${scenList}</div>${detail}${opt}</section>
        <section><h3><em>3</em>플레이 방식</h3><div class="mlist">${modes}</div></section>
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
      <div class="msinfo"><b>${esc(name)}</b><span>${esc(s.titleName)} · ${esc(s.scenarioName)} · ${esc(s.where)}</span><span class="mmuted">${esc(mode)}${s.optionals.length ? ' · 선택 규칙' : ''} · ${when(s.savedAt)}</span></div>
      <div class="msbtn">${forSave
        ? (s.slot === AUTO_SLOT ? '' : `<button data-m="overwrite" data-v="${s.slot}">덮어쓰기</button>`)
        : `<button class="primary" data-m="open" data-v="${s.slot}">불러오기</button><button data-m="export" data-v="${s.slot}" title="JSON 파일로 내려받기">파일로</button><button data-m="copy" data-v="${s.slot}" title="글자로 복사 — 파일 내려받기가 안 되는 화면(비공개 웹 페이지 등)에서">복사</button>${s.slot === AUTO_SLOT ? '' : `<button data-m="del" data-v="${s.slot}" title="지우기" aria-label="지우기">✕</button>`}`}</div>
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
