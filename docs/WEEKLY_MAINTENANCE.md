# 주간 유지보수 (WEEKLY_MAINTENANCE.md)

> 매주 한 번, 사람이 아니라 **에이전트가 돌려도 되는** 점검 목록. 결과는 숫자로 적는다(예: "95 → 88 KB").
> 규칙: 읽고 재는 것만 자동으로 한다. **커밋 · 푸시 · 배포 · 삭제는 사람의 승인 뒤에** 한다.
> 최종 갱신: 2026-12-25

## 체크리스트

- [ ] **죽은 코드(dead code)** — 부르는 곳이 없는 백엔드 함수·모듈, `frontend/src/App.tsx` 의 안 쓰는 컴포넌트·상수를 센다 (`grep -c "def " backend/*.py`, 사용처 grep 0건 목록).
- [ ] **안 쓰는 의존성** — `backend/requirements.txt`(anthropic·openai·google-generativeai·aiofiles·fastapi·uvicorn…)와 `frontend/package.json` 에서 import 0회인 패키지를 찾는다.
- [ ] **불안정 테스트(flaky)** — `python3 -m pytest backend/tests -q` 를 3번 돌려 결과가 바뀌는 시험이 있나(기준 56 passed).
- [ ] **CI 시간** — GitHub Actions `ci` 의 최근 실행 3개 길이(문서 30~40초)와 지난주 대비 증감, `secrets` · `backend` · `frontend` job 별 시간.
- [ ] **번들 · 저장소 용량** — `frontend/dist` 합계(`dist/assets/index-*.js` gzip 수치)와 큰 파일 TOP 5(`git ls-files | xargs du -h | sort -h | tail -5`).
- [ ] **문서 최신화** — `python3 scripts/verify_doc_sync.py --gate` 로 README 수치(에이전트 41 · API 97 · 회귀 56)를 코드와 대조하고, `README.md`·`docs/PRODUCT.md`·`DESIGN.md`·`docs/SECURITY.md` 의 명령이 실제와 맞나.
- [ ] **의존성 · 보안** — `npm audit --audit-level=high`(frontend), `pip list --outdated` 로 메이저 1개 이상 뒤진 패키지, CI `secrets` job 결과(평문 키 0건), `.env` 가 커밋에 섞이지 않았나.
- [ ] **남겨 둔 표시** — 코드의 `TODO` · `FIXME` · `nextsast:ignore` 주석 개수와 지난주 대비 증감(`grep -rn "TODO\|FIXME\|nextsast:ignore" backend frontend/src scripts | wc -l`).
- [ ] **크래시 · 오류 로그** — `backend/logs/`(또는 `logger.py` 출력) 에서 지난주 반복된 오류 상위 3개와 요청 4xx·5xx 수.
- [ ] **게이트 자기시험** — `python3 scripts/gate_selftest.py` 가 4/4 통과하고 `python3 -m pytest backend/tests --collect-only -q` 가 56을 보고하나.

## 보고 형식

| 항목 | 지난주 | 이번 주 | 조치(했나 / 사람이 정할 것) |
|---|---|---|---|
| pytest 통과 수 | 56 | 56 | — |
| CI 길이(초) | 40 | 39 | — |
| 프론트 번들 gzip KB | 118 | 118 | — |
