"""claude.ai Artifact(비공개 페이지)로 올릴 폴더를 만든다.

사용: python tools/build_artifact.py   → artifact/ 폴더
- vite build (상대 경로 base)
- index.html: Artifact가 감싸는 뼈대(doctype·html·head·body)를 빼고 title·style·script만 남김
- 카운터 그림 533장은 파일 수 한도(버전당 511개) 때문에 bundle.json 하나에 data: URL로 묶음
- 지도 그림, data/sicily2의 JSON(헥스·카운터·시나리오)을 같은 상대 경로로 복사
⚠ MMP 저작물(지도·카운터·시나리오)이 들어간다. 비공개 Artifact로만 올릴 것.
"""
import base64
import glob
import json
import os
import re
import shutil
import subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'artifact')

# 넣을 타이틀 (데이터 폴더를 함께 복사하는 것만). 메뉴에도 이 타이틀만 보이게 VITE_TITLES로 넘김.
# 다른 타이틀(Case Blue·GBII: 지도 타일 등 MMP 그림 약 126MB)은 아직 넣지 않음
TITLES = os.environ.get('ARTIFACT_TITLES', 'sicily2')
subprocess.run('npx vite build --base ./ --emptyOutDir', cwd=ROOT, shell=True, check=True, env={**os.environ, 'VITE_TITLES': TITLES})
if os.path.isdir(OUT):
    shutil.rmtree(OUT)
os.makedirs(OUT)

# 페이지
html = open(os.path.join(ROOT, 'dist', 'index.html'), encoding='utf-8').read()
title = re.search(r'<title>.*?</title>', html, re.S).group(0)
style = ''.join(re.findall(r'<style>.*?</style>', html, re.S))
scripts = ''.join(re.findall(r'<script[^>]*src="[^"]+"[^>]*></script>', html))
links = ''.join(re.findall(r'<link rel="stylesheet"[^>]*>', html))
body = re.search(r'<body>(.*)</body>', html, re.S).group(1)
body = re.sub(r'<script[^>]*src="[^"]+"[^>]*></script>', '', body)
open(os.path.join(OUT, 'index.html'), 'w', encoding='utf-8').write(title + '\n' + links + style + '\n' + body + '\n' + scripts + '\n')

# 빌드한 스크립트·스타일
for f in glob.glob(os.path.join(ROOT, 'dist', 'assets', '*')):
    os.makedirs(os.path.join(OUT, 'assets'), exist_ok=True)
    shutil.copy(f, os.path.join(OUT, 'assets', os.path.basename(f)))

# 지도
os.makedirs(os.path.join(OUT, 'assets', 'maps'), exist_ok=True)
shutil.copy(os.path.join(ROOT, 'assets', 'maps', 'sicily2_map.png'), os.path.join(OUT, 'assets', 'maps', 'sicily2_map.png'))

# 차트 그림 (차트 창의 '원본 차트')
if os.path.isdir(os.path.join(ROOT, 'assets', 'charts')):
    shutil.copytree(os.path.join(ROOT, 'assets', 'charts'), os.path.join(OUT, 'assets', 'charts'), dirs_exist_ok=True)

# 카운터 그림 묶음
bundle = {}
for f in sorted(glob.glob(os.path.join(ROOT, 'assets', 'counters', 'sicily2', '*.png'))):
    bundle[os.path.basename(f)] = 'data:image/png;base64,' + base64.b64encode(open(f, 'rb').read()).decode()
os.makedirs(os.path.join(OUT, 'assets', 'counters', 'sicily2'), exist_ok=True)
json.dump(bundle, open(os.path.join(OUT, 'assets', 'counters', 'sicily2', 'bundle.json'), 'w'))

# 데이터
for f in glob.glob(os.path.join(ROOT, 'data', 'sicily2', '**', '*.json'), recursive=True):
    rel = os.path.relpath(f, ROOT)
    os.makedirs(os.path.join(OUT, os.path.dirname(rel)), exist_ok=True)
    shutil.copy(f, os.path.join(OUT, rel))

files = []
for d, _, fs in os.walk(OUT):
    for f in fs:
        files.append(os.path.relpath(os.path.join(d, f), OUT).replace(os.sep, '/'))
big = sorted(((os.path.getsize(os.path.join(OUT, f)), f) for f in files), reverse=True)[:5]
print(len(files), 'files;', 'largest:', [(f, round(s / 1e6, 1)) for s, f in big])
json.dump(sorted(files), open(os.path.join(ROOT, 'artifact-files.json'), 'w'), indent=0)
