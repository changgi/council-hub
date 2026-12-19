# ⬡ Council Hub — 41명 에이전트 Council Hub v9.5

> 🔗 **쇼케이스 사이트**: https://council-hub.archives.ai.kr/ · 저장소는 **public** 입니다.

**41명의 AI 에이전트가 4가지 토론 모드로 대결하는 멀티에이전트 토론 플랫폼.**
Python(FastAPI) 백엔드 + React/TypeScript 프론트엔드. Claude · GPT · Gemini · Grok · Solar(Upstage) + 커스텀 프로바이더를 에이전트/그룹/전역 단위로 지정할 수 있습니다.

## 아카이브 정보

| 항목 | 내용 |
|---|---|
| 원본 | Claude 웹세션 「12명 에이전트 Council Hub 만들기」 (2026-03-22, 32메시지) |
| 세션 URL | https://claude.ai/chat/b16b7cae-994c-4d1c-9eb0-ca0177e1495a |
| 산출물 | `council-hub-v9.5.zip` (59파일) + 인스타그램 캐러셀 8장(`@카일의_AI_기록관리`) |
| 아카이브 정리 | 2026-12-06, 비밀키 전수 스캔 후 공개 가능 상태로 마스킹 |
| 공개 범위 | **public** |

## 규모

| 구분 | 실측 |
|---|---|
| 코드·문서 | 20,521줄 (프론트 `src` 9,609 + 백엔드 `*.py` 9,141 + 문서 1,771) |
| 백엔드 모듈 | 20개 (`main.py` 2,140줄 · 나머지 라우터/엔진) |
| REST API | 97개 (`MANUAL.md` §16 API 레퍼런스) |
| 에이전트 | 41명 / 5그룹 (Council 12 · 간사단 7 · 법그룹 12 · 기록전문가 4 · 기록물관리기관 6) |
| 토론 모드 | 자유 토론 · 옥스포드 · 소크라테스 · 패널 |

## 구성

```
.
├── README.md                 # 이 문서
├── MANUAL.md                 # 실행·사용 매뉴얼 769줄 (API 레퍼런스·트러블슈팅 포함)
├── start.bat / start.sh      # 백엔드+프론트 원클릭 실행
├── backend/                  # FastAPI 서버
│   ├── main.py               # 앱 진입점·라우터 등록
│   ├── agents.py             # 41명 에이전트 정의 (5그룹)
│   ├── debate.py             # 토론 엔진 (4모드)
│   ├── pipeline.py           # 발언 생성 파이프라인
│   ├── context_manager.py    # 히스토리 전문 보존 v2 · 세션 재개
│   ├── llm_router.py         # 멀티 LLM 라우팅 (에이전트→그룹→전역→기본)
│   ├── rag.py · keywords.py · stance.py · scorer.py · summary.py
│   ├── analytics.py · compare.py · export.py · observability.py · logger.py
│   ├── queue_manager.py · db.py · check.py
│   ├── requirements.txt
│   └── .env.example / .env.template   # 키 자리표시자만 (실제 키 없음)
├── frontend/                 # React + TypeScript (Vite)
│   └── src/{App.tsx, api.ts, types.ts, main.tsx}
└── docs/
    ├── ORIGINAL_README.md    # 배포 ZIP 원본 README
    └── carousel/             # 인스타그램 캐러셀 8장 (1080×1080)
```

> `frontend/dist/`(빌드 산출물 5.8MB)는 원본 `.gitignore` 규칙대로 제외했습니다. 아래 빌드 절차로 생성하세요.

## 실행

### 1) 백엔드

```bash
cd backend
pip install -r requirements.txt
cp .env.example .env          # ANTHROPIC_API_KEY 등 입력
python main.py                # → http://localhost:8765
```

### 2) 프론트엔드 (개발 모드)

```bash
cd frontend
npm install
npm run dev                   # Vite 개발 서버
# 배포 빌드: npm run build → dist/
```

### 3) 원클릭

- Windows: `start.bat`
- macOS/Linux: `bash start.sh`

## 주요 기능

- **멀티채널 토론**: 주제별로 토론방을 동시에 운영
- **발언자 필터·통계 카드**: 평균 발언 길이, 최다 발언자, 그룹별 분포
- **다음 토론주제 AI 제안**, 채팅 시나리오 템플릿 5종
- **선택 상태 localStorage 유지**, 세션 재개(비정상 종료 복구)
- **히스토리 전문 보존(ContextManager v2)**, 내보내기(export)
- **v9 신기능**: SWAP / OPT / 간사 동시 참여

## 활용

- 기록관리·정책 주제의 **다관점 검토 회의**를 사전 시뮬레이션(법그룹·기록전문가·기관 그룹이 함께 붙는 구조)
- 발표·강의 자료의 **반론 예상 질문** 수집
- 사내 의사결정 문서의 **쟁점 분해**

## 보안

- 커밋 전 텔레그램 봇 토큰·API 키·비밀번호 전수 스캔(0건), `.env`·`private/`·키 패턴은 `.gitignore`로 차단
- `.env.example`의 값은 자리표시자입니다. 실제 키를 커밋하지 마세요.

### 접속 정책 (2026-12-18)

이 앱은 원래 **내 PC에서 혼자 쓰는 도구** 전제로 `0.0.0.0` 에 열리고 `/api/*` 에 인증이 없었습니다.
그래서 같은 네트워크의 누구나(포트가 그대로 열려 있으면 인터넷에서도) **이 PC의 API 키로 토론을 돌리고,
세션을 지우고, 페르소나·프로바이더 설정을 바꾸고, 파일을 올릴 수 있었습니다**(CWE-306 · CWE-942).
지금의 기본값은 다음과 같습니다 — 정책은 `backend/security.py` 한 곳에 모여 있습니다.

| 항목 | 기본값 | 뜻 |
|---|---|---|
| 바인딩 | `HOST=127.0.0.1` | 이 PC의 브라우저에서만 접속 |
| 원격 접근 | `HOST=0.0.0.0` + `COUNCIL_API_TOKEN` | **토큰이 없으면 서버가 뜨지 않습니다**(fail-closed). 원격 `/api/*` 는 `X-API-Token`(또는 `Authorization: Bearer`) 필요 |
| 브라우저(원격) | `http://<이 PC IP>:8765/?token=<토큰>` | 한 번 열면 토큰을 기억하고 주소창에서는 지웁니다 |
| CORS | 같은 출처 + 이 PC 개발 서버(3000·5173·8000·8765) | 그 밖의 출처는 `COUNCIL_ALLOWED_ORIGINS` 에 적은 것만. `*` 는 받지 않습니다 |
| WebSocket `/ws/debate` | 핸드셰이크에서 `Origin` 검사 | 원격 연결은 `?token=` 필요 |
| 링크 가져오기(`/api/fetch-link`) | http·https 만 | 클라우드 메타데이터·링크로컬 주소는 차단(SSRF) |

이 PC에서 쓰는 지금의 흐름(`python main.py` → `http://localhost:8765`, `npm run dev` → `:3000`)은
토큰 없이 그대로 동작합니다. 자세한 절차는 `MANUAL.md` §5-1.

```bash
# 시험 (접근 통제·CORS·WebSocket 회귀 56건)
cd backend && python -m pytest tests/ -q
```

## 🚦 게이트 (자기시험 · 문서 수치)

```bash
python3 scripts/gate_selftest.py            # 게이트 자기시험 — 결함을 넣어 실제로 멈추는지(4케이스)
python3 scripts/verify_doc_sync.py --gate   # 문서–코드 수치 동기화 — 지난 값이 현재 주장으로 남으면 실패
```

`scripts/gate_selftest.json` 이 `python -m pytest backend/tests -q`(접근 통제·CORS·WebSocket 회귀 56개)를 결함 주입 대상으로 삼는다(기본 바인딩 0.0.0.0 노출 · CORS 와일드카드 `*` 허용 · 원격 `/api` 토큰 게이트 해제).
문서 수치는 `scripts/doc_sync_facts.json`(에이전트 41명 · REST API 97개 · 보안 회귀 시험 56개)을 저장소 실물과 대조한다.
