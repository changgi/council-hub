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
| 코드·문서 | 19,771줄 (프론트 `src` 9,567 + 백엔드 `*.py` 8,691 + 문서 1,513) |
| 백엔드 모듈 | 19개 (`main.py` 2,086줄 · 나머지 라우터/엔진) |
| REST API | 97개 (`MANUAL.md` §16 API 레퍼런스) |
| 에이전트 | 41명 / 5그룹 (Council 12 · 간사단 7 · 법그룹 12 · 기록전문가 4 · 기록물관리기관 6) |
| 토론 모드 | 자유 토론 · 옥스포드 · 소크라테스 · 패널 |

## 구성

```
.
├── README.md                 # 이 문서
├── MANUAL.md                 # 실행·사용 매뉴얼 723줄 (API 레퍼런스·트러블슈팅 포함)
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
