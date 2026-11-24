"""화면 코드가 고정 이름으로 찾는 공용 마커 그림(기지·SP·요새)을 Case Blue 모듈 그림으로 만든다.

  python tools/cbgb2/build_markers.py

- Airbase_{axis,allied}_{1,2,3}.png : 진영 바탕(German/American_Airbase_blank — 모듈에서 붉은 쪽이 소련) + Airbase-Strength-N
- SP_{1..5,1T,2T,3T}.png            : misc_SP-*.png 그대로
- SP_10.png, SP_15.png              : 모듈에 없어 Sicily II의 같은 그림을 쓴다
- Hedgehog_{1..4}.png               : misc_hog-N.png 그대로
"""
import os
import shutil
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'counters')
D = os.path.join(ROOT, 'cbgb2')
S2 = os.path.join(ROOT, 'sicily2')
STRENGTH = {1: 'Airbase-Strength-1_new.png', 2: 'Airbase-Strength-2__new.png', 3: 'Airbase-Strength-3_new.png'}
BASE = {'axis': 'German_Airbase_blank.png', 'allied': 'American_Airbase_blank.png'}

made = []
for side, base in BASE.items():
    for n, st in STRENGTH.items():
        im = Image.open(os.path.join(D, base)).convert('RGBA')
        top = Image.open(os.path.join(D, st)).convert('RGBA')
        im.alpha_composite(top)
        name = f'Airbase_{side}_{n}.png'
        im.save(os.path.join(D, name))
        made.append(name)
for k in ['1', '2', '3', '4', '5', '1T', '2T', '3T']:
    shutil.copyfile(os.path.join(D, f'misc_SP-{k}.png'), os.path.join(D, f'SP_{k}.png'))
    made.append(f'SP_{k}.png')
for k in ['10', '15']:
    shutil.copyfile(os.path.join(S2, f'SP_{k}.png'), os.path.join(D, f'SP_{k}.png'))
    made.append(f'SP_{k}.png')
for n in range(1, 5):
    shutil.copyfile(os.path.join(D, f'misc_hog-{n}.png'), os.path.join(D, f'Hedgehog_{n}.png'))
    made.append(f'Hedgehog_{n}.png')
print(len(made), 'files:', ' '.join(made))
