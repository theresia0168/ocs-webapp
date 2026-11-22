"""buildFile.xml의 지도(Map)별 구역(Zone) 다각형을 뽑는다. 턴 기록 트랙·오프맵 박스·도착표 칸 등.
사용: python tools/scenarios/read_zones.py <module_dir> <out.json>
"""
import json
import sys
import xml.etree.ElementTree as ET

mod, out = sys.argv[1], sys.argv[2]
root = ET.parse(f'{mod}/buildFile.xml').getroot()
res = {}


def walk(el, mapname, board):
    tag = el.tag.split('.')[-1]
    if tag in ('Map', 'PrivateMap', 'PlayerHand'):
        mapname = el.get('mapName')
    if tag == 'Board':
        board = {'name': el.get('name'), 'image': el.get('image')}
    if tag == 'Zone' and mapname:
        pts = [tuple(int(v) for v in p.split(',')) for p in (el.get('path') or '').split(';') if p]
        res.setdefault(mapname, {'boards': [], 'zones': []})['zones'].append({'name': el.get('name'), 'board': board and board['name'], 'path': pts})
    if tag == 'Board' and mapname:
        res.setdefault(mapname, {'boards': [], 'zones': []})['boards'].append(board)
    for c in el:
        walk(c, mapname, board)


walk(root, None, None)
json.dump(res, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
for k, v in res.items():
    print(k, len(v['zones']), [b['image'] for b in v['boards']])
