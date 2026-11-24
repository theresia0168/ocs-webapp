# OCS Sicily II 웹 게임

MMP의 Operational Combat Series(OCS) v4.3 규칙으로 **Sicily II**를 브라우저에서 플레이하는 프로젝트입니다.

- **현재 버전: v0.39.0** — [패치노트](docs/patch-notes/v0.39.0.md) · [전체 변경 기록](CHANGELOG.md)
- 남은 작업: [docs/backlog.md](docs/backlog.md)
- 다른 타이틀: Guderian's Blitzkrieg II · Case Blue · 합본 — 첫 단계(지도·카운터·배치 + 공통 규칙). [docs/cbgb2.md](docs/cbgb2.md)

> ⚠ 규칙서·차트·지도·카운터 그림과 시나리오 배치는 MMP 저작물입니다. 이 저장소는 비공개로 유지하고, 공개할 때는 `assets/`의 그림과 MMP 수치를 분리해야 합니다.

## 실행

```
npm install
npm run dev      # http://localhost:5173 (헥스 편집기: /tools/hex-editor/)
npm test         # 엔진 테스트 (vitest)
npm run test:smoke  # 오래 걸리는 점검: 모든 시나리오 끝까지 진행 + 무작위 자동 플레이 (약 1분)
npm run typecheck
npm run build    # dist/ — 그 폴더만으로 플레이 (아래)
```

## 받아서 플레이 (GitHub Releases)

저장소 페이지 오른쪽 **Releases** → 최신 버전 → `OCS-vX.Y.Z.zip`을 받아 풀고 **`index.html` 더블클릭**. 설치 필요 없음.
(초록 **Code → Download ZIP**은 소스라서 그 안의 `index.html`은 열리지 않습니다 — 개발용)

- 버전 태그(`v*`)를 푸시하면 GitHub Actions(`.github/workflows/release.yml`)가 테스트 → 빌드 → zip을 그 버전의 Release에 자동으로 올립니다. 이미 있는 태그는 Actions 탭 → Release zip → Run workflow로 다시 만들 수 있습니다.
- 저장소가 비공개라 받으려면 저장소 접근 권한(협업자 초대)이 필요합니다.

## 설치 없이 플레이 (dist/ 폴더, index.html 더블클릭)

`npm run build`가 만드는 `dist/` 폴더에는 게임과 모든 타이틀의 지도·카운터·데이터가 들어 있습니다. 이 폴더를 다른 PC로 옮기거나 zip으로 받아 풀고 **`index.html`을 더블클릭**하면 브라우저에서 바로 열립니다 (Node·Python·서버 필요 없음, 오프라인 가능).

- 빌드는 하나: 같은 `dist/`를 웹 서버에 올려도, Artifact(`tools/build_artifact.py`)도 이것으로 만듭니다.
- 데이터 원본은 `data/…/*.json` 그대로이고, 빌드할 때 같은 이름 + `.js`로 바꿔 넣습니다 (`tools/vite-ocs-static.ts`, 읽기는 `src/loadData.ts`). 개발 서버는 지금처럼 JSON을 바로 읽습니다.
- 타이틀 일부만 넣기: `OCS_DATA_DIRS=sicily2 VITE_TITLES=sicily2 npm run build`
- 저장은 브라우저에 남으므로 PC·주소(파일/Artifact)가 바뀌면 메뉴의 '파일로 내보내기/불러오기'로 옮깁니다.
- `dist/`는 저장소에 넣지 않습니다 (MMP 그림 약 140MB). 나눠 줄 때는 비공개 GitHub Release 등에 zip으로.

## 온라인 대전 (P2P, 서버 없음)

두 사람이 각자 PC에서 같은 버전의 게임(`dist/` 폴더 또는 개발 서버)을 열고:
1. 방장: 메뉴 → 새 게임 → 플레이 방식 **온라인 (P2P)** → 내 진영 → 시작 → **초대 코드 만들기** → 복사해 친구에게 (카톡 등)
2. 친구: 메뉴 → **온라인 참가** → 초대 코드 붙여넣기 → **응답 코드 만들기** → 복사해 방장에게
3. 방장: 응답 코드 붙여넣기 → **연결** — 친구 화면에 판이 열린다

- 판과 주사위는 방장 브라우저에서 처리되고 거기에 자동 저장된다. 이어서 하려면 방장이 불러오기 → 그 저장 → 다시 초대.
- 버전이 다르면 접속을 거절한다. 세 번째 사람부터는 관전.
- 주사위는 굴릴 진영이 화면의 **주사위 굴리기**를 눌러 굴린다 (양쪽이 굴리는 굴림은 둘 다). 핫시트에서는 머리말 '직접 굴리기'로 끌 수 있다.
- 설계·한계: [docs/multiplayer.md](docs/multiplayer.md)

## 원격으로 플레이 (비공개 Artifact)

claude.ai에 로그인한 기기라면 어디서나: https://claude.ai/artifact/W55D1vCf7oaSyVpUn5TPwj (소유자만 열 수 있는 비공개 페이지)

다시 올리기: `python tools/build_artifact.py`로 `artifact/` 폴더를 만든 뒤 같은 Artifact로 다시 게시. 진행 상태는 기기마다 그 브라우저에만 남습니다.

## 플레이 방법

1. 화면 위 선택 상자에서 시나리오를 고릅니다. '선택 규칙'을 켜면 변형 규칙(4.1 29 PG 방출, 4.3 공수, 4.4 46사단·Alpi G)이 들어갑니다.
2. 시나리오 소개와 시작 굴림(항구 피해, 활성 항공 유닛 등)이 지도 위 알림 창으로 하나씩 나옵니다.
3. '시작 배치'가 있으면 지도 아래 칸의 항공기를 골라 초록으로 표시된 기지에 놓습니다.
4. **다음 단계 ▶**(N 키)로 진행합니다. 왼쪽 '지금 할 일'에 그 단계에서 할 수 있는 것이 나옵니다.

### 조작

| 동작 | 방법 |
|---|---|
| 유닛 고르기 | 카운터 클릭 (Ctrl = 추가·빼기, Shift = 스택·박스 전체) |
| 스택 펼치기 | 스택 더블클릭 (맨 위 카운터만 보이고 아래는 가장자리만, 적 스택은 펼칠 수 없음) |
| 전장의 안개 | 헤더 선택: 안개 + 차례 가림 / 안개 / 끔 (4.9) |
| 모드 바꾸기 | 카운터 오른쪽 클릭 |
| 이동 | 유닛을 고른 뒤 파란 헥스 클릭 (숫자 = 쓴 MP) |
| 오프맵 박스·비행장 | 지도에 인쇄된 박스 안의 카운터를 바로 클릭 |
| 보급 범위 보기 | 헤더 '보급 범위' 또는 S 키 (진영 전체) · 사령부 하나를 고르면 그 범위, 저장소 헥스를 클릭하면 그 저장소 범위 |
| 알림 | Enter = 다음 / 확인, Esc = 요약으로 · 모두 확인 |
| 확대·축소 | 마우스 휠, 두 손가락, 지도 오른쪽 아래 + − ⤢ 버튼, 키 + − 0 |
| 모드 메뉴 (터치) | 카운터 길게 누르기 |
| SP 낼 곳 고르기 | 공격·포격·연료 때 고리로 표시된 SP 클릭 → ★ (그 저장소부터 씀) |
| 되돌리기 | Ctrl+Z |
| 선택 해제 | Esc |

### 화면
- **왼쪽**: 지금 할 일, 시나리오(지금 끝나면의 승리 판정, 예비 마커, 승리 조건·특별 규칙), 기록
- **가운데**: 지도. 보급 저장소는 SP 카운터 더미로, 트럭·상륙정에 실린 SP는 카운터 아래 작은 SP 그림으로 보입니다.
- **오른쪽**: 헥스·박스 정보, 고른 유닛, 보급 요약

## 들어간 규칙

- OCS v4.3: 진행 순서, 이동·ZOC, 보급(직접·사령부·일반 보급, 손실 판정), 전투·오버런·후퇴·전진, 포격, 항공(정비·임무·공중전·대공·수송·공수), 해상·철도 수송, 상륙(ALT), 공사, 증원·보충·재건
- Sicily II 규칙서 v1.02: 시나리오 정보(6.0), 보급원·사용 가능 항구(1.2c, 2.1a, 3.1a), 오프맵 박스(1.4), 이탈리아 끝(1.2d), 메시나 페리(2.2b), 해안 방어 충성도 검사(2.6b), 공수(3.3), LST 복귀(3.2c), 도착표 이벤트, 지상 지원(1.9a), 진영 협력(1.8), 승리 판정(5.0)

자세한 목록과 한계는 [CHANGELOG.md](CHANGELOG.md)와 [docs/backlog.md](docs/backlog.md)를 보세요.

## 폴더

```
src/engine/     규칙 엔진 (DOM 없음, 모든 행동은 새 GameState를 돌려줌)
src/rules/      OCS 4.3 공용 차트, Sicily II 규칙·승리 판정
src/scenarios/  카운터·VASSAL 시나리오 변환, 시나리오 정보
src/ui/         지도 캔버스
data/sicily2/   헥스·헥스변·카운터·시나리오 데이터
assets/         지도·카운터 그림 (MMP)
tools/          헥스 편집기, 카운터·시나리오 변환 도구
docs/           문서
tests/          엔진 테스트
```

## 문서

- [docs/engine.md](docs/engine.md) — 엔진 구조
- [docs/hex-data.md](docs/hex-data.md) — 헥스 데이터와 검수 방법
- [docs/data-tools.md](docs/data-tools.md) — 카운터·시나리오 데이터와 변환 도구
- [docs/patch-notes/](docs/patch-notes/) — 버전별 패치노트
