// QA 점검 칸 (지도 왼쪽 위): 장·항목 목록, 지금 항목 카드, 자동 확인, 문제 기록·보고서
import type { GameState } from '../engine/game';
import type { QaRef } from './kit';
import { QA_CHAPTERS, QA_ITEMS, type QaItem } from './items';

const KEY = 'ocs.qa';
const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export interface QaIssue { id: string; title: string; note: string; at: number; slot?: string; where?: string }
interface QaSaved { cur: string | null; ch: number; done: Record<string, 'auto' | 'hand'>; issues: QaIssue[]; ref: QaRef | null; fold: boolean; started: string | null }

export interface QaHooks {
  /** 항목의 상황으로 게임을 엶 (ref = 자동 확인에 쓸 기억) */
  start(item: QaItem): Promise<QaRef>;
  /** 지금 판을 저장 칸에 남기고 그 칸 id (문제 기록용) */
  saveNow(label: string): Promise<string | undefined>;
  /** 지금 위치 한 줄 (턴·단계) */
  where(): string;
  /** QA 점검 끝내기 */
  close(): void;
}

export class QaPanel {
  st: QaSaved;
  active = false;
  private note: string | null = null;
  private lastHtml = '';
  constructor(private el: HTMLElement, private hooks: QaHooks) {
    let st: QaSaved | null = null;
    try { st = JSON.parse(localStorage.getItem(KEY) ?? 'null') as QaSaved | null; } catch { /* 저장소 없음 */ }
    this.st = { cur: null, ch: 1, done: {}, issues: [], ref: null, fold: false, started: null, ...(st ?? {}) };
    el.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-qa]'); if (b) void this.act(b.dataset.qa!); });
    el.addEventListener('change', (e) => { const t = e.target as HTMLSelectElement; if (t.dataset.qasel !== undefined) void this.act(`item:${t.value}`); });
  }

  private save(): void { try { localStorage.setItem(KEY, JSON.stringify(this.st)); } catch { /* 저장소 가득·없음 */ } }
  get item(): QaItem | undefined { return QA_ITEMS.find((i) => i.id === this.st.cur); }

  open(): void {
    this.active = true;
    if (!this.st.cur) { const first = QA_ITEMS.find((i) => !this.st.done[i.id]) ?? QA_ITEMS[0]!; this.st.cur = first.id; this.st.ch = first.ch; }
    this.el.hidden = false; this.render(); this.save();
  }
  hide(): void { this.active = false; this.el.hidden = true; this.lastHtml = ''; }
  /** 지금 항목의 상황으로 시작 */
  async startCurrent(): Promise<void> {
    const it = this.item; if (!it) return;
    this.st.ref = await this.hooks.start(it); this.st.started = it.id; this.save(); this.render();
  }

  /** 화면이 그릴 때마다: 지금 항목의 자동 확인 */
  tick(g: GameState | null): void {
    if (!this.active) return;
    const it = this.item, ref = this.st.ref;
    if (g && it?.check && ref && this.st.started === it.id && !this.st.done[it.id]) {
      let ok = false; try { ok = it.check(g, ref); } catch { ok = false; }
      if (ok) { this.st.done[it.id] = 'auto'; this.save(); }
    }
    this.render();
  }

  private async act(a: string): Promise<void> {
    const [k, x] = a.split(':');
    const it = this.item;
    switch (k) {
      case 'fold': this.st.fold = !this.st.fold; break;
      case 'ch': this.st.ch = Number(x); break;
      case 'item': { this.st.cur = x!; this.note = null; const q = this.item; if (q) this.st.ch = q.ch; break; }
      case 'start': await this.startCurrent(); return;
      case 'ok': if (it) { if (this.st.done[it.id]) delete this.st.done[it.id]; else this.st.done[it.id] = 'hand'; } break;
      case 'issue': this.note = this.note === null ? '' : null; break;
      case 'issueSave': {
        if (!it) break;
        const ta = this.el.querySelector<HTMLTextAreaElement>('#qaNote');
        const note = (ta?.value ?? '').trim();
        if (!note) { ta?.focus(); return; }
        const slot = this.st.started === it.id ? await this.hooks.saveNow(`QA 문제: ${it.title}`) : undefined;
        this.st.issues.push({ id: it.id, title: it.title, note, at: Date.now(), slot, where: this.st.started === it.id ? this.hooks.where() : undefined });
        this.note = null;
        break;
      }
      case 'next': { const i = QA_ITEMS.findIndex((q) => q.id === this.st.cur); const n = QA_ITEMS.slice(i + 1).find((q) => !this.st.done[q.id]) ?? QA_ITEMS[i + 1]; if (n) { this.st.cur = n.id; this.st.ch = n.ch; this.note = null; } break; }
      case 'export': this.exportReport(); return;
      case 'reset': if (confirm('QA 점검 진행 상황(확인 표시·문제 기록)을 모두 지울까요?')) { this.st.done = {}; this.st.issues = []; } break;
      case 'close': this.hooks.close(); return;
    }
    this.save(); this.render();
  }

  private exportReport(): void {
    const n = Object.keys(this.st.done).length;
    const lines = [`OCS QA 점검 보고서 — ${new Date().toLocaleString()}`, `확인 ${n} / ${QA_ITEMS.length}`, ''];
    for (let c = 1; c <= QA_CHAPTERS.length; c++) {
      lines.push(`## ${c} ${QA_CHAPTERS[c - 1]}`);
      for (const it of QA_ITEMS.filter((i) => i.ch === c)) {
        const d = this.st.done[it.id];
        lines.push(`- [${d ? 'x' : ' '}] ${it.title}${d === 'auto' ? ' (자동)' : ''}`);
        for (const is of this.st.issues.filter((i) => i.id === it.id)) lines.push(`    ⚠ ${is.note}${is.where ? ` — ${is.where}` : ''}${is.slot ? ` [저장 칸: QA 문제: ${it.title}]` : ''}`);
      }
      lines.push('');
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([String.fromCharCode(0xfeff) + lines.join('\n')], { type: 'text/plain;charset=utf-8' }));
    a.download = `ocs-qa-보고서-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.txt`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  render(): void {
    if (!this.active) return;
    const st = this.st, total = QA_ITEMS.length, n = QA_ITEMS.filter((i) => st.done[i.id]).length;
    const head = `<div class="qah"><b>QA 점검</b><span class="qan">${n} / ${total}</span><div class="qabar"><i style="width:${Math.round((n / total) * 100)}%"></i></div>`
      + `<button data-qa="fold" title="접기·펴기">${st.fold ? '▸' : '▾'}</button><button data-qa="close" title="QA 점검 닫기">✕</button></div>`;
    if (st.fold) { if (this.lastHtml !== head) { this.lastHtml = head; this.el.innerHTML = head; } return; }
    // 장·항목은 고르기 상자 하나 (지도를 덜 가리게): 장마다 묶음, 항목 앞에 ✓·⚠
    const sel = `<select class="qasel" data-qasel aria-label="점검 항목">${QA_CHAPTERS.map((name, i) => {
      const c = i + 1, its = QA_ITEMS.filter((q) => q.ch === c), d = its.filter((q) => st.done[q.id]).length;
      return `<optgroup label="${c} ${esc(name)} — ${d}/${its.length}">${its.map((q) => `<option value="${q.id}" ${q.id === st.cur ? 'selected' : ''}>${st.done[q.id] ? '✓' : st.issues.some((x) => x.id === q.id) ? '⚠' : '·'} ${esc(q.title)}</option>`).join('')}</optgroup>`;
    }).join('')}</select>`;
    const chs = `<div class="qachs">${QA_CHAPTERS.map((name, i) => { const c = i + 1, its = QA_ITEMS.filter((q) => q.ch === c), d = its.filter((q) => st.done[q.id]).length; return `<span class="${d === its.length ? 'done' : c === st.ch ? 'on' : ''}" title="${c} ${esc(name)} ${d}/${its.length}">${c}</span>`; }).join('')}</div>`;
    const it = this.item;
    const idx = it ? QA_ITEMS.filter((q) => q.ch === it.ch).indexOf(it) + 1 : 0;
    const running = it && st.started === it.id;
    const card = it ? `<div class="qacard">
      <div class="qak">${it.ch} ${esc(QA_CHAPTERS[it.ch - 1]!)} · 항목 ${idx} / ${QA_ITEMS.filter((q) => q.ch === it.ch).length}</div>
      <div class="qat">${esc(it.title)}</div>
      <div><b>준비된 상황</b> — ${esc(it.where)}</div>
      <div><b>할 일</b> — ${it.todo.map((t, i) => `${'①②③④⑤'[i] ?? `${i + 1}.`} ${esc(t)}`).join(' ')}</div>
      <div><b>맞으면</b> — ${esc(it.expect)}</div>
      <div class="qast">${st.done[it.id] ? `<span class="ok">✓ 확인됨${st.done[it.id] === 'auto' ? ' (자동)' : ''}</span>` : running ? (it.check ? '진행 중 — 맞게 되면 자동으로 확인됩니다' : "진행 중 — 맞으면 '확인됨'을 누르세요") : "'▶ 이 상황으로 시작'을 누르세요"}</div>
      <div class="qabtns"><button class="primary" data-qa="start">▶ ${running ? '처음부터 다시' : '이 상황으로 시작'}</button>
      <button data-qa="ok">${st.done[it.id] ? '확인 취소' : '✓ 확인됨'}</button><button class="bad" data-qa="issue">⚠ 문제 있음</button><button data-qa="next">다음 항목 →</button></div>
      ${this.note !== null ? `<div class="qanote"><textarea id="qaNote" rows="3" placeholder="무엇이 기대와 달랐나요? (그 순간의 판이 저장 칸에 함께 남습니다)"></textarea><button data-qa="issueSave">기록</button></div>` : ''}
      ${st.issues.filter((x) => x.id === it.id).map((x) => `<div class="qaiss">⚠ ${esc(x.note)}</div>`).join('')}
    </div>` : '';
    const foot = `<div class="qafoot"><button data-qa="export">보고서 내보내기${st.issues.length ? ` (문제 ${st.issues.length})` : ''}</button><button data-qa="reset">처음부터</button></div>`;
    const html = head + chs + sel + card + foot;
    if (html === this.lastHtml) return; // 같으면 그대로 (메모를 쓰는 중에 지워지지 않게)
    this.lastHtml = html;
    const keepNote = this.el.querySelector<HTMLTextAreaElement>('#qaNote')?.value;
    this.el.innerHTML = html;
    if (keepNote !== undefined) { const ta = this.el.querySelector<HTMLTextAreaElement>('#qaNote'); if (ta) ta.value = keepNote; }
  }
}
