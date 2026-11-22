"""VASSAL buildFile.xml에서 유닛 카운터 목록을 뽑는다 (이름, 진영 탭, 패널, 앞·뒷면 이미지, 프로토타입).
수치(전투력·MA·AR)는 카운터 이미지에만 인쇄되어 있으므로 여기서는 이미지 경로까지만 모은다.
사용: python tools/counters/extract_pieces.py <module_dir> <out.json>
"""
import json
import re
import sys
import xml.etree.ElementTree as ET

BS = chr(92)  # 백슬래시 (VASSAL 직렬화 구분자)

mod, out = sys.argv[1], sys.argv[2]
root = ET.parse(f'{mod}/buildFile.xml').getroot()
pieces = []
PROTO = re.compile('prototype;([^\t' + re.escape(BS) + ']+)')
IMG = re.compile(r'([\w .\-]+?\.(?:png|gif|jpg))')
FRONT = re.compile(r'piece;;;([^;]*\.(?:png|gif|jpg));')


def walk(el, path):
    tag = el.tag.split('.')[-1]
    name = el.get('entryName')
    if tag in ('TabWidget', 'PanelWidget', 'ListWidget') and name:
        path = path + [name]
    if tag == 'PieceSlot':
        body = el.text or ''
        front = FRONT.findall(body)
        imgs = [i.strip() for i in IMG.findall(body)]
        pieces.append({
            'name': name, 'gpid': el.get('gpid'), 'path': path,
            'front': front[0] if front else None,
            'images': list(dict.fromkeys(imgs)),
            'prototypes': PROTO.findall(body),
        })
    for c in el:
        walk(c, path)


walk(root, [])
json.dump(pieces, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(len(pieces))
