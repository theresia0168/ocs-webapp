# 엔진 구조

- `src/engine/` — DOM 없는 규칙 엔진. 모든 행동은 새 `GameState`를 돌려준다(되돌리기·저장·대전용). 주사위는 시드 RNG(`rng.ts`).
  - `sequence.ts` 턴 순서(2.2) · `state.ts` 단계 자동 처리 + 모든 액션 진입점(`Actions`)
  - `movement.ts` 지상 이동(6.0, 4.5, 14.8c, 13.8b) · `supply.ts` 보급(12.0) · `combat.ts` 전투·오버런·후퇴·전진·특수전투(8, 9)
  - `barrage.ts` 포격·시설 포격·함포·대함(10, 18.3) · `air.ts` 정비·임무·공중전·요격·대공·수송·공수(14, 15)
  - `logistics.ts` 철도·해상 수송·트럭·확장기지·보급 저장소 파괴·함선·상륙(ALT)·공사(13, 16, 18, 19) · `reinforce.ts` 날씨·선공·증원·보충·재건·분견대(2.3, 13.5, 13.6, 20)
- `src/rules/ocs43-charts.ts` — v4.3 공용 차트 수치(전투표는 PDF 글자 좌표로 복원, 규칙서 9.8 예시로 검증). **MMP 저작물**
- `src/rules/sicily2.ts` — Sicily II 전용 수치. ALT·보충·재건표·항구 피해 트랙·AEP 거리는 출처 있음. **보급원, 철도·해상 수송량, 힙 샷 국적, 날씨 없음, 비행장 불허는 가정값**
- `src/scenarios/sicily2-demo.ts` — **가짜 유닛**으로 만든 확인용 시나리오. 실제 카운터·배치가 아님.


추가 파일: `src/engine/setup.ts`(시작 배치·시작 굴림), `src/rules/sicily2-victory.ts`(승리 판정), `src/scenarios/sicily2-scenarios.ts`(규칙서 6.0 시나리오 정보), `src/scenarios/vassal.ts`(VASSAL 시나리오 변환).
