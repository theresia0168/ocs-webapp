"""Case Blue + GBII 지도 이미지 → 헥스·헥스변 원시 측정값 (색 분류 비율).

1단계(이 파일): 보드 이미지를 픽셀 단위로 색 분류하고, 헥스 안쪽과 헥스변 띠에서 분류별 비율·폭을 잰다.
2단계(classify_map.py): 측정값에 임계값을 적용해 hexes.json / hexsides.json을 만든다.
임계값만 바꿀 때는 2단계만 다시 돌리면 된다.

사용: python tools/cbgb2/scan_map.py "<모듈 폴더>" <grid.json> <out_raw.json>
"""
import json
import math
import sys

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None

BOARD_IMG = {'GB West': 'Map-GBIIa.jpg', 'GB East edge': 'Map-GBIIb.jpg', 'CB NW': 'Map-CB1.jpg',
             'CB NE': 'Map-CB2.jpg', 'CB SW': 'Map-CB3.jpg', 'CB SE': 'Map-CB4.jpg'}

# 색 분류 프로토타입 (지도에서 직접 잰 값)
PROTOS = {
    'open': [(210, 210, 186), (222, 222, 188), (216, 220, 192), (210, 222, 188), (225, 227, 206)],
    'drylake': [(246, 212, 145), (228, 210, 165)],
    'hills': [(150, 102, 54)],
    'rough': [(114, 78, 42)],
    'dark': [(88, 64, 40)],
    'sea': [(90, 174, 210)],
    'lake': [(6, 186, 215)],
    'river': [(114, 174, 198)],
    'volga': [(32, 132, 180)],
    'navy': [(10, 70, 100)],
    'green': [(138, 174, 138), (126, 162, 126), (150, 186, 150), (114, 150, 114), (102, 138, 95), (90, 126, 78)],
    'lgreen': [(186, 198, 174), (174, 186, 160), (162, 174, 146), (198, 210, 186)],
    'ink': [(126, 138, 126), (138, 150, 138), (116, 124, 116)],
    'rail': [(108, 48, 50), (139, 26, 36), (100, 36, 44)],
    'tan': [(174, 162, 114)],
    'grey': [(150, 150, 138), (138, 138, 126)],
    'cred': [(92, 54, 54)],
    'white': [(250, 250, 246)],
    'vgreen': [(35, 115, 40), (50, 135, 55), (25, 95, 30)],   # 마을 아이콘의 나무
    'roof': [(120, 60, 35), (100, 45, 28)],                    # 마을 아이콘의 지붕
}
NAMES = ['other'] + list(PROTOS)
IDX = {n: i for i, n in enumerate(NAMES)}
MAXD = 30


def build_lut():
    """6비트/채널 LUT: 색 → 분류 번호"""
    g = (np.arange(64) * 4 + 2).astype(np.int32)
    r, gg, b = np.meshgrid(g, g, g, indexing='ij')
    pts = np.stack([r, gg, b], -1).reshape(-1, 1, 3)
    protos, cls = [], []
    for n, ps in PROTOS.items():
        for p in ps:
            protos.append(p)
            cls.append(IDX[n])
    P = np.array(protos, np.int32)[None]
    best = np.full(pts.shape[0], 10 ** 9, np.int64)
    out = np.zeros(pts.shape[0], np.uint8)
    for k in range(P.shape[1]):
        d = ((pts[:, 0, :] - P[0, k]) ** 2).sum(-1)
        m = d < best
        best[m] = d[m]
        out[m] = cls[k]
    out[best > MAXD * MAXD] = 0
    return out


def classify(img, lut):
    a = np.asarray(img)
    key = (a[..., 0].astype(np.uint32) >> 2) << 12 | (a[..., 1].astype(np.uint32) >> 2) << 6 | (a[..., 2].astype(np.uint32) >> 2)
    out = lut[key]
    del key
    # 마을 아이콘: 진한 초록 나무와 갈색 지붕은 프로토타입 거리 대신 채널 차이로 잡는다
    r, g, b = a[..., 0].astype(np.int16), a[..., 1].astype(np.int16), a[..., 2].astype(np.int16)
    out[(g - r > 30) & (g - b > 30) & (g < 150)] = IDX['vgreen']
    out[(r - g > 30) & (g - b > 12) & (r < 135) & (r > 70)] = IDX['roof']
    return out


def runs(mask):
    """1차원 bool 배열에서 가장 긴 연속 길이와 구간 수"""
    best = cur = n = 0
    for v in mask:
        if v:
            cur += 1
            if cur == 1:
                n += 1
            best = max(best, cur)
        else:
            cur = 0
    return best, n


def main():
    mod, grid_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
    grid = json.load(open(grid_path, encoding='utf-8'))
    hexes = grid['hexes']
    by_id = {h['id']: h for h in hexes}
    lut = build_lut()
    # 헥스 안쪽 표본점 (반지름 46 원, 2px 간격)
    R_IN = 46
    oy, ox = np.mgrid[-R_IN:R_IN + 1:2, -R_IN:R_IN + 1:2]
    keep = ox ** 2 + oy ** 2 <= R_IN ** 2
    ox, oy = ox[keep], oy[keep]
    # 중심부(반지름 16): 도시·마을 아이콘은 헥스 중심에 있다
    keep_c = ox ** 2 + oy ** 2 <= 22 ** 2
    T = np.arange(-29, 30)      # 헥스변 방향
    W = np.arange(-16, 17)      # 헥스변에 수직 (A→B 방향)
    raw_hex, raw_edge = {}, {}
    for board, info in grid['boards'].items():
        img = Image.open(f'{mod}/images/{BOARD_IMG[board]}').convert('RGB')
        cls = classify(img, lut)
        del img
        H, Wd = cls.shape
        bx, by = info['x'], info['y']
        mine = [h for h in hexes if h['board'] == board]
        print(board, cls.shape, len(mine), flush=True)
        for h in mine:
            cx, cy = h['px']['x'] - bx, h['px']['y'] - by
            xs = np.clip(np.round(cx + ox).astype(int), 0, Wd - 1)
            ys = np.clip(np.round(cy + oy).astype(int), 0, H - 1)
            inb = (cx + ox >= 0) & (cx + ox < Wd) & (cy + oy >= 0) & (cy + oy < H)
            v = cls[ys, xs]
            cnt = np.bincount(v[inb], minlength=len(NAMES)).astype(float)
            tot = max(1, inb.sum())
            cc = np.bincount(v[inb & keep_c], minlength=len(NAMES)).astype(float)
            ctot = max(1, (inb & keep_c).sum())
            raw_hex[h['id']] = {'n': int(tot), 'f': [round(x / tot, 4) for x in cnt], 'c': [round(x / ctot, 4) for x in cc]}
            for nid in h['neighbors']:
                key = '~'.join(sorted((h['id'], nid)))
                if key in raw_edge:
                    continue
                o = by_id[nid]
                ax, ay = cx, cy
                bx2, by2 = o['px']['x'] - bx, o['px']['y'] - by
                mx, my = (ax + bx2) / 2, (ay + by2) / 2
                dl = math.hypot(bx2 - ax, by2 - ay)
                ux, uy = (bx2 - ax) / dl, (by2 - ay) / dl      # 수직(A→B)
                tx, ty = -uy, ux                              # 헥스변 방향
                px = mx + T[None, :] * tx + W[:, None] * ux
                py = my + T[None, :] * ty + W[:, None] * uy
                ok = (px >= 0) & (px < Wd) & (py >= 0) & (py < H)
                if ok.mean() < 0.9:
                    continue   # 다른 보드에서 다시 잰다 (못 재면 측정 없음)
                p = cls[np.clip(np.round(py).astype(int), 0, H - 1), np.clip(np.round(px).astype(int), 0, Wd - 1)]
                water = (p == IDX['river']) | (p == IDX['sea']) | (p == IDX['lake']) | (p == IDX['volga'])
                navy = p == IDX['navy']
                volga = p == IDX['volga']
                cen = np.abs(T) <= 22
                wcol = water[:, cen].sum(0)
                ncol = navy[:, cen].sum(0)
                vcol = volga[:, cen].sum(0)
                strip = np.abs(W) <= 3
                rail_t = (p[strip] == IDX['rail']).sum(0) >= 2
                tan_t = (p[strip] == IDX['tan']).sum(0) >= 2
                wide = np.abs(W) <= 8
                tan_area = int((p[wide] == IDX['tan']).sum())
                rr, rn = runs(rail_t)
                tr, tn = runs(tan_t)
                raw_edge[key] = {
                    'wf': round(float((wcol >= 3).mean()), 3), 'ww': float(np.median(wcol)),
                    'nf': round(float((ncol >= 2).mean()), 3), 'nw': float(np.median(ncol)),
                    'vf': round(float((vcol >= 3).mean()), 3), 'vw': float(np.median(vcol)),
                    'rail': [int(rr), int(rn), int(rail_t.sum())], 'tan': [int(tr), int(tn), int(tan_t.sum())], 'tanA': tan_area,
                    # 헥스변 전체가 물인가 (바다·호수 한가운데)
                    'allwater': round(float(water.mean()), 3),
                }
        del cls
    json.dump({'classes': NAMES, 'hex': raw_hex, 'edge': raw_edge}, open(out_path, 'w', encoding='utf-8'))
    print('hex', len(raw_hex), 'edge', len(raw_edge))


if __name__ == '__main__':
    main()
