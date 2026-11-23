"""Case Blue + GBII 지상 유닛 카운터 수치 판독 → ocr_units.json.

글자 템플릿(glyph_templates.json — ocr_glyphs.py 묶음에 사람이 글자를 붙인 것)으로 읽고,
라벨이 없는 글자는 가장 비슷한 템플릿으로 읽는다. 확신이 낮은 면은 'doubt'에 적는다.

읽는 형식 (OCS 3.1–3.2):
  전투 유닛  [(]전투력[)] AR(작게, 위) MA        MA 색: 흰색 = Leg, 검정 = Truck, 노란 칸 빨강 = Track (3.1a)
  포병      포격력(노란 칸) AR/사거리(작게, 위아래) MA
  사령부    보급 범위-MA
  전투 구분  부대 기호 상자 색: 노랑 = Armor, 빨강 = Mech, 그 밖 = Other (3.2a)

사용: python tools/cbgb2/ocr_counters.py "<모듈 폴더>" <pieces.json> <out.json>
"""
import json
import os
import pickle
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

sys.path.insert(0, os.path.dirname(__file__))
from ocr_glyphs import glyphs_of, masks  # noqa: E402

HERE = os.path.dirname(__file__)
NW, NH = 10, 15


def norm(bm):
    im = Image.fromarray((bm * 255).astype(np.uint8)).resize((NW, NH), Image.BILINEAR)
    return np.asarray(im) > 110


class Reader:
    def __init__(self):
        self.t = []
        self.raw = []
        for t in json.load(open(os.path.join(HERE, 'glyph_templates.json'), encoding='utf-8'))['templates']:
            bm = np.array([[c == '#' for c in row] for row in t['rows']])
            self.t.append((t['ch'], norm(bm), bm.shape[1] / bm.shape[0]))
            self.raw.append((t['ch'], bm))

    def read_cut(self, bm, cut):
        """윗부분이 줄무늬에 잘린 글자: 템플릿의 아래쪽 행만 가로로 밀어 가며 비교"""
        h, w = bm.shape
        best, bd, second = 'x', 9.0, 9.0
        for ch, tb in self.raw:
            th, tw = tb.shape
            if ch in 'x' or not (h + 1 <= th <= h + cut + 1) or tw < w - 1:
                continue
            part = tb[th - h:]
            d = 9.0
            for dx in range(0, tw - w + 2):
                g = np.zeros((h, tw + 2), bool)
                g[:, dx:dx + w] = bm
                t2 = np.zeros((h, tw + 2), bool)
                t2[:, :tw] = part
                d = min(d, (g ^ t2).sum() / max(1, part.sum()))
            if d < bd:
                if ch != best:
                    second = bd
                best, bd = ch, d
            elif d < second and ch != best:
                second = d
        return best, bd * 0.6, second * 0.6

    def read(self, bm):
        """→ (글자, 거리 0..1)"""
        nb = norm(bm)
        asp = bm.shape[1] / bm.shape[0]
        best, bd, second = 'x', 9.0, 9.0
        for ch, tb, ta in self.t:
            d = (nb ^ tb).mean() + 1.2 * abs(asp - ta)
            if d < bd:
                if ch != best:
                    second = bd
                best, bd = ch, d
            elif d < second and ch != best:
                second = d
        return best, bd, second


def dashes(a):
    W, K, R, Y = masks(a)
    out = []
    for color, m in (('W', W), ('K', K)):
        lab, n = ndimage.label(m)
        for i, sl in enumerate(ndimage.find_objects(lab), 1):
            ys, xs = sl
            h, w = ys.stop - ys.start, xs.stop - xs.start
            if 2 <= h <= 5 and 4 <= w <= 11 and 46 <= ys.start <= 58 and (lab[sl] == i).mean() > 0.75:
                out.append({'x': xs.start, 'y': ys.start, 'w': w, 'h': h, 'color': color, 'ch': '-', 'd': 0, 'big': True})
    return out


def read_face(a, rd):
    gs = glyphs_of(a)
    toks = []
    doubt = []
    for g in gs:
        ch, d, d2 = rd.read(g['bm'])
        if g.get('cut'):
            c2 = rd.read_cut(g['bm'], g['cut'])
            if c2[0] != 'x' and c2[1] < 0.30:
                ch, d, d2 = c2
                g = {**g, 'h': g['h'] + g['cut'], 'y': g['y'] - g['cut']}
        if ch == 'x':
            continue
        if d > 0.30:
            continue          # 숫자가 아닌 것 (이름 글자 등)
        if d > 0.16 or d2 - d < 0.04:
            doubt.append(f"{ch}?{d:.2f}")
        toks.append({**{k: g[k] for k in ('x', 'y', 'w', 'h', 'color', 'onYellow')}, 'ch': ch, 'd': round(d, 3), 'big': g['h'] >= 15})
    ds = [d for d in dashes(a) if not any(abs(d['x'] - t['x']) < 3 and t['y'] <= d['y'] <= t['y'] + t['h'] for t in toks)]
    toks += ds
    toks.sort(key=lambda t: t['x'])
    big = [t for t in toks if t['big']]
    small = [t for t in toks if not t['big']]
    # 큰 글자를 숫자 묶음으로: 작은 글자(AR)나 넓은 틈이 사이에 있으면 끊는다
    groups = []
    for t in big:
        if groups:
            last = groups[-1][-1]
            gap = t['x'] - (last['x'] + last['w'])
            between = any(last['x'] + last['w'] - 1 <= s['x'] <= t['x'] for s in small)
            if gap <= 4 and not between and t['ch'] != '-' and last['ch'] != '-' and t['color'] == last['color']:
                groups[-1].append(t)
                continue
        groups.append([t])
    words = [{'s': ''.join(t['ch'] for t in g), 'color': g[0]['color'], 'x': g[0]['x'], 'onYellow': any(t.get('onYellow') for t in g)} for g in groups]
    out = {'raw': ' '.join(w['s'] for w in words) + ' | ' + ''.join(s['ch'] for s in small)}
    nums = [w for w in words if w['s'] != '-']
    mob = lambda w: 'track' if w['color'] == 'R' else 'truck' if w['color'] == 'K' else 'leg'

    def num(s):
        s2 = s.strip('()')
        return int(s2) if s2.isdigit() else None

    try:
        if any(w['s'] == '-' for w in words) and len(nums) == 2 and not small:
            out.update(kind='hq', throw=num(nums[0]['s']), ma=num(nums[1]['s']), mobility='truck')
        elif len(small) >= 2 and len(nums) >= 2 and abs(small[0]['x'] - small[1]['x']) <= 4:
            st = sorted(small[:2], key=lambda s: s['y'])
            out.update(kind='art', barrage=num(nums[0]['s']), ar=int(st[0]['ch']), range=int(st[1]['ch']), ma=num(nums[-1]['s']), mobility=mob(nums[-1]))
        elif len(small) == 1 and len(nums) == 2:
            s = nums[0]['s']
            out.update(kind='unit', strength=num(s), paren=s.startswith('('), ar=int(small[0]['ch']), ma=num(nums[1]['s']), mobility=mob(nums[1]))
        else:
            out['kind'] = '?'
    except (ValueError, TypeError):
        out['kind'] = '?'
    if out['kind'] != '?' and any(v is None for k, v in out.items() if k in ('strength', 'ma', 'barrage', 'throw')):
        out['kind'] = '?'
    if doubt:
        out['doubt'] = doubt
    return out


def symbol_class(a):
    """부대 기호 상자(위쪽 가운데) 색 → armor / mech / other"""
    box = a[8:32, 20:52].astype(int)
    r, g, b = box[..., 0], box[..., 1], box[..., 2]
    yel = ((r > 215) & (g > 190) & (b < 110)).mean()
    red = ((r > 140) & (g < 60) & (b < 70)).mean()
    if yel > 0.22:
        return 'armor'
    if red > 0.22:
        return 'mech'
    return 'other'


if __name__ == '__main__':
    mod, pieces_path, out_path = sys.argv[1:4]
    pieces = json.load(open(pieces_path, encoding='utf-8'))
    rd = Reader()
    out = []
    stats = {}
    for n, p in enumerate(pieces):
        pr = set(p['prototypes'])
        if not pr & {'ALand', 'XLand', 'ALandRD', 'XBreakdown', 'ABreakdown', 'XPool', 'APool'}:
            continue
        front = p['front']
        backs = [i for i in p['images'] if i != front]
        rec = {'n': n, 'name': p['name'], 'gpid': p['gpid'], 'path': p['path'][1:], 'prototypes': p['prototypes'], 'front': front, 'back': backs[0] if backs else None}
        for key, f in (('f', front), ('b', rec['back'])):
            if not f:
                continue
            try:
                a = np.asarray(Image.open(f'{mod}/images/{f}').convert('RGB'))
            except Exception:
                continue
            if a.shape[:2] != (70, 70):
                a = np.asarray(Image.fromarray(a).resize((70, 70), Image.LANCZOS))
            rec[key] = read_face(a, rd)
            if key == 'f':
                rec['class'] = symbol_class(a)
        k = (rec.get('f', {}).get('kind'), rec.get('b', {}).get('kind'))
        stats[k] = stats.get(k, 0) + 1
        out.append(rec)
    json.dump(out, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    for k, v in sorted(stats.items(), key=lambda x: -x[1]):
        print(v, k)
    print('doubt faces', sum(('doubt' in r.get(s, {})) for r in out for s in 'fb'))
