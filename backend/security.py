"""Council Hub — 접근 통제·출처 정책 (security.py)
=================================================

Council Hub 는 원래 **내 PC에서 혼자 쓰는 도구**로 만들어져 `0.0.0.0` 에 열리고,
`/api/*` 97개에 인증이 없고, CORS 가 `*` 였다. 그래서 서버를 띄운 PC 와 같은 네트워크에
있는 사람(포트가 그대로 열려 있으면 인터넷에서도)이 **주인의 Anthropic/OpenAI 키로 토론을
돌리고, 세션을 지우고, 페르소나를 바꾸고, 파일을 올릴 수 있었다**(CWE-306 · CWE-942).

이 모듈은 그 기본값을 뒤집는다. 정책은 네 가지다.

1. **바인딩** — 기본 `HOST=127.0.0.1`(이 PC 안에서만). 원격에 열려면 `HOST=0.0.0.0` 처럼
   명시하고 **`COUNCIL_API_TOKEN` 을 반드시 함께** 넣는다. 토큰 없이 원격 바인딩하면
   서버가 뜨지 않는다(fail-closed) — `startup_report()`
2. **인증** — 루프백(`127.0.0.1`·`::1`)이 아닌 클라이언트의 `/api/*` 요청은
   `X-API-Token: <토큰>`(또는 `Authorization: Bearer <토큰>`)이 있어야 통과한다.
   토큰 비교는 `hmac.compare_digest`(타이밍 안전).
3. **CORS** — 기본은 **같은 출처**(요청 `Host` 와 `Origin` 의 호스트·포트가 같음)와
   이 PC 의 개발 서버(루프백 `:3000`·`:5173` 등)뿐. 다른 출처는 `COUNCIL_ALLOWED_ORIGINS`
   에 쉼표로 적은 것만. `*` 는 **받지 않는다**.
4. **WebSocket** — `/ws/debate` 는 핸드셰이크에서 `Origin` 을 확인하고, 원격 클라이언트는
   토큰(`?token=` 또는 `X-API-Token`)을 요구한다.

환경변수
--------
| 이름 | 기본 | 뜻 |
|---|---|---|
| `HOST` (별칭 `COUNCIL_HOST`) | `127.0.0.1` | 바인딩 주소. `0.0.0.0` 이면 원격 허용(토큰 필수) |
| `PORT` | `8765` | 포트 |
| `COUNCIL_API_TOKEN` | (없음) | 원격 접근 토큰. 없으면 원격 `/api` 는 전부 401 |
| `COUNCIL_ALLOWED_ORIGINS` | (없음) | 추가 허용 출처(쉼표 구분). 예: `https://hub.example.com` |
| `COUNCIL_FETCH_ALLOW_METADATA` | `0` | `1` 이면 링크 가져오기(`/api/fetch-link`)가 메타데이터 주소도 허용 |

같은 PC에서 쓰는 지금의 흐름은 그대로다. `python main.py` → `http://localhost:8765`,
Vite 개발 서버(`:3000`)는 프록시가 붙여 주므로 두 경우 모두 토큰이 필요 없다.
"""
from __future__ import annotations

import hmac
import ipaddress
import os
import re
import secrets
from urllib.parse import urlsplit

# ── 기본값 ────────────────────────────────────────────────────────────────────
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
TOKEN_ENV = "COUNCIL_API_TOKEN"
ORIGINS_ENV = "COUNCIL_ALLOWED_ORIGINS"
HOST_ENV = "COUNCIL_HOST"
_METADATA_ENV = "COUNCIL_FETCH_ALLOW_METADATA"

_LOOPBACK_NAMES = {"localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback"}
# 이 PC 의 개발 서버 기본 포트 — Vite(3000, 5173)·uvicorn 예시(8000)·이 앱(8765)
_DEV_PORTS = (3000, 5173, 8000, 8765, 8080)


# ── 주소 판정 ─────────────────────────────────────────────────────────────────
def is_loopback(host: str | None) -> bool:
    """이 주소가 이 PC(루프백)인가. 모르는 값은 False(안전한 쪽)."""
    if not host:
        return False
    h = str(host).strip().strip("[]").lower()
    if not h:
        return False
    if h in _LOOPBACK_NAMES:
        return True
    try:
        ip = ipaddress.ip_address(h)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        return ip.ipv4_mapped.is_loopback
    return ip.is_loopback


def split_hostport(host_header: str | None) -> tuple[str, int | None]:
    """`Host` 헤더(`example.com:8765`, `[::1]:8765`) → (호스트, 포트|None)."""
    raw = (host_header or "").strip()
    if not raw:
        return "", None
    if raw.startswith("["):                      # [::1]:8765
        end = raw.find("]")
        if end == -1:
            return raw.strip("[]").lower(), None
        host = raw[1:end]
        rest = raw[end + 1:]
        port = rest[1:] if rest.startswith(":") else ""
        try:
            return host.lower(), int(port) if port else None
        except ValueError:
            return host.lower(), None
    if raw.count(":") == 1:
        host, _, port = raw.partition(":")
        try:
            return host.lower(), int(port) if port else None
        except ValueError:
            return raw.lower(), None
    return raw.lower(), None                    # 포트 없는 호스트 또는 맨 IPv6


def bind_host(default: str = DEFAULT_HOST) -> str:
    """바인딩 주소 — `COUNCIL_HOST` · `HOST` 순으로 읽고, 없으면 루프백."""
    for name in (HOST_ENV, "HOST"):
        v = (os.getenv(name) or "").strip()
        if v:
            return v
    return default


def bind_port(default: int = DEFAULT_PORT) -> int:
    raw = (os.getenv("PORT") or "").strip()
    try:
        port = int(raw)
    except (TypeError, ValueError):
        return default
    return port if 1 <= port <= 65535 else default


def is_remote_bind(host: str | None) -> bool:
    """원격(이 PC 밖)에 열리는 바인딩인가."""
    return not is_loopback(host)


# ── 토큰 ──────────────────────────────────────────────────────────────────────
def api_token() -> str:
    """`COUNCIL_API_TOKEN` 값(없으면 빈 문자열)."""
    return (os.getenv(TOKEN_ENV) or "").strip()


def token_ok(provided: str | None) -> bool:
    """제시된 토큰이 설정된 토큰과 같은가. 설정이 없으면 항상 False(fail-closed)."""
    expected = api_token()
    if not expected or not provided:
        return False
    return hmac.compare_digest(str(provided), expected)


def _header(headers, name: str) -> str:
    if headers is None:
        return ""
    try:
        v = headers.get(name)                   # starlette Headers — 대소문자 무시
        if v:
            return str(v).strip()
    except Exception:                           # 일반 dict 등
        pass
    try:
        for k, v in dict(headers).items():
            if str(k).lower() == name.lower() and v:
                return str(v).strip()
    except Exception:
        pass
    return ""


def extract_token(headers, query_params=None) -> str:
    """요청에서 토큰을 꺼낸다 — `X-API-Token` · `Authorization: Bearer` · `?token=`."""
    for name in ("x-api-token", "x-auth-token"):
        v = _header(headers, name)
        if v:
            return v
    auth = _header(headers, "authorization")
    if auth and auth.lower().startswith("bearer "):
        return auth[7:].strip()
    if query_params is not None:
        try:
            v = query_params.get("token")       # QueryParams.get
        except Exception:
            v = None
        if v:
            return str(v).strip()
    return ""


def new_token() -> str:
    """안내용 토큰 예시(32자 난수)."""
    return secrets.token_urlsafe(24)


# ── 출처(CORS) ────────────────────────────────────────────────────────────────
def _norm_origin(origin: str) -> str:
    return (origin or "").strip().rstrip("/").lower()


def allowed_origins(port: int | None = None) -> list[str]:
    """브라우저에 허용할 출처 목록.

    기본값은 **이 PC 의 개발 서버뿐**이다(루프백). 같은 출처는 목록에 없어도
    `origin_allowed()` 가 `Host` 와 비교해 통과시킨다. 외부 출처는 환경변수로만 추가한다.
    """
    ports = set(_DEV_PORTS)
    if port:
        ports.add(int(port))
    out: set[str] = set()
    for p in sorted(ports):
        for h in ("localhost", "127.0.0.1", "[::1]"):
            out.add(f"http://{h}:{p}")
    for item in (os.getenv(ORIGINS_ENV) or "").split(","):
        item = item.strip().rstrip("/")
        if not item or item == "*":            # 와일드카드는 받지 않는다
            continue
        if "://" not in item:
            continue
        out.add(item.lower())
    return sorted(out)


def origin_allowed(origin: str | None, host_header: str | None, port: int | None = None) -> bool:
    """이 `Origin` 이 허용되는가.

    · `Origin` 이 없으면(브라우저 밖 도구·서버 간 호출) 출처 검사 대상이 아니다 → True.
      (그 경우는 토큰 게이트가 맡는다.)
    · 같은 출처: `Origin` 의 호스트·포트가 요청 `Host` 와 같으면 통과.
    · 그 밖: `allowed_origins()` 목록에 있으면 통과.
    """
    if not origin:
        return True
    try:
        parsed = urlsplit(origin)
    except ValueError:
        return False
    if parsed.scheme not in ("http", "https", "ws", "wss"):
        return False                                   # `null`·`file://` 등
    o_host = (parsed.hostname or "").lower()
    if not o_host:
        return False
    default_port = 443 if parsed.scheme in ("https", "wss") else 80
    o_port = parsed.port or default_port

    h_host, h_port = split_hostport(host_header)
    if h_host and o_host == h_host:
        if h_port is None or h_port == o_port:
            return True                                # 같은 출처
    return _norm_origin(origin) in set(allowed_origins(port))


# ── 링크 가져오기(SSRF) ───────────────────────────────────────
# 클라우드 메타데이터로 가는 길은 두 가지다 — 링크로컬 주소(169.254.169.254 등)와
# 메타데이터 호스트 이름. 둘 다 막는다. 사설 대역은 사내 위키처럼 정상 용도가 있어 막지 않는다.
_METADATA_NAMES = {
    "metadata", "metadata.google.internal", "instance-data", "metadata.azure.internal",  # nextsast:ignore ULTRA-SSRF-002 — 접근이 아니라 차단 목록
}


def check_fetch_url(url: str) -> str:
    """`/api/fetch-link` 로 가져올 주소를 검사한다. 문제가 있으면 `ValueError`.

    http(s) 만 허용하고, 클라우드 메타데이터·링크로컬 주소는 막는다(SSRF).
    사내 위키처럼 사설 대역을 꼭 가져와야 하면 그대로 두고, 메타데이터·링크로컬만 막는다.
    """
    raw = (url or "").strip()
    if not raw:
        raise ValueError("주소가 비어 있습니다")
    try:
        parsed = urlsplit(raw)
    except ValueError:
        raise ValueError("주소 형식이 올바르지 않습니다")
    if parsed.scheme not in ("http", "https"):
        raise ValueError("http·https 주소만 가져올 수 있습니다")
    if not parsed.hostname:
        raise ValueError("호스트가 없는 주소입니다")
    if (os.getenv(_METADATA_ENV) or "").strip() in ("1", "true", "yes"):
        return raw
    host = parsed.hostname.strip("[]").lower()
    if host in _METADATA_NAMES:
        raise ValueError("클라우드 메타데이터 주소는 가져올 수 없습니다")
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return raw                                 # 도메인 — DNS 해석은 httpx 가 한다
    if ip.version == 6 and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    if ip.is_link_local:                           # 169.254.0.0/16 · fe80::/10
        raise ValueError("링크로컬·메타데이터 주소는 가져올 수 없습니다")
    return raw


# ── WebSocket 핸드셰이크 ──────────────────────────────────────────────────────
def _client_host(client) -> str:
    """`request.client`(Client) · `(host, port)` 튜플 · 문자열 어느 쪽이든 호스트만 꺼낸다."""
    if client is None:
        return ""
    if isinstance(client, str):
        return client
    host = getattr(client, "host", None)
    if host:
        return str(host)
    try:
        return str(client[0])
    except (TypeError, IndexError, KeyError):
        return ""


def ws_deny_reason(origin: str | None, headers, client=None, query_params=None,
                   port: int | None = None) -> str:
    """WebSocket 핸드셰이크를 거부해야 하면 그 이유를, 받아도 되면 빈 문자열을 돌려준다.

    · `Origin` 이 있는데 같은 출처도 허용 목록도 아니면 거부(CWE-346 교차 사이트 WebSocket)
    · 이 PC 밖에서 오는 연결은 토큰(`?token=` 또는 `X-API-Token`)이 맞아야 통과
    """
    if origin and not origin_allowed(origin, _header(headers, "host"), port):
        return "허용되지 않은 출처"
    if not is_loopback(_client_host(client)) and not token_ok(extract_token(headers, query_params)):
        return "원격 연결에 유효한 토큰 없음"
    return ""


# ── 비밀값 가리기 ─────────────────────────────────────────────────────────────
_SECRET_PATTERNS = (
    re.compile(r"sk-ant-[A-Za-z0-9_\-]{6,}"),
    re.compile(r"\bsk-[A-Za-z0-9_\-]{16,}"),
    re.compile(r"\bxai-[A-Za-z0-9_\-]{6,}"),
    re.compile(r"\bAIza[A-Za-z0-9_\-]{10,}"),
    re.compile(r"\bup-[A-Za-z0-9_\-]{6,}"),
    re.compile(r"(?i)(api[_-]?key|secret|password|token|authorization|bearer)\s*[:=]\s*[^\s,;'\"]{6,}"),
)


def redact(text, limit: int = 300) -> str:
    """바깥(LLM 제공자)이 돌려준 오류 문장에서 키로 보이는 값을 지우고 길이를 자른다."""
    s = str(text or "")
    for pat in _SECRET_PATTERNS:
        s = pat.sub("***", s)
    s = " ".join(s.split())
    return s[:limit]


# ── 시작 시 안내·차단 ─────────────────────────────────────────────────────────
def mode_line(host: str, port: int) -> str:
    """로그에 남길 한 줄 — 지금 어떤 모드로 떠 있는가."""
    if not is_remote_bind(host):
        return f"접근 정책: 이 PC 전용 ({host}:{port}) — 토큰 없이 사용"
    if api_token():
        return (f"접근 정책: 원격 허용 ({host}:{port}) — /api 는 X-API-Token 필요, "
                f"허용 출처 {len(allowed_origins(port))}곳")
    return f"접근 정책: 원격 바인딩인데 토큰 없음 ({host}:{port}) — 기동 중단"


def startup_report(host: str, port: int, out=print) -> None:
    """서버를 띄우기 전에 정책을 알리고, 위험한 조합이면 기동을 멈춘다.

    원격 바인딩(`0.0.0.0` 등) + 토큰 없음 → `SystemExit`. 토큰이 너무 짧으면 경고만.
    """
    if not is_remote_bind(host):
        out("  이 PC의 브라우저에서만 접근할 수 있습니다. (원격 공유는 HOST=0.0.0.0 + COUNCIL_API_TOKEN)")
        return
    token = api_token()
    if not token:
        out("")
        out("  ⚠ 원격 바인딩에는 인증 토큰이 필요합니다 — 서버를 시작하지 않습니다.")
        out(f"    {HOST_ENV}={host} 는 이 PC 밖에서도 접속되는 주소입니다.")
        out("    원격에서 토론을 돌리면 이 PC의 API 키로 과금되고, 세션·설정을 바꿀 수 있습니다.")
        out("")
        out("    backend/.env 에 아래 줄을 넣고 다시 실행하세요:")
        out(f"      {TOKEN_ENV}={new_token()}")
        out("    (이 PC에서만 쓸 거라면 HOST 를 지우거나 HOST=127.0.0.1 로 두세요)")
        raise SystemExit(2)
    if len(token) < 16:
        out(f"  ⚠ {TOKEN_ENV} 가 짧습니다({len(token)}자) — 16자 이상 난수를 권장합니다")
    out(f"  원격 접근: X-API-Token(또는 Authorization: Bearer) 필요")
    # 아래는 **안내 문구**다(전송 코드 아님) — 내부망 주소에는 인증서가 없어 http 로 안내한다
    out(f"  브라우저: http://<이 PC 주소>:{port}/?token=<토큰> 으로 한 번 열면 기억합니다")  # nextsast:ignore ULTRA-TLS-002 — 안내 문구
    extra = [o for o in allowed_origins(port) if "localhost" not in o and "127.0.0.1" not in o]
    if not extra:
        out(f"  CORS: 같은 출처 + 이 PC 개발 서버만 (다른 사이트에서 열려면 {ORIGINS_ENV} 설정)")
