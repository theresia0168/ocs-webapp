"""VASSAL 모듈 그림으로 시설 카운터(항공 기지·진지) 이미지를 만든다.
- 항공 기지: 진영 바탕(German/American Airbase blank) 위에 레벨 마크(Airbase-Strength-N)를 겹친다 (VASSAL 'Airbase' 말과 같은 층 구성)
- 진지: misc_hog-N 그대로
사용: python tools/counters/build_facilities.py [VASSAL images 폴더]
⚠ 결과물은 MMP 카운터 그림이다. 공개 저장소에는 넣지 않는다.
"""
import os
import shutil
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(ROOT), 'original-objects', 'Sicily II', 'Sicily_II_1_14', 'images')
OUT = os.path.join(ROOT, 'assets', 'counters', 'sicily2')

BASE = {'axis': 'German Airbase blank.png', 'allied': 'American Airbase blank.png'}
LEVEL = {1: 'Airbase-Strength-1 new.png', 2: 'Airbase-Strength-2  new.png', 3: 'Airbase-Strength-3 new.png'}

for side, bg in BASE.items():
    for lv, mark in LEVEL.items():
        im = Image.open(os.path.join(SRC, bg)).convert('RGBA')
        im.alpha_composite(Image.open(os.path.join(SRC, mark)).convert('RGBA'))
        im.save(os.path.join(OUT, f'Airbase_{side}_{lv}.png'))
for lv in range(1, 5):
    shutil.copyfile(os.path.join(SRC, f'misc_hog-{lv}.png'), os.path.join(OUT, f'Hedgehog_{lv}.png'))
print('ok', OUT)
