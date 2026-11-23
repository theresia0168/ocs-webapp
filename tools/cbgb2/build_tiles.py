"""Case Blue + GBII 지도 보드 6장 → 타일 피라미드 (assets/maps/cbgb2/<보드>/z<레벨>/<x>_<y>.jpg) + map_meta.json.

합본 지도는 17092×23519px라 브라우저가 한 장으로 못 그린다. 보드마다 1024px 타일을
z0(원본), z1(1/2), z2(1/4), z3(1/8)으로 잘라 두고, 화면에 보이는 타일만 읽는다.
⚠ 지도 그림은 MMP 저작물 — 비공개 저장소에만.

사용: python tools/cbgb2/build_tiles.py "<모듈 폴더>" [assets/maps/cbgb2] [data/cbgb2]
"""
import json
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
from build_grid import BOARD_SIZE, board_offsets  # noqa: E402

Image.MAX_IMAGE_PIXELS = None
BOARD_IMG = {'GB West': ('Map-GBIIa.jpg', 'gbw'), 'GB East edge': ('Map-GBIIb.jpg', 'gbe'), 'CB NW': ('Map-CB1.jpg', 'cbnw'),
             'CB NE': ('Map-CB2.jpg', 'cbne'), 'CB SW': ('Map-CB3.jpg', 'cbsw'), 'CB SE': ('Map-CB4.jpg', 'cbse')}
TILE = 1024
LEVELS = 4

if __name__ == '__main__':
    mod = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else 'assets/maps/cbgb2'
    data = sys.argv[3] if len(sys.argv) > 3 else 'data/cbgb2'
    off = board_offsets()
    boards = []
    for name, (fn, key) in BOARD_IMG.items():
        im = Image.open(f'{mod}/images/{fn}').convert('RGB')
        w, h = im.size
        assert (w, h) == BOARD_SIZE[name], (name, im.size)
        n = 0
        for z in range(LEVELS):
            lv = im if z == 0 else im.resize((max(1, w >> z), max(1, h >> z)), Image.LANCZOS)
            d = f'{out}/{key}/z{z}'
            os.makedirs(d, exist_ok=True)
            for ty in range(0, lv.size[1], TILE):
                for tx in range(0, lv.size[0], TILE):
                    lv.crop((tx, ty, min(tx + TILE, lv.size[0]), min(ty + TILE, lv.size[1]))).save(
                        f'{d}/{tx // TILE}_{ty // TILE}.jpg', quality=84 if z == 0 else 88, optimize=True)
                    n += 1
        boards.append({'name': name, 'key': key, 'x': off[name][0], 'y': off[name][1], 'w': w, 'h': h})
        print(name, n, 'tiles', flush=True)
    W = max(b['x'] + b['w'] for b in boards)
    H = max(b['y'] + b['h'] for b in boards)
    meta = {
        'schemaVersion': 2, 'game': 'Case Blue + Guderian\'s Blitzkrieg II (OCS)', 'mapId': 'main',
        'image': {'path': '', 'width': W, 'height': H},
        'tiles': {'base': out.replace('\\', '/') + '/', 'size': TILE, 'levels': LEVELS, 'boards': boards,
                  'pattern': '<base><board.key>/z<level>/<tx>_<ty>.jpg'},
        'grid': {'source': 'VASSAL buildFile.xml Zone/HexGrid (구역마다 원점이 다름 — 좌표는 hexes.json px, 거리·이웃은 q,r/neighbors)',
                 'orientation': 'flat-top (columns)', 'dx': 91.9, 'dy': 105.5, 'x0': 0, 'y0': 0, 'hexRadius': 61.27},
        'numbering': {'format': '<구역> <열>.<행> (예: GB A12.34)', 'maxRow': 35, 'axial': True},
        'terrainKeys': ['open', 'drylake', 'lightwoods', 'heavywoods', 'hills', 'rough', 'mountain', 'swamp', 'lake', 'sea'],
    }
    json.dump(meta, open(f'{data}/map_meta.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('map', W, H)
