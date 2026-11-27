"""Case Blue + GBII: 지도 그림에 인쇄된 진지(Hedgehog, 가시 돋친 원 안의 숫자)를 찾아 헥스를 적는다 (4.3 소련 방어선 — 검수 보조).

지도 J 범례의 진지 표시를 본(template)으로 삼아 보드 그림 여섯 장을 훑고, 찾은 자리마다 가장 가까운 헥스를 적는다.
범례 자체도 하나 잡힌다 (지도 J의 바다 위) — 결과를 쓸 때 뺀다.

사용: python tools/cbgb2/find_hedgehogs.py "<모듈 images 폴더>" [sheet.png]
출력: tools/cbgb2/hedgehogs_found.json (자리·헥스·일치도), sheet.png를 주면 후보마다 둘레 그림을 한 장에 모은다
"""
import json
import math
import os
import sys

import cv2
import numpy as np

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
D = os.path.join(ROOT, 'data', 'cbgb2')
BOARD_IMG = {'GB West': 'Map-GBIIa.jpg', 'GB East edge': 'Map-GBIIb.jpg', 'CB NW': 'Map-CB1.jpg',
             'CB NE': 'Map-CB2.jpg', 'CB SW': 'Map-CB3.jpg', 'CB SE': 'Map-CB4.jpg'}
TEMPLATE = ('CB SW', 6368, 5227, 20)     # 지도 J 범례의 진지 표시: 보드 그림 안 좌표와 반지름
THRESH = 0.6
SAT_MAX = 70        # 가운데 13×13 픽셀의 평균 채도 한도 (회색 원)


def main():
    img_dir = sys.argv[1]
    sheet_path = sys.argv[2] if len(sys.argv) > 2 else None
    hexes = json.load(open(os.path.join(D, 'hexes.json'), encoding='utf-8'))
    boards = json.load(open(os.path.join(D, 'map_meta.json'), encoding='utf-8'))['tiles']['boards']
    load = lambda name: cv2.imdecode(np.fromfile(os.path.join(img_dir, BOARD_IMG[name]), np.uint8), cv2.IMREAD_COLOR)
    tb, tx, ty, tr = TEMPLATE
    tpl = load(tb)[ty - tr:ty + tr + 1, tx - tr:tx + tr + 1]
    found = []
    tiles = []
    for b in boards:
        im = load(b['name'])
        res = cv2.matchTemplate(im, tpl, cv2.TM_CCOEFF_NORMED)
        ys, xs = np.where(res >= THRESH)
        cand = sorted(((float(res[y, x]), int(x) + tr, int(y) + tr) for y, x in zip(ys, xs)), reverse=True)
        kept = []
        hsv = cv2.cvtColor(im, cv2.COLOR_BGR2HSV)
        for sc, x, y in cand:
            # 2차 판별: 진지 표시의 가운데는 회색 원(채도 낮음) — 갈색 구릉·산이 테두리 무늬만으로 잡히는 것을 거른다
            if float(hsv[y - 6:y + 7, x - 6:x + 7, 1].mean()) > SAT_MAX:
                continue
            if all(math.hypot(x - kx, y - ky) > 30 for _, kx, ky in kept):
                kept.append((sc, x, y))
        for sc, x, y in kept:
            gx, gy = x + b['x'], y + b['y']
            near = sorted(hexes, key=lambda h: (h['px']['x'] - gx) ** 2 + (h['px']['y'] - gy) ** 2)[:3]
            found.append({'board': b['name'], 'x': gx, 'y': gy, 'score': round(sc, 2),
                          'hexes': [{'id': h['id'], 'd': round(math.hypot(h['px']['x'] - gx, h['px']['y'] - gy)), 'terrain': h['terrains'][0]} for h in near]})
            if sheet_path:
                T = 150
                x0, y0 = max(0, x - T), max(0, y - T // 2)
                tile = np.full((T, 2 * T, 3), 255, np.uint8)
                c = im[y0:y0 + T, x0:x0 + 2 * T]
                tile[:c.shape[0], :c.shape[1]] = c
                tiles.append((tile, near[0]['id'], sc))
        print(b['name'], len(kept), flush=True)
    found.sort(key=lambda f: (f['y'] // 400, f['x']))
    json.dump({'note': '지도에서 찾은 인쇄된 진지 후보 — find_hedgehogs.py. 가장 가까운 헥스 셋을 함께 적는다',
               'hedgehogs': found}, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'hedgehogs_found.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('hedgehogs found', len(found))
    if sheet_path and tiles:
        cols = 4
        rows = (len(tiles) + cols - 1) // cols
        T = 150
        sheet = np.full((rows * (T + 18), cols * 2 * T, 3), 255, np.uint8)
        for i, (tile, hid, sc) in enumerate(tiles):
            oy, ox = (i // cols) * (T + 18), (i % cols) * 2 * T
            sheet[oy:oy + T, ox:ox + 2 * T] = tile
            cv2.putText(sheet, '%s %.2f' % (hid, sc), (ox + 4, oy + T + 14), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 0, 0), 1)
        cv2.imencode('.png', sheet)[1].tofile(sheet_path)
        print('sheet', sheet.shape)


if __name__ == '__main__':
    main()
