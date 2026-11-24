"""claude.ai Artifact(비공개 페이지)로 올릴 폴더를 만든다.

사용: python tools/build_artifact.py   → artifact/ 폴더
- vite build (상대 경로 base)
- index.html: Artifact가 감싸는 뼈대(doctype·html·head·body)를 빼고 title·style·script만 남김
- 지도·차트 그림, 데이터(JSON → .js)는 dist/에서 그대로 (tools/vite-ocs-static.ts)
- 카운터 그림 533장은 파일 수 한도(버전당 511개) 때문에 bundle.json.js 하나에 data: URL로 묶음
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
subprocess.run('npx vite build --base ./ --emptyOutDir', cwd=ROOT, shell=True, check=True, env={**os.environ, 'VITE_TITLES': TITLES, 'OCS_DATA_DIRS': TITLES, 'VITE_COUNTER_BUNDLE': '1'})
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

# 빌드 결과(dist/): 스크립트, 지도·차트 그림, 데이터(JSON → .js, OCS_DATA_DIRS로 고른 타이틀만).
# 카운터 그림은 하나씩 넣지 않고 아래 묶음으로
for d, _, fs in os.walk(os.path.join(ROOT, 'dist')):
    rel_d = os.path.relpath(d, os.path.join(ROOT, 'dist')).replace(os.sep, '/')
    if rel_d == '.' or rel_d.startswith('assets/counters'):
        continue
    for f in fs:
        os.makedirs(os.path.join(OUT, rel_d), exist_ok=True)
        shutil.copy(os.path.join(d, f), os.path.join(OUT, rel_d, f))

# 카운터 그림 묶음 (src/loadData.ts 형식: __ocsData(경로, 데이터))
for t in TITLES.split(','):
    t = t.strip()
    bundle = {}
    for f in sorted(glob.glob(os.path.join(ROOT, 'assets', 'counters', t, '*.png'))):
        bundle[os.path.basename(f)] = 'data:image/png;base64,' + base64.b64encode(open(f, 'rb').read()).decode()
    if not bundle:
        continue
    key = f'assets/counters/{t}/bundle.json'
    os.makedirs(os.path.join(OUT, os.path.dirname(key)), exist_ok=True)
    js = '__ocsData(' + json.dumps(key) + ',JSON.parse(' + json.dumps(json.dumps(bundle)) + '));' + chr(10)
    open(os.path.join(OUT, key + '.js'), 'w', encoding='utf-8').write(js)

files = []
for d, _, fs in os.walk(OUT):
    for f in fs:
        files.append(os.path.relpath(os.path.join(d, f), OUT).replace(os.sep, '/'))
big = sorted(((os.path.getsize(os.path.join(OUT, f)), f) for f in files), reverse=True)[:5]
print(len(files), 'files;', 'largest:', [(f, round(s / 1e6, 1)) for s, f in big])
json.dump(sorted(files), open(os.path.join(ROOT, 'artifact-files.json'), 'w'), indent=0)
