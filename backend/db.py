"""
SQLite persistence layer.
Sessions and exchanges survive server restarts.
"""
import json
import sqlite3
import time as _time
from contextlib import contextmanager
from pathlib import Path
from logger import get_logger

log = get_logger("db")
DB_PATH = Path("council_hub.db")


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


@contextmanager
def db():
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with db() as conn:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS sessions (
            id          TEXT PRIMARY KEY,
            topic       TEXT NOT NULL,
            created_at  TEXT NOT NULL,
            phase       TEXT NOT NULL DEFAULT 'done',
            config_json TEXT,
            UNIQUE(id)
        );

        CREATE TABLE IF NOT EXISTS rounds (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id  TEXT NOT NULL REFERENCES sessions(id),
            num         INTEGER NOT NULL,
            label       TEXT NOT NULL,
            UNIQUE(session_id, num)
        );

        CREATE TABLE IF NOT EXISTS exchanges (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id  TEXT NOT NULL REFERENCES sessions(id),
            round_num   INTEGER NOT NULL,
            agent_id    INTEGER NOT NULL,
            text        TEXT NOT NULL,
            created_at  TEXT DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS secretary_responses (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id  TEXT NOT NULL REFERENCES sessions(id),
            agent_id    INTEGER NOT NULL,
            text        TEXT NOT NULL,
            created_at  TEXT DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS attachments (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id  TEXT NOT NULL REFERENCES sessions(id),
            type        TEXT NOT NULL,
            filename    TEXT,
            path        TEXT,
            url         TEXT,
            title       TEXT,
            size        INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_exchanges_session ON exchanges(session_id);
        CREATE INDEX IF NOT EXISTS idx_sec_session ON secretary_responses(session_id);
        CREATE TABLE IF NOT EXISTS custom_agents (
            id          INTEGER PRIMARY KEY,
            name        TEXT NOT NULL,
            handle      TEXT,
            color       TEXT DEFAULT '#7d8590',
            emoji       TEXT DEFAULT '🤖',
            role        TEXT,
            group_name  TEXT DEFAULT 'council',
            persona     TEXT,
            sort_order  INTEGER DEFAULT 100,
            created_at  TEXT DEFAULT (datetime('now','localtime'))
        );
        CREATE TABLE IF NOT EXISTS custom_groups (
            key         TEXT PRIMARY KEY,
            label       TEXT NOT NULL,
            emoji       TEXT DEFAULT '⬡',
            color       TEXT DEFAULT '#7d8590',
            description TEXT DEFAULT '',
            sort_order  INTEGER DEFAULT 100,
            created_at  TEXT DEFAULT (datetime('now','localtime'))
        );
        CREATE TABLE IF NOT EXISTS agent_chat_sessions (
            id          TEXT PRIMARY KEY,
            agent_id    INTEGER NOT NULL,
            agent_name  TEXT NOT NULL,
            created_at  TEXT DEFAULT (datetime('now','localtime')),
            updated_at  TEXT DEFAULT (datetime('now','localtime')),
            summary     TEXT DEFAULT '',
            message_count INTEGER DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS agent_chat_messages (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id  TEXT NOT NULL,
            role        TEXT NOT NULL,
            content     TEXT NOT NULL,
            tokens      INTEGER DEFAULT 0,
            created_at  TEXT DEFAULT (datetime('now','localtime')),
            FOREIGN KEY(session_id) REFERENCES agent_chat_sessions(id)
        );
        CREATE INDEX IF NOT EXISTS idx_chat_msg_session ON agent_chat_messages(session_id);

        CREATE TABLE IF NOT EXISTS token_usage (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id    TEXT NOT NULL,
            agent_id      INTEGER NOT NULL,
            round_num     INTEGER NOT NULL,
            input_tokens  INTEGER DEFAULT 0,
            output_tokens INTEGER DEFAULT 0,
            created_at    TEXT DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS session_notes (
            session_id  TEXT PRIMARY KEY,
            note        TEXT NOT NULL DEFAULT '',
            updated_at  TEXT DEFAULT (datetime('now','localtime'))
        );

        CREATE INDEX IF NOT EXISTS idx_token_session ON token_usage(session_id);
        -- ─── Argument Scoring ───────────────────────────────────────────────
        CREATE TABLE IF NOT EXISTS argument_scores (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id   TEXT NOT NULL,
            agent_id     INTEGER NOT NULL,
            agent_name   TEXT NOT NULL,
            round_num    INTEGER NOT NULL,
            logic        INTEGER NOT NULL DEFAULT 5,
            evidence     INTEGER NOT NULL DEFAULT 5,
            persuasion   INTEGER NOT NULL DEFAULT 5,
            total        REAL NOT NULL DEFAULT 5.0,
            logic_reason TEXT DEFAULT '',
            evidence_reason TEXT DEFAULT '',
            persuasion_reason TEXT DEFAULT '',
            created_at   TEXT DEFAULT (datetime('now','localtime'))
        );
        CREATE INDEX IF NOT EXISTS idx_scores_session ON argument_scores(session_id);

        -- ─── Stance Tracking ─────────────────────────────────────────────────
        CREATE TABLE IF NOT EXISTS stance_records (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id   TEXT NOT NULL,
            agent_id     INTEGER NOT NULL,
            agent_name   TEXT NOT NULL,
            round_num    INTEGER NOT NULL,
            score        REAL NOT NULL DEFAULT 0,
            label        TEXT NOT NULL DEFAULT '중립',
            key_claim    TEXT DEFAULT '',
            shifted      INTEGER NOT NULL DEFAULT 0,
            shift_reason TEXT DEFAULT '',
            created_at   TEXT DEFAULT (datetime('now','localtime'))
        );
        CREATE INDEX IF NOT EXISTS idx_stance_session ON stance_records(session_id);

        -- ─── Debate Summary ───────────────────────────────────────────────────
        CREATE TABLE IF NOT EXISTS debate_summaries (
            session_id           TEXT PRIMARY KEY,
            one_liner            TEXT NOT NULL DEFAULT '',
            consensus_json       TEXT NOT NULL DEFAULT '[]',
            open_issues_json     TEXT NOT NULL DEFAULT '[]',
            best_arguments_json  TEXT NOT NULL DEFAULT '[]',
            suggested_next_json  TEXT NOT NULL DEFAULT '[]',
            overall_verdict      TEXT NOT NULL DEFAULT '',
            created_at           TEXT DEFAULT (datetime('now','localtime'))
        );

        -- ─── Batch Queue ─────────────────────────────────────────────────────
        CREATE TABLE IF NOT EXISTS debate_queue (
            id           TEXT PRIMARY KEY,
            label        TEXT NOT NULL DEFAULT '',
            config_json  TEXT NOT NULL DEFAULT '{}',
            status       TEXT NOT NULL DEFAULT 'pending',
            priority     INTEGER NOT NULL DEFAULT 0,
            session_id   TEXT DEFAULT '',
            error_msg    TEXT DEFAULT '',
            post_tasks   TEXT DEFAULT '',
            elapsed_sec  INTEGER DEFAULT 0,
            created_at   TEXT DEFAULT (datetime('now','localtime')),
            started_at   TEXT DEFAULT '',
            finished_at  TEXT DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS idx_queue_status ON debate_queue(status, priority DESC);
        -- ─── RAG Pipeline ──────────────────────────────────────────────────
        CREATE TABLE IF NOT EXISTS documents (
            id            TEXT PRIMARY KEY,
            filename      TEXT NOT NULL,
            source_type   TEXT NOT NULL DEFAULT 'text',
            total_chunks  INTEGER NOT NULL DEFAULT 0,
            ingested_at   TEXT NOT NULL,
            metadata_json TEXT DEFAULT '{}'
        );

        -- FTS5 virtual table for BM25 keyword search
        CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
            text,
            content='chunks',
            content_rowid='id',
            tokenize='unicode61 remove_diacritics 1'
        );

        CREATE TABLE IF NOT EXISTS chunks (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            doc_id      TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            chunk_idx   INTEGER NOT NULL,
            text        TEXT NOT NULL,
            chunk_type  TEXT NOT NULL DEFAULT 'text',
            char_start  INTEGER DEFAULT 0,
            char_end    INTEGER DEFAULT 0
        );

        CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc_id);

        -- Pipeline run log
        CREATE TABLE IF NOT EXISTS pipeline_runs (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            filename    TEXT NOT NULL,
            source_type TEXT NOT NULL,
            chunk_count INTEGER DEFAULT 0,
            status      TEXT NOT NULL DEFAULT 'ok',
            error_msg   TEXT DEFAULT '',
            duration_ms INTEGER DEFAULT 0,
            created_at  TEXT DEFAULT (datetime('now','localtime'))
        );

        -- ─── Observability Traces ───────────────────────────────────────────
        CREATE TABLE IF NOT EXISTS retrieval_traces (
            id                   INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id           TEXT NOT NULL,
            agent_id             INTEGER NOT NULL,
            agent_name           TEXT NOT NULL,
            round_num            INTEGER NOT NULL,
            query_text           TEXT NOT NULL DEFAULT '',
            rag_enabled          INTEGER NOT NULL DEFAULT 1,
            retrieved_count      INTEGER NOT NULL DEFAULT 0,
            chunk_summary_json   TEXT NOT NULL DEFAULT '[]',
            injected_chars       INTEGER DEFAULT 0,
            injected_tokens_est  INTEGER DEFAULT 0,
            retrieval_ms         INTEGER DEFAULT 0,
            generation_ms        INTEGER DEFAULT 0,
            input_tokens         INTEGER DEFAULT 0,
            output_tokens        INTEGER DEFAULT 0,
            cost_usd             REAL DEFAULT 0.0,
            rag_warning          TEXT DEFAULT '',
            hallucination_risk   TEXT DEFAULT '보통',
            created_at           TEXT DEFAULT (datetime('now','localtime'))
        );

        CREATE INDEX IF NOT EXISTS idx_traces_session ON retrieval_traces(session_id);
        CREATE INDEX IF NOT EXISTS idx_traces_agent ON retrieval_traces(agent_id);
        CREATE TABLE IF NOT EXISTS debate_templates (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL,
            description TEXT DEFAULT '',
            council_ids TEXT NOT NULL DEFAULT '[]',
            secretary_ids TEXT NOT NULL DEFAULT '[]',
            rounds      INTEGER NOT NULL DEFAULT 3,
            streaming   INTEGER NOT NULL DEFAULT 1,
            custom_personas TEXT DEFAULT '{}',
            tags        TEXT DEFAULT '[]',
            created_at  TEXT DEFAULT (datetime('now','localtime')),
            used_count  INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS exchange_reactions (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id  TEXT NOT NULL,
            agent_id    INTEGER NOT NULL,
            round_num   INTEGER NOT NULL,
            reaction    TEXT NOT NULL,
            created_at  TEXT DEFAULT (datetime('now','localtime')),
            UNIQUE(session_id, agent_id, round_num, reaction)
        );

        CREATE TABLE IF NOT EXISTS session_checkpoints (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id   TEXT    NOT NULL,
            round_num    INTEGER NOT NULL,
            config_json  TEXT    NOT NULL DEFAULT '{}',
            phase        TEXT    NOT NULL DEFAULT 'debate',
            completed_rounds TEXT NOT NULL DEFAULT '[]',
            created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
            UNIQUE(session_id)
        );

        CREATE TABLE IF NOT EXISTS round_digests (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id  TEXT    NOT NULL,
            round_num   INTEGER NOT NULL,
            round_label TEXT    NOT NULL DEFAULT '',
            digest_text TEXT    NOT NULL DEFAULT '',
            exchange_count INTEGER NOT NULL DEFAULT 0,
            chars_before INTEGER NOT NULL DEFAULT 0,
            chars_after  INTEGER NOT NULL DEFAULT 0,
            created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
            UNIQUE (session_id, round_num)
        );

        CREATE TABLE IF NOT EXISTS participation_events (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id  TEXT    NOT NULL,
            round_num   INTEGER NOT NULL,
            agent_id    INTEGER NOT NULL,
            agent_name  TEXT    NOT NULL DEFAULT '',
            event_type  TEXT    NOT NULL,  -- swap_in/swap_out/opt_in/opt_out
            reason      TEXT    NOT NULL DEFAULT '',
            created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS session_tags (
            session_id  TEXT NOT NULL,
            tag         TEXT NOT NULL,
            PRIMARY KEY (session_id, tag)
        );

        CREATE INDEX IF NOT EXISTS idx_reactions ON exchange_reactions(session_id);
        CREATE INDEX IF NOT EXISTS idx_tags ON session_tags(session_id);
        """)


# ─── Session CRUD ─────────────────────────────────────────────────────────────

def save_session_meta(session: dict) -> None:
    sid = session["id"]
    try:
        with db() as conn:
            conn.execute("""
                INSERT OR REPLACE INTO sessions (id, topic, created_at, phase, config_json)
                VALUES (?, ?, ?, ?, ?)
            """, (
                sid,
                session["topic"],
                session["created_at"],
                session.get("phase", "done"),
                json.dumps(session.get("config", {})),
            ))
        log.info(f"[{sid[:8]}] ✓ session_meta 저장  topic={session['topic'][:30]!r}")
    except Exception as e:
        log.error(f"[{sid[:8]}] ✗ session_meta 저장 실패  {type(e).__name__}: {e}")
        raise


def update_session_phase(session_id: str, phase: str) -> None:
    with db() as conn:
        conn.execute("UPDATE sessions SET phase=? WHERE id=?", (phase, session_id))


def ensure_round(session_id: str, num: int, label: str) -> None:
    with db() as conn:
        conn.execute("""
            INSERT OR IGNORE INTO rounds (session_id, num, label) VALUES (?, ?, ?)
        """, (session_id, num, label))


def save_exchange(session_id: str, agent_id: int, round_num: int, text: str) -> None:
    try:
        with db() as conn:
            conn.execute("""
                INSERT INTO exchanges (session_id, round_num, agent_id, text)
                VALUES (?, ?, ?, ?)
            """, (session_id, round_num, agent_id, text))
        log.debug(f"[{session_id[:8]}] exchange↓  agent={agent_id}  R{round_num}  chars={len(text)}")
    except Exception as e:
        log.error(f"[{session_id[:8]}] ✗ exchange 저장 실패  agent={agent_id}  R{round_num}  {type(e).__name__}: {e}")
        raise


def save_secretary_response(session_id: str, agent_id: int, text: str) -> None:
    with db() as conn:
        conn.execute("""
            INSERT INTO secretary_responses (session_id, agent_id, text)
            VALUES (?, ?, ?)
        """, (session_id, agent_id, text))


def save_attachments(session_id: str, attachments: list[dict]) -> None:
    with db() as conn:
        for att in attachments:
            conn.execute("""
                INSERT INTO attachments (session_id, type, filename, path, url, title, size)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            """, (
                session_id,
                att.get("type", "file"),
                att.get("filename"),
                att.get("path"),
                att.get("url"),
                att.get("title"),
                att.get("size"),
            ))


# ─── Session loading ──────────────────────────────────────────────────────────

def load_session(session_id: str) -> dict | None:
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM sessions WHERE id=?", (session_id,)
        ).fetchone()
        if not row:
            return None

        rounds_rows = conn.execute(
            "SELECT * FROM rounds WHERE session_id=? ORDER BY num", (session_id,)
        ).fetchall()

        rounds = []
        for r in rounds_rows:
            exs = conn.execute(
                "SELECT * FROM exchanges WHERE session_id=? AND round_num=? ORDER BY id",
                (session_id, r["num"]),
            ).fetchall()
            rounds.append({
                "num": r["num"],
                "label": r["label"],
                "exchanges": [
                    {"agent_id": e["agent_id"], "text": e["text"], "round": r["num"]}
                    for e in exs
                ],
            })

        sec_rows = conn.execute(
            "SELECT * FROM secretary_responses WHERE session_id=? ORDER BY id",
            (session_id,),
        ).fetchall()

        return {
            "id": row["id"],
            "topic": row["topic"],
            "created_at": row["created_at"],
            "phase": row["phase"],
            "rounds": rounds,
            "sec_responses": [{"agent_id": r["agent_id"], "text": r["text"]} for r in sec_rows],
        }


def list_sessions_meta(limit: int = 50, offset: int = 0) -> list[dict]:
    with db() as conn:
        rows = conn.execute("""
            SELECT s.id, s.topic, s.created_at, s.phase,
                   COUNT(DISTINCT e.id) AS total_exchanges,
                   COUNT(DISTINCT sr.id) AS sec_count,
                   COUNT(DISTINCT r.num) AS round_count
            FROM sessions s
            LEFT JOIN exchanges e ON e.session_id = s.id
            LEFT JOIN secretary_responses sr ON sr.session_id = s.id
            LEFT JOIN rounds r ON r.session_id = s.id
            GROUP BY s.id
            ORDER BY s.created_at DESC
            LIMIT ? OFFSET ?
        """, (limit, offset)).fetchall()

        result = []
        for row in rows:
            d = dict(row)
            # 참여 에이전트 그룹 목록 추가
            agent_rows = conn.execute("""
                SELECT DISTINCT agent_id FROM exchanges WHERE session_id=?
                UNION
                SELECT DISTINCT agent_id FROM secretary_responses WHERE session_id=?
            """, (d["id"], d["id"])).fetchall()
            d["participant_agent_ids"] = [r[0] for r in agent_rows]
            result.append(d)
        return result


def delete_session(session_id: str) -> bool:
    with db() as conn:
        # 테이블 이름을 SQL 문자열에 넣지 않는다 — 목록은 상수지만 f-string 은 쓰지 않는다
        for sql in (
            "DELETE FROM exchanges WHERE session_id=?",
            "DELETE FROM secretary_responses WHERE session_id=?",
            "DELETE FROM attachments WHERE session_id=?",
            "DELETE FROM rounds WHERE session_id=?",
        ):
            conn.execute(sql, (session_id,))
        cur = conn.execute("DELETE FROM sessions WHERE id=?", (session_id,))
        return cur.rowcount > 0


# ─── Custom Agents ────────────────────────────────────────────────────────────

def save_custom_agent(agent: dict) -> None:
    with db() as conn:
        # sort_order 컬럼이 없는 구버전 DB 대응
        try:
            conn.execute("ALTER TABLE custom_agents ADD COLUMN sort_order INTEGER DEFAULT 100")
        except Exception:
            pass
        conn.execute("""
            INSERT OR REPLACE INTO custom_agents
                (id, name, handle, color, emoji, role, group_name, persona, sort_order, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            agent["id"], agent["name"], agent.get("handle", ""),
            agent.get("color", "#7d8590"), agent.get("emoji", "🤖"),
            agent.get("role", ""), agent.get("group", "council"),
            agent.get("persona", ""), agent.get("sort_order", 100),
            agent.get("created_at", ""),
        ))


def load_custom_agents() -> list[dict]:
    with db() as conn:
        # 구버전 DB 마이그레이션
        try:
            conn.execute("ALTER TABLE custom_agents ADD COLUMN sort_order INTEGER DEFAULT 100")
        except Exception:
            pass
        rows = conn.execute(
            "SELECT * FROM custom_agents ORDER BY sort_order, id"
        ).fetchall()
        return [dict(r) for r in rows]


def delete_custom_agent(agent_id: int) -> bool:
    with db() as conn:
        cur = conn.execute("DELETE FROM custom_agents WHERE id=?", (agent_id,))
        return cur.rowcount > 0


# ─── Custom Groups ────────────────────────────────────────────────────────────

def load_custom_groups() -> list[dict]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM custom_groups ORDER BY sort_order, created_at"
        ).fetchall()
        return [dict(r) for r in rows]


def save_custom_group(group: dict) -> None:
    with db() as conn:
        conn.execute("""
            INSERT OR REPLACE INTO custom_groups
                (key, label, emoji, color, description, sort_order, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (
            group["key"], group["label"],
            group.get("emoji", "⬡"), group.get("color", "#7d8590"),
            group.get("description", ""), group.get("sort_order", 100),
            group.get("created_at", ""),
        ))


def delete_custom_group(key: str) -> bool:
    with db() as conn:
        cur = conn.execute("DELETE FROM custom_groups WHERE key=?", (key,))
        return cur.rowcount > 0


def group_key_exists(key: str) -> bool:
    with db() as conn:
        row = conn.execute(
            "SELECT 1 FROM custom_groups WHERE key=?", (key,)
        ).fetchone()
        return row is not None




def save_token_usage(session_id: str, agent_id: int, round_num: int,
                     input_tokens: int, output_tokens: int) -> None:
    with db() as conn:
        conn.execute("""
            INSERT INTO token_usage (session_id, agent_id, round_num, input_tokens, output_tokens)
            VALUES (?, ?, ?, ?, ?)
        """, (session_id, agent_id, round_num, input_tokens, output_tokens))


def load_token_usage(session_id: str) -> list[dict]:
    with db() as conn:
        rows = conn.execute("""
            SELECT agent_id, round_num, SUM(input_tokens) as input_tokens,
                   SUM(output_tokens) as output_tokens
            FROM token_usage WHERE session_id=?
            GROUP BY agent_id, round_num
            ORDER BY agent_id, round_num
        """, (session_id,)).fetchall()
        return [dict(r) for r in rows]


def load_session_total_tokens(session_id: str) -> dict:
    with db() as conn:
        row = conn.execute("""
            SELECT SUM(input_tokens) as total_input, SUM(output_tokens) as total_output
            FROM token_usage WHERE session_id=?
        """, (session_id,)).fetchone()
        if not row:
            return {"total_input": 0, "total_output": 0, "total_cost_usd": 0.0}
        inp = row["total_input"] or 0
        out = row["total_output"] or 0
        # claude-sonnet-4 pricing: $3/MTok input, $15/MTok output
        cost = (inp / 1_000_000) * 3.0 + (out / 1_000_000) * 15.0
        return {"total_input": inp, "total_output": out, "total_cost_usd": round(cost, 4)}


# ─── Session Notes ────────────────────────────────────────────────────────────

def upsert_session_note(session_id: str, note: str) -> None:
    with db() as conn:
        conn.execute("""
            INSERT INTO session_notes (session_id, note) VALUES (?, ?)
            ON CONFLICT(session_id) DO UPDATE SET note=excluded.note, updated_at=datetime('now','localtime')
        """, (session_id, note))


def load_session_note(session_id: str) -> str:
    with db() as conn:
        row = conn.execute("SELECT note FROM session_notes WHERE session_id=?", (session_id,)).fetchone()
        return row["note"] if row else ""


def load_all_notes() -> dict[str, str]:
    with db() as conn:
        rows = conn.execute("SELECT session_id, note FROM session_notes").fetchall()
        return {r["session_id"]: r["note"] for r in rows}


# ─── Debate Templates ─────────────────────────────────────────────────────────

def save_template(tpl: dict) -> None:
    with db() as conn:
        conn.execute("""
            INSERT OR REPLACE INTO debate_templates
                (id, name, description, council_ids, secretary_ids, rounds,
                 streaming, custom_personas, tags, created_at, used_count)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            tpl["id"], tpl["name"], tpl.get("description",""),
            json.dumps(tpl.get("council_ids",[])), json.dumps(tpl.get("secretary_ids",[])),
            tpl.get("rounds",3), int(tpl.get("streaming",True)),
            json.dumps(tpl.get("custom_personas",{})), json.dumps(tpl.get("tags",[])),
            tpl.get("created_at",""), tpl.get("used_count",0),
        ))


def load_templates() -> list[dict]:
    with db() as conn:
        rows = conn.execute("SELECT * FROM debate_templates ORDER BY used_count DESC, created_at DESC").fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["council_ids"] = json.loads(d["council_ids"])
            d["secretary_ids"] = json.loads(d["secretary_ids"])
            d["custom_personas"] = json.loads(d["custom_personas"])
            d["tags"] = json.loads(d["tags"])
            out.append(d)
        return out


def increment_template_use(tpl_id: str) -> None:
    with db() as conn:
        # `+1` 은 SQL 산술이고 값은 바인딩(? )된다 — 문자열 연결이 아니다
        conn.execute("UPDATE debate_templates SET used_count = used_count+1 WHERE id=?", (tpl_id,))  # nextsast:ignore ULTRA-SQLI-001 — 산술 +1, 값은 파라미터


def delete_template(tpl_id: str) -> bool:
    with db() as conn:
        cur = conn.execute("DELETE FROM debate_templates WHERE id=?", (tpl_id,))
        return cur.rowcount > 0


# ─── Exchange Reactions ───────────────────────────────────────────────────────

def toggle_reaction(session_id: str, agent_id: int, round_num: int, reaction: str) -> str:
    """Toggle reaction. Returns 'added' or 'removed'."""
    with db() as conn:
        existing = conn.execute(
            "SELECT id FROM exchange_reactions WHERE session_id=? AND agent_id=? AND round_num=? AND reaction=?",
            (session_id, agent_id, round_num, reaction)
        ).fetchone()
        if existing:
            conn.execute("DELETE FROM exchange_reactions WHERE id=?", (existing["id"],))
            return "removed"
        else:
            conn.execute(
                "INSERT INTO exchange_reactions (session_id, agent_id, round_num, reaction) VALUES (?,?,?,?)",
                (session_id, agent_id, round_num, reaction)
            )
            return "added"


def load_reactions(session_id: str) -> dict:
    """Returns {f"{agent_id}:{round_num}": {"👍":3, "👎":1, "🔥":2}} """
    with db() as conn:
        rows = conn.execute(
            "SELECT agent_id, round_num, reaction, COUNT(*) as cnt FROM exchange_reactions WHERE session_id=? GROUP BY agent_id, round_num, reaction",
            (session_id,)
        ).fetchall()
    result: dict = {}
    for r in rows:
        key = f"{r['agent_id']}:{r['round_num']}"
        if key not in result:
            result[key] = {}
        result[key][r["reaction"]] = r["cnt"]
    return result


# ─── Session Tags ─────────────────────────────────────────────────────────────

def set_session_tags(session_id: str, tags: list[str]) -> None:
    with db() as conn:
        conn.execute("DELETE FROM session_tags WHERE session_id=?", (session_id,))
        for tag in tags:
            conn.execute("INSERT OR IGNORE INTO session_tags (session_id, tag) VALUES (?,?)", (session_id, tag))


def get_session_tags(session_id: str) -> list[str]:
    with db() as conn:
        rows = conn.execute("SELECT tag FROM session_tags WHERE session_id=? ORDER BY tag", (session_id,)).fetchall()
        return [r["tag"] for r in rows]


def list_all_tags() -> list[str]:
    with db() as conn:
        rows = conn.execute("SELECT DISTINCT tag FROM session_tags ORDER BY tag").fetchall()
        return [r["tag"] for r in rows]


def list_sessions_by_tag(tag: str) -> list[str]:
    with db() as conn:
        rows = conn.execute("SELECT session_id FROM session_tags WHERE tag=?", (tag,)).fetchall()
        return [r["session_id"] for r in rows]


# ─── RAG: Documents & Chunks ──────────────────────────────────────────────────

def save_document(doc_meta: dict, chunks_data: list[dict]) -> None:
    with db() as conn:
        conn.execute("""
            INSERT OR REPLACE INTO documents (id, filename, source_type, total_chunks, ingested_at, metadata_json)
            VALUES (:id, :filename, :source_type, :total_chunks, :ingested_at, :metadata_json)
        """, doc_meta)
        if chunks_data:
            conn.executemany("""
                INSERT INTO chunks (doc_id, chunk_idx, text, chunk_type, char_start, char_end)
                VALUES (:doc_id, :chunk_idx, :text, :chunk_type, :char_start, :char_end)
            """, chunks_data)
            # FTS5 인덱스 갱신
            conn.execute("INSERT INTO chunks_fts(chunks_fts) VALUES('rebuild')")


def get_document(doc_id: str) -> dict | None:
    with db() as conn:
        row = conn.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone()
        return dict(row) if row else None


def list_documents() -> list[dict]:
    with db() as conn:
        rows = conn.execute(
            "SELECT id, filename, source_type, total_chunks, ingested_at FROM documents ORDER BY ingested_at DESC"
        ).fetchall()
        return [dict(r) for r in rows]


def delete_document(doc_id: str) -> bool:
    with db() as conn:
        cur = conn.execute("DELETE FROM documents WHERE id=?", (doc_id,))
        if cur.rowcount:
            conn.execute("INSERT INTO chunks_fts(chunks_fts) VALUES('rebuild')")
        return cur.rowcount > 0


def search_chunks_fts(fts_query: str, limit: int = 10) -> list[dict]:
    """
    FTS5 BM25 검색. rank 값은 FTS5가 계산 (음수, 절댓값↑ = 관련도↑).
    TRADEOFF: 키워드 매칭만 수행. 의미 유사도 없음.
    """
    with db() as conn:
        try:
            rows = conn.execute("""
                SELECT c.id, c.doc_id, d.filename, c.text, c.chunk_type,
                       bm25(chunks_fts) AS rank
                FROM chunks_fts
                JOIN chunks c ON chunks_fts.rowid = c.id
                JOIN documents d ON c.doc_id = d.id
                WHERE chunks_fts MATCH ?
                ORDER BY rank
                LIMIT ?
            """, (fts_query, limit)).fetchall()
            return [dict(r) for r in rows]
        except Exception:
            return []


def save_pipeline_run(run: dict) -> int:
    with db() as conn:
        cur = conn.execute("""
            INSERT INTO pipeline_runs (filename, source_type, chunk_count, status, error_msg, duration_ms)
            VALUES (:filename, :source_type, :chunk_count, :status, :error_msg, :duration_ms)
        """, run)
        return cur.lastrowid or 0


def list_pipeline_runs(limit: int = 30) -> list[dict]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM pipeline_runs ORDER BY created_at DESC LIMIT ?", (limit,)
        ).fetchall()
        return [dict(r) for r in rows]


# ─── Observability Traces ─────────────────────────────────────────────────────

def save_trace(trace: dict) -> int:
    with db() as conn:
        cur = conn.execute("""
            INSERT INTO retrieval_traces
                (session_id, agent_id, agent_name, round_num, query_text,
                 rag_enabled, retrieved_count, chunk_summary_json,
                 injected_chars, injected_tokens_est, retrieval_ms, generation_ms,
                 input_tokens, output_tokens, cost_usd, rag_warning,
                 hallucination_risk, created_at)
            VALUES
                (:session_id, :agent_id, :agent_name, :round_num, :query_text,
                 :rag_enabled, :retrieved_count, :chunk_summary_json,
                 :injected_chars, :injected_tokens_est, :retrieval_ms, :generation_ms,
                 :input_tokens, :output_tokens, :cost_usd, :rag_warning,
                 :hallucination_risk, :created_at)
        """, trace)
        return cur.lastrowid or 0


def load_traces(session_id: str) -> list[dict]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM retrieval_traces WHERE session_id=? ORDER BY round_num, agent_id",
            (session_id,)
        ).fetchall()
        return [dict(r) for r in rows]


def purge_old_traces(days: int = 30) -> int:
    """30일 이상 된 trace 자동 정리 (스토리지 관리)."""
    with db() as conn:
        cur = conn.execute(
            "DELETE FROM retrieval_traces WHERE created_at < datetime('now', ?)",
            (f"-{days} days",)
        )
        return cur.rowcount


# ─── Argument Scores ──────────────────────────────────────────────────────────

def save_score(score: dict) -> None:
    with db() as conn:
        conn.execute("""
            INSERT INTO argument_scores
                (session_id, agent_id, agent_name, round_num, logic, evidence, persuasion, total,
                 logic_reason, evidence_reason, persuasion_reason)
            VALUES (:session_id, :agent_id, :agent_name, :round_num, :logic, :evidence, :persuasion, :total,
                    :logic_reason, :evidence_reason, :persuasion_reason)
        """, score)


def load_scores(session_id: str) -> list[dict]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM argument_scores WHERE session_id=? ORDER BY round_num, agent_id",
            (session_id,)
        ).fetchall()
        return [dict(r) for r in rows]


# ─── Stance Records ───────────────────────────────────────────────────────────

def save_stance(stance: dict) -> None:
    with db() as conn:
        conn.execute("""
            INSERT INTO stance_records
                (session_id, agent_id, agent_name, round_num, score, label, key_claim, shifted, shift_reason)
            VALUES (:session_id, :agent_id, :agent_name, :round_num, :score, :label, :key_claim, :shifted, :shift_reason)
        """, {**stance, "shifted": int(stance.get("shifted", False))})


def load_stances(session_id: str) -> list[dict]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM stance_records WHERE session_id=? ORDER BY agent_id, round_num",
            (session_id,)
        ).fetchall()
        return [dict(r) for r in rows]


# ─── Debate Summary ───────────────────────────────────────────────────────────

def save_summary(summary: dict) -> None:
    with db() as conn:
        conn.execute("""
            INSERT OR REPLACE INTO debate_summaries
                (session_id, one_liner, consensus_json, open_issues_json,
                 best_arguments_json, suggested_next_json, overall_verdict, created_at)
            VALUES (:session_id, :one_liner, :consensus_json, :open_issues_json,
                    :best_arguments_json, :suggested_next_json, :overall_verdict, :created_at)
        """, summary)


def load_summary(session_id: str) -> dict | None:
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM debate_summaries WHERE session_id=?", (session_id,)
        ).fetchone()
        return dict(row) if row else None


# ─── Debate Queue ──────────────────────────────────────────────────────────────

def save_queue_item(item: dict) -> None:
    with db() as conn:
        conn.execute("""
            INSERT OR REPLACE INTO debate_queue
                (id, label, config_json, status, priority, created_at)
            VALUES (:id, :label, :config_json, :status, :priority, :created_at)
        """, item)


def list_queue_items() -> list[dict]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM debate_queue ORDER BY status, priority DESC, created_at"
        ).fetchall()
        return [dict(r) for r in rows]


def get_queue_item(job_id: str) -> dict | None:
    with db() as conn:
        row = conn.execute("SELECT * FROM debate_queue WHERE id=?", (job_id,)).fetchone()
        return dict(row) if row else None


def pop_next_queue_item() -> dict | None:
    """가장 우선순위 높은 pending 항목을 가져옴."""
    import time as _time
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM debate_queue WHERE status='pending' ORDER BY priority DESC, created_at LIMIT 1"
        ).fetchone()
        if not row:
            return None
        item = dict(row)
        conn.execute(
            "UPDATE debate_queue SET status='running', started_at=? WHERE id=?",
            (_time.strftime("%Y-%m-%d %H:%M:%S"), item["id"])
        )
        return item


def update_queue_status(job_id: str, status: str, condition_status: str = "") -> bool:
    with db() as conn:
        if condition_status:
            cur = conn.execute(
                "UPDATE debate_queue SET status=? WHERE id=? AND status=?",
                (status, job_id, condition_status)
            )
        else:
            cur = conn.execute("UPDATE debate_queue SET status=? WHERE id=?", (status, job_id))
        return cur.rowcount > 0


def update_queue_done(job_id: str, session_id: str, elapsed_sec: int, post_tasks: str) -> None:
    import time as _time
    with db() as conn:
        conn.execute(
            "UPDATE debate_queue SET status='done', session_id=?, elapsed_sec=?, post_tasks=?, finished_at=? WHERE id=?",
            (session_id, elapsed_sec, post_tasks, _time.strftime("%Y-%m-%d %H:%M:%S"), job_id)
        )


def update_queue_failed(job_id: str, error_msg: str, elapsed_sec: int) -> None:
    import time as _time
    with db() as conn:
        conn.execute(
            "UPDATE debate_queue SET status='failed', error_msg=?, elapsed_sec=?, finished_at=? WHERE id=?",
            (error_msg, elapsed_sec, _time.strftime("%Y-%m-%d %H:%M:%S"), job_id)
        )


def delete_queue_item(job_id: str) -> bool:
    with db() as conn:
        cur = conn.execute("DELETE FROM debate_queue WHERE id=?", (job_id,))
        return cur.rowcount > 0


def reset_running_queue_items() -> int:
    """서버 재시작 시 stuck running 항목 복구."""
    with db() as conn:
        cur = conn.execute(
            "UPDATE debate_queue SET status='pending' WHERE status='running'"
        )
        return cur.rowcount

# ─── Analytics / Compare helpers ──────────────────────────────────────────────

def list_sessions_all() -> list[dict]:
    """전체 세션 목록 (exchange_count 포함)."""
    with db() as conn:
        rows = conn.execute("""
            SELECT s.id, s.topic, s.created_at,
                   COUNT(e.id) as exchange_count
            FROM sessions s
            LEFT JOIN exchanges e ON s.id = e.session_id
            GROUP BY s.id ORDER BY s.created_at DESC
        """).fetchall()
        return [dict(r) for r in rows]


def get_all_token_stats() -> list[dict]:
    """전체 token_usage + 비용 계산."""
    INPUT_PPT = 3.0 / 1_000_000
    OUTPUT_PPT = 15.0 / 1_000_000
    with db() as conn:
        rows = conn.execute(
            "SELECT session_id, agent_id, input_tokens, output_tokens FROM token_usage"
        ).fetchall()
        result = []
        for r in rows:
            d = dict(r)
            d["cost_usd"] = d["input_tokens"] * INPUT_PPT + d["output_tokens"] * OUTPUT_PPT
            result.append(d)
        return result


def get_token_stats_for_session(session_id: str) -> list[dict]:
    INPUT_PPT = 3.0 / 1_000_000
    OUTPUT_PPT = 15.0 / 1_000_000
    with db() as conn:
        rows = conn.execute(
            "SELECT agent_id, input_tokens, output_tokens FROM token_usage WHERE session_id=?",
            (session_id,)
        ).fetchall()
        result = []
        for r in rows:
            d = dict(r)
            d["cost_usd"] = d["input_tokens"] * INPUT_PPT + d["output_tokens"] * OUTPUT_PPT
            result.append(d)
        return result


def get_all_scores() -> list[dict]:
    with db() as conn:
        rows = conn.execute("SELECT session_id, agent_id, total FROM argument_scores").fetchall()
        return [dict(r) for r in rows]


def get_all_stances() -> list[dict]:
    with db() as conn:
        rows = conn.execute("SELECT agent_id, shifted FROM stance_records").fetchall()
        return [dict(r) for r in rows]


def get_all_queue_stats() -> list[dict]:
    with db() as conn:
        rows = conn.execute("SELECT id, status, elapsed_sec FROM debate_queue").fetchall()
        return [dict(r) for r in rows]


def load_exchanges_for_session(session_id: str) -> list[dict]:
    """세션 전체 exchanges 반환 — round_num, round_label 포함 (재개용)."""
    with db() as conn:
        rows = conn.execute("""
            SELECT e.agent_id, e.round_num, e.text,
                   COALESCE(r.label, e.round_num||'라운드') AS round_label
            FROM exchanges e
            LEFT JOIN rounds r ON r.session_id=e.session_id AND r.num=e.round_num
            WHERE e.session_id=?
            ORDER BY e.round_num, e.id
        """, (session_id,)).fetchall()
        return [dict(r) for r in rows]


# ─── Round Digest ─────────────────────────────────────────────────────────────

def save_round_digest(session_id: str, round_num: int, round_label: str,
                      digest_text: str, exchange_count: int,
                      chars_before: int, chars_after: int) -> None:
    with db() as conn:
        conn.execute("""
            INSERT INTO round_digests
              (session_id, round_num, round_label, digest_text, exchange_count, chars_before, chars_after)
            VALUES (?,?,?,?,?,?,?)
            ON CONFLICT(session_id, round_num) DO UPDATE SET
              digest_text=excluded.digest_text,
              exchange_count=excluded.exchange_count,
              chars_before=excluded.chars_before,
              chars_after=excluded.chars_after
        """, (session_id, round_num, round_label, digest_text, exchange_count, chars_before, chars_after))


def load_round_digests(session_id: str) -> list[dict]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM round_digests WHERE session_id=? ORDER BY round_num",
            (session_id,)
        ).fetchall()
        return [dict(r) for r in rows]


# ─── Participation Events ─────────────────────────────────────────────────────

def save_participation_event(session_id: str, round_num: int, agent_id: int,
                              agent_name: str, event_type: str, reason: str = "") -> None:
    with db() as conn:
        conn.execute(
            """INSERT INTO participation_events
               (session_id, round_num, agent_id, agent_name, event_type, reason)
               VALUES (?,?,?,?,?,?)""",
            (session_id, round_num, agent_id, agent_name, event_type, reason)
        )


def load_participation_events(session_id: str) -> list[dict]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM participation_events WHERE session_id=? ORDER BY id",
            (session_id,)
        ).fetchall()
        return [dict(r) for r in rows]


# ─── Session Checkpoints (재개 지원) ─────────────────────────────────────────

def save_checkpoint(session_id: str, round_num: int, config: dict,
                    phase: str, completed_rounds: list[int]) -> None:
    import json as _json
    t0 = _time.perf_counter()
    try:
        with db() as conn:
            conn.execute("""
                INSERT INTO session_checkpoints
                  (session_id, round_num, config_json, phase, completed_rounds)
                VALUES (?,?,?,?,?)
                ON CONFLICT(session_id) DO UPDATE SET
                  round_num=excluded.round_num,
                  config_json=excluded.config_json,
                  phase=excluded.phase,
                  completed_rounds=excluded.completed_rounds,
                  created_at=datetime('now')
            """, (
                session_id, round_num,
                _json.dumps(config, ensure_ascii=False),
                phase,
                _json.dumps(completed_rounds),
            ))
        ms = int((_time.perf_counter()-t0)*1000)
        log.info(f"[{session_id[:8]}] ✓ checkpoint 저장  R{round_num}  completed={completed_rounds}  {ms}ms")
    except Exception as e:
        log.error(f"[{session_id[:8]}] ✗ checkpoint 저장 실패  {type(e).__name__}: {e}")
        raise


def load_checkpoint(session_id: str) -> dict | None:
    import json as _json
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM session_checkpoints WHERE session_id=?",
            (session_id,)
        ).fetchone()
        if not row:
            return None
        d = dict(row)
        d["config"] = _json.loads(d["config_json"])
        d["completed_rounds"] = _json.loads(d["completed_rounds"])
        return d


def delete_checkpoint(session_id: str) -> None:
    try:
        with db() as conn:
            conn.execute(
                "DELETE FROM session_checkpoints WHERE session_id=?",
                (session_id,)
            )
        log.info(f"[{session_id[:8]}] ✓ checkpoint 삭제 (세션 완료)")
    except Exception as e:
        log.error(f"[{session_id[:8]}] ✗ checkpoint 삭제 실패  {type(e).__name__}: {e}")


def list_interrupted_sessions() -> list[dict]:
    """비정상 종료된 세션 목록 (checkpoint 있고 phase != done)."""
    import json as _json
    with db() as conn:
        rows = conn.execute("""
            SELECT sc.*, s.topic
            FROM session_checkpoints sc
            JOIN sessions s ON s.id = sc.session_id
            WHERE s.phase NOT IN ('done')
            ORDER BY sc.created_at DESC
            LIMIT 20
        """).fetchall()
        result = []
        for row in rows:
            d = dict(row)
            try:
                d["config"] = _json.loads(d.get("config_json", "{}"))
                d["completed_rounds"] = _json.loads(d.get("completed_rounds", "[]"))
            except Exception:
                d["config"] = {}
                d["completed_rounds"] = []
            result.append(d)
        return result


# ─── Agent Chat Sessions ──────────────────────────────────────────────────────

import uuid as _uuid

def create_chat_session(agent_id: int, agent_name: str) -> str:
    sid = str(_uuid.uuid4())[:16]
    with db() as conn:
        conn.execute("""
            INSERT INTO agent_chat_sessions (id, agent_id, agent_name, created_at, updated_at)
            VALUES (?, ?, ?, datetime('now','localtime'), datetime('now','localtime'))
        """, (sid, agent_id, agent_name))
    return sid


def add_chat_message(session_id: str, role: str, content: str, tokens: int = 0) -> None:
    with db() as conn:
        conn.execute("""
            INSERT INTO agent_chat_messages (session_id, role, content, tokens)
            VALUES (?, ?, ?, ?)
        """, (session_id, role, content, tokens))
        conn.execute("""
            UPDATE agent_chat_sessions
            SET message_count = message_count + 1,
                updated_at = datetime('now','localtime')
            WHERE id = ?
        """, (session_id,))


def load_chat_sessions(agent_id: int | None = None, limit: int = 20) -> list[dict]:
    with db() as conn:
        if agent_id:
            rows = conn.execute(
                "SELECT * FROM agent_chat_sessions WHERE agent_id=? ORDER BY updated_at DESC LIMIT ?",
                (agent_id, limit)
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM agent_chat_sessions ORDER BY updated_at DESC LIMIT ?",
                (limit,)
            ).fetchall()
        return [dict(r) for r in rows]


def load_chat_messages(session_id: str) -> list[dict]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM agent_chat_messages WHERE session_id=? ORDER BY id",
            (session_id,)
        ).fetchall()
        return [dict(r) for r in rows]


def delete_chat_session(session_id: str) -> bool:
    with db() as conn:
        conn.execute("DELETE FROM agent_chat_messages WHERE session_id=?", (session_id,))
        cur = conn.execute("DELETE FROM agent_chat_sessions WHERE id=?", (session_id,))
        return cur.rowcount > 0


def update_chat_summary(session_id: str, summary: str) -> None:
    with db() as conn:
        conn.execute(
            "UPDATE agent_chat_sessions SET summary=? WHERE id=?",
            (summary, session_id)
        )
