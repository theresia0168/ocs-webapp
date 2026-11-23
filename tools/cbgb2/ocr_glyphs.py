"""Case Blue + GBII 카운터(70×70 PNG) 아래쪽 숫자 줄에서 글자를 잘라 모양별로 묶는다.

카운터 수치(전투력·AR·MA 등)는 그림에만 있다. 글꼴이 일정한 디지털 렌더라서
 1) 흰색/검정/빨강 글자 픽셀을 연결 성분으로 자르고 (흰 글자의 검은 그림자는 버림)
 2) 같은 모양끼리 묶은 뒤 (leader clustering)
 3) 묶음마다 대표 그림을 보고 사람이 한 번만 글자를 정해 준다 (glyph_labels.json)
그러면 ocr_counters.py가 모든 카운터를 읽는다.

사용: python tools/cbgb2/ocr_glyphs.py "<모듈 폴더>" <pieces.json> <out_dir>
출력: glyphs.pkl (면별 글자 목록), clusters.png (묶음 대표 그림), clusters.json
"""
import json
import pickle
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

BAND_TOP = 36


def masks(a):
    r, g, b = a[..., 0].astype(int), a[..., 1].astype(int), a[..., 2].astype(int)
    mn, mx = np.minimum(np.minimum(r, g), b), np.maximum(np.maximum(r, g), b)
    W = mn > 205
    K = mx < 75
    R = (r > 130) & (g < 70) & (b < 80) & (r - g > 80)
    Y = (r > 215) & (g > 185) & (b < 110)
    return W, K, R, Y


def glyphs_of(a):
    """70×70 RGB → [{x,y,w,h,color,bm}] (왼쪽→오른쪽)"""
    W, K, R, Y = masks(a)
    out = []
    st = np.ones((3, 3), bool)
    # 편제 줄무늬: 왼쪽 가장자리에서 시작하는 흰 가로 줄이 있는 행은 흰색을 모두 지운다
    # (숫자 윗부분이 줄무늬와 붙어 한 덩어리가 되고, 검은 작은 숫자가 그림자로 오인됨)
    W = W.copy()
    stripe = np.zeros(70, bool)
    R = R.copy()
    for y in range(BAND_TOP - 10, 52):
        if R[y, 0:5].all() or R[y, 64:69].all() or R[y].sum() >= 40:
            R[y] = False   # 빨간 줄무늬
            stripe[y] = True
    for y in range(BAND_TOP - 10, 52):
        if W[y, 0:5].all() or W[y, 64:69].all() or W[y].sum() >= 40:
            stripe[y] = True
            W[y] = False
    wd = ndimage.binary_dilation(W, st, iterations=2)
    for color, m in (('W', W), ('R', R), ('K', K)):
        lab, n = ndimage.label(m, st)
        for i, sl in enumerate(ndimage.find_objects(lab), 1):
            ys, xs = sl
            h, w = ys.stop - ys.start, xs.stop - xs.start
            comp = lab[sl] == i
            area = int(comp.sum())
            if ys.stop <= BAND_TOP + 4 or ys.start < BAND_TOP - 6:
                continue          # 위쪽(부대 기호·이름)
            if w > 40 or h < 6 or area < 8 or h > 34:
                continue          # 편제 줄무늬·잡티
            if xs.start <= 0 and w > 25:
                continue
            if color == 'K':
                # 흰 글자의 그림자: 성분 대부분이 흰 글자 바로 옆
                near = (wd[sl] & comp).sum() / area
                if near > 0.45:
                    continue
            cut = 0
            if color in ('W', 'R') and ys.start > 0 and stripe[ys.start - 1]:
                # 줄무늬에 가려 윗부분이 잘린 글자: 잘린 행 수를 적어 둔다 (판독기가 템플릿 아래쪽만 비교)
                while ys.start - 1 - cut >= 0 and stripe[ys.start - 1 - cut] and cut < 6:
                    cut += 1
            out.append({'x': xs.start, 'y': ys.start, 'w': w, 'h': h, 'color': color, 'bm': comp.copy(), 'cut': cut,
                        'onYellow': bool(Y[max(0, ys.start - 1):ys.stop + 1, max(0, xs.start - 2):xs.stop + 2].mean() > 0.2)})
    out.sort(key=lambda g: (g['x'], g['y']))
    return out


def same(a, b, tol=0.14):
    if abs(a.shape[0] - b.shape[0]) > 1 or abs(a.shape[1] - b.shape[1]) > 1:
        return False
    h, w = max(a.shape[0], b.shape[0]), max(a.shape[1], b.shape[1])
    A = np.zeros((h, w), bool)
    B = np.zeros((h, w), bool)
    A[:a.shape[0], :a.shape[1]] = a
    B[:b.shape[0], :b.shape[1]] = b
    return (A ^ B).sum() <= tol * max(a.sum(), b.sum())


def cluster(all_glyphs):
    leaders = []   # (bm, [glyph refs])
    for g in all_glyphs:
        for L in leaders:
            if same(L[0], g['bm']):
                L[1].append(g)
                g['cl'] = L[2]
                break
        else:
            g['cl'] = len(leaders)
            leaders.append((g['bm'], [g], len(leaders)))
    return leaders


if __name__ == '__main__':
    mod, pieces_path, out = sys.argv[1], sys.argv[2], sys.argv[3]
    pieces = json.load(open(pieces_path, encoding='utf-8'))
    faces = {}
    all_g = []
    for p in pieces:
        pr = set(p['prototypes'])
        if not pr & {'ALand', 'XLand', 'ALandRD', 'XBreakdown', 'ABreakdown', 'XPool', 'APool'}:
            continue
        for f in p['images']:
            if f in faces:
                continue
            try:
                a = np.asarray(Image.open(f'{mod}/images/{f}').convert('RGB'))
            except Exception:
                continue
            if a.shape[:2] != (70, 70):
                a = np.asarray(Image.fromarray(a).resize((70, 70), Image.LANCZOS))
            gs = glyphs_of(a)
            faces[f] = gs
            for g in gs:
                g['face'] = f
                all_g.append(g)
    leaders = cluster(all_g)
    leaders_sorted = sorted(leaders, key=lambda L: -len(L[1]))
    print('faces', len(faces), 'glyphs', len(all_g), 'clusters', len(leaders), 'singletons', sum(len(L[1]) == 1 for L in leaders))
    cover = 0
    for n in (50, 100, 150, 200, 300):
        print(n, 'clusters cover', sum(len(L[1]) for L in leaders_sorted[:n]) / len(all_g))
    pickle.dump({'faces': faces, 'leaders': [(L[2], L[0], len(L[1]), L[1][0]['face']) for L in leaders]}, open(f'{out}/glyphs.pkl', 'wb'))
    # 대표 그림 시트: 묶음 번호, 개수, 4배 확대
    per = 20
    cellw, cellh = 96, 120
    top = leaders_sorted[:400]
    for page in range(0, len(top), 100):
        sh = Image.new('RGB', (cellw * per, cellh * 5), 'white')
        d = ImageDraw.Draw(sh)
        for k, L in enumerate(top[page:page + 100]):
            bm = Image.fromarray((~L[0] * 255).astype(np.uint8)).resize((L[0].shape[1] * 3, L[0].shape[0] * 3), Image.NEAREST)
            x, y = (k % per) * cellw, (k // per) * cellh
            sh.paste(bm, (x + 4, y + 16))
            d.text((x + 2, y + 2), f'{L[2]} n{len(L[1])}', fill=(200, 0, 0))
        sh.save(f'{out}/clusters_{page // 100}.png')
