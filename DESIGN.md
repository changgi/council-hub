# council-hub — 디자인 규칙 (DESIGN.md)

> 화면의 색 · 글꼴 · 간격 · 컴포넌트를 이 문서의 토큰만으로 정한다.
> 토큰의 원본은 `frontend/src/App.tsx` 의 `DARK` / `LIGHT` 객체(56~65행)다. 화면은 인라인 스타일로 그린다.
> 최종 갱신: 2026-12-25

## 색 (Color)

기본 테마는 **다크**(`ThemeCtx` 기본값 `dark: true`), 사이드바 테마 버튼으로 `LIGHT` 와 전환한다.
새 색을 만들지 말고 아래 토큰 이름을 쓴다.

| 토큰 | DARK | LIGHT | 역할 |
|---|---|---|---|
| `bg` | `#010409` | `#f4f6f9` | 페이지 바탕 |
| `sidebar` / `card` | `#0d1117` | `#ffffff` | 사이드바 · 카드 |
| `card2` | `#161b22` | `#f1f4f8` | 입력 칸 · 보조 버튼 바탕 |
| `border` / `border2` | `#21262d` / `#30363d` | `#cdd3da` / `#d5dce5` | 구분선 · 카드 테두리 |
| `text` / `textMid` | `#e6edf3` / `#c9d1d9` | `#1a1e26` / `#24292f` | 본문 · 보조 본문 |
| `textDim` | `#7d8590` | `#4b5563` | 설명 · 메타 |
| `textFaint` | `#484f58` | `#6b7280` | 흐린 라벨 |
| `textGhost` / `textMicro` | `#3d444d` / `#2d333b` | `#9ca3af` / `#c0c8d2` | 장식 · 아주 흐린 글자 |
| `accent` / `accentTxt` | `#1f6feb` / `#4fc3f7` | `#1a6cf5` / `#1558d6` | 선택 상태 테두리 / 강조 글자 |
| `gold` | `#ffd54f` | `#875500` | 라운드 · 비용 · 북마크 강조 |
| `green` | `#81c784` | `#166534` | 성공 · 활성 |

- 의미색은 토큰 밖 리터럴도 쓴다 — 비교 `#64b5f6`, 통계 `#81c784`, 고급설정 `#ffa726`, 활성 `#66bb6a`, 주의 `#ffd54f`. 투명도는 8자리 hex 접미사(`${T.accent}18` ≈ 9%)로 낸다.
- `frontend/index.html` 의 `body { background: #010409; }` 는 다크 바탕과 같은 값이다.

## 글꼴 (Font)

- 기본 글꼴은 `font-family: inherit` — 시스템 한글 글꼴을 그대로 쓴다. 웹폰트를 불러오지 않는다.
- 발언 본문 · 코드 조각은 `'JetBrains Mono', monospace` (로컬 설치 시에만 적용, 없으면 monospace 폴백).
- 크기 단계(px): `8 · 9 · 10 · 11 · 12` 이 본문·라벨의 주력(9~11 이 가장 많다), `13 · 14 · 15 · 16` 카드 제목·발언,
  `18 · 20 · 22 · 24` 섹션 제목, `28 · 32 · 36 · 48` 큰 수치·빈 화면 제목.
- 굵기는 400(본문)과 700(선택·제목) 두 단계. 제목은 `letterSpacing: ".06em"`~`".1em"` 로 띄운다.

## 간격 (Spacing)

- 간격은 **2px 눈금**, 주로 4 · 6 · 8 · 10 · 12 · 16px. 사이드바 바깥 여백 `16px 10px`, 카드 안쪽 `8px 10px`, 버튼 `4px 8px`.
- 목록 간격은 `gap: 2`~`gap: 8`. 구분선은 `height: 1` 에 `background: T.border`.
- 모서리 반지름: 6px(버튼 기본) · 5px(작은 버튼) · 8px(카드) · 7px(배지) · 4px(미세 버튼) · `50%`(아바타·토글 손잡이).
- 레이아웃: 사이드바 폭 230px(데스크톱 고정 `sticky`), **768px 미만**(`window.innerWidth < 768`)이면
  사이드바를 `position: fixed` · 폭 `100vw` 오버레이로 바꾼다.

## 컴포넌트 (Component)

- **버튼** — 바탕 `T.card2` · 테두리 `1px solid T.border` · 반지름 6 · 글자 `T.textDim` 10~11px.
  마우스 올림 `opacity: .8`, 사용 불가 `opacity: .4` (`button:hover:not(:disabled)` / `:disabled` 전역 규칙).
  선택 상태는 `accent` 계열 8자리 hex 바탕 + `accent` 테두리.
- **카드 · 패널** — `card2` 바탕 · `1px solid T.border` · 반지름 8, 안쪽 `8px 10px`.
- **토글 스위치** — 폭 24 · 높이 13 · 반지름 7 트랙, 손잡이 10px 원형. 켜짐 `accentTxt`, 꺼짐 `border`.
- **입력 · 텍스트영역** — `card2` 바탕 · `border` 테두리 · `font-family: inherit` · 본문 `lineHeight: 1.7`.
- **발언 카드** — 발언자 색 점 + 이름 하이라이트(`hlMentions`: 글자색 `ag.color`, 바탕 `ag.color18`),
  검색어 강조는 `<mark style="background:#ffd54f44;color:#ffd54f">`.
- **애니메이션** — `fadeIn`(0.2~0.3s, `translateY(5px)`→0), `spin`, `blink`, `pulse` 4종만 `@keyframes` 로 둔다.
  전환은 `opacity .15s` · 사이드바 `width .2s` · 스위치 `left .2s`.

## 접근성 (Accessibility)

- 본문 대비 실측(2026-12-25, WCAG 2.x 상대 휘도 계산):
  `text` on `card` **16.02:1**(다크) · **16.70:1**(라이트), `textDim` on `card` 5.07:1 · 7.56:1 — 둘 다 AA 4.5:1 이상.
  `textFaint` 는 다크 2.28:1(라이트 4.83:1)로 **본문에는 쓰지 않는다** — 흐린 라벨 전용.
  `accentTxt` 9.45:1 · `gold` 13.41:1 · `green` 9.40:1 (다크).
- 키보드: `?` 키로 단축키 안내 창을 연다(`showKeyboardGuide`). `Esc` 대화상자 닫기 등 단축키는 안내 창에 나열한다.
- 알려진 빈틈(고칠 때 이 문서를 먼저 갱신한다):
  - `textarea:focus,input:focus,select:focus{outline:none}` 라서 초점 테두리가 보이지 않는다 → 초점 스타일 추가 필요.
  - `aria-label` · `role` 이 아직 0건 — 아이콘 전용 버튼(`title` 만 있음)에 `aria-label` 을 붙여야 한다.
  - 색만으로 상태를 말하는 곳(테두리 색)에는 텍스트 라벨을 함께 둔다.
