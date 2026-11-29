import { loadOptionalJSON } from '../loadData';
// 차트 보기 창: 엔진이 쓰는 표(전투·포격·지형·소모 등)를 한국어 표로, 그리고 원본 차트 그림.
// ⚠ 표의 수치는 MMP OCS v4.3 Charts / Sicily II TEC에서 옮긴 것이다 (비공개 저장소·비공개 Artifact 전용).
import {
  AIR_DROP_SUCCESS, ATTRITION, BARRAGE_COLUMNS, BARRAGE_TABLE, CAPTURE, COMBAT_COLUMNS, COMBAT_TABLE, DUMP_BLOW,
  FACILITY_COLUMNS, FACILITY_TABLE, MISSION_LOSS, PORT_DAMAGE_PCT, SURPRISE, type TerrainCat,
} from '../rules/ocs43-charts';
import { combatForecast, oddsColumn } from '../engine/combat';
import type { TerrainFile, TerrainRow } from '../engine/mapdata';

export type ChartTab = 'crt' | 'tec' | 'barrage' | 'misc' | 'orig' | 'reinf';
export interface CrtPreset { att?: number; def?: number; cat?: TerrainCat; drm?: number; hedgehog?: number; overrun?: boolean }
export interface ChartEnv {
  terrain: TerrainFile;
  /** 규칙 번호 ⓘ 툴팁 */
  ruleTip: (refs: string[]) => string;
  tab?: ChartTab;
  crt?: CrtPreset;
  /** 지금 고른 헥스의 지형 키 (지형표에서 강조) */
  hexTerrains?: string[];
  /** 증원표 (게임 상태에서 만든 HTML — 게임이 없으면 없음) */
  reinforcements?: () => string;
  /** 지금 타이틀의 규칙 id (예: 'sicily2', 'cbgb2') — 원본 차트를 시리즈 공용 것과 이 타이틀 것만 보여 준다. 없으면 모두 */
  rulesId?: string;
}

/** 원본 차트가 이 타이틀에서 보일 것인가: 시리즈 공용('ocs…')은 늘, 타이틀 차트는 id가 그 타이틀 이름으로 시작하는 것만 ('sicily-tec' ↔ 'sicily2') */
export function chartForTitle(chartId: string, rulesId?: string): boolean {
  return chartId.startsWith('ocs') || !rulesId || chartId.startsWith(`${rulesId.replace(/\d+$/, '')}-`);
}

const CATS: TerrainCat[] = ['xclose', 'vclose', 'close', 'open'];
const CAT_KO: Record<TerrainCat, string> = { open: '개방', close: '경장해', vclose: '중장해', xclose: '대장해' };
const TABS: Array<[ChartTab, string]> = [['crt', '전투 결과표'], ['tec', '지형 효과표'], ['barrage', '포격표'], ['misc', '그 밖의 표'], ['reinf', '증원표'], ['orig', '원본 차트']];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const ratio = (r: number) => (r >= 1 ? `${r}:1` : `1:${Math.round(1 / r)}`);
const rowLabel = (i: number, n: number) => (i === 0 ? '1 이하' : i === n - 1 ? `${n} 이상` : String(i + 1));
const pct = (p: number) => `${Math.round(p * 100)}%`;

interface OrigChart { id: string; file: string; title: string; w: number; h: number; kr?: { file: string; w: number; h: number } }
let origIndex: OrigChart[] | null = null;

let root: HTMLElement | null = null;
let state: { tab: ChartTab; crt: Required<CrtPreset>; orig: string; zoom: 'fit' | number; lang: 'en' | 'kr' } = {
  tab: 'crt', crt: { att: 12, def: 4, cat: 'close', drm: 0, hedgehog: 0, overrun: false }, orig: 'ocs43-3', zoom: 'fit', lang: 'kr',
};
try { const l = localStorage.getItem('ocs.chartLang'); if (l === 'en' || l === 'kr') state.lang = l; } catch { /* 저장소 없음 */ }
let env: ChartEnv | null = null;

export function chartsOpen(): boolean { return !!root && !root.hidden; }

export function closeCharts(): void { if (root) root.hidden = true; }

export function openCharts(e: ChartEnv): void {
  env = e;
  if (e.tab) state.tab = e.tab;
  if (e.crt) state.crt = { ...state.crt, ...Object.fromEntries(Object.entries(e.crt).filter(([, v]) => v !== undefined)) } as Required<CrtPreset>;
  if (!root) {
    root = document.createElement('div');
    root.id = 'charts';
    document.body.appendChild(root);
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onInput);
    document.addEventListener('keydown', (ev) => {
      if (chartsOpen() && ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); closeCharts(); }
    }, true);
  }
  root.hidden = false;
  render();
}

function onClick(ev: Event): void {
  const t = (ev.target as HTMLElement).closest<HTMLElement>('[data-ch]');
  if (ev.target === root) { closeCharts(); return; }
  // 증원표의 헥스 링크: 차트를 닫고 지도에서 보기 (이동은 바깥의 공통 처리가 함)
  if ((ev.target as HTMLElement).closest('[data-act^="hexgo:"], [data-goto]')) { closeCharts(); return; }
  if (!t) return;
  const [k, v] = t.dataset.ch!.split(':') as [string, string];
  if (k === 'close') closeCharts();
  else if (k === 'tab') { state.tab = v as ChartTab; render(); }
  else if (k === 'orig') { state.orig = v; render(); }
  else if (k === 'zoom') { state.zoom = v === 'fit' ? 'fit' : Number(v); render(); }
  else if (k === 'lang') { state.lang = v as 'en' | 'kr'; try { localStorage.setItem('ocs.chartLang', v); } catch { /* 저장소 없음 */ } render(); }
}

function onInput(ev: Event): void {
  const el = ev.target as HTMLInputElement | HTMLSelectElement;
  const f = el.dataset.crt as keyof CrtPreset | undefined;
  if (!f) return;
  const c = state.crt as unknown as Record<string, unknown>;
  if (f === 'cat') c.cat = el.value;
  else if (f === 'overrun') c.overrun = (el as HTMLInputElement).checked;
  else c[f] = Number(el.value) || 0;
  const body = root!.querySelector('.chbody');
  const y = body?.scrollTop ?? 0;
  // 입력 칸의 포커스를 지키려고 표와 결과만 다시 그림
  const out = root!.querySelector('#crtOut'); if (out) out.innerHTML = crtResult();
  const tbl = root!.querySelector('#crtTable'); if (tbl) tbl.innerHTML = crtTable();
  if (body) body.scrollTop = y;
  showPickedColumn();
}

/** 좁은 화면에서 고른 열이 보이도록 표를 옆으로 스크롤 */
function showPickedColumn(): void {
  const wrap = root?.querySelector<HTMLElement>('.chscroll'), th = root?.querySelector<HTMLElement>('#crtTable th.pick');
  if (!wrap || !th || wrap.scrollWidth <= wrap.clientWidth) return;
  wrap.scrollLeft = Math.max(0, th.offsetLeft - (wrap.clientWidth - th.offsetWidth) / 2);
}

function render(): void {
  if (!root || !env) return;
  const tabs = TABS.filter(([id]) => id !== 'reinf' || env!.reinforcements).map(([id, label]) => `<button data-ch="tab:${id}" class="${state.tab === id ? 'on' : ''}">${label}</button>`).join('');
  root.innerHTML = `<div class="chbox" role="dialog" aria-label="차트"><div class="chhead"><b>차트</b><div class="chtabs">${tabs}</div><button class="chx" data-ch="close" title="닫기 (Esc)" aria-label="닫기">✕</button></div><div class="chbody">${body()}</div></div>`;
  if ((state.tab === 'orig' || state.tab === 'tec') && !origIndex) void loadOrig(); // 지형 효과표 탭도 이 타이틀의 원본 그림을 찾는다
  if (state.tab === 'crt') showPickedColumn();
}

function body(): string {
  switch (state.tab) {
    case 'crt': return crtTab();
    case 'tec': return tecTab();
    case 'barrage': return barrageTab();
    case 'misc': return miscTab();
    case 'orig': return origTab();
    case 'reinf': return env?.reinforcements?.() ?? '<div class="muted">게임을 시작하면 증원표를 볼 수 있습니다</div>';
  }
}

// ---------------- 전투 결과표 (9.9) ----------------

function crtTab(): string {
  const c = state.crt, tip = env!.ruleTip;
  const num = (f: string, v: number, step = 1, min = 0) => `<input type="number" data-crt="${f}" value="${v}" step="${step}" min="${min}">`;
  const calc = `<div class="chcalc">
    <label>공격 전투력 ${num('att', c.att, 0.5)}</label><label>방어 전투력 ${num('def', c.def, 0.5)}</label>
    <label>방어 지형 <select data-crt="cat">${CATS.slice().reverse().map((k) => `<option value="${k}" ${c.cat === k ? 'selected' : ''}>${CAT_KO[k]}</option>`).join('')}</select></label>
    <label title="공격측 AR 유닛의 AR − 방어측 AR 유닛의 AR (9.6, 9.9)">AR 차 (DRM) ${num('drm', c.drm, 1, -9)}</label>
    <label title="방어 헥스의 진지 레벨: 판정 −레벨, 기습 −1 (16.0d)">진지 ${num('hedgehog', c.hedgehog, 1, 0)}</label>
    <label class="chk"><input type="checkbox" data-crt="overrun" ${c.overrun ? 'checked' : ''}> 오버런 (8.0)</label>
  </div><div id="crtOut">${crtResult()}</div>`;
  const legend = `<div class="chnote"><b>결과 읽기</b> ${tip(['9.10'])}: <code>A</code> 공격측 · <code>D</code> 방어측 · <code>L#</code> #스텝 손실 · <code>o#</code> 옵션 # (후퇴 또는 스텝 손실로 채움) · <code>e#</code> 공격측 AR이 # 이상인 유닛은 돌파 가능 · <code>DG</code> 방어측 혼란
    <br><b>기습</b> ${tip(['9.8'])}: 2d6 + AR 차 (진지 있으면 −1). 일반 공격 ${SURPRISE.regular.attacker} 이상 공격측 기습 / ${SURPRISE.regular.defender} 이하 방어측 기습, 오버런 ${SURPRISE.overrun.attacker} 이상 / ${SURPRISE.overrun.defender} 이하. 기습한 쪽이 1d6만큼 열을 자기 쪽으로 옮김.
    <br><b>승산</b> ${tip(['9.7'])}: 공격·방어 전투력을 작은 쪽으로 나눠 각각 반올림 (4.2)한 비율. 방어 지형 줄에서 그 비율을 넘지 않는 가장 오른쪽 열, 표 밖이면 끝 열. 판정 주사위 = 2d6 + AR 차 − 진지 레벨.</div>`;
  return `${calc}<div class="chscroll"><table class="chtab crt" id="crtTable">${crtTable()}</table></div>${legend}`;
}

function crtResult(): string {
  const c = state.crt;
  const o = oddsColumn(c.att, c.def, c.cat);
  const fc = combatForecast(c.cat, o.col, c.drm, c.hedgehog, c.overrun);
  const lo = Math.max(1, Math.min(15, 2 + c.drm - c.hedgehog)), hi = Math.max(1, Math.min(15, 12 + c.drm - c.hedgehog));
  return `<div class="chres"><b>${esc(o.label)}</b> → ${CAT_KO[c.cat]} 열 <b>${ratio(COMBAT_COLUMNS[c.cat][o.col]!)}</b> · 기습이 없으면 판정 ${lo === hi ? lo : `${lo}~${hi}`}행 (노란 칸)</div>`
    + `<div class="muted">확률 (방어측이 보급을 내는 경우): 공격측 기습 ${pct(fc.atkSurprise)} · 방어측 기습 ${pct(fc.defSurprise)} · 방어측 손실·옵션 ${pct(fc.defHit)} · 공격측 손실 ${pct(fc.atkHit)} · 돌파 ${pct(fc.exploit)}</div>`;
}

function crtTable(): string {
  const c = state.crt;
  const col = oddsColumn(c.att, c.def, c.cat).col;
  const lo = Math.max(1, Math.min(15, 2 + c.drm - c.hedgehog)), hi = Math.max(1, Math.min(15, 12 + c.drm - c.hedgehog));
  const head = CATS.map((k) => `<tr class="${k === c.cat ? 'cur' : ''}"><th class="cat">${CAT_KO[k]}</th>${COMBAT_COLUMNS[k].map((r, i) => `<th class="${k === c.cat && i === col ? 'pick' : ''}">${ratio(r)}</th>`).join('')}</tr>`).join('');
  const rows = COMBAT_TABLE.map((row, i) => {
    const inRange = i + 1 >= lo && i + 1 <= hi;
    return `<tr><th>${rowLabel(i, COMBAT_TABLE.length)}</th>${row.map((cell, j) => `<td class="${j === col ? 'pcol' : ''}${j === col && inRange ? ' hit' : ''}">${crtCell(cell)}</td>`).join('')}</tr>`;
  }).join('');
  return `<thead>${head}</thead><tbody>${rows}</tbody>`;
}

function crtCell(s: string): string {
  return s.split(/\s+(?=[AD])/).map((t) => `<span class="${t[0] === 'A' ? 'ra' : 'rd'}">${esc(t)}</span>`).join(' ');
}

// ---------------- 지형 효과표 ----------------

const LINE_KO: Record<string, string> = { Open: '개방', Close: '경장해', 'V. Close': '중장해', 'Very Close': '중장해', 'Extr Close': '대장해', 'Extr. Close': '대장해', ot: '다른 지형' };
const cellKo = (v: string | number) => (v === 'P' ? '불가' : v === 'All' ? '전부' : v === 'ot' ? '다른 지형' : String(v));

function tecTab(): string {
  const t = env!.terrain, cur = new Set(env!.hexTerrains ?? []), tip = env!.ruleTip;
  const notes = (t as unknown as { notes?: Record<string, string> }).notes ?? {};
  const row = (key: string, r: TerrainRow, group: string) => `<tr class="${cur.has(key) ? 'cur' : ''}"><td class="grp">${group}</td><th>${esc(r.nameKo)}<span class="muted"> ${esc(r.name)}</span></th>`
    + `<td>${LINE_KO[r.combatLine] ?? esc(r.combatLine)}</td>`
    + (['track', 'truck', 'leg'] as const).map((m) => `<td>${esc(cellKo(r.move[m] as string | number))}</td>`).join('')
    + ['armor', 'mech', 'other'].map((m) => `<td>${esc(cellKo(r.mod[m] ?? ''))}</td>`).join('') + '</tr>';
  const rows = [
    ...Object.entries(t.hexTerrain).map(([k, r]) => row(k, r as TerrainRow, '헥스')),
    ...Object.entries(t.hexFeatures).map(([k, r]) => row(k, r, '마을·도시')),
    ...Object.entries(t.lineFeatures).filter(([k]) => k !== 'track').map(([k, r]) => row(k, r, k === 'minorRiver' ? '헥스변' : '길')),
  ].join('');
  const KEYED: Record<string, string> = { P: '<b>불가</b> = 들어갈 수 없음', All: '<b>전부</b> = 도보 유닛은 들어갈 때 이동력을 전부 씀', ot: '<b>다른 지형</b> = 헥스의 다른 지형을 따름' };
  const note = Object.entries(notes).map(([k, n]) => `<li>${KEYED[k] ?? esc(n)}</li>`).join('');
  // 이 타이틀의 원본 지형 효과표 그림 (원본 차트 목록에서 id가 '-tec'로 끝나는 이 타이틀 것) — 없으면 그림 없이
  const orig = (origIndex ?? []).find((c) => c.id.endsWith('-tec') && !c.id.startsWith('ocs') && chartForTitle(c.id, env!.rulesId));
  return `<div class="chnote">${orig ? esc(orig.title.replace(/\s*지형 효과표.*$/, '')) : '이 타이틀의'} 지형 효과표. 지금 고른 헥스의 지형은 노란 줄. 이동은 헥스 하나 들어가는 MP, 전투 배수는 그 지형에서 공격·방어하는 유닛의 전투력 배수 ${tip(['9.3', '6.0'])}.</div>
  <div class="chscroll"><table class="chtab tec"><thead><tr><th></th><th>지형</th><th>전투 열</th><th>궤도</th><th>차량화</th><th>도보</th><th>기갑</th><th>기계화</th><th>그 밖</th></tr>
  <tr class="sub"><th></th><th></th><th></th><th colspan="3">이동 (MP)</th><th colspan="3">전투력 배수</th></tr></thead><tbody>${rows}</tbody></table></div>
  <ul class="chlist">${note}<li>헥스에 지형이 여럿이면 방어측이 유리한 쪽을 고름 (9.3b).</li></ul>
  ${orig ? `<details class="chorig"><summary>원본 지형 효과표 보기</summary><img src="${esc(orig.file)}" alt="${esc(orig.title)} 원본" loading="lazy"></details>` : ''}`;
}

// ---------------- 포격표 (10.0a, 10.0c) ----------------

const range = (c: { min: number; max: number }) => (c.min === -Infinity ? `${c.max} 이하` : c.max === Infinity ? `${c.min} 이상` : c.min === c.max ? `${c.min}` : `${c.min}–${c.max}`);

function barrageTab(): string {
  const tip = env!.ruleTip;
  const bh = `<tr><th>2d6</th>${BARRAGE_COLUMNS.map((c) => `<th>${range(c)}</th>`).join('')}</tr><tr class="sub"><th>비용</th>${BARRAGE_COLUMNS.map((c) => `<th>${c.costT}T</th>`).join('')}</tr>`;
  const br = BARRAGE_TABLE.map((row, i) => `<tr><th>${i + 2}</th>${row.map((v) => `<td class="${v === '-' ? 'dim' : v === 'DG' ? 'rdg' : 'rd'}">${esc(v)}</td>`).join('')}</tr>`).join('');
  const fh = `<tr><th>1d6</th>${FACILITY_COLUMNS.map((c) => `<th>${range(c)}</th>`).join('')}</tr><tr class="sub"><th>비용</th>${FACILITY_COLUMNS.map((c) => `<th>${c.costT}T</th>`).join('')}</tr>`;
  const fr = FACILITY_TABLE.map((row, i) => `<tr><th>${i + 1}</th>${row.map((f) => {
    const t = [f.train ? '✱' : '', f.hits ? String(f.hits) : '', f.planeCheck ? `(${f.planeCheck})` : ''].filter(Boolean).join(' ');
    return `<td class="${t ? 'rd' : 'dim'}">${t || '-'}</td>`;
  }).join('')}</tr>`).join('');
  return `<h4>포격표 ${tip(['10.0a'])}</h4><div class="chscroll"><table class="chtab">${bh}${br}</table></div>
  <div class="chnote"><code>-</code> 효과 없음 · <code>DG</code> 목표 헥스 전투 유닛 모두 혼란 · <code>#</code> # 스텝 손실 + 혼란 · <code>1/2</code> 1d6 4–6이면 1스텝 손실, 아니면 혼란 · <code>[1/2]</code> 레벨 3·4 진지, 항공·함포, 관측자 없는 포격이면 혼란, 아니면 1/2와 같음.
  <br>함포의 지상 포격은 결과를 한 단계 낮춤: 1/2 → DG, 1 → 1/2, 2 → 1 ${tip(['18.3'])}.</div>
  <div class="chgrid"><div><h4>밀도 이동 (헥스의 RE, 반올림 안 함)</h4><table class="chtab small"><tr><th>RE</th><th>열 이동</th></tr>
    <tr><td>1 이하</td><td>왼쪽 1</td></tr><tr><td>1 초과 3 이하</td><td>없음</td></tr><tr><td>3 초과 4 이하</td><td>오른쪽 1</td></tr><tr><td>4 초과 5 이하</td><td>오른쪽 2</td></tr><tr><td>5 초과 6 이하</td><td>오른쪽 3</td></tr><tr><td>6 초과</td><td>오른쪽 4</td></tr></table>
    <div class="muted">전투 유닛만 셈 (수송·SP 제외), 여러 스텝 유닛·포메이션도 3 RE까지만.</div></div>
  <div><h4>추가 열 이동 (해당하는 것 모두, 한 줄은 한 번)</h4><table class="chtab small">
    <tr><td>왼쪽 1</td><td>진지 (레벨 무관)</td></tr><tr><td>왼쪽 1</td><td>경장해·중장해 지형</td></tr><tr><td>왼쪽 2</td><td>대장해 지형</td></tr>
    <tr><td>왼쪽 3</td><td>맞는 관측자 없음 (전략 폭격기 포함 포격은 항상)</td></tr><tr><td>오른쪽 3</td><td>목표 헥스에 전략 이동 모드 유닛</td></tr><tr><td>오른쪽 1</td><td>모든 항공기가 기지에서 10헥스 이내</td></tr></table></div></div>
  <h4>시설 포격표 ${tip(['10.0c'])}</h4><div class="chscroll"><table class="chtab">${fh}${fr}</table></div>
  <div class="chnote">수정·이동 없음, 관측자 필요 없음. <code>1</code>·<code>2</code> 항공 기지 레벨을 그만큼 낮춤 (최소 1) 또는 항구 피해 · <code>(#)</code> 기지 공격일 때 그 기지 항공기마다 1d6, # 이상이면 1스텝 손실 · <code>✱</code> 철도 저지 성공.</div>`;
}

// ---------------- 그 밖의 표 ----------------

function miscTab(): string {
  const tip = env!.ruleTip;
  const ars = [5, 4, 3, 2, 1, 0];
  const band = (lo: number, hi: number | null) => (hi === null ? `${lo} 이상` : lo === hi ? `${lo}` : `${lo}–${hi}`);
  const attr = [['손실 없음', (t: number[]) => band(2, t[0]! - 1)], ['1스텝', (t: number[]) => band(t[0]!, t[1]! - 1)], ['2스텝', (t: number[]) => band(t[1]!, t[2]! - 1)], ['4스텝', (t: number[]) => band(t[2]!, t[3]! - 1)], ['전멸', (t: number[]) => band(t[3]!, null)]] as const;
  const attrRows = attr.map(([lab, f]) => `<tr><th>${lab}</th>${ars.map((a) => `<td>${f(ATTRITION[a]!)}</td>`).join('')}</tr>`).join('');
  const cap = [1, 2, 3, 4, 5, 6].map((d, i) => `<tr><th>${d}</th><td>${CAPTURE.dump[i]}%</td><td>${CAPTURE.trucks[i]}%</td><td>${CAPTURE.wagons[i]}%</td><td>${DUMP_BLOW[i]}%</td></tr>`).join('');
  const ml = Object.entries(MISSION_LOSS).filter(([n]) => n !== '1').map(([n, row]) => `<tr><th>${n}기</th>${row.map((v) => `<td>${typeof v === 'number' ? '#' + v : v === 'W' ? '가장 약한' : '가장 강한'}</td>`).join('')}</tr>`).join('');
  return `<div class="chgrid">
  <div><h4>소모표 ${tip(['12.8b'])}</h4><table class="chtab small"><tr><th>2d6</th>${ars.map((a) => `<th>AR ${a}</th>`).join('')}</tr>${attrRows}</table>
    <div class="muted">보급 부족 스택에서 가장 높은 AR 열. 스택에 5스텝 이상이면 +3.</div></div>
  <div><h4>노획표 ${tip(['9.14c'])} · 저장소 파괴 ${tip(['12.11a'])}</h4><table class="chtab small"><tr><th>1d6</th><th>저장소 (땅)</th><th>트럭 (적재 SP)</th><th>마차·노새</th><th>파괴</th></tr>${cap}</table>
    <div class="muted">노획 %, 나머지: 저장소는 파괴, 트럭은 10헥스·마차는 5헥스까지 피함. 파괴는 1d6 결과만큼 없어짐.</div></div>
  <div><h4>공중전 ${tip(['14.3e'])}</h4><table class="chtab small"><tr><th>2d6 + 공격 − 방어 공중전 등급</th><th>결과</th></tr><tr><td>6 이하</td><td>공격측 회항</td></tr><tr><td>7</td><td>둘 다 회항</td></tr><tr><td>8 이상</td><td>방어측 회항</td></tr></table>
    <div class="muted">회항하는 기체는 손실 주사위 1d6: 5–6이면 1스텝 손실.</div></div>
  <div><h4>대공 ${tip(['14.4e'])} · 임무 손실 ${tip(['14.4f'])}</h4><div class="muted">2d6 + 수정치가 11 이상이면 임무 기체 1스텝 손실. 수정: 임무 3기 이상 +1, 목표에 사령부 +1, 기지 레벨 +레벨, 지도 대공·함선 대공 +값, 적 경계 영공에서 전투기 동행 +1 / 없음 +2, 철도 저지 임무 +1 더.</div>
    <table class="chtab small"><tr><th>1d6</th>${[1, 2, 3, 4, 5, 6].map((d) => `<th>${d}</th>`).join('')}</tr>${ml}</table><div class="muted">'#n' = 임무 스택의 n번째 기체, 가장 약한·강한 = 포격력 기준.</div></div>
  <div><h4>항공 수송 성공 ${tip(['14.10d'])}</h4><table class="chtab small"><tr><th>헥스</th><th>지형</th><th>성공 (2d6)</th></tr>
    <tr><td rowspan="2">아군</td><td>트임</td><td>${AIR_DROP_SUCCESS.friendly.clear} 이상</td></tr><tr><td>막힘</td><td>${AIR_DROP_SUCCESS.friendly.closed} 이상</td></tr>
    <tr><td rowspan="2">적</td><td>트임</td><td>${AIR_DROP_SUCCESS.enemy.clear} 이상</td></tr><tr><td>막힘</td><td>${AIR_DROP_SUCCESS.enemy.closed} 이상</td></tr></table>
    <div class="muted">트임 = 개방·마을·항공 기지 헥스. 글라이더 +${AIR_DROP_SUCCESS.gliderDRM}.</div></div>
  <div><h4>항공 기지 노획 ${tip(['9.14f'])} · 항구 피해 ${tip(['19.0b'])}</h4><div class="muted">기지의 항공기마다 2d6: 6 이하 1스텝 손실 (활성 +2, 전투 후 전진으로 노획 +2). 남은 기체는 항속 2배 안 아군 기지로 비활성.</div>
    <table class="chtab small"><tr><th>피해</th>${PORT_DAMAGE_PCT.map((_, i) => `<th>${i}</th>`).join('')}</tr><tr><th>용량</th>${PORT_DAMAGE_PCT.map((p) => `<td>${Math.round(p * 100)}%</td>`).join('')}</tr></table>
    <div class="muted">지도에 피해 트랙이 없는 항구. 토큰 단위로 반올림.</div></div>
  </div>`;
}

// ---------------- 원본 차트 ----------------

async function loadOrig(): Promise<void> {
  origIndex = (await loadOptionalJSON<typeof origIndex>('assets/charts/index.json')) ?? [];
  if (state.tab === 'orig' || state.tab === 'tec') render();
}

function origTab(): string {
  if (!origIndex) return '<div class="muted">불러오는 중…</div>';
  if (!origIndex.length) return '<div class="bad">차트 그림을 불러오지 못했습니다.</div>';
  const shown = origIndex.filter((c) => chartForTitle(c.id, env?.rulesId)); // 다른 타이틀의 차트는 빼고
  const cur = shown.find((c) => c.id === state.orig) ?? shown[0] ?? origIndex[0]!;
  const list = shown.map((c) => `<button data-ch="orig:${c.id}" class="${c.id === cur.id ? 'on' : ''}">${esc(c.title.replace(/ — .*/, ''))}</button>`).join('');
  // 원본 그림이 크면(PDF에서 만든 2400px) 100% = 그 절반 폭 (화면에서 읽기 좋은 크기)
  const pic = state.lang === 'kr' && cur.kr ? cur.kr : cur;
  const base = pic.w > 1600 ? pic.w / 2 : pic.w;
  const zooms: Array<['fit' | number, string]> = [['fit', '폭 맞춤'], [1, '100%'], [1.5, '150%'], [2, '200%']];
  const zb = zooms.map(([z, l]) => `<button data-ch="zoom:${z}" class="${state.zoom === z ? 'on' : ''}">${l}</button>`).join('');
  const lb = cur.kr ? `<div class="chzoom">${(['kr', 'en'] as const).map((l) => `<button data-ch="lang:${l}" class="${state.lang === l ? 'on' : ''}">${l === 'kr' ? '한국어판' : '영문'}</button>`).join('')}</div>` : '';
  const style = state.zoom === 'fit' ? 'width:100%' : `width:${Math.round(base * (state.zoom as number))}px;max-width:none`;
  return `<div class="chorigbar"><div class="chlistb">${list}</div>${lb}<div class="chzoom">${zb}</div></div><div class="chnote">${esc(cur.title)}${pic !== cur ? ' · 한국어판' : ''}</div>
  <div class="chimg"><img src="${esc(pic.file)}" alt="${esc(cur.title)}" style="${style}"></div>`;
}
