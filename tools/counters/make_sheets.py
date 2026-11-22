"""카운터 앞·뒷면을 확대해 번호를 붙인 대조표 이미지로 만든다 (사람·AI가 수치를 읽기 위한 것).
사용: python tools/counters/make_sheets.py <module_dir> <pieces.json> <out_dir>
산출물은 MMP 카운터 이미지의 파생물이므로 저장소에 넣지 않는다.
"""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont

mod, pieces_path, out = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(out, exist_ok=True)
pieces = json.load(open(pieces_path, encoding='utf-8'))
units = [p for p in pieces if len(p['path']) > 1 and p['path'][0] == 'Counters' and p['path'][1] in ('Allied', 'Axis') and p['front']]

SZ, PER_ROW, ROWS, LABEL = 180, 4, 5, 26
try:
    font = ImageFont.truetype('malgun.ttf', 17)
except OSError:
    font = ImageFont.load_default()


def img(name):
    path = os.path.join(mod, 'images', name)
    if not os.path.exists(path):
        return None
    return Image.open(path).convert('RGBA').resize((SZ, SZ), Image.LANCZOS)


index = []
per_sheet = PER_ROW * ROWS
for sheet in range(0, len(units), per_sheet):
    chunk = units[sheet:sheet + per_sheet]
    W = Image.new('RGB', (PER_ROW * (2 * SZ + 20), ROWS * (SZ + LABEL + 10)), 'white')
    d = ImageDraw.Draw(W)
    for i, p in enumerate(chunk):
        n = sheet + i
        x = (i % PER_ROW) * (2 * SZ + 20)
        y = (i // PER_ROW) * (SZ + LABEL + 10)
        d.text((x + 4, y + 2), f'#{n} {p["name"]}'[:34], fill='black', font=font)
        front = p['front']
        back = front.replace('.png', 'B.png') if front.endswith('.png') else None
        if back not in p['images']:
            back = next((im for im in p['images'] if im != front and im.startswith('Si2')), None)
        for j, name in enumerate([front, back]):
            if not name:
                continue
            im = img(name)
            if im:
                W.paste(im, (x + j * SZ, y + LABEL), im)
        index.append({'n': n, 'name': p['name'], 'side': p['path'][1], 'nation': p['path'][2] if len(p['path']) > 2 else '',
                      'front': front, 'back': back, 'prototypes': p['prototypes'], 'sheet': sheet // per_sheet})
    W.save(os.path.join(out, f'sheet_{sheet // per_sheet:02d}.png'))
json.dump(index, open(os.path.join(out, 'index.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(len(units), 'units,', (len(units) + per_sheet - 1) // per_sheet, 'sheets')
