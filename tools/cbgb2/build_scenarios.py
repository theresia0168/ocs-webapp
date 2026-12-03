"""Case Blue + GBII VASSAL 시나리오 저장 파일(.vsav) → data/cbgb2/scenarios/<id>.json, index.json.

사용: python tools/cbgb2/build_scenarios.py "<모듈 폴더>" [파일 이름 일부 ...]

읽는 것
- Main Map 위 말: 시나리오가 쓰는 보드 배열(BoardPicker)로 보드 좌표를 구하고 합본 지도 좌표로 옮긴 뒤 가장 가까운 헥스.
  지도 가장자리 구역·턴 다이얼·날씨 칸 등 헥스 밖 구역은 zone으로 기록
- 턴: 지도에 인쇄된 '반주(Half-Week) 기록 다이얼' 위 Turn·Month 마커의 각도 → 날짜. 턴 1 = 1941년 9월 1일(크림 시나리오가 9월 26일 시작),
  한 달에 9턴(1·5·8·12·15·19·22·26·29일, 2월은 29일 없음). 1941년 10월 1일 = 10턴, 1943년 5월 29일 = 187턴
- 도착표(OOA) 위 말: 날짜 머리글('1—', '5—' …) 줄을 그림에서 찾아 그 아래 말의 도착 턴을 정함.
  머리글 수가 그 달 턴 수와 다르면 달의 첫 턴으로 두고 approx 표시
- 데드 파일 → 제거, 오프맵 박스(Markers / Breakdown Regiments / Available / Emergency) → pool, Set Up → 자유 배치
- 층 상태: 이동 모드, 보급량(1T–15 SP), 항공 기지 레벨·진영, 진지 레벨, 항공기 손상·비활성, 트럭 크기·적재,
  스텝 손실 마커(같은 더미에서 바로 아래 유닛), 예비 마커(같은 헥스 같은 진영 유닛)
⚠ 결과물은 MMP 시나리오 배치다. 공개 저장소에는 넣지 않는다.
"""
import glob
import json
import math
import os
import re
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, 'tools', 'scenarios'))
sys.path.insert(0, HERE)
import read_vsav  # noqa: E402
from build_grid import BOARD_SIZE, LAYOUT, board_offsets  # noqa: E402

EDGE = 100
DAYS = [1, 5, 8, 12, 15, 19, 22, 26, 29]
MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']


def turn_list():
    out = []
    y, m = 1941, 9
    while (y, m) <= (1943, 5):
        for d in DAYS:
            if m == 2 and d == 29:
                continue
            out.append((y, m, d))
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return out


TURNS = turn_list()
TURN_NAMES = [f'{d} {MONTHS[m - 1]} {y}' for y, m, d in TURNS]
TURN_OF = {t: i + 1 for i, t in enumerate(TURNS)}
SUPPLY_T = [1, 2, 3, 4, 8, 12, 16, 20, 40, 60]   # 'Increase' 층 레벨 1..10 → 토큰(T). 4T = 1 SP
# 다이얼 중심 (보드 좌표)
DIALS = {'GB East edge': (1130, 425), 'CB SW': (7055, 5465)}


def month_of_page(name):
    """'Soviet OOA Nov-Dec 1941' → [(1941, 11), (1941, 12)]"""
    m = re.search(r'OOA (.+?) (\d{4})(?:-\d)?$', name)
    if not m:
        return []
    names = {'Jan': 1, 'Feb': 2, 'Mar': 3, 'March': 3, 'Apr': 4, 'April': 4, 'May': 5, 'June': 6, 'July': 7, 'Aug': 8, 'Sep': 9, 'Oct': 10, 'Nov': 11, 'Dec': 12}
    return [(int(m.group(2)), names[x]) for x in m.group(1).split('-') if x in names]


class Module:
    def __init__(self, mod):
        self.mod = mod
        root = ET.parse(f'{mod}/buildFile.xml').getroot()
        self.zones = defaultdict(list)       # map name → [(board, name, polygon)]
        self.page_img = {}
        self.digit_tpl = None                # 변형 도착표의 숫자 본보기 (page_days)
        for mp in list(root.iter('VASSAL.build.module.Map')) + list(root.iter('VASSAL.build.module.PrivateMap')):
            mn = mp.get('mapName')
            for b in mp.iter('VASSAL.build.module.map.boardPicker.Board'):
                if b.get('image'):
                    self.page_img.setdefault(b.get('name'), b.get('image'))
                for z in b.iter('VASSAL.build.module.map.boardPicker.board.mapgrid.Zone'):
                    pg = [tuple(float(v) for v in p.split(',')) for p in z.get('path').split(';')]
                    grid = z.find('VASSAL.build.module.map.boardPicker.board.HexGrid') is not None
                    self.zones[mn].append((b.get('name'), z.get('name'), pg, grid))
        self.headers = {}

    def zone_at(self, mapname, board, x, y):
        for b, name, pg, grid in self.zones.get(mapname, []):
            if board is not None and b != board:
                continue
            if inside((x, y), pg):
                return name, grid
        return None, False

    def page_headers(self, board_name):
        """도착표 그림에서 날짜 머리글 줄의 (열, y) 목록. 열 0 = 왼쪽, 1 = 오른쪽"""
        if board_name in self.headers:
            return self.headers[board_name]
        fn = self.page_img.get(board_name)
        out = []
        if fn and os.path.exists(f'{self.mod}/images/{fn}'):
            a = np.asarray(Image.open(f'{self.mod}/images/{fn}').convert('L')) < 110
            H, W = a.shape
            for col, (x0, x1) in enumerate(((0, W // 2), (W // 2, W))):
                sub = a[:, x0:x1]
                rows = sub.any(1)
                # 글줄 구간
                y = 0
                lines = []
                while y < H:
                    if rows[y]:
                        y2 = y
                        while y2 < H and rows[y2]:
                            y2 += 1
                        lines.append((y, y2))
                        y = y2
                    else:
                        y += 1
                lefts = [np.argmax(sub[y0:y1].any(0)) for y0, y1 in lines]
                if not lefts:
                    continue
                base = min(lefts)
                for (y0, y1), lf in zip(lines, lefts):
                    cols = np.where(sub[y0:y1].any(0))[0]
                    width = cols.max() - cols.min()
                    if lf <= base + 12 and width < 70 and 8 <= y1 - y0 <= 32:
                        out.append((col, (y0 + y1) / 2))
        self.headers[board_name] = out
        return out

    def page_headers_relaxed(self, board_name):
        """page_headers가 그 달의 턴 수와 다른 개수를 낼 때의 둘째 방법 (같은 꼴의 목록).
        그림의 잡티로 한 글줄이 여러 조각으로 갈리거나(3줄 안의 틈은 이어 붙임), 맨 위 Notes 문단이 가운데를 넘어와
        오른쪽 열의 왼쪽 끝을 흐리는 쪽을 위해: 짧은 글줄(너비 46 이하) 가운데 그 열에서 가장 흔한 왼쪽 자리(±8)의 것만 머리글로 본다.
        들여쓰기가 틀려 이 방법으로도 빠지는 머리글은 EXTRA_HEADERS에 적어 둔다"""
        fn = self.page_img.get(board_name)
        out = []
        if fn and os.path.exists(f'{self.mod}/images/{fn}'):
            a = np.asarray(Image.open(f'{self.mod}/images/{fn}').convert('L')) < 110
            H, W = a.shape
            for col, (x0, x1) in enumerate(((0, W // 2), (W // 2, W))):
                sub = a[:, x0:x1]
                rows = sub.any(1)
                y = 0
                cands = []
                while y < H:
                    if rows[y]:
                        y2 = y
                        while y2 < H and (rows[y2] or rows[y2:y2 + 4].any()):
                            y2 += 1
                        cols = np.where(sub[y:y2].any(0))[0]
                        lf, width = int(cols.min()), int(cols.max() - cols.min())
                        if width <= 46 and 8 <= y2 - y <= 36 and lf <= 30:
                            cands.append(((y + y2) / 2, lf))
                        y = y2
                    else:
                        y += 1
                if not cands:
                    continue
                best = max((lf for _, lf in cands), key=lambda v: sum(1 for _, l in cands if abs(l - v) <= 8))
                out += [(col, yc) for yc, lf in cands if abs(lf - best) <= 8]
        out += EXTRA_HEADERS.get(board_name, [])
        return out

    # ---- 변형(FoM) 도착표: 머리글이 본문과 같은 자리에서 시작하고('5 -'), 달의 첫 날짜가 빠지기도 해서 줄 수로는 못 맞춘다.
    #      머리글의 숫자를 직접 읽는다 — 날짜 아홉 개가 다 있는 쪽(FOM_REF)의 글자 모양을 본보기로 삼아 맞춰 본다 (같은 글꼴)
    def _header_glyphs(self, board_name):
        """'숫자 한두 자 + 줄표'로 된 짧은 글줄: [(열, y, [숫자 조각 그림])]"""
        fn = self.page_img.get(board_name)
        out = []
        if not fn or not os.path.exists(f'{self.mod}/images/{fn}'):
            return out
        a = np.asarray(Image.open(f'{self.mod}/images/{fn}').convert('L')) < 128
        H, W = a.shape
        for col, (x0, x1) in enumerate(((0, W // 2), (W // 2, W))):
            sub = a[:, x0:x1]
            rows = sub.any(1)
            y = 0
            while y < H:
                if not rows[y]:
                    y += 1
                    continue
                y2 = y
                while y2 < H and (rows[y2] or rows[y2:y2 + 3].any()):
                    y2 += 1
                band = sub[y:y2]
                cols = band.any(0)
                xs = np.where(cols)[0]
                if 12 <= y2 - y <= 44 and xs.max() - xs.min() <= 90:
                    gs = []
                    x = int(xs.min())
                    while x <= xs.max():
                        if cols[x]:
                            xe = x
                            while xe < len(cols) and cols[xe]:
                                xe += 1
                            g = band[:, x:xe]
                            r = np.where(g.any(1))[0]
                            if g.sum() > 3:      # 점 하나짜리 잡티는 글자가 아니다 (이것 때문에 '15 -' 하나가 빠졌었음)
                                gs.append(g[r.min():r.max() + 1])
                            x = xe
                        else:
                            x += 1
                    # 마지막 조각이 줄표(낮고 넓음), 그 앞은 키 큰 숫자 한두 자
                    if 2 <= len(gs) <= 3 and gs[-1].shape[0] <= 6 and gs[-1].shape[1] >= 6 and all(g.shape[0] >= 14 for g in gs[:-1]):
                        out.append((col, (y + y2) / 2, gs[:-1]))
                y = y2
        return sorted(out, key=lambda r: (r[0], r[1]))

    @staticmethod
    def _norm_glyph(g):
        im = Image.fromarray((g * 255).astype('uint8')).resize((12, 18), Image.BILINEAR)
        return (np.asarray(im) > 96).astype(float)

    def page_days(self, board_name):
        """변형 도착표의 날짜 머리글: [(열, y, 날짜)] — 읽은 숫자가 턴 날짜(1·5·8·…)가 아닌 것이 하나라도 있으면 빈 목록"""
        if self.digit_tpl is None:
            self.digit_tpl = {}
            ref = self._header_glyphs(FOM_REF)
            if len(ref) == len(DAYS):
                for (_, _, digs), day in zip(ref, DAYS):
                    for g, ch in zip(digs, str(day)):
                        self.digit_tpl.setdefault(ch, []).append(self._norm_glyph(g))
        if not self.digit_tpl:
            return []
        out = []
        for col, y, digs in self._header_glyphs(board_name):
            s = ''
            for g in digs:
                n = self._norm_glyph(g)
                s += max(((n * t).sum() / max(1, np.maximum(n, t).sum()), ch) for ch, ts in self.digit_tpl.items() for t in ts)[1]
            if int(s) not in DAYS:
                return []
            out.append((col, y, int(s)))
        return out


# 변형(FoM) 도착표에서 숫자 모양의 본보기로 삼는 쪽 (1·5·8·12·15·19·22·26·29가 다 있음)
FOM_REF = 'FoM Axis OOA Aug 1942'

# 들여쓰기가 틀려 자동으로 못 찾는 날짜 머리글: 도착표 쪽 이름 → (열, y)
EXTRA_HEADERS = {
    'Axis OOA Aug 1942': [(1, 360.5)],   # '12—'가 본문 자리까지 들여 써 있음
}


def label_text(raw):
    """말 정의에서 label 특성의 상태(적힌 글)를 꺼낸다"""
    try:
        _, _, rest = raw.split('/', 2)
        j = rest.index('/', rest.index('piece;'))
        traits = [x.strip(chr(92)) for x in rest[:j].split('	')]
        states = [x.strip(chr(92)) for x in rest[j + 1:].split('	')]
        for tr, st in zip(traits, states):
            if tr.startswith('label;') and st:
                return st
    except ValueError:
        pass
    return None


def inside(pt, pg):
    x, y = pt
    c = False
    n = len(pg)
    for i in range(n):
        x1, y1 = pg[i]
        x2, y2 = pg[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def layout_offsets(text):
    """저장 파일의 Main Map 보드 배열 → {보드: (x, y)}"""
    m = re.search(r'Main MapBoardPicker\t([^\x1b]*)', text)
    parts = m.group(1).split('\t')
    cells = {}
    for i in range(0, len(parts) - 2, 3):
        cells[(int(parts[i + 1]), int(parts[i + 2]))] = parts[i].replace('\\/', '/')
    cols = sorted({c for c, _ in cells})
    rows = sorted({r for _, r in cells})
    colw = {c: max(BOARD_SIZE[cells[(c, r)]][0] for r in rows if (c, r) in cells) for c in cols}
    rowh = {r: max(BOARD_SIZE[cells[(c, r)]][1] for c in cols if (c, r) in cells) for r in rows}
    off = {}
    for (c, r), b in cells.items():
        # VASSAL: 같은 행에서 왼쪽 보드 폭의 합, 같은 열에서 위 행 높이의 합
        x = sum(BOARD_SIZE[cells[(cc, r)]][0] for cc in cols if cc < c and (cc, r) in cells)
        y = sum(rowh[rr] for rr in rows if rr < r)
        off[b] = (x, y)
    return off


def main():
    mod = sys.argv[1]
    only = sys.argv[2:]
    M = Module(mod)
    counters = json.load(open(os.path.join(ROOT, 'data', 'cbgb2', 'counters.json'), encoding='utf-8'))
    hexes = json.load(open(os.path.join(ROOT, 'data', 'cbgb2', 'hexes.json'), encoding='utf-8'))
    full_off = board_offsets()
    cell = 150
    buckets = defaultdict(list)
    for h in hexes:
        buckets[(int(h['px']['x'] // cell), int(h['px']['y'] // cell))].append(h)

    def nearest_hex(x, y):
        best, bd = None, 1e9
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for h in buckets[(int(x // cell) + i, int(y // cell) + j)]:
                    d = math.hypot(h['px']['x'] - x, h['px']['y'] - y)
                    if d < bd:
                        best, bd = h, d
        return best, bd

    by_gpid = {}
    for k in ('units', 'aircraft', 'formations', 'markers'):
        for c in counters[k]:
            by_gpid[c['gpid']] = (k, c)

    out_dir = os.path.join(ROOT, 'data', 'cbgb2', 'scenarios')
    os.makedirs(out_dir, exist_ok=True)
    index = []
    idx_path = os.path.join(out_dir, 'index.json')
    old_index = {e['id']: e for e in json.load(open(idx_path, encoding='utf-8'))} if os.path.exists(idx_path) and only else {}
    for f in sorted(glob.glob(f'{mod}/*.vsav')):
        base = os.path.basename(f)[:-5]
        sid = 'cbgb2-' + re.sub(r'[^a-z0-9]+', '-', base.lower()).strip('-')
        if only and not any(o.lower() in base.lower() for o in only):
            if sid in old_index:
                index.append(old_index[sid])
            continue
        text = read_vsav.decode(f)
        ps = read_vsav.pieces(text)
        off = layout_offsets(text)
        boards = sorted(off, key=lambda b: (off[b][1], off[b][0]))
        by_id = {p['id']: p for p in ps}
        raw_of = {}
        for c in text.split(chr(27)):
            if c.startswith('+/') and 'Label' in c:
                raw_of[c.split('/', 2)[1]] = c
        # 더미: 아래 → 위 순서
        stack_of = {}
        for c in text.split(chr(27)):
            if c.startswith('+/') and '/stack/' in c[:60]:
                body = c.split('/stack/', 1)[1]
                ids = [x for x in re.split(r'[;\\]', body)[3:] if x.isdigit()]
                for i, pid in enumerate(ids):
                    stack_of[pid] = (ids, i)

        def locate(p):
            """Main Map 좌표 → (loc dict, 합본 좌표)"""
            x, y = p['x'] - EDGE, p['y'] - EDGE
            for b, (ox, oy) in off.items():
                w, h = BOARD_SIZE[b]
                if ox <= x < ox + w and oy <= y < oy + h:
                    bx, by = x - ox, y - oy
                    zn, grid = M.zone_at('Main Map', b, bx, by)
                    gx, gy = bx + full_off[b][0], by + full_off[b][1]
                    h2, d = nearest_hex(gx, gy)
                    # 지도 이음매: 모듈의 구역에는 격자가 없지만(이웃 지도 이름의 반쪽 줄 'EatG Map D' 등) 우리 지도에는 그 자리에 헥스가 있다
                    #   → 헥스 한가운데(40px 안)면 그 헥스로. 지도 가장자리 박스(이름이 'Map X'가 아닌 구역)는 그대로 구역으로 둔다
                    if zn and not grid:
                        if h2 is not None and d <= 40 and re.search(r'Map [A-K]$', zn):
                            return {'hex': h2['id']}, (gx, gy)
                        return {'zone': zn, 'board': b, 'bx': round(bx), 'by': round(by)}, (gx, gy)
                    if h2 is None or d > 75:
                        return {'zone': zn or 'off-grid', 'board': b, 'bx': round(bx), 'by': round(by)}, (gx, gy)
                    return {'hex': h2['id']}, (gx, gy)
            return {'zone': 'off-map'}, (x, y)

        sc = {'id': sid, 'title': base, 'source': f'VASSAL {os.path.basename(f)} (CaseBlue GBII v6.22.0)', 'boards': boards,
              'startTurn': 1, 'lastTurn': len(TURNS), 'turnNames': TURN_NAMES,
              'units': [], 'aircraft': [], 'ships': [], 'dumps': [], 'airbases': [], 'hedgehogs': [], 'ports': {}, 'victoryHexes': [],
              'trainbusting': [], 'railheads': [], 'boundary': [], 'markers': {}, 'pools': {}, 'notes': []}
        marker_hex = {}       # 말 id → hex (Main Map)
        reserve_hexes = defaultdict(set)
        step_marks = []
        turn_pos = {}
        uid = defaultdict(int)
        unknown = defaultdict(int)
        approx_pages = set()
        for p in ps:
            mp = p['map']
            if mp is None or mp.startswith('stack') or mp.startswith('/'):
                continue
            kind, c = by_gpid.get(p['gpid'], (None, None))
            name = p['name'] or ''
            lv = lambda k: (p['layers'].get(k) or {}).get('level')
            # ---- 위치
            loc = None
            if mp == 'Main Map':
                loc, gxy = locate(p)
            elif mp.endswith('Dead Pile'):
                loc = {'dead': True}
            elif mp.endswith('Offboard Boxes'):
                zn, _ = M.zone_at(mp, None, p['x'], p['y'])
                loc = {'pool': zn or 'Offboard'}
            elif mp.endswith('Set Up'):
                loc = {'setup': 'axis' if mp.startswith('Axis') else 'allied'}
            elif ' OOA ' in mp:
                months = month_of_page(mp)
                if not months:
                    loc = {'pool': mp, '_xy': (p['x'], p['y'])}      # 'Blank Page', 'Crimea': 시나리오용 쪽지 (날짜 라벨로 도착 턴을 정함)
                else:
                    heads = M.page_headers(mp)
                    # 표에 인쇄된 날짜 수가 그 달(들)의 턴 수와 같을 때만 순서대로 대응
                    dates = [(y, m, d) for y, m in months for d in DAYS if not (m == 2 and d == 29)]
                    hs = sorted(heads, key=lambda h: (h[0], h[1]))
                    W = Image.open(f'{mod}/images/{M.page_img[mp]}').size[0] if mp in M.page_img else 1400
                    col = 0 if p['x'] < W / 2 else 1
                    if len(hs) != len(dates):
                        # 둘째 방법으로 다시: 개수가 맞을 때만 쓴다 (맞지 않으면 아래에서 달의 첫 턴으로)
                        hs2 = sorted(M.page_headers_relaxed(mp), key=lambda h: (h[0], h[1]))
                        if len(hs2) == len(dates):
                            hs = hs2
                    days = M.page_days(mp) if mp.startswith('FoM') else []
                    if days:
                        # 변형 도착표: 머리글의 숫자를 읽어 그 날짜로. 날짜가 줄어들면 다음 달 (두 달이 한 쪽에 있는 표)
                        mi, prev, seq = 0, 0, []
                        for hc, hy, d in days:
                            if d < prev:
                                mi += 1
                            prev = d
                            seq.append((hc, hy, months[min(mi, len(months) - 1)] + (d,)))
                        above = [h for h in seq if (h[0] < col) or (h[0] == col and h[1] <= p['y'] + 8)]
                        dt = (above[-1] if above else seq[0])[2]
                        if dt in TURN_OF:
                            loc = {'arrives': TURN_OF[dt], 'arrivesDate': TURN_NAMES[TURN_OF[dt] - 1]}
                        else:
                            loc = {'arrives': TURN_OF[dates[0]], 'arrivesDate': TURN_NAMES[TURN_OF[dates[0]] - 1], 'approx': True}
                            approx_pages.add(mp)
                    elif len(hs) == len(dates):
                        above = [i for i, h in enumerate(hs) if (h[0] < col) or (h[0] == col and h[1] <= p['y'] + 8)]
                        i = above[-1] if above else 0
                        loc = {'arrives': TURN_OF[dates[i]], 'arrivesDate': TURN_NAMES[TURN_OF[dates[i]] - 1]}
                    else:
                        loc = {'arrives': TURN_OF[dates[0]], 'arrivesDate': TURN_NAMES[TURN_OF[dates[0]] - 1], 'approx': True}
                        approx_pages.add(mp)
            else:
                loc = {'pool': mp}
            # ---- 종류별
            if kind == 'units':
                uid[c['n']] += 1
                rec = {'counter': c['n'], 'id': f"{c['id']}_{uid[c['n']]}", 'loc': loc}
                if (lv('Move Mode') or 1) >= 2:
                    rec['orientation'] = 'move'
                if c['kind'] == 'transport':
                    sz = lv('Increase Size')
                    if sz:
                        rec['points'] = 0 if sz >= 9 else sz
                        if sz >= 9:
                            rec['extender'] = True
                    fl = lv('Fill Level')
                    if fl and fl >= 2:
                        rec['loadedT'] = {2: -1, 3: 3, 4: 2, 5: 1}.get(fl, 0)   # -1 = 가득
                sc['units'].append(rec)
                if 'hex' in loc:
                    marker_hex[p['id']] = (loc['hex'], rec)
            elif kind == 'aircraft':
                uid[c['n']] += 1
                rec = {'counter': c['n'], 'id': f"{c['id']}_{uid[c['n']]}", 'base': loc.get('hex'), 'reduced': (lv('Step Loss') or 1) >= 2,
                       'inactive': (lv('Mark Inactive') or 1) >= 2}
                if 'hex' not in loc:
                    rec['loc'] = loc
                    if 'setup' in loc:
                        rec['setup'] = loc['setup']
                sc['aircraft'].append(rec)
            elif kind == 'formations':
                sc['markers'].setdefault('formations', []).append({'counter': c['n'], 'name': name, 'loc': loc})
            else:
                side = 'axis' if re.search(r'Axis|^Ge |German', name) else 'allied' if re.search(r'Allied|Soviet|^Sv ', name) else None
                if name in ('Allied Supply', 'Axis Supply'):
                    t = SUPPLY_T[(lv('Increase') or 1) - 1]
                    sc['dumps'].append({'side': side, 'loc': loc, 'tokens': t})
                elif name == 'Airbase' and 'hex' in loc:
                    sc['airbases'].append({'hex': loc['hex'], 'side': 'axis' if (lv('Change Nationality') or 1) == 1 else 'allied', 'level': lv('Change Size') or 1})
                elif name.startswith('Hedgehog') and 'hex' in loc:
                    sc['hedgehogs'].append({'hex': loc['hex'], 'level': lv('Increase') or 1, 'style': name})
                elif name.startswith('Step Loss'):
                    lost = (lv('Increase Loss') or 2) - 1 if 'Increase Loss' in p['layers'] else 1
                    step_marks.append((p, loc, lost, side))
                elif name in ('Axis Reserve', 'Sv Reserve'):
                    if 'hex' in loc:
                        reserve_hexes[side].add(loc['hex'])
                    else:
                        key = 'reserve_' + side
                        sc['pools'][key] = sc['pools'].get(key, 0) + 1
                elif name == 'Victory Hex Marker' and 'hex' in loc:
                    sc['victoryHexes'].append(loc['hex'])
                elif name.startswith('Railhead') and 'hex' in loc:
                    sc['railheads'].append({'hex': loc['hex'], 'side': side, 'lines': {k.replace('Change ', '').replace(' Line', ''): v['level'] for k, v in p['layers'].items() if k.startswith('Change ')}})
                elif name in ('Boundary', 'Hex Fill', 'Dashed Hex Outline', 'Solid Hex Outline') and 'hex' in loc:
                    sc['boundary'].append({'hex': loc['hex'], 'kind': name, 'color': lv('Change colors')})
                elif name in ('Turn', 'Month') and mp == 'Main Map':
                    turn_pos[name] = (loc, p)
                elif name in ('Axis Sausages', 'Soviet Tree Bark Soup', 'Axis Tree Bark Soup', 'Soviet Massive Assault', 'Soviet Partisan Attack', 'Soviet Seaborne Assault'):
                    key = name + ('@' + (loc.get('arrivesDate') or '') if 'arrives' in loc else '')
                    sc['pools'][key] = sc['pools'].get(key, 0) + 1
                elif name == 'Stalin' and 'hex' in loc:
                    sc['markers']['stalin'] = loc['hex']
                elif name in ('Ground North', 'Ground South', 'Flight North', 'Flight South') and mp == 'Main Map':
                    sc['markers'][name] = {**loc, 'limited': (lv('Limited Flight') or 1) >= 2}
                elif name == 'Label':
                    txt = label_text(raw_of.get(p['id'], ''))
                    if txt:
                        sc['markers'].setdefault('labels', []).append({'map': mp, 'text': txt, 'x': p['x'], 'y': p['y'], **({'hex': loc['hex']} if loc and 'hex' in loc else {})})
                elif name:
                    unknown[name] += 1
        # ---- 턴 날짜 (다이얼 각도)
        if 'Turn' in turn_pos and 'Month' in turn_pos:
            def ang(loc):
                cx, cy = DIALS.get(loc.get('board'), (0, 0))
                return (math.degrees(math.atan2(loc.get('bx', 0) - cx, -(loc.get('by', 0) - cy)))) % 360   # 위 = 0°, 시계 방향
            tl, ml = turn_pos['Turn'][0], turn_pos['Month'][0]
            if 'board' in tl and 'board' in ml:
                day = DAYS[int(round(ang(tl) / 40)) % 9]
                month = int(round(ang(ml) / 30)) % 12 + 1
                cands = [t for t in TURNS if t[1] == month and t[2] == day]
                sc['markers']['date'] = {'month': month, 'day': day, 'flip': (turn_pos['Turn'][1]['layers'].get('Flip') or {}).get('level')}
                if cands:
                    # 연도는 도착표·시나리오 이름으로 정한다 (build 뒤 YEAR_HINT)
                    sc['_dateCands'] = [TURN_OF[t] for t in cands]
        # ---- 스텝 손실: 같은 더미에서 마커 바로 아래 유닛, 없으면 같은 헥스의 다단계 유닛
        cn = {c['n']: c for c in counters['units']}
        for p, loc, lost, side in step_marks:
            target = None
            st = stack_of.get(p['id'])
            if st:
                ids, i = st
                for j in range(i - 1, -1, -1):
                    if ids[j] in marker_hex and cn[marker_hex[ids[j]][1]['counter']]['steps'] > 1:
                        target = marker_hex[ids[j]][1]
                        break
            if target is None and 'hex' in loc:
                c2 = [r for h, r in marker_hex.values() if h == loc['hex'] and cn[r['counter']]['steps'] > 1 and 'stepsLost' not in r]
                target = c2[0] if c2 else None
            if target is not None:
                target['stepsLost'] = max(target.get('stepsLost', 0), lost)
            else:
                sc['notes'].append(f"스텝 손실 마커의 대상 유닛을 못 찾음: {loc}")
        for side, hs in reserve_hexes.items():
            for h, r in marker_hex.values():
                if h in hs and cn[r['counter']]['side'] == side:
                    r['mode'] = 'reserve'
        if approx_pages:
            sc['notes'].append('도착 날짜를 달의 첫 턴으로 둔 도착표(날짜 머리글 수가 맞지 않음): ' + ', '.join(sorted(approx_pages)))
        if unknown:
            sc['markers']['other'] = dict(unknown)
        # ---- 시작 턴: 다이얼 날짜 + 가장 이른 증원 달로 연도 결정
        cands = sc.pop('_dateCands', None)
        if cands:
            arr = [u['loc']['arrives'] for u in sc['units'] if 'arrives' in u['loc']]
            hint = YEAR_HINT.get(base)
            pick = [t for t in cands if TURNS[t - 1][0] == hint] if hint else []
            if not pick and arr:
                # 도착표의 가장 이른 증원보다 늦지 않은 후보 중 가장 늦은 해
                ok = [t for t in cands if t <= min(arr) + 9]
                pick = [max(ok)] if ok else []
            sc['startTurn'] = (pick or cands)[0]
        elif base in START_HINT:
            sc['startTurn'] = TURN_OF[START_HINT[base]]
            sc['notes'].append('턴 마커가 없어 시작 날짜를 시나리오 내용으로 정함')
        # ---- 시나리오용 도착 쪽지('Blank Page'): 날짜 라벨 바로 아래·오른쪽 말 = 그 날짜 도착
        MN = {'Jan': 1, 'Feb': 2, 'Mar': 3, 'Apr': 4, 'May': 5, 'Jun': 6, 'June': 6, 'Jul': 7, 'July': 7, 'Aug': 8, 'Sep': 9, 'Oct': 10, 'Nov': 11, 'Dec': 12}
        labels = [l for l in sc['markers'].get('labels', []) if re.match(r'^\d+ [A-Z][a-z]+', l['text'])]
        sy, sm, _ = TURNS[sc['startTurn'] - 1]
        for rec in sc['units'] + sc['aircraft'] + sc['dumps']:
            loc = rec.get('loc')
            if not loc or '_xy' not in loc:
                continue
            x, y = loc.pop('_xy')
            near = [l for l in labels if l['map'] == loc['pool'] and l['y'] <= y + 25 and abs(l['y'] - y) < 140]
            if not near:
                continue
            l = min(near, key=lambda l: abs(l['x'] - x) * 0.3 + abs(l['y'] - y) + (400 if l['x'] > x + 40 else 0))
            m = re.match(r'^(\d+) ([A-Z][a-z]+)(.*)$', l['text'])
            mon = MN.get(m.group(2))
            if not mon:
                continue
            yr = sy if mon >= sm else sy + 1
            t = TURN_OF.get((yr, mon, int(m.group(1))))
            if t:
                loc.update(arrives=t, arrivesDate=TURN_NAMES[t - 1])
                if m.group(3).strip():
                    loc['arrivesNote'] = m.group(3).strip(' ,')
        on_map = [u for u in sc['units'] if 'hex' in u['loc']]
        st = sc['startTurn']
        index.append({'id': sid, 'title': base, 'startTurn': st, 'startDate': '%d년 %d월 %d일' % TURNS[st - 1], 'units': len(on_map),
                      'aircraft': len(sc['aircraft']), 'ships': 0, 'boards': boards})
        for rec in sc['units'] + sc['aircraft'] + sc['dumps']:
            if rec.get('loc'):
                rec['loc'].pop('_xy', None)
        with open(os.path.join(out_dir, sid + '.json'), 'w', encoding='utf-8') as fp:
            json.dump(sc, fp, ensure_ascii=False, separators=(',', ':'))
        print(f"{sid:44s} {TURN_NAMES[st - 1]:12s} units {len(sc['units']):5d} (map {len(on_map)}) air {len(sc['aircraft']):4d} dumps {len(sc['dumps']):3d} ab {len(sc['airbases']):3d} hog {len(sc['hedgehogs']):3d} "
              f"approx {len(approx_pages)} notes {len(sc['notes'])} other {sum(unknown.values())}", flush=True)
    json.dump(index, open(idx_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


# 다이얼만으로는 연도를 알 수 없다 (10월 1일 = 1941 또는 1942): 규칙서·파일 이름으로 정한 시작 연도
YEAR_HINT = {
    'GBII 5.1': 1941, 'GBII 5.2': 1941, 'GBII 5.3': 1941, 'GBII 6.1': 1941, 'GBII 6.2': 1941, 'GBII 6.3': 1941, 'GBII 6.4': 1942,
    'GBII 6.5': 1942, 'GBII 6.6': 1942, 'GBII 6.7': 1942, 'GBII 6.8': 1942, 'GBII 7.1': 1941, 'GBII 7.2': 1941, 'GBII 7.3': 1941,
    'GBII 7.4': 1942, 'GBII 7.5': 1942, 'GBII 7.6': 1942, 'GBII 7.7': 1942, 'GBII 7.8': 1942,
    'Crimea1': 1941, 'Crimea2': 1941, 'Crimea3': 1942, 'Crimea4': 1942, '42 Full on Moscow Variant-20230911': 1942,
}
# 턴 마커가 없는 저장 파일 (라벨·배치 내용으로 정함)
START_HINT = {'CB 6.1': (1942, 8, 8), 'CB 6.2': (1942, 5, 12), 'CB Training-Chir River Battles': (1942, 12, 8),
              'CB Training-Stalingrad Relief Operation': (1942, 12, 12)}

if __name__ == '__main__':
    main()
