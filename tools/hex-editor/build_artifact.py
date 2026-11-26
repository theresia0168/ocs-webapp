"""헥스 편집기 아티팩트판 만들기 (비공개 claude.ai 아티팩트로 올릴 파일 묶음)

사용: python tools/hex-editor/build_artifact.py <출력 폴더> [--gen N] [--no-tiles]

- 페이지: index.html에서 문서 껍데기(<html>/<head>/<body>)를 걷어 내고 window.HEX_ART 설정을 넣음
- 데이터: data/cbgb2의 hexes.json·hexsides.json·map_meta.json (지금 작업 트리 그대로), 지명 후보 names/cbgb2.json, 경로 힌트 hints/cbgb2.json
- 지도 타일: z0(원본)은 1024px 네 장을 2048px 한 장으로 묶어 파일 수를 줄이고(아티팩트 한 판 511개 한도), z1–z3은 그대로
- gen: 기준 데이터 세대. 아티팩트 저장소의 수정 문서는 gen이 같은 것만 쓴다.
  로컬 반영(apply_edits.py) 뒤 다시 올릴 때 gen을 하나 올리면 반영된 옛 문서는 무시된다.

지도는 MMP 저작물 — 결과물은 비공개 아티팩트에만 올린다.
"""
import argparse, json, re, shutil
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
TITLE = 'cbgb2'


def page(gen):
    s = (HERE / 'index.html').read_text(encoding='utf-8')
    s = re.sub(r'<!DOCTYPE html>\s*<html[^>]*>\s*<head>\s*<meta charset="utf-8">\s*<meta name="viewport"[^>]*>\s*', '', s, count=1)
    s = s.replace('<title>지도 데이터 검수기</title>', '<title>CB·GBII 헥스 편집기</title>', 1)
    s = s.replace('</head>\n<body>\n', '', 1)
    s = s.replace('</body>\n</html>', '', 1)
    cfg = {'title': TITLE, 'gen': gen, 'tiles': 't/', 'tileSize': [2048, 1024, 1024, 1024]}
    s = s.replace('<script>\n', f'<script>window.HEX_ART = {json.dumps(cfg)};</script>\n<script>\n', 1)
    assert '<html' not in s and '<body' not in s and 'HEX_ART =' in s
    return s


def tiles(out):
    src = ROOT / 'assets' / 'maps' / TITLE
    n = 0
    for board in sorted(p for p in src.iterdir() if p.is_dir()):
        for z in (1, 2, 3):
            d = out / 't' / board.name / f'z{z}'; d.mkdir(parents=True, exist_ok=True)
            for f in (board / f'z{z}').glob('*.jpg'):
                shutil.copyfile(f, d / f.name); n += 1
        z0 = {tuple(map(int, f.stem.split('_'))): f for f in (board / 'z0').glob('*.jpg')}
        d = out / 't' / board.name / 'z0'; d.mkdir(parents=True, exist_ok=True)
        for X in range(max(x for x, _ in z0) // 2 + 1):
            for Y in range(max(y for _, y in z0) // 2 + 1):
                parts = {(i, j): Image.open(z0[(2 * X + i, 2 * Y + j)]) for i in (0, 1) for j in (0, 1) if (2 * X + i, 2 * Y + j) in z0}
                if not parts:
                    continue
                w = parts[(0, 0)].width + (parts[(1, 0)].width if (1, 0) in parts else 0)
                h = parts[(0, 0)].height + (parts[(0, 1)].height if (0, 1) in parts else 0)
                im = Image.new('RGB', (w, h))
                for (i, j), p in parts.items():
                    im.paste(p.convert('RGB'), (i * 1024, j * 1024))
                im.save(d / f'{X}_{Y}.jpg', quality=84, optimize=True); n += 1
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out'); ap.add_argument('--gen', type=int, default=1); ap.add_argument('--no-tiles', action='store_true')
    a = ap.parse_args()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    (out / 'index.html').write_text(page(a.gen), encoding='utf-8', newline='\n')
    (out / 'data').mkdir(exist_ok=True); (out / 'names').mkdir(exist_ok=True)
    for f in ('hexes.json', 'hexsides.json', 'map_meta.json'):
        shutil.copyfile(ROOT / 'data' / TITLE / f, out / 'data' / f)
    shutil.copyfile(HERE / 'names' / f'{TITLE}.json', out / 'names' / f'{TITLE}.json')
    hints = HERE / 'hints' / f'{TITLE}.json'   # 경로 긋기용 헥스변 힌트 (build_hints.py)
    if hints.exists():
        (out / 'hints').mkdir(exist_ok=True); shutil.copyfile(hints, out / 'hints' / f'{TITLE}.json')
    n = 0 if a.no_tiles else tiles(out)
    print(f'page + data written to {out} (gen {a.gen}), tiles {n}')


if __name__ == '__main__':
    main()
