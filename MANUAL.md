# Council Hub v9.1 — 실행 및 사용 매뉴얼

> **오픈크루 멀티에이전트 토론 플랫폼**  
> Python FastAPI 백엔드 + React TypeScript 프론트엔드  
> 작성일: 2026-03-13 | 버전: 9.1.0

---

## 목차

1. [시스템 요구사항](#1-시스템-요구사항)
2. [빠른 시작 (Quick Start)](#2-빠른-시작-quick-start)
3. [백엔드 설치](#3-백엔드-설치)
4. [프론트엔드 설치](#4-프론트엔드-설치)
5. [환경변수 설정](#5-환경변수-설정)
6. [서버 실행](#6-서버-실행)
7. [화면 구성](#7-화면-구성)
8. [멀티채널 — 주제별 동시 토론](#8-멀티채널--주제별-동시-토론)
9. [토론 시작하기](#9-토론-시작하기)
10. [에이전트 안내](#10-에이전트-안내)
11. [v9 신기능 — SWAP / OPT / 간사 동시 참여](#11-v9-신기능--swap--opt--간사-동시-참여)
12. [히스토리 전문 보존 (ContextManager v2)](#12-히스토리-전문-보존-contextmanager-v2)
13. [세션 재개 — 비정상 종료 복구](#13-세션-재개--비정상-종료-복구)
14. [고급 기능](#14-고급-기능)
15. [데이터 관리](#15-데이터-관리)
16. [API 레퍼런스](#16-api-레퍼런스)
17. [트러블슈팅](#17-트러블슈팅)
18. [버전 이력](#18-버전-이력)

---

## 1. 시스템 요구사항

| 항목 | 최소 | 권장 |
|---|---|---|
| OS | Windows 10 / macOS 12 / Ubuntu 20.04 | Ubuntu 22.04 / macOS 14 |
| Python | 3.10 | 3.12 |
| Node.js | 18 | 20 |
| RAM | 4GB | 8GB |
| 저장공간 | 1GB | 5GB |
| 네트워크 | Anthropic API 접근 가능 | — |

---

## 2. 빠른 시작 (Quick Start)

```bash
# 1. 압축 해제
unzip council-hub-v9.1.zip && cd council-hub

# 2. 백엔드
cd backend
pip install -r requirements.txt
cp .env.example .env          # ANTHROPIC_API_KEY 입력
python check.py               # 환경 검증
python main.py                # → http://localhost:8000

# 3. 프론트엔드 (새 터미널)
cd frontend
npm install
npm run dev                   # → http://localhost:3000

# 4. 브라우저에서 http://localhost:3000 열기
```

---

## 3. 백엔드 설치

### 3-1. 의존성 설치

```bash
cd backend
pip install -r requirements.txt
```

주요 패키지:

| 패키지 | 용도 |
|---|---|
| `fastapi` | REST API + WebSocket 서버 |
| `uvicorn` | ASGI 서버 |
| `anthropic` | Claude API 클라이언트 |
| `aiofiles` | 비동기 파일 처리 |
| `httpx` | 웹링크 크롤링 |
| `python-multipart` | 파일 업로드 |
| `python-dotenv` | 환경변수 로딩 |

### 3-2. 파일 구조

```
backend/
├── main.py            # FastAPI 앱, 60개 엔드포인트
├── debate.py          # 토론 엔진 v5.1 (SWAP/OPT/간사/체크포인트)
├── context_manager.py # 히스토리 전문 보존 + 지능형 압축 v2
├── agents.py          # 19개 내장 에이전트
├── db.py              # SQLite, 22개 테이블, 71개 함수
├── export.py          # MD/HTML/JSON 내보내기
├── pipeline.py        # 문서 청킹 + FTS5 인덱싱
├── rag.py             # BM25 검색 + 컨텍스트 조립
├── observability.py   # 에이전트 호출 추적
├── scorer.py          # 논증 품질 채점
├── stance.py          # 입장 변화 추적
├── summary.py         # 토론 자동 요약
├── queue_manager.py   # 배치 토론 큐
├── analytics.py       # 전역 통계
├── keywords.py        # TF-IDF 키워드 분석
├── compare.py         # 세션 비교
├── check.py           # 환경 검증
└── requirements.txt
```

### 3-3. SQLite 데이터베이스 (22개 테이블)

```
sessions              — 세션 메타데이터
rounds                — 라운드 목록
exchanges             — 발언 전문 (히스토리 영구 저장)
secretary_responses   — 간사 최종 보고
attachments           — 첨부 파일/링크
custom_agents         — 커스텀 에이전트
token_usage           — 토큰/비용 추적
session_notes         — 세션 메모
session_tags          — 태그
exchange_reactions    — 발언 반응 (👍👎 등)
debate_templates      — 토론 템플릿
documents             — RAG 문서
chunks / chunks_fts   — 청크 + FTS5 검색 인덱스
pipeline_runs         — 파이프라인 실행 이력
retrieval_traces      — RAG 검색 추적
argument_scores       — 논증 품질 점수
stance_records        — 입장 변화 기록
debate_summaries      — 자동 요약
debate_queue          — 배치 큐
session_checkpoints   — ★ v9.1 신규: 세션 재개용 체크포인트
round_digests         — ★ v9 신규: 라운드 압축 요약
participation_events  — ★ v9 신규: SWAP/OPT 이벤트
```

---

## 4. 프론트엔드 설치

```bash
cd frontend
npm install
```

### 개발 서버

```bash
npm run dev      # http://localhost:3000 (핫리로드)
```

### 프로덕션 빌드

```bash
npm run build    # dist/ 생성 → 백엔드가 /dist 자동 서빙
```

---

## 5. 환경변수 설정

```bash
cp backend/.env.example backend/.env
```

`.env` 파일:

```env
# 필수
ANTHROPIC_API_KEY=sk-ant-...

# 선택 (기본값 사용 가능)
HOST=127.0.0.1          # 이 PC에서만 접속. 원격 공유는 0.0.0.0 + COUNCIL_API_TOKEN
PORT=8765
SESSIONS_DIR=./sessions
```

| 변수 | 기본 | 뜻 |
|---|---|---|
| `HOST` | `127.0.0.1` | 바인딩 주소. `0.0.0.0` 이면 원격 허용 — **토큰이 없으면 서버가 뜨지 않는다** |
| `PORT` | `8765` | 포트 |
| `COUNCIL_API_TOKEN` | (없음) | 원격 접근 토큰. 원격 `/api/*` 는 `X-API-Token`(또는 `Authorization: Bearer`)이 필요 |
| `COUNCIL_ALLOWED_ORIGINS` | (없음) | 브라우저에 허용할 추가 출처(쉼표 구분). `*` 는 받지 않는다 |
| `COUNCIL_FETCH_ALLOW_METADATA` | `0` | `1` 이면 링크 가져오기가 클라우드 메타데이터 주소도 허용 |

### 5-1. 원격에 공유할 때

기본값(`127.0.0.1`)은 이 PC의 브라우저에서만 접속된다. 같은 네트워크의 태블릿·다른 PC에서 쓰려면:

```bash
# 1) 토큰 만들기
python -c "import secrets;print(secrets.token_urlsafe(24))"

# 2) backend/.env
HOST=0.0.0.0
COUNCIL_API_TOKEN=<위에서 만든 값>

# 3) 실행 후 브라우저에서 (한 번만)
#    http://<이 PC의 IP>:8765/?token=<토큰>
#    → 토큰은 브라우저에 저장되고 주소창에서는 지워진다.
```

명령줄·다른 프로그램에서 부를 때는 헤더로 보낸다.

```bash
curl -H "X-API-Token: $COUNCIL_API_TOKEN" http://<이 PC의 IP>:8765/api/agents
```

CORS 는 **같은 출처 + 이 PC의 개발 서버(3000·5173·8000·8765)** 만 허용한다.
다른 도메인에서 부르려면 `COUNCIL_ALLOWED_ORIGINS=https://hub.example.com` 처럼 적는다.

---

## 6. 서버 실행

```bash
# 백엔드 (기본값: 이 PC 전용 http://127.0.0.1:8765)
cd backend && python main.py

# 원격 공유 (같은 네트워크에서 접속 허용 — COUNCIL_API_TOKEN 필수)
HOST=0.0.0.0 COUNCIL_API_TOKEN=<토큰> python main.py

# 프론트엔드 (새 터미널)
cd frontend && npm run dev

# tmux 동시 실행
tmux new-session -d -s be 'cd backend && python main.py'
tmux new-session -d -s fe 'cd frontend && npm run dev'
```

---

## 7. 화면 구성

```
┌──────────────────┬──────────────────────────────────────────┐
│  사이드바 230px  │  메인 영역 (최대 800px, 중앙 정렬)        │
│                  │                                          │
│  ⬡ COUNCIL HUB  │  ┌──────────────────────────────────┐   │
│  ─────────────  │  │ 채널 탭 바                        │   │
│  📜 히스토리 ↺1 │  │ [⬡AI규제 42발언 $0.03 ~38K] [+] │   │
│  🔀 비교         │  └──────────────────────────────────┘   │
│  📊 통계         │                                          │
│  ─────────────  │  현재 채널 피드                            │
│  🔄 참여현황    │  ├── Round 1 발언들                        │
│  ⚙️ 고급설정    │  ├── Round 2 발언들                        │
│  ─────────────  │  └── 간사 최종 보고                        │
│  에이전트 선택  │                                          │
│  그룹 프리셋    │  🔍 현재 채널 발언 검색                     │
│  ─────────────  │                                          │
│  주제 입력      │                                          │
│  첨부 / 링크    │                                          │
│  ⬡ Broadcast   │                                          │
│  ─────────────  │                                          │
│  📋 N posts     │                                          │
│  ⬡ N 발언       │                                          │
└──────────────────┴──────────────────────────────────────────┘
```

---

## 8. 멀티채널 — 주제별 동시 토론

### 최대 4채널 동시 운영

```
채널 A: "AI 규제 논쟁"    → swap 활성, 진행 중
채널 B: "기후 위기 해법"  → swap 없음, 완료됨
채널 C: "교육 개혁 방향"  → ↺ 재개 중 (3라운드부터)
채널 D: (준비 중)         → 주제 입력 대기
```

### 채널 탭 표시 정보

```
[⬡ AI 규제 논쟁  ✕]
 ⬡42발언  $0.0312  ~38K
```

| 표시 | 의미 |
|---|---|
| `⬡42발언` | 전체 발언 수 |
| `$0.0312` | 누적 API 비용 (빨강: $0.1 초과) |
| `~38K` | 추정 토큰 수 (노랑: 50K↑, 주황: 100K↑) |
| `●` 애니메이션 | 토론 진행 중 |
| `↺` | 재개 중인 세션 |
| 하단 파란 선 | 진행 중 채널 인디케이터 |

### 채널 조작

| 동작 | 방법 |
|---|---|
| 채널 추가 | `＋ 채널 추가` 버튼 |
| 채널 전환 | 탭 클릭 (topic 입력창 자동 복원) |
| 채널 삭제 | 탭 `✕` 클릭 (WS 자동 종료) |
| 재개 | 사이드바 `↺ N` → InterruptedPanel |

### 채널별 독립 상태

각 채널은 다음을 독립적으로 보유합니다:

- **고급설정** (swap/opt/간사) — `⚙️ 고급설정` 제목에 채널명 표시
- **검색어** — `🔍 현재 채널 발언 검색`
- **참여현황** — active/bench 에이전트 목록
- **WS 연결** — 독립 WebSocket
- **세션 목록** — 해당 채널에서 시작된 토론만
- **토큰/비용 추적** — 채널 탭에 실시간 표시

---

## 9. 토론 시작하기

### 9-1. 기본 설정

1. **주제 입력** — 사이드바 하단 텍스트 입력란
2. **Council 선택** — 토론할 에이전트 체크 (기본: 전원)
3. **간사 선택** — 진행 보조 에이전트 체크
4. **라운드 수** — 기본 3라운드
5. **⬡ Broadcast** 클릭

### 9-2. 첨부 자료

- **이미지** — 드래그 앤 드롭 (JPG/PNG/GIF/WebP)
- **파일** — 텍스트/코드 파일 (최대 5,000자 전달)
- **웹링크** — URL 입력 후 `추가` → 자동 크롤링

### 9-3. 그룹 프리셋

| 프리셋 | 구성 |
|---|---|
| All Council | 12명 Council + 7명 간사 전원 |
| Lean Team | Council 6명 + 핵심 간사 |
| Expert Focus | Analyst, Historian, Futurist, Strategist 중심 |
| Creative Lab | Creative, Poet, Synthesizer, Optimist 중심 |

### 9-4. 토론 흐름

```
[오프닝]
  🗣 토론 리더 → 쟁점과 방향 제시
  💡 토의 리더 → 합의 가능 각도 제안 (2라운드부터)

[초기 입장]
  활성 Council 전원 → 핵심 논거 제시

반복 for N라운드:
  1. SWAP    — swap_every_n마다 하위 발언자 교체
  2. 🗣 리더 — 이번 라운드 방향 프레이밍
  3. 💡 리더 — 합의 각도 (2라운드부터)
  4. Council — 전체 히스토리 기반 반론/재반론
  5. 🤝 중재 — 반복 Jaccard≥0.55 감지 시 개입
  6. 🌿 발전 — 새 각도 제안 + bench 초대
  7. 📋 정리 — 라운드 압축 요약 + digest 저장
  8. ★ 체크포인트 저장

[마무리]
  📝 회의록 → 공식 회의록
  📊 보고서 → 구조화 최종 보고서
```

---

## 10. 에이전트 안내

### Council (12명)

| ID | 에이전트 | 역할 | 특성 |
|---|---|---|---|
| 1 | 🔍 Analyst | 분석가 | 데이터·논리 기반 |
| 2 | 🌱 Optimist | 낙관주의자 | 가능성·긍정 탐색 |
| 3 | ⚔️ Advocate | 옹호자 | 강한 주장·설득 |
| 4 | 📜 Historian | 역사가 | 맥락·선례 중시 |
| 5 | 🚀 Futurist | 미래학자 | 트렌드·시나리오 |
| 6 | 🔧 Pragmatist | 실용주의자 | 실행 가능성 |
| 7 | ⚖️ Ethicist | 윤리학자 | 가치·규범 |
| 8 | 🎨 Creative | 창의주의자 | 비선형 사고 |
| 9 | 🎯 Critic | 비평가 | 약점 포착 |
| 10 | 🕸️ Synthesizer | 통합자 | 공통점 발견 |
| 11 | ♟️ Strategist | 전략가 | 장기 시각 |
| 12 | 🌊 Poet | 시인 | 은유·직관 |

### 간사 (7명)

| ID | 에이전트 | 모드 | 개입 시점 |
|---|---|---|---|
| 18 | 🗣️ 토론 리더 | `frame` | 매 라운드 **시작** |
| 19 | 💡 토의 리더 | `synthesize` | 2라운드부터 **시작** |
| 14 | 🤝 중재자 | `moderate` | 반복 감지 시 **라운드 내** |
| 15 | 🌿 발전자 | `develop` | 매 라운드 **종료** |
| 13 | 📋 정리자 | `summarize` | 매 라운드 **종료** |
| 16 | 📝 회의록 | `minutes` | **세션 종료** |
| 17 | 📊 보고서 | `report` | **세션 종료** |

### 발언 카드 간사 모드 배지

```
[🗣 frame]      연보라 — 라운드 방향 제시
[💡 synthesize] 하늘색 — 합의 각도
[🤝 moderate]   노랑   — 반복 감지 개입
[🌿 develop]    연두   — 새 각도 + 초대
[📋 summarize]  회색   — 라운드 요약
[📝 minutes]    파랑   — 회의록
[📊 report]     보라   — 보고서
```

### 커스텀 에이전트

`★+ 커스텀 에이전트`로 직접 정의:
- 이름, 역할, 이모지, 색상
- 시스템 프롬프트 (페르소나 전체)
- Council / Secretary 그룹 지정

---

## 11. v9 신기능 — SWAP / OPT / 간사 동시 참여

### 11-1. SWAP IN/OUT

N라운드마다 발언량 기준으로 Council을 자동 교체합니다.

**⚙️ 고급설정 옵션:**

| 설정 | 기본값 | 설명 |
|---|---|---|
| N라운드마다 교체 | 2 | 0이면 비활성 |
| 교체 인원 | 2 | 한 번에 교체 명수 |

**교체 기준**: 해당 라운드 발언량(글자 수) 하위 N명 → bench  
**bench 투입**: bench 상단 에이전트 N명 → active

### 11-2. OPT IN (bench 초대)

발전자(🌿) 응답에 아래 형식을 포함하면 bench 에이전트가 즉시 active로 전환됩니다:

```
초대: Futurist — 미래 시나리오 관점이 필요합니다
```

### 11-3. 반복 감지 (중재자)

최근 6개 발언 핵심 단어의 Jaccard 유사도 평균 ≥ 0.55 감지 시:
- 🤝 중재자 자동 개입 → 새 질문 또는 미탐색 각도 제시

### 11-4. 참여현황 패널 (🔄)

현재 채널 기준으로 실시간 표시:

```
활성 에이전트 (5명)
  🔍 Analyst  🌱 Optimist  ⚔️ Advocate  🚀 Futurist  🎯 Critic

대기 에이전트 Bench (7명)
  📜 Historian  🔧 Pragmatist  ...

이벤트 로그
  R2: swap_out Analyst → swap_in Historian
  R2: opt_in Futurist (🌿 초대)

Round 2 Digest (접기/펼치기)
  [압축된 라운드 요약]
```

---

## 12. 히스토리 전문 보존 (ContextManager v2)

> "발언을 버리지 않는다. 토큰이 부족할 때만 밀도 높게 압축한다."

### 3단계 관리

| 추정 토큰 | 동작 |
|---|---|
| **< 120K** | 전원 전문 전달 (압축 없음) |
| **120K ~ 160K** | 오래된 라운드 1~2개만 선택적 압축 |
| **> 160K** | 전체 압축 (단, 최근 2라운드 + round 0 항상 전문) |

### 압축 품질

- 압축 시 라운드당 **최대 800자** 보장 (v8 대비 4배)
- 에이전트 이름 + 핵심 주장 + 반박 내용 유지
- Claude Haiku 압축 비용: 약 $0.0005/라운드

### 채널 탭 토큰 색상

| 색상 | 범위 | 의미 |
|---|---|---|
| 회색 | 50K 미만 | 정상, 압축 없음 |
| 노란색 | 50K ~ 100K | 주의 |
| 주황색 | 100K 이상 | 압축 시작 가능 |

---

## 13. 세션 재개 — 비정상 종료 복구

### 작동 원리

```
매 라운드 종료
  → session_checkpoints 테이블에 자동 저장
    (완료 라운드 목록, 원본 설정, 에이전트 구성 전부)

서버 재시작 / 새로고침
  → 중단 세션 자동 감지
  → 사이드바 ↺ N 버튼 표시

클릭 → InterruptedSessionsPanel
  → ↺ 이어서 진행

ContextManager.restore_from_db()
  → exchanges + round_digests에서 히스토리 복원
  → 완료 라운드 스킵
  → 중단 직전 라운드부터 계속

완료 시 → checkpoint 자동 삭제 → 목록에서 제거
```

### InterruptedSessionsPanel

```
┌─────────────────────────────────────┐
│  ↺ 중단된 토론 복구 (2개)            │
├─────────────────────────────────────┤
│  AI 규제 논쟁                        │
│  2/3라운드 완료 · 2026-03-13 10:23  │
│  [↺ 이어서 진행]        [무시]       │
├─────────────────────────────────────┤
│  기후 위기 해법                       │
│  1/4라운드 완료 · 2026-03-13 11:45  │
│  [↺ 이어서 진행]        [무시]       │
└─────────────────────────────────────┘
```

---

## 14. 고급 기능

### 14-1. 논증 품질 채점

세션 카드 `채점` 버튼 → Claude Haiku 자동 채점:
- **논리성** (0~10) — 논거의 일관성
- **증거성** (0~10) — 구체적 근거 사용
- **설득력** (0~10) — 표현과 구성

### 14-2. 입장 변화 추적

에이전트별 라운드별 입장 점수 (−5 ~ +5) 추적 및 그래프 시각화.

### 14-3. 토론 자동 요약

`📋 요약 생성` → Claude Sonnet:
- 합의점 / 미결 이슈 / 최고 논증 / 다음 제안

### 14-4. 배치 토론 큐

여러 주제를 줄 세워 순서대로 자동 실행 (백그라운드 단일 워커).

### 14-5. Data Pipeline / RAG

```
파일/텍스트 업로드 → 청킹 → FTS5 인덱싱
→ 토론 중 BM25 검색 → 관련 청크 프롬프트 주입
```

### 14-6. Observability 트레이스

에이전트 호출 추적: 토큰/비용, RAG 사용 여부, 검색 청크, 환각 위험 추정, 생성 시간.

### 14-7. 통계 대시보드

`📊 통계` → 전체 채널 합산: 총 세션/발언/비용, 에이전트별 비율, 라운드별 토큰 추이.

### 14-8. 키워드 분석 + 멘션 네트워크

세션 카드 → `키워드` / `멘션` 탭:
- TF-IDF 핵심 키워드
- 에이전트 간 멘션 횟수 → 네트워크 그래프

### 14-9. 세션 비교 분석

`🔀 비교` → 모든 채널의 세션을 통합하여 최대 3개 동시 비교.

### 14-10. 내보내기

| 형식 | 내용 |
|---|---|
| MD | 발언 전문 Markdown |
| HTML | 스타일링된 HTML |
| JSON | 전체 세션 구조화 데이터 |

### 14-11. 토론 템플릿

자주 쓰는 설정(주제/에이전트/라운드 수)을 저장하고 불러오기.

---

## 15. 데이터 관리

### 저장 위치

```
backend/
├── council.db        # SQLite 메인 DB
├── sessions/         # 세션별 파일
│   └── {session_id}/
│       ├── council/  # 에이전트별 발언 MD
│       ├── session.json
│       └── full_conversation.html
└── uploads/          # 업로드 파일
```

### 백업

```bash
cp backend/council.db backup/council_$(date +%Y%m%d).db
tar czf backup/sessions_$(date +%Y%m%d).tar.gz backend/sessions/
```

### 세션 삭제

UI: 세션 카드 → `🗑 삭제`  
API: `DELETE /api/sessions/{session_id}`

---

## 16. API 레퍼런스

### 주요 엔드포인트

```
# 세션
GET    /api/sessions                    — 목록
GET    /api/sessions/{id}               — 상세
DELETE /api/sessions/{id}               — 삭제
GET    /api/sessions/interrupted        — ★ 중단 세션 목록
GET    /api/sessions/{id}/checkpoint    — ★ 체크포인트 조회
GET    /api/sessions/{id}/round-digests — 라운드 압축 목록
GET    /api/sessions/{id}/participation — SWAP/OPT 이벤트

# WebSocket
WS /ws/debate
  config: {
    topic, rounds, council_ids, secretary_ids,
    streaming, rag_enabled,
    council_pool, max_active,
    swap_every_n, swap_count,
    enable_opt, sec_frame, sec_interject,
    resume: bool,       # ★ 재개 시 true
    session_id: string, # ★ 재개할 세션 ID
  }

# 에이전트
GET    /api/agents
POST   /api/agents/custom
PUT    /api/agents/custom/{id}
DELETE /api/agents/custom/{id}

# 내보내기
GET /api/sessions/{id}/export/md
GET /api/sessions/{id}/export/html
GET /api/sessions/{id}/export/json

# RAG / Pipeline
POST /api/pipeline/ingest-file
POST /api/pipeline/ingest-text
GET  /api/documents

# 분석
GET  /api/sessions/{id}/summary
POST /api/sessions/{id}/summarize
GET  /api/sessions/{id}/scores
POST /api/sessions/{id}/score
GET  /api/sessions/{id}/stances
GET  /api/sessions/{id}/keywords
GET  /api/sessions/{id}/observability

# 기타
GET  /api/analytics
GET  /api/queue
POST /api/queue
GET  /api/templates
POST /api/templates
```

### WebSocket 메시지 타입

**서버 → 클라이언트:**

```json
{ "type": "session_start",        "session_id": "...", "active_agents": [...] }
{ "type": "resume_start",         "completed_rounds": [0,1], "resume_from_round": 2 }
{ "type": "exchange_start",       "agent_id": 1, "round": 2, "sec_mode": "frame" }
{ "type": "exchange_chunk",       "agent_id": 1, "text": "..." }
{ "type": "exchange_end",         "agent_id": 1, "full_text": "...", "cost_usd": 0.002 }
{ "type": "participation_event",  "event_type": "swap_in", "agent_id": 5 }
{ "type": "digest_update",        "round": 1, "digest": "...", "chars_saved": 2800 }
{ "type": "checkpoint_saved",     "round": 2, "estimated_tokens": 45000 }
{ "type": "done",                 "session_id": "..." }
{ "type": "error",                "message": "..." }
```

---

## 17. 트러블슈팅

**서버가 시작되지 않음**
```bash
python check.py  # 환경 검증 → API 키, 포트, 패키지 확인
```
`⚠ 원격 바인딩에는 인증 토큰이 필요합니다 — 서버를 시작하지 않습니다` 가 나오면
`HOST=0.0.0.0` 인데 `COUNCIL_API_TOKEN` 이 없는 것이다. 토큰을 넣거나 `HOST=127.0.0.1` 로 되돌린다.

**다른 기기에서 열면 "원격 접근에는 X-API-Token 헤더…" 401**
주소 뒤에 `?token=<COUNCIL_API_TOKEN>` 을 붙여 한 번 열면 브라우저가 기억한다.
API 를 직접 부를 때는 `X-API-Token` 헤더를 넣는다.

**브라우저 콘솔에 CORS 오류**
`Origin` 이 허용 목록에 없다. 같은 출처로 열거나(백엔드가 `frontend/dist` 를 서빙)
`COUNCIL_ALLOWED_ORIGINS` 에 그 출처를 적는다. `*` 는 일부러 받지 않는다.

**토론이 시작되지 않음**
1. 브라우저 콘솔 확인 (F12)
2. 백엔드 터미널 에러 확인
3. `.env`의 `ANTHROPIC_API_KEY` 확인

**발언이 멈추거나 스트리밍 끊김**  
WS 자동 재연결 (최대 3회). 재연결 실패 시 채널 상태 메시지 표시.

**중단된 세션이 안 보임**  
1. 사이드바 `↺ N` 버튼 확인
2. `sqlite3 council.db "SELECT * FROM session_checkpoints;"`로 DB 직접 확인

**토큰이 빠르게 증가할 때**  
고급설정에서: 라운드 수 줄이기 → max_active 줄이기 → sec_interject 비활성화

---

## 18. 버전 이력

### v9.1.0 (2026-03-13) — 현재
- **멀티채널**: 최대 4채널 동시 독립 토론
- **채널 탭 강화**: 실시간 발언수 / 누적 비용 / 추정 토큰 표시 + 진행 인디케이터
- **채널별 완전 독립**: swap/opt/간사 설정, 검색어, 고급설정
- **채널 전환**: topic 입력창 자동 복원
- **세션 재개**: 체크포인트 기반 비정상 종료 복구
- **ContextManager v2**: 히스토리 전문 보존, 압축 임계치 120K, 800자/라운드 압축
- 전역 state 완전 제거 → 채널 기반으로 통합

### v9.0.0 (2026-03-13)
- **SWAP IN/OUT**: N라운드마다 Council 자동 교체
- **OPT IN**: 발전자 초대 파싱 → bench 에이전트 자동 투입
- **간사 동시 참여**: 7가지 모드 토론 중 개입
- **참여현황 패널**: active/bench 실시간 표시
- DB: round_digests, participation_events, session_checkpoints 테이블 추가

### v8.0.0 (2026-03-13)
- 커스텀 에이전트 CRUD
- 토론 템플릿 저장/불러오기
- 세션 비교 분석
- 그룹 프리셋 / WS 자동 재연결 / 다크·라이트 테마

### v7.0.0 ~ v5.0.0
- Data Pipeline (청킹 + FTS5 RAG)
- Observability 트레이스 / 배치 큐
- 논증 품질 채점 / 입장 변화 추적
- 전체 통계 / TF-IDF 키워드 / 멘션 네트워크
- 19개 내장 에이전트 / 실시간 스트리밍 WS / SQLite 영구 저장
