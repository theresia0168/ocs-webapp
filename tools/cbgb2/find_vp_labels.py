"""지도 그림에서 승리 점수 표시 '[N]'(짙은 붉은 글자 + 금색 테두리)를 찾아 후보 목록과 확인용 그림을 만든다.

  python tools/cbgb2/find_vp_labels.py <모듈 폴더> <출력 폴더>

출력: vp_candidates.json (보드·전체 좌표·가까운 헥스), vp_sheet_*.png (후보마다 주변을 잘라 번호를 붙인 확인용 그림).
숫자 읽기와 '어느 도시의 점수인가'는 사람이 그림을 보고 정한다 — 결과는 src/rules/cbgb2/places.ts에 손으로 옮긴다.
"""
import json
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

Image.MAX_IMAGE_PIXELS = None
BOARD_IMG = {'GB West': 'Map-GBIIa.jpg', 'GB East edge': 'Map-GBIIb.jpg', 'CB NW': 'Map-CB1.jpg',
             'CB NE': 'Map-CB2.jpg', 'CB SW': 'Map-CB3.jpg', 'CB SE': 'Map-CB4.jpg'}


def main(mod, out):
    meta = json.load(open('data/cbgb2/map_meta.json', encoding='utf-8'))
    hexes = json.load(open('data/cbgb2/hexes.json', encoding='utf-8'))
    hx = np.array([[h['px']['x'], h['px']['y']] for h in hexes])
    cands = []
    for b in meta['tiles']['boards']:
        im = Image.open(f"{mod}/images/{BOARD_IMG[b['name']]}").convert('RGB')
        a = np.asarray(im).astype(np.int16)
        r, g, bl = a[..., 0], a[..., 1], a[..., 2]
        gold = (r > 150) & (r < 225) & (g > 95) & (g < 165) & (bl > 20) & (bl < 95) & (r - bl > 85) & (r - g > 25)
        red = (r > 70) & (r < 150) & (g < 45) & (bl < 45)
        # 금색 테두리 가까이에 있는 붉은 글자만
        near = ndimage.binary_dilation(gold, iterations=3) & red
        blob = ndimage.binary_dilation(near, iterations=6)
        lab, n = ndimage.label(blob)
        for i, sl in enumerate(ndimage.find_objects(lab), 1):
            h, w = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
            m = lab[sl] == i
            nred, ngold = int((near[sl] & m).sum()), int((gold[sl] & m).sum())
            if not (24 <= h <= 100 and 26 <= w <= 200 and nred > 60 and ngold > 40):
                continue
            cx, cy = (sl[1].start + sl[1].stop) / 2, (sl[0].start + sl[0].stop) / 2
            gx, gy = cx + b['x'], cy + b['y']
            d = ((hx - [gx, gy]) ** 2).sum(1)
            near_hex = [hexes[j]['id'] for j in np.argsort(d)[:3]]
            box = (max(0, int(cx) - 260), max(0, int(cy) - 150), min(im.width, int(cx) + 260), min(im.height, int(cy) + 150))
            cands.append({'board': b['name'], 'x': round(gx), 'y': round(gy), 'w': w, 'h': h, 'near': near_hex, '_crop': im.crop(box).resize((390, 225))})
        print(b['name'], len(cands), flush=True)
    per = 12
    for s in range(0, len(cands), per):
        sheet = Image.new('RGB', (4 * 400, 3 * 245), 'white')
        d = ImageDraw.Draw(sheet)
        for k, c in enumerate(cands[s:s + per]):
            x, y = (k % 4) * 400 + 5, (k // 4) * 245 + 18
            sheet.paste(c['_crop'], (x, y))
            d.text((x, y - 14), f"#{s + k} {c['near'][0]}", fill='black')
        sheet.save(f'{out}/vp_sheet_{s // per:02d}.png')
    for c in cands:
        del c['_crop']
    json.dump(cands, open(f'{out}/vp_candidates.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(len(cands), 'candidates')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
