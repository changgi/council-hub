"""접근 통제·출처 정책 회귀 시험 (security.py + main.py 미들웨어)

고친 결함이 다시 열리지 않게 다섯 가지만 잠근다.

  1. 주소 판정 — 루프백만 로컬로 본다(모르는 값·사설 IP·도메인은 원격).
  2. 기본 바인딩 — HOST 를 주지 않으면 127.0.0.1, 원격 바인딩 + 토큰 없음은 기동 중단.
  3. CORS — 같은 출처·이 PC 개발 서버만, 외부 출처는 환경변수 목록만, `*` 는 무시.
  4. 원격 /api — 토큰 없으면 401, 틀리면 401, 맞으면 200. 이 PC 요청은 그대로.
  5. WebSocket — 허용되지 않은 Origin·토큰 없는 원격 연결은 accept 전에 끊는다.

시험은 `TestClient(app, client=(호스트, 포트))` 로 "어디서 온 요청인가"를 바꿔 가며 본다.
"""
import os
import sys
import pathlib

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import security as sec            # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

REMOTE = ("203.0.113.9", 51234)   # 예시 대역(TEST-NET-3) — 이 PC 밖
LOCAL = ("127.0.0.1", 51234)
TOKEN = "test-token-0123456789abcdef"


@pytest.fixture(scope="module")
def app():
    import main
    return main.app


@pytest.fixture()
def client_factory(app):
    def make(client_addr):
        return TestClient(app, client=client_addr, raise_server_exceptions=False)
    return make


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    """환경변수는 시험마다 초기화 — 실행 환경의 .env 가 결과를 흔들지 않게."""
    for name in (sec.TOKEN_ENV, sec.ORIGINS_ENV, sec.HOST_ENV, "HOST", "PORT"):
        monkeypatch.delenv(name, raising=False)
    yield


# ── 1. 주소 판정 ───────────────────────────────────────────────────────────────
@pytest.mark.parametrize("host", ["127.0.0.1", "127.0.1.2", "::1", "[::1]", "localhost",
                                  "LOCALHOST", "::ffff:127.0.0.1"])
def test_loopback_addresses(host):
    assert sec.is_loopback(host) is True


@pytest.mark.parametrize("host", ["10.0.0.5", "192.168.0.10", "203.0.113.9", "::ffff:10.0.0.5",
                                  "example.com", "", None, "0.0.0.0", "::"])
def test_non_loopback_addresses(host):
    assert sec.is_loopback(host) is False


def test_split_hostport():
    assert sec.split_hostport("localhost:8765") == ("localhost", 8765)
    assert sec.split_hostport("hub.example.com") == ("hub.example.com", None)
    assert sec.split_hostport("[::1]:8765") == ("::1", 8765)
    assert sec.split_hostport("") == ("", None)


# ── 2. 기본 바인딩과 기동 게이트 ───────────────────────────────────────────────
def test_bind_defaults_to_loopback():
    assert sec.bind_host() == "127.0.0.1"
    assert sec.bind_port() == 8765


def test_bind_reads_env(monkeypatch):
    monkeypatch.setenv("HOST", "0.0.0.0")
    monkeypatch.setenv("PORT", "9000")
    assert sec.bind_host() == "0.0.0.0"
    assert sec.bind_port() == 9000
    monkeypatch.setenv(sec.HOST_ENV, "127.0.0.1")     # COUNCIL_HOST 가 HOST 보다 우선
    assert sec.bind_host() == "127.0.0.1"


def test_bad_port_falls_back():
    os.environ["PORT"] = "not-a-port"
    try:
        assert sec.bind_port() == 8765
    finally:
        os.environ.pop("PORT", None)


def test_startup_blocks_remote_without_token():
    with pytest.raises(SystemExit):
        sec.startup_report("0.0.0.0", 8765, out=lambda *_: None)


def test_startup_blocks_public_ip_without_token():
    with pytest.raises(SystemExit):
        sec.startup_report("192.168.0.10", 8765, out=lambda *_: None)


def test_startup_allows_local_without_token():
    sec.startup_report("127.0.0.1", 8765, out=lambda *_: None)


def test_startup_allows_remote_with_token(monkeypatch):
    monkeypatch.setenv(sec.TOKEN_ENV, TOKEN)
    sec.startup_report("0.0.0.0", 8765, out=lambda *_: None)


# ── 3. 토큰 ────────────────────────────────────────────────────────────────────
def test_token_unset_never_matches():
    assert sec.api_token() == ""
    assert sec.token_ok("anything") is False
    assert sec.token_ok("") is False


def test_token_roundtrip(monkeypatch):
    monkeypatch.setenv(sec.TOKEN_ENV, TOKEN)
    assert sec.token_ok(TOKEN) is True
    assert sec.token_ok(TOKEN + "x") is False
    assert sec.token_ok("") is False
    assert sec.token_ok(None) is False


def test_ws_deny_reason_matrix(monkeypatch):
    """핸드셰이크 판정 — 로컬/원격 × 출처 × 토큰."""
    monkeypatch.setenv(sec.TOKEN_ENV, TOKEN)
    host = {"host": "localhost:8765"}
    tok = {"host": "localhost:8765", "X-API-Token": TOKEN}
    assert sec.ws_deny_reason(None, host, "127.0.0.1") == ""
    assert sec.ws_deny_reason(None, host, ("203.0.113.9", 5000)) == "원격 연결에 유효한 토큰 없음"
    assert sec.ws_deny_reason(None, tok, "203.0.113.9") == ""
    assert "출처" in sec.ws_deny_reason("https://evil.example", host, "127.0.0.1")
    assert sec.ws_deny_reason("http://localhost:8765", host, "127.0.0.1") == ""
    assert sec.ws_deny_reason(None, host, None) == "원격 연결에 유효한 토큰 없음"


def test_extract_token_sources(monkeypatch):
    monkeypatch.setenv(sec.TOKEN_ENV, TOKEN)
    assert sec.extract_token({"X-API-Token": TOKEN}) == TOKEN
    assert sec.extract_token({"authorization": f"Bearer {TOKEN}"}) == TOKEN
    assert sec.extract_token({}, {"token": TOKEN}) == TOKEN
    assert sec.extract_token({"origin": "http://x"}) == ""


# ── 4. CORS 출처 ───────────────────────────────────────────────────────────────
def test_same_origin_allowed_without_list():
    assert sec.origin_allowed("http://localhost:8765", "localhost:8765") is True
    assert sec.origin_allowed("https://hub.example.com", "hub.example.com") is True


def test_local_dev_servers_allowed():
    assert sec.origin_allowed("http://localhost:3000", "localhost:8765") is True
    assert sec.origin_allowed("http://127.0.0.1:5173", "127.0.0.1:8765") is True


def test_foreign_origin_blocked():
    assert sec.origin_allowed("https://evil.example", "localhost:8765") is False
    assert sec.origin_allowed("null", "localhost:8765") is False
    assert sec.origin_allowed("file://etc/passwd", "localhost:8765") is False


def test_origin_env_allowlist(monkeypatch):
    monkeypatch.setenv(sec.ORIGINS_ENV, "https://hub.example.com, https://team.example")
    assert sec.origin_allowed("https://hub.example.com", "localhost:8765") is True
    assert sec.origin_allowed("https://other.example", "localhost:8765") is False


def test_star_is_ignored(monkeypatch):
    monkeypatch.setenv(sec.ORIGINS_ENV, "*")
    assert "*" not in sec.allowed_origins()
    assert sec.origin_allowed("https://evil.example", "localhost:8765") is False


def test_no_origin_passes_origin_check():
    assert sec.origin_allowed(None, "localhost:8765") is True


# ── 5. HTTP 게이트 ─────────────────────────────────────────────────────────────
def test_local_api_needs_no_token(client_factory):
    r = client_factory(LOCAL).get("/api/agents")
    assert r.status_code == 200


def test_remote_api_without_token_is_401(client_factory):
    r = client_factory(REMOTE).get("/api/agents")
    assert r.status_code == 401
    assert "X-API-Token" in r.json()["detail"]


def test_remote_api_wrong_token_is_401(client_factory, monkeypatch):
    monkeypatch.setenv(sec.TOKEN_ENV, TOKEN)
    c = client_factory(REMOTE)
    assert c.get("/api/agents", headers={"X-API-Token": "nope"}).status_code == 401
    assert c.get("/api/agents", headers={"Authorization": "Bearer nope"}).status_code == 401


def test_remote_api_with_token_is_200(client_factory, monkeypatch):
    monkeypatch.setenv(sec.TOKEN_ENV, TOKEN)
    c = client_factory(REMOTE)
    assert c.get("/api/agents", headers={"X-API-Token": TOKEN}).status_code == 200
    assert c.get("/api/agents", headers={"Authorization": f"Bearer {TOKEN}"}).status_code == 200
    assert c.get(f"/api/agents?token={TOKEN}").status_code == 200


def test_remote_delete_session_needs_token(client_factory, monkeypatch):
    """세션 삭제 같은 관리 호출도 같은 게이트를 지난다(열린 관리 API 차단)."""
    monkeypatch.setenv(sec.TOKEN_ENV, TOKEN)
    c = client_factory(REMOTE)
    assert c.delete("/api/sessions/does-not-exist").status_code == 401
    assert c.delete("/api/sessions/does-not-exist",
                    headers={"X-API-Token": TOKEN}).status_code in (200, 404)


def test_non_api_path_is_not_token_gated(client_factory):
    """정적 화면(frontend/dist)은 원격에서도 열린다 — 토큰은 API 에만 걸린다."""
    r = client_factory(REMOTE).get("/no-such-page")
    assert r.status_code != 401


def test_foreign_origin_blocked_on_http(client_factory):
    r = client_factory(LOCAL).get("/api/agents", headers={"Origin": "https://evil.example"})
    assert r.status_code == 403


def test_same_origin_header_passes(client_factory):
    r = client_factory(LOCAL).get("/api/agents", headers={"Origin": "http://localhost:8765"})
    assert r.status_code == 200


def test_cors_preflight_allows_dev_server(client_factory):
    r = client_factory(LOCAL).options(
        "/api/agents",
        headers={"Origin": "http://localhost:3000",
                 "Access-Control-Request-Method": "GET"},
    )
    assert r.status_code == 200
    assert r.headers.get("access-control-allow-origin") == "http://localhost:3000"


def test_cors_preflight_rejects_lookalike(client_factory):
    r = client_factory(LOCAL).options(
        "/api/agents",
        headers={"Origin": "http://localhost.evil.example",
                 "Access-Control-Request-Method": "GET"},
    )
    assert r.headers.get("access-control-allow-origin") is None


# ── 6. WebSocket ───────────────────────────────────────────────────────────────
def _ws_should_close(client, url, headers=None):
    from starlette.websockets import WebSocketDisconnect
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(url, headers=headers or {}) as ws:
            ws.receive_text()


def test_ws_local_without_token_reaches_handler(client_factory):
    """이 PC에서 연 연결은 검문을 통과한다 — 키가 없어서 핸들러가 오류를 보낸다."""
    c = client_factory(LOCAL)
    with c.websocket_connect("/ws/debate") as ws:
        msg = ws.receive_json()
        assert msg["type"] == "error"          # ANTHROPIC_API_KEY 미설정 안내 = 핸들러까지 감


def test_ws_remote_without_token_closed(client_factory):
    _ws_should_close(client_factory(REMOTE), "/ws/debate")


def test_ws_remote_with_token_accepted(client_factory, monkeypatch):
    monkeypatch.setenv(sec.TOKEN_ENV, TOKEN)
    c = client_factory(REMOTE)
    with c.websocket_connect(f"/ws/debate?token={TOKEN}") as ws:
        assert ws.receive_json()["type"] == "error"


def test_ws_foreign_origin_closed(client_factory):
    _ws_should_close(client_factory(LOCAL), "/ws/debate",
                     headers={"Origin": "https://evil.example"})


# ── 7. 비밀값 가리기 · SSRF ────────────────────────────────────────────────────
def test_redact_hides_keys():
    text = "Error: invalid api_key=sk-ant-api03-ABCDEFGH12345678 for request"  # ci-secret-scan: allow-dummy
    out = sec.redact(text)
    assert "sk-ant" not in out
    assert "***" in out


def test_redact_truncates():
    assert len(sec.redact("x" * 500)) <= 300


def test_fetch_url_allows_public_http():
    assert sec.check_fetch_url("https://example.com/a") == "https://example.com/a"


@pytest.mark.parametrize("url", ["file:///etc/passwd", "ftp://example.com/x", "javascript:alert(1)",
                                 "http://169.254.169.254/latest/meta-data/", ""])
def test_fetch_url_blocks_unsafe(url):
    with pytest.raises(ValueError):
        sec.check_fetch_url(url)
