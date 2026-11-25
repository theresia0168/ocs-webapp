# Case Blue + Guderian's Blitzkrieg II

VASSAL 모듈 `original-objects/Case Blue + GBII/CaseBlue GBII v6.22.0`와 규칙서 `MMP/OCS/GB II/`로 만든 타이틀.
데이터는 하나(`data/cbgb2/`)이고 메뉴에서는 세 타이틀로 나눠 보인다 (`src/titles.ts`).

| 타이틀 | 시나리오 |
|---|---|
| Guderian's Blitzkrieg II | GBII 5.1–5.3, 6.1–6.8, 7.1–7.8 (19개) |
| Case Blue | CB 6.1, 6.2, 7.9, 연습 2개, Crimea 1–4 (9개) |
| Case Blue + GBII (합본) | 7.1+7.2, 7.1+7.2+Crimea, 7.3+7.4, 7.5+7.6, 7.7+7.8, 7.10–7.12, 7.13–7.15, '42 Full on Moscow 변형 (8개) |

> ⚠ 지도·카운터 그림, 카운터 수치, 시나리오 배치, 지형 효과표는 MMP 저작물이다. 비공개 저장소에만 둔다.

## 지도

- 보드 6장(2열×3행)을 이어 붙인 17,092×23,519px. 한 장으로는 브라우저가 못 그려서 보드별 1024px 타일 4단계(`assets/maps/cbgb2/<보드>/z0–z3/`)로 자르고 보이는 타일만 읽는다 (`MapView.drawTiles`).
- 헥스 26,945개. 인쇄 지도 구역마다 번호(1.01–62.35)를 따로 쓰므로 id는 VASSAL 위치 이름 그대로 `구역 열.행` — `GB A12.34`, `EatG C37.11`, `CB F3.07`.
  구역 경계에서는 인쇄 지도가 한 줄씩 겹쳐 같은 헥스에 이름이 둘이다 → 하나만 남기고 다른 이름은 `aliases`.
- 거리·이웃은 열.행 산술이 아니라 `hexes.json`의 축좌표 `q,r`과 `neighbors`로 구한다 (`hexgrid.setAxialCoords`, `MapData.hexAtPixel`).
- 지형·헥스변은 지도 그림의 색을 재서 **자동 판정**했다. 틀린 곳이 있다 — `review`가 붙은 헥스 2,300여 개부터 헥스 편집기로 볼 것.

```
python tools/cbgb2/build_grid.py   "<모듈>" <작업 폴더>          # 구역 격자 → grid.json (VASSAL 번호 계산 그대로, 시나리오 말 좌표와 5px 이내 일치 확인)
python tools/cbgb2/scan_map.py     "<모듈>" grid.json raw.json   # 픽셀 색 분류 → 헥스·헥스변 측정값
python tools/cbgb2/classify_map.py grid.json raw.json data/cbgb2 [--force]   # 임계값 적용 → hexes.json, hexsides.json (--force 없으면 기존 파일을 덮어쓰지 않음)
python tools/cbgb2/classify_map.py grid.json raw.json --overlay "<모듈>" "<보드>" x0 y0 x1 y1 out.png   # 판정 결과를 지도에 겹쳐 그려 대조
python tools/cbgb2/build_tiles.py  "<모듈>"                       # 타일 + map_meta.json
```

자동 판정의 알려진 한계
- **볼가급 하천**을 폭으로 구분하지 못해 거의 모두 대하천(`major`)으로 들어갔다. 규칙 1.1b의 볼가 구간을 손으로 `volga`로 바꿔야 한다.
- 도로(보조 도로)와 소로는 선 폭으로만 갈랐다. 산악·험지는 능선 색이 도로색과 같아 도로·소로를 보수적으로 넣고 `review`를 붙였다.
- 마을은 아이콘의 나무·지붕 색으로 찾았다(635곳). 빠진 곳이 많을 것이다. 지명(`names`)은 없다.
- 항구(용량), 페리, 케르치 해협, VP 숫자, 철도 구역 경계(초록 아령), 단선·복선 구분은 아직 읽지 않았다.
- 작은 호수가 헥스변에 걸치면 하천으로 잡힐 수 있다(`lake edge or river?`).

## 카운터

지상 유닛 2,740종, 항공기 84종, 편제 마커 105종. 그림 6,060장은 `assets/counters/cbgb2/`.

수치는 그림에만 있어 **글자 모양 판독**으로 읽었다: 70×70 디지털 렌더라 글꼴이 일정하다.
숫자 줄에서 흰색·검정·빨강 글자를 잘라 같은 모양끼리 묶고(873묶음), 많이 나오는 200묶음에 사람이 글자를 붙여 템플릿(`glyph_templates.json`)으로 삼았다.

```
python tools/counters/extract_pieces.py "<모듈>" piece_index.json
python tools/cbgb2/ocr_counters.py "<모듈>" tools/cbgb2/piece_index.json ocr_units.json
python tools/cbgb2/build_counters.py "<모듈>" tools/cbgb2/piece_index.json ocr_units.json [--no-copy]
```

- 검증: 앞뒷면 일관성(뒷면 전투력 = 절반, MA 증가, AR 같음)으로 의심 가는 231종을 골라 확대 시트를 보고 직접 적었다 → `counter_overrides.txt`. 항공기는 전부 직접 적었다 → `aircraft.txt`.
  규칙서 5.1 배치표의 수치(`10-0-1 Inf Div (260)` 등)와도 맞는다.
- 소련 전차 부대는 이동 모드면의 AR이 1 낮게 인쇄돼 있다. 엔진은 유닛당 AR이 하나라 전투 모드 값을 쓰고 `arMove`에 적어만 두었다 (**미반영**).
- 가정: 포병의 작은 숫자 둘은 위 = AR, 아래 = 사거리. 대전차 등급은 기호 상자 색(노랑 = heavy, 빨강 = light)과 이름(PJ·AT·Tiger)으로. 재건 불가 표시(AR의 원)는 읽지 않았다.
- 철도 포·해안포는 MA 0, Crimea 함선 3종은 수치 미입력(마커로만).

## 시나리오

`.vsav` 36개 → `data/cbgb2/scenarios/*.json` (`python tools/cbgb2/build_scenarios.py "<모듈>"`).

- 턴: 지도의 반주(Half-Week) 다이얼 위 Turn·Month 마커 각도로 날짜를 읽는다. **턴 1 = 1941년 9월 1일**, 한 달 9턴(1·5·8·12·15·19·22·26·29일, 2월은 29일 없음), 187턴 = 1943년 5월 29일. 화면에는 날짜로 보인다.
- 도착표(OOA) 위의 말은 날짜 머리글('1—', '5—' …) 줄을 그림에서 찾아 도착 턴을 매긴다. 머리글 수가 그 달 턴 수와 안 맞는 쪽(변형 FoM 표 등)은 달의 첫 턴으로 두고 `approx` 표시.
  시나리오용 쪽지(Blank Page)는 날짜 라벨('15 Aug' 등) 아래의 말을 그 날짜로.
- 증원은 지도 가장자리의 '추축 증원'·'소련 증원' 박스에 도착한다. 규칙 1.8의 진입 헥스에 **수동 배치**(박스의 유닛을 고르고 헥스 클릭).
- 올리지 않은 것: 오프맵 풀(분견대 풀, 경보 부대, 비상 증원), 철도 종점(Railhead) 마커, 경계선·헥스 채움 마커, Sausage·Tree Bark Soup·대규모 공세 마커(개수는 `pools`에 있음).
- GBII 시나리오 정보(첫·마지막 턴, 선공, 배치 순서, 승리 조건)는 `GBII-Reprint-Scenarios.pdf`에서. **Case Blue·Crimea·합본 시나리오는 시나리오 책이 자료에 없어** 마지막 턴·선공·승리 조건이 가정값이다 (`src/scenarios/cbgb2.ts`에 표시).

## 규칙 구현 상태 (`src/rules/cbgb2/`)

구현
- 지형 효과표(보통 날씨): 숲 2종·늪·구릉·험지·산악·호수, 도시 3종, 소하천·대하천·볼가급 하천, 호수 헥스변
- 1.6a·b 지도 가장자리 보급원(추축 서쪽 철도, 소련 동쪽 철도·도로·소로 + 살스크·엘리스타·프롤로보), 1.7 항구 보급원(해역 제한 없음)
- 2.1·3.4a 힙 샷은 독일만
- 1.10 Tree Bark Soup·1.11 Sausages: 보급 페이즈에 헥스 정보 칸의 버튼으로 놓는다 (`hexActions`). 마커 상태는 `s.cb`, 효과는 그 보급 페이즈 동안만
- 1.2d 공용 재건표: 카운터 이름의 병과 낱말로 비용을 찾는다 (`cbRebuild`). '재건 불가'·'풀로 돌아감'은 `noRebuild`
- 1.13 보충표: 증원 페이즈에 2d6 + 연도 수정 → 전투기·그 밖 항공·Pax·Eq (`cbReplRoll`). 세트 일부만 쓰면 포인트마다 주사위로 배정. 엔진의 일반 보충 굴림은 끄고 증원 페이즈 훅에서 굴린다
- 1.5 보급표: 증원 페이즈에 2d6, 보급 상태 = 지도 세트 값 + 역사상 주공 +2 (`cbSupplyStatus`, 표의 예시와 대조). 새 SP는 지도 가장자리 진입 헥스에. 1.12a 철도 수송량은 쓰는 세트의 합계
- 날씨의 이동 효과: 약한 진창·진창 칸(궤도는 독일—소련 값), 보통 결빙 = 소하천·늪 결빙, 강한 결빙 = 모든 하천·늪 결빙. 헥스 구역으로 북부/남부를 가린다 (`installCbWeatherTerrain`, 값은 `terrain_types.json`의 `weather`). 보급 범위는 보통 칸
- 1.3 날씨표: 지면 주사위 1개(북부 = GBII·EatG 지도, 남부 = Case Blue 지도는 한 단계 가벼움) + 비행 주사위 1개. 제한 비행이면 항공 작전은 이동 페이즈에만. 날씨는 `s.weather` 문자열(`cbWeatherParse`로 구조화)
- 플레이 구역: 지도 일부만 쓰는 시나리오는 구역 밖 진입 금지, 보급원도 그 구역의 서쪽·동쪽 가장자리 (1.6 '쓰는 지도 기준'). GBII는 규칙서의 Map Area(구역), Case Blue 작은 시나리오·Crimea는 VASSAL 저장 파일의 보드(가정). 구역 밖에 놓인 말은 올리지 않는다

아직 없음 (수동으로 처리)
- 결빙 호수·케르치 해협 통행, 결빙 하천·늪의 전투 효과, 보급 범위 계산의 결빙 칸 예외, 강한 결빙의 기지 정비 절반, 2.3 겨울 규칙
- 보급 상태 수정(유전·모스크바·아스트라한), 주공 선택, 1.12 세트별 수송량 한도·궤간·철도 종점, 보충표의 트럭·포병·비상 증원과 수정들(1.13a·b), 재건표의 'rebuilds two', 1.14 비상 풀
- 1.9 경제, Soup의 적 ZOC 없는 경로 조건, 1.11a Sausage 2T 반입 굴림
- 3.1 대규모 공세는 구현(v0.37.0): 소련 이동 단계에 아무 헥스나 골라 '대규모 공세 선언' 버튼. 그 턴 추축 반응 페이즈 없음, 다음 턴 소련 선공, 추축 경보 대대 굴림(2.6e)은 수만 알려 주고 놓기는 수동. 남은 횟수는 시나리오 파일의 마커 수(연습 시나리오 등 마커가 없으면 0). 1942년 11월 19일 시나리오는 대규모 공세 도중에 시작하고 첫 턴 비행 날씨는 소련이 헥스 버튼으로 고름
- 2.x 추축 특별 규칙(41–42년 겨울, 요새, 전략 선택 등), 3.x 소련 특별 규칙(해상 강습, South Edge Box, 근위 전환 등), 4.x GBII 규칙(스탈린, 파르티잔, 방어선), 5.0 승리 점수

## 코드 구조 (코어와의 경계)

Case Blue · GBII 전용 규칙은 모두 `src/rules/cbgb2/`에, 시나리오 정보는 `src/scenarios/cbgb2.ts`에 있다. 공용 엔진(`src/engine`)·화면(`src/main.ts`, `src/ui`)·온라인·저장은 이 폴더를 가져오지 않고 타이틀 id로 갈라지지도 않는다 — 앱에 꽂는 곳은 `src/titles.ts` 하나, 엔진과 만나는 곳은 `GameRules`의 선택 훅뿐이다. `tests/cbgb2-boundary.test.ts`가 이 경계를 지킨다.

| 모듈 | 내용 |
|---|---|
| `calendar` | 턴 번호 ↔ 날짜 |
| `state` | 타이틀 전용 상태(`GameState`에 얹는 `s.cb` 한 칸), 시나리오 전용 값의 꼴 |
| `area` | 플레이 구역, 1.6a·b 가장자리 보급원, 1.7 항구 |
| `weather` | 1.3 날씨표, 날씨의 이동 칸 |
| `rebuild` | 1.2d 재건표 (순수 표) |
| `places` | 규칙이 이름으로 부르는 곳의 헥스 (모스크바). 자동 분류가 놓친 정착지를 메모리의 지도에 덧씌움 |
| `supplyTable` | 1.5 보급표, 1.12a 철도·해상 수송량 |
| `repls` | 1.13 보충표, 1.13a 싼 소련 보병 |
| `markers` | 1.10 Tree Bark Soup, 1.11 Sausages |
| `massive` | 3.1 대규모 공세, 2.6e 경보 대대, 첫 턴 비행 선택 |
| `control` | 점유 추적: 헥스를 '가진' 쪽 (4.6) — 바닥 모듈 |
| `moscow` | 4.7 모스크바 함락 효과 (켜짐·꺼짐 알림; 숫자 효과는 보급표·보충표가 control을 읽어 적용) |
| `stalin` | 4.5 스탈린과 정부 (유닛이 아니라 전용 상태 + 지도 마커) |
| `strategic` | 5.0 전략 승리, 2.5 독일의 전략 선택 |
| `tankCorps` | 3.5c 소련 전차 군단 밀집 (흩어지면 DG) |
| `redAirForce` | 3.4b 소련 공군의 페이즈·거리 제한 (순수 판정) |
| `airdrop` | 3.4f 소련 공수 제한 (보급 중인 소련 HQ에서 10헥스 안 — 계획·실행 때, 순수 판정) |
| `hedgehogLimit` | 3.5k 소련 진지 레벨 제한 (EatG·Case Blue 지도에서 레벨 2까지, 독일이 돈 강을 건넌 뒤 해제 — 플레이어가 표시) |
| `mmd` | 3.4c·d 모스크바 군관구 항공기 (임무·기지는 모스크바에서 5헥스 안, 구역 안 기지의 다른 소련 항공기도 같은 제한 — 순수 판정) |
| `noRetreat` | 4.2 스탈린의 후퇴 금지 (철도로 동쪽 하차 금지, 순수 판정 + 풀림 기록) |
| `sovietArtillery` | 3.5e 소련 포병 (같은 헥스에 쌓인 유닛끼리만 한 포격에 합침, 순수 판정) |
| `startDates` | 4.1 시작 날짜 (1941년 10월 1일 턴: 지도 C 독일 유닛 MA 133%, 지도 A·B 예비 모드 이동 페이즈 ¼ 이동 불가 — 유닛의 `maRule`로 엔진에 알림) |
| `victory` | 4.6 GBII 승리 점수 (독일이 가진 도시의 지도 점수 합) |
| `winter41` | 2.3 1941–42년 겨울 (수레 징발·트럭 소모·동상·얼어붙은 엔진) |
| `feature` | 기능 하나의 꼴 (`CbFeature`) |
| `index` | 기능 목록 `CB_FEATURES` → `CBGB2_RULES` |

모듈 안에 남은 전역 상태는 '지금 쓰는 지도'(`area.ts`의 boundMap — 보급표가 진입 헥스를 찾을 때) 하나다. 플레이 구역은 시나리오 id로 계산해 두고 게임 상태로 찾는다.

새 규칙을 넣을 때: 기능 모듈 하나를 만들어 `CbFeature`(헥스 버튼·실행, 증원 페이즈 굴림, 보급원, 단계 건너뛰기 등)를 내보내고 `index.ts`의 `CB_FEATURES`에 넣는다. 기능끼리는 서로를 가져오지 않고 바닥 모듈(`calendar`·`state`·`area`·`weather`·`rebuild`)만 본다. 엔진에 없는 접점이 필요하면 타이틀 이름이 없는 일반 훅을 `GameRules`에 선택 항목으로 더한다.
