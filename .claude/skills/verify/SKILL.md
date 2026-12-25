---
name: verify
description: "council-hub 변경이 실제로 동작하는지 E2E로 확인한다. 백엔드 의존성 설치 → 프론트 빌드 → FastAPI 실행 → 실제 HTTP 요청(에이전트 41·CORS 403) → 회귀 56·게이트 4·문서 동기화 → 수치 목표 비교. 테스트·타입 검사만으로 통과라고 말하지 않는다."
---

# verify — 실제로 돌려서 확인한다

변경을 끝냈다고 말하기 전에 이 스킬을 쓴다. 절차와 수치는 같은 폴더의 `verify.recipe.json` 에 있다.

## 규칙

1. 레시피의 `build` → `launch` → `checks` 순서대로 **실제로 실행**한다. 단위 테스트 · 타입 검사만으로 대신하지 않는다.
2. 한 번에 돌리려면 (저장소 루트에서, Node 가 PATH 에 있는 셸로):

   ```bash
   python3 <툴킷>/skills/agentic-repo-standard/scripts/repo_standard.py run --project .
   ```

3. **건너뜀(skip)은 통과가 아니다.** 서버가 안 떴거나 확인을 못 했으면 FAIL 로 보고한다.
4. `budgets` 의 숫자 목표(`ready_ms` 10000ms · `ci_p90_minutes` 10분)를 넘으면 FAIL 이다. 못 잰 목표는 «못 쟀다» 고 적는다.
5. 실패하면 고치고 `checks` 를 다시 돌린다. 결과는 `verify-report.json` 에 남는다.

## 이 저장소에서 확인하는 것 (checks 8)

| 이름 | 명령 | 기대 |
|---|---|---|
| `api-agents-200` | `curl …/api/agents` 상태 코드 | `200` — 서버가 실제로 응답한다 |
| `api-agents-41` | `python3 -c` 로 `/api/agents` JSON 길이 | `agents 41` — 에이전트 41명 (doc sync 값과 같음) |
| `frontend-root-200` | `curl …/` 상태 코드 | `200` — `frontend/dist` 가 서빙된다 |
| `frontend-title` | `curl …/` 본문 | `Council Hub` — 빌드된 화면이 맞다 |
| `cors-foreign-403` | `Origin: https://evil.example` 로 `/api/agents` | `403` — 남의 출처 차단 |
| `security-pytest` | `python3 -m pytest backend/tests -q` | `56 passed` |
| `gate-selftest` | `python3 scripts/gate_selftest.py` | `통과 4 · 실패 0` |
| `doc-code-sync` | `python3 scripts/verify_doc_sync.py --gate` | `판정: 통과` |

## 수치 목표

`budgets` 는 레시피를 고칠 때만 바꾼다. 바꾸면 이유를 한 줄 적는다.
- `ready_ms` 10000 — 로컬 uvicorn 기동(무거운 import + DB 초기화) → `/api/agents` 200 까지. 실측 3회 5.5~7.7초(부하 변동), 여유 2배로 잡았다. 실측값은 `verify-report.md` 에 남는다.
- `ci_p90_minutes` 10 — GitHub Actions `ci` 실행 길이(관문 밖 관측, 표본이 적어 p90 은 내지 않고 못 잰 목표로 둔다).
