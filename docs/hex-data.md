# 헥스 데이터 (hexes.json · hexsides.json)

지도 → 헥스 데이터 변환과 검수 방법. 원래 README에 있던 내용을 옮김.

## 폴더 구조

```
01_Sicily II_WebApp/
├─ README.md
├─ assets/
│  └─ maps/sicily2_map.png          원본 지도(Sicily-Map-042324-printb.png 복사본, 5952×3848)
├─ data/
│  └─ sicily2/
│     ├─ hexes.json                 헥스 2,205개 (지형 목록·해안·인접·특징·검수 표시)
│     ├─ hexsides.json              헥스변 (도로·소로·철도·소하천·바다막힘) + 페리 노선
│     ├─ map_meta.json              격자 기하·번호 규칙·오프맵 표 영역·추출 임계값
│     └─ terrain_types.json         Sicily II TEC(지형효과표) 수치
├─ tools/
│  ├─ map-extract/extract_hexes.py      1단계: 지도 → 지형 (hexes.json 새로 생성 — 검수본 덮어씀 주의)
│  ├─ map-extract/extract_features.py   2단계: 특징·헥스변 (검수한 지형은 유지)
│  ├─ map-extract/features_manual.json  사람이 확인한 도시·마을·항구·대공·AEP·NRP 등 목록
│  └─ hex-editor/index.html         검수/수정용 브라우저 편집기
└─ docs/
   └─ extraction/
      ├─ terrain_overlay_half.jpg   자동 판정 결과를 지도에 겹친 미리보기(1/2 해상도)
      └─ review_list.csv            사람이 확인해야 할 헥스 목록
```

웹앱 본체(`src/` 등)는 다음 단계에서 이 루트 아래에 추가합니다. 데이터 경로는 모두 루트 기준 상대경로(`assets/...`, `data/...`)로 되어 있습니다.

## 헥스 격자

VASSAL 모듈(`buildFile.xml`)의 HexGrid 정의를 그대로 사용했으므로 인쇄된 헥스 번호와 1:1로 일치합니다.

- flat-top 헥스, 열 단위 배치. `dx=94.9`, `dy=109.7`, 원점 `(71, 57)` px
- 번호 `col.row` (예: `48.20`). 행 번호는 **아래에서 위로** 증가, 최대 35
- 홀수 열: `y = 57 + (35-row)*109.7` / 짝수 열: `y = 57 + (34-row)*109.7 + 54.85`, `x = 71 + (col-1)*94.9`
- 인접: 홀수 열은 옆 열의 `row`, `row-1` / 짝수 열은 옆 열의 `row`, `row+1`

## hexes.json 항목 예시

헥스 1개가 여러 줄, 필드 1개가 한 줄입니다.

```json
  {
    "id": "48.21",
    "col": 48,
    "row": 21,
    "px": {"x": 4531.3, "y": 1538},
    "terrains": ["mountain", "lava"],
    "coastal": false,
    "neighbors": ["48.22", "49.21", "49.22", "48.20", "47.22", "47.21"],
    "features": {},
    "auto": {"landFrac": 0.825, "seaFrac": 0, "lavaFrac": 0.122, "area": {"mountain": 0.529}}
  }
```

| 필드 | 의미 |
|---|---|
| `terrains` | 헥스에 **존재하는 모든 지형**(면적 무관). 이동비용 오름차순 `open < lowhills < hills < rough < mountain/lava`. 전부 바다면 `["sea"]` |
| `coastal` | 육지 헥스 중 바다를 포함하거나 바다 헥스와 맞닿음 |
| `underDisplay` | 지도 위 보조표 아래에 깔린 바다 헥스 |
| `features` | 비어 있음 — 다음 단계(도시·마을·항구·비행장 등)용 |
| `review` | 검수 사유. 검수 완료하면 사라짐 |
| `auto` | 자동 판정 근거값(헥스 면적 대비 비율). 웹앱에서는 무시해도 됨 |

### 혼합 지형 적용 규칙 (웹앱이 계산)

- **이동 (OCS 6.2d):** `terrains` 중 이동비용이 가장 큰 것 = 배열의 마지막 값. 면적은 무관해서, 산악이 조금만 걸쳐도 산악. 도로를 따라 이동할 때는 6.2a로 무시.
- **전투 (9.3b, 9.4b, 9.4c):** 방어자가 `terrains` 중 하나를 고름. 공격 스택마다 따로(헥스 지형 또는 공격이 넘는 헥스변 지형 중 하나), 방어 스택용으로 별도 하나. 방어용 선택이 전투표 지형 줄(Open/Close/V. Close)을 결정. 유닛 구성에 따라 최선이 달라지므로 데이터에 고정하지 않음.

## 지형 자동 판정 결과 (검수 전 기준)

- 육지 헥스 953개 중 지형 1종 530 · 2종 376 · 3종 46 · 4종 1
- 지형별 포함 헥스 수: 험지 474 · 개활지 273 · 산악 267 · 구릉 210 · 낮은 구릉 182 · 용암지대 18
- 판정 방식: 범례 색에 가장 가까운 색으로 픽셀 분류 → 지형별로 가는 띠(색 경계의 블러로 생긴 가짜 중간색)를 제거 → 헥스 면적의 2% 이상이면 그 지형이 있는 것으로 봄. 라벨·글자·선 주변 픽셀은 제외.
- 용암지대: 범례색 밀도로 판정(Etna 18개 헥스. 마을 아이콘 등에 점처럼 섞인 같은 색은 제외).
- **한계:** 규칙상 "조금이라도 있으면 그 지형"이라서, 2–6% 크기의 작은 조각이 진짜인지가 가장 큰 오류 지점입니다(`small_nub` 171개). 반대로 2% 미만의 아주 작은 조각은 놓쳤을 수 있습니다. 검수 대상 237개는 반드시 확인하고, 그 외 헥스도 미리보기 이미지로 한 번 훑어보는 것을 권합니다.

## 헥스 특징 (hexes.json의 `features`)

```json
"features": {"settlement": "city", "names": ["Messina"], "flak": 4,
             "port": {"name": "Messina", "capacity": "4", "damageTrack": ["4", "3", "2+2T", "1+2T", "3T"]}}
```

| 키 | 의미 |
|---|---|
| `settlement` | `city` / `village`. 기호가 조금 삐져나온 헥스는 제외(6.2d, 9.3b). 도시는 여러 헥스에 걸칠 수 있음(팔레르모 3, 메시나 3, 마르살라·아우구스타·레조 2) |
| `names` | 지명 |
| `port` (`ports`) | 항구. `capacity` = 피해 0일 때 용량, `damageTrack` = 지도의 Port Cap & Damage 표(피해 0→4). 작은 항구는 `"1T"`만. 한 헥스에 둘 이상이면 `ports` 배열 |
| `ferryPort` | 페리항 (2.2b) |
| `flak` | 지도 인쇄 대공 수치 (2.2c) |
| `aep` | Air Entry Point (1.5a)와 출발지별 거리 값 |
| `nrp` | Naval Release Point (1.5b). `{"restrictedUse": true}` = 제한 사용 |
| `seaMines` / `dangerous` | 기뢰 (3.4b) / 위험 해역 (1.2c) |

비행장·항공 기지는 지도에 고정으로 없으므로 넣지 않았습니다. 집계: 도시 헥스 16 · 마을 90 · 항구 21 · 대공 10 · AEP 13 · NRP 7 · 기뢰 8 · 위험 2 · 페리항 1.

## hexsides.json

```json
{"id": "40.07~41.07", "hexes": ["40.07", "41.07"], "road": true, "railroad": true}
```

- 특징이 있는 헥스변만 기록합니다. 없으면 아무것도 없는 헥스변입니다. `id`는 두 헥스 번호를 (열, 행) 순서로 정렬해 `~`로 이은 값입니다.
- `road` / `track` / `railroad`: 그 선이 헥스변을 건넘 = 두 헥스가 연결됨(6.2a: 도로를 따라가면 헥스·헥스변 비용 무시).
- `river`: Minor River(+3/+5/+1). **판정 기준:** 이 지도의 강은 헥스변이 아니라 헥스 안을 구불구불 지나가므로, 두 헥스 중심을 잇는 선분이 강과 만나면 그 헥스변을 하천으로 봤습니다. Sicily II 전용 규칙에 다른 기준이 있으면 바꿔야 합니다.
- `seaBlocked`: 헥스변 전체가 바다(육지 헥스끼리라도 통행 불가). 메시나 해협의 시칠리아–칼라브리아 헥스변은 수동 지정. 해협 횡단은 `ferryRoutes`.
- 집계: 하천 448 · 소로 370 · 도로 343 · 철도 187 · 바다막힘 23.

### 정확도와 검수 포인트

- 도로와 소로는 범례상 같은 색입니다. 테두리가 실선(도로)인지 점선(소로)인지로 구분했고, 애매한 28곳에 `road_or_track` 표시를 했습니다.
- 하천: 해안·만에서 바닷물과 헷갈릴 수 있는 41곳에 `river_or_bay`, 강이 선분을 살짝 스치는 15곳에 `river_grazing` 표시.
- 도시·마을은 자동 탐지 결과를 지도와 하나씩 대조해 손으로 확정했습니다(`features_manual.json`). 그래도 빠진 마을이 있을 수 있으니 편집기의 특징 레이어로 한 번 훑어보세요.

## 검수 방법

1. 루트에서 `python -m http.server` 실행 → `http://localhost:8000/tools/hex-editor/` 열기
2. `N`/`P`로 검수 대상 헥스 이동. 헥스변 검수 표시는 해당 헥스 패널의 "헥스변" 표에서 보라색 줄로 보입니다.
3. 지형 `1`–`7`, 해안 `C`. 특징(거주지·지명·항구·대공 등)과 6면의 헥스변 버튼을 눌러 고침
4. `Enter` = 이 헥스와 주변 헥스변 검수 완료
5. 상단 **💾 저장**(`Ctrl+S`). Chrome/Edge는 처음에 `data/sicily2` 폴더를 한 번 선택하면 두 파일을 그 폴더에 바로 덮어씁니다. 다른 브라우저는 두 파일이 다운로드되니 직접 옮기세요.

### Case Blue + GBII 검수 (같은 편집기)

`http://localhost:8000/tools/hex-editor/?title=cbgb2` (또는 상단 타이틀 목록에서 고름). 초안은 `tools/cbgb2/classify_map.py`의 색 자동 판정 결과(`data/cbgb2/hexes.json`·`hexsides.json`)다.

- 지도는 보드별 타일(`assets/maps/cbgb2/<보드>/z0–z3`)로 그린다. 멀리서 볼 때는 거친 타일, 확대하면 원본 해상도
- 지형 `1`–`9`·`0` (개활지·마른 호수·숲·울창한 숲·구릉·험지·산악·늪·호수·바다). 호수·바다는 "전부 물" 헥스로 다른 지형과 같이 켜지지 않는다
- 정착지: 버튼 또는 `M`(없음 → 마을 → 소도시 → 대도시). 헥스변 하천은 누를 때마다 소하천 → 대하천 → 볼가급 → 없음, "호수·바다"는 `lakeSide`(넓은 물 띠로 그려진 헥스변)
- 검수 대상(`N`/`P`, 분홍 점) = 자동 판정이 `review`를 단 헥스·헥스변 (약 2,600헥스). `Enter`로 검수 완료하면 표시가 지워진다
- **연결망 → 철도/도로/하천 → `E`**: 끊긴 끝을 하나씩 돌며 본다. 자동 판정이 놓친 헥스변을 찾기 가장 좋은 방법 (처음 열 때 철도 833곳·하천 2,430곳·도로 715곳. 도시·지도 끝·발원지처럼 원래 끝나는 곳도 섞여 있다)
- 저장 형식은 `classify_map.py`가 쓰는 것과 같다(한 줄에 헥스 하나). 저장 시 처음 한 번 `data/cbgb2` 폴더를 고른다
- 저장 안 한 수정은 이 브라우저의 IndexedDB에 임시저장된다 (Sicily는 localStorage)
- **주의**: 한 번 저장한 뒤에 `classify_map.py`를 다시 돌리면 손으로 고친 값이 덮어써진다 (그래서 그 스크립트는 `--force` 없이는 기존 파일을 덮어쓰지 않는다)

## 재생성

```
pip install numpy opencv-python pillow
python tools/map-extract/extract_features.py --root .   # 특징·헥스변만 다시 만듦 (지형 유지)
```
`extract_features.py`는 `hexes.json`의 `features`와 `feat_*` 검수 표시, 그리고 `hexsides.json` 전체를 다시 만듭니다. 편집기에서 고친 특징·헥스변은 덮어써지니, 재생성이 필요하면 먼저 `features_manual.json`(점 특징)이나 `hexsideOverrides`(헥스변)에 반영하세요. `extract_hexes.py`는 지형까지 처음부터 다시 만드므로 이제는 쓰지 마세요.

