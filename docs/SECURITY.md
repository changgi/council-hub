# council-hub — 위협 모델 (SECURITY.md)

> 위험을 재는 기준. 기능을 더할 때 **신뢰 경계**를 먼저 본다.
> 정책의 원본은 `backend/security.py`, 시험은 `backend/tests/test_security.py`(56개)다.
> 최종 갱신: 2026-12-25

## 자산 (Assets)

- **LLM 프로바이더 API 키** — `backend/.env` 의 `ANTHROPIC_API_KEY` · `OPENAI_API_KEY` · `GEMINI_API_KEY` · `GROK_API_KEY` · `UPSTAGE_API_KEY`. 새면 이 PC의 키로 과금된다.
- **토론 세션과 발언 전문** — SQLite `council_hub.db`(세션·라운드·발언·첨부 메타), `sessions/` 체크포인트.
- **첨부 파일** — `backend/uploads/` (`/api/upload` 가 uuid 파일명으로 저장).
- **원격 접근 토큰** — `COUNCIL_API_TOKEN` (원격 바인딩 때만).
- **로컬 자원** — 이 PC의 디스크·네트워크. 링크 가져오기(`/api/fetch-link`)가 이 PC를 대신해 나간다.

## 행위자 (Actors)

- **이 PC의 사용자** — 브라우저(`http://127.0.0.1:8765`)로 앱을 쓴다. 루프백 요청은 토큰 없이 통과한다.
- **같은 네트워크의 다른 사람** — `HOST=0.0.0.0` 으로 열면 접근을 시도할 수 있다.
- **악성 웹 페이지** — 브라우저가 이 PC의 포트로 교차 출처 요청을 보낼 수 있다(CSRF·교차 사이트 WebSocket).
- **외부 LLM·웹 서비스** — 응답 오류 문장에 키가 섞여 돌아올 수 있고, 링크 가져오기는 임의 URL 을 받는다.
- **잘못 움직이는 AI 에이전트** — `.env.example` 의 키 자리를 실제 값으로 바꿔 커밋할 수 있다.

## 신뢰 경계 (Trust boundaries)

| 경계 | 들어오는 것 | 통제(코드 위치) |
|---|---|---|
| 브라우저 ↔ 서버 | HTTP `/api/*` · WebSocket `/ws/debate` | `_RemoteGuard` 미들웨어(`main.py`) — 루프백이 아닌 클라이언트의 `/api/*` 는 토큰 필수(401), `Origin` 이 허용 목록 밖이면 403 |
| 원격 접속 | `Host`·`Origin`·`X-API-Token`·`Authorization`·`?token=` | `security.origin_allowed()` · `token_ok()`(hmac.compare_digest) · `ws_deny_reason()` |
| 원격 바인딩 | `HOST`·`COUNCIL_API_TOKEN` 환경변수 | `startup_report()` — 원격 바인딩에 토큰이 없으면 기동 중단(exit 2, fail-closed) |
| 링크 가져오기 | 임의 URL | `check_fetch_url()` — http/https 만, 클라우드 메타데이터 이름·링크로컬 IP 차단 |
| 파일 업로드 | multipart 파일 | `upload_file()` — uuid 파일명으로 `uploads/` 에 저장(경로 조회 없음) |
| 외부 LLM 오류 | 프로바이더 응답 문장 | `redact()` — `sk-ant-`·`sk-`·`xai-`·`AIza`·`up-`·`api_key=` 꼴을 `***` 로 지우고 300자로 자른다 |
| git → GitHub | 커밋 내용 | `.gitignore`(`.env`·`*.env`·`private/`·`*.pem`·`*.key`), CI `secrets` job 의 평문 키 스캔 |

## 위협 (Threats · STRIDE)

| 유형 | 위협 | 현재 방어 |
|---|---|---|
| **S**poofing | 같은 네트워크의 남이 `/api/*` 로 이 PC의 API 키를 써서 토론을 돌리고 세션·설정을 바꾼다 (CWE-306) | 기본 바인딩 `127.0.0.1` · 원격은 `COUNCIL_API_TOKEN` 없으면 기동 중단 · 비루프백 요청 401 · `hmac.compare_digest` 비교 |
| **T**ampering | 다른 사이트의 JS 가 브라우저를 통해 이 PC 서버를 호출한다 (CWE-942) | CORS 허용 목록 = 같은 출처 + 루프백 개발 포트(3000·5173·8000·8765·8080) + `COUNCIL_ALLOWED_ORIGINS`. `*` 는 무시. Origin 불일치 403 |
| **R**epudiation | 누가 어떤 요청을 했는지 남지 않는다 | `_ReqLog` 미들웨어가 메서드·경로·상태·ms 를 `logger` 로 남기고, 원격 토큰은 로그에 남기지 않는다(`access_log=False`) |
| **I**nformation disclosure | LLM 오류 문장에 API 키가 섞여 화면·로그에 보인다 | `sec.redact()` 로 가림 |
| **D**oS | 업로드 크기 제한 없음(`await file.read()` 전체 메모리 적재) · LLM 호출 API 에 요청 속도 제한 없음 | **미해결 — 남은 위험.** 원격에 열면 토큰 보유자가 과금·자원을 소진시킬 수 있어 루프백 사용을 기본으로 둔다 |
| **E**levation of privilege | 교차 사이트 WebSocket 이 `/ws/debate` 에 붙는다 (CWE-346) | `ws_deny_reason()` 이 핸드셰이크에서 Origin 검사 · 원격은 토큰 필요 · 거절 시 close 1008. 토큰은 단일 공유 값이라 역할 구분은 없다 |
| **S**SRF | `/api/fetch-link` 로 클라우드 메타데이터(169.254.169.254 등)를 읽는다 | `check_fetch_url()` — 메타데이터 호스트 이름 4종·링크로컬 IP 차단. 사설 대역은 사내 위키 용도로 허용(설계상 선택, DNS 재바인딩은 막지 못함) |

남은 위험(알고 둔 것): 업로드 크기·확장자 제한 없음, LLM 호출 속도 제한 없음, `?token=` 이 브라우저 기록에 남을 수 있음(앱이 주소창에서 지우지만 중간 프록시는 볼 수 있음).

## 비밀 관리 (Secrets)

- 키는 `backend/.env` 에만 둔다(저장소에 없음). 템플릿은 `backend/.env.example` · `.env.template` 이며 값은 자리표시자다.
- `.gitignore` 가 `.env` · `*.env` · `private/` · `secrets/` · `*.pem` · `*.key` · `*.p12` · `*.pfx` 를 막는다.
- CI `secrets` job 이 `git ls-files` 전 파일에서 `sk-ant-…` · `sk-…` · `xai-…` · `AIza…` · `up-…` · `ghp_…` · 텔레그램 봇 토큰을 찾는다(1건이라도 있으면 실패). 더미 값은 줄 끝 `ci-secret-scan: allow-dummy` 표식으로만 허용하고, 건너뛴 줄을 전부 출력한다.
- 커밋 전 확인: `python3 -c` 스캔 대신 CI `secrets` job 과 `scripts/gate_selftest.py`(결함 주입 4케이스)를 통과시킨다.
- 원격 토큰은 `secrets.token_urlsafe(24)`(32자) 권장 — 16자 미만이면 기동 시 경고한다.

## 취약점 신고 (Reporting)

- 공개 저장소이므로 **GitHub 비공개 보안 이슈**(Security → Report a vulnerability)로 신고한다.
- 재현 절차·영향·영향받는 버전을 적어 주면 48시간 안에 접수 답을, 7일 안에 고침 또는 완화 계획을 답한다.
- 고친 내용은 `backend/tests/test_security.py` 에 회귀 시험을 한 건 이상 더하고 `scripts/gate_selftest.json` 에 결함 주입 케이스를 둔다.
