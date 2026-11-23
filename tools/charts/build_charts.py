"""차트 보기 창의 '원본 차트' 그림을 만든다 (VASSAL 모듈의 차트 그림 → WebP).
사용: python tools/charts/build_charts.py [VASSAL images 폴더]
⚠ MMP 차트 그림이다. 비공개 저장소·비공개 Artifact에만 둔다.
"""
import json
import os
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(ROOT), 'original-objects', 'Sicily II', 'Sicily_II_1_14', 'images')
OUT = os.path.join(ROOT, 'assets', 'charts')
os.makedirs(OUT, exist_ok=True)

# (파일 이름, 원본, 제목)
CHARTS = [
    ('ocs43-1', 'v4.3 Charts (final)-1 1000.png', 'OCS 4.3 차트 1 — 턴 순서·공중전·항공 수송·기지 노획·대공·임무 손실'),
    ('ocs43-2', 'v4.3 Charts (final)-2 1000.png', 'OCS 4.3 차트 2 — 전투 순서·대전차·노획·소모·저장소 파괴·결과 설명·기습·전투 보급'),
    ('ocs43-3', 'v4.3 Charts (final)-3 1000.png', 'OCS 4.3 차트 3 — 전투 결과표 (CRT)'),
    ('ocs43-4', 'v4.3 Charts (final)-4 1000.png', 'OCS 4.3 차트 4 — 포격표·밀도 이동·시설 포격·항구 피해'),
    ('sicily-tec', 'Sicily II TEC.png', 'Sicily II 지형 효과표 (TEC)'),
    ('sicily-alt', 'Sicily II ALT.png', 'Sicily II 상륙표 (ALT)'),
    ('sicily-repl', 'Sicily II Repl and Rebuilds.png', 'Sicily II 보충·재건표'),
    ('sicily-ooa-axis', 'Sicily II AxOOA.png', 'Sicily II 추축 증원 일정 (OOA)'),
    ('sicily-ooa-allied', 'Sicily II Allied OOA.png', 'Sicily II 연합 증원 일정 (OOA)'),
]

index = []
for key, src, title in CHARTS:
    im = Image.open(os.path.join(SRC, src)).convert('RGB')
    im.save(os.path.join(OUT, key + '.webp'), 'WEBP', quality=88, method=6)
    index.append({'id': key, 'file': f'assets/charts/{key}.webp', 'title': title, 'w': im.width, 'h': im.height})
json.dump(index, open(os.path.join(OUT, 'index.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(len(index), 'charts →', OUT)
