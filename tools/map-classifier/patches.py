"""지도 이미지 → 헥스 조각 / 헥스변 띠 조각 (학습·예측 입력). 결과는 work/<title>/patches.npz.

- 헥스 조각: 중심에서 한 변 2.2R 정사각형 → 64x64 (헥스 크기로 정규화해 타이틀 간 배율을 맞춤)
- 헥스변 조각: A→B 방향이 아래로 가게 회전. 가로 = 헥스변 방향 1.3R, 세로 = A 중심~B 중심 → 48x64
  (하천은 가로로 지나가고 도로·철도는 세로로 지나간다)
- ink: 헥스 주변(반지름 1.8R)의 검은 글자 픽셀 비율 — 도시 이름 확인용

사용: python tools/map-classifier/patches.py <title>
"""
import sys
import time

import cv2
import numpy as np
from PIL import Image

from titles import TITLES, edge_geom

Image.MAX_IMAGE_PIXELS = None
HP = 64
EW, EH = 48, 64


def hex_patch(img, cx, cy, R):
    half = int(round(1.1 * R))
    x0, y0 = int(round(cx)) - half, int(round(cy)) - half
    H, W = img.shape[:2]
    crop = np.full((2 * half, 2 * half, 3), 255, np.uint8)
    sx0, sy0, sx1, sy1 = max(0, x0), max(0, y0), min(W, x0 + 2 * half), min(H, y0 + 2 * half)
    if sx1 > sx0 and sy1 > sy0:
        crop[sy0 - y0:sy1 - y0, sx0 - x0:sx1 - x0] = img[sy0:sy1, sx0:sx1]
    return cv2.resize(crop, (HP, HP), interpolation=cv2.INTER_AREA)


def edge_patch(img, mx, my, ux, uy, d, R):
    # 출력 x축 = 헥스변 방향 (-uy, ux), y축 = A→B (ux, uy)
    sx = 1.3 * R / EW
    sy = d / EH
    tx, ty = -uy, ux
    ox = mx - sx * (EW / 2 - .5) * tx - sy * (EH / 2 - .5) * ux
    oy = my - sx * (EW / 2 - .5) * ty - sy * (EH / 2 - .5) * uy
    M = np.array([[sx * tx, sy * ux, ox], [sx * ty, sy * uy, oy]], np.float32)
    return cv2.warpAffine(img, M, (EW, EH), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
                          borderMode=cv2.BORDER_CONSTANT, borderValue=(255, 255, 255))


def board_of(boards, x, y):
    for b in boards:
        if b[2] <= x < b[2] + b[4] and b[3] <= y < b[3] + b[5]:
            return b[0]
    # 지도 밖: 가장 가까운 보드
    return min(boards, key=lambda b: abs(x - (b[2] + b[4] / 2)) + abs(y - (b[3] + b[5] / 2)))[0]


def main(key):
    t = TITLES[key]
    t.work.mkdir(parents=True, exist_ok=True)
    hexes = [h for h in t.load_hexes() if t.usable(h)]
    by = {h['id']: h for h in hexes}
    edges = t.edges(hexes)
    eids = sorted(edges)
    boards = t.boards()
    hb = {h['id']: board_of(boards, h['px']['x'], h['px']['y']) for h in hexes}
    eb = {}
    for k, (a, b) in edges.items():
        (mx, my), _, _ = edge_geom(by[a], by[b])
        eb[k] = board_of(boards, mx, my)
    HX = np.zeros((len(hexes), HP, HP, 3), np.uint8)
    INK = np.zeros(len(hexes), np.float32)
    EX = np.zeros((len(eids), EH, EW, 3), np.uint8)
    hidx = {h['id']: i for i, h in enumerate(hexes)}
    R = t.R
    yy, xx = np.mgrid[-int(1.8 * R):int(1.8 * R) + 1:2, -int(1.8 * R):int(1.8 * R) + 1:2]
    ring = (xx ** 2 + yy ** 2) <= (1.8 * R) ** 2
    yy, xx = yy[ring], xx[ring]
    t0 = time.time()
    for name, path, gx, gy, w, h in boards:
        img = np.ascontiguousarray(np.asarray(Image.open(path).convert('RGB')))
        H, W = img.shape[:2]
        dark = img.astype(np.int16).sum(-1) < 160
        for hx in hexes:
            if hb[hx['id']] != name:
                continue
            i = hidx[hx['id']]
            cx, cy = hx['px']['x'] - gx, hx['px']['y'] - gy
            HX[i] = hex_patch(img, cx, cy, R)
            X = np.clip(np.round(cx + xx).astype(int), 0, W - 1)
            Y = np.clip(np.round(cy + yy).astype(int), 0, H - 1)
            INK[i] = dark[Y, X].mean()
        for j, k in enumerate(eids):
            if eb[k] != name:
                continue
            a, b = edges[k]
            (mx, my), (ux, uy), d = edge_geom(by[a], by[b])
            EX[j] = edge_patch(img, mx - gx, my - gy, ux, uy, d, R)
        print(f'{name}: {time.time() - t0:.0f}s', flush=True)
        del img, dark
    np.savez(t.work / 'patches.npz', hex_ids=np.array([h['id'] for h in hexes]), hex=HX, ink=INK,
             edge_ids=np.array(eids), edge=EX)
    print('hexes', len(hexes), 'edges', len(eids), '->', t.work / 'patches.npz')


if __name__ == '__main__':
    main(sys.argv[1])
