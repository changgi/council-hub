"""
export.py — Generates MD files and full-session HTML from a session dict.

Session dict format (both in-memory and DB-loaded):
  {
    "id": str,
    "topic": str,
    "created_at": str,
    "rounds": [
      {
        "num": int,
        "label": str,
        "exchanges": [{"agent_id": int, "text": str, "round": int}, ...]
      }, ...
    ],
    "sec_responses": [{"agent_id": int, "text": str}, ...]
  }
"""
import re
from typing import Optional

from agents import ALL_AGENTS, get_agent_by_id


# ─── MD export ────────────────────────────────────────────────────────────────

def export_md_files(session: dict) -> list[tuple[str, str]]:
    """Returns list of (filepath, markdown_content) tuples for zip packaging."""
    files: list[tuple[str, str]] = []
    topic = session.get("topic", "토론")
    created = session.get("created_at", "")

    index_lines = [
        f"# ⬡ Council Hub 오픈크루 — 토론 기록",
        f"",
        f"| 항목 | 내용 |",
        f"|------|------|",
        f"| **주제** | {topic} |",
        f"| **일시** | {created} |",
        f"| **세션 ID** | {session.get('id', '')} |",
        f"",
        f"---",
        f"",
        f"## 파일 목록",
        f"",
    ]

    # Council rounds
    for rnd in session.get("rounds", []):
        round_num = rnd["num"]
        round_label = rnd["label"]
        for ex in rnd.get("exchanges", []):
            agent = get_agent_by_id(ex["agent_id"])
            if not agent:
                continue
            fname = f"council/round{round_num:02d}_{agent['id']:02d}_{agent['name']}.md"
            index_lines.append(f"- [{agent['emoji']} {agent['name']} / {round_label}](./{fname})")
            files.append((fname, _make_agent_md(agent, round_label, ex["text"], topic, session)))

    # Secretary responses
    for resp in session.get("sec_responses", []):
        agent = get_agent_by_id(resp["agent_id"])
        if not agent:
            continue
        fname = f"secretary/{agent['id']:02d}_{agent['name']}.md"
        index_lines.append(f"- [{agent['emoji']} ✦ {agent['name']} / 간사 처리](./{fname})")
        files.append((fname, _make_agent_md(agent, "간사 처리", resp["text"], topic, session)))

    files.insert(0, ("README.md", "\n".join(index_lines)))
    return files


def _make_agent_md(agent: dict, round_label: str, text: str, topic: str, session: dict) -> str:
    group_label = "간사단 ✦" if agent["group"] == "secretary" else "Council ⬡"
    return f"""# {agent['emoji']} {agent['name']} ({agent['role']})

| 항목 | 내용 |
|------|------|
| **핸들** | {agent['handle']} |
| **역할** | {agent['role']} |
| **그룹** | {group_label} |
| **라운드** | {round_label} |
| **주제** | {topic} |
| **세션** | {session.get('id','')[:8]}... |
| **일시** | {session.get('created_at','')} |

---

{text}

---
*⬡ Council Hub 오픈크루*
"""


# ─── HTML export ──────────────────────────────────────────────────────────────

ROUND_COLORS = ["#4fc3f7", "#81c784", "#ff8a65", "#ce93d8", "#80cbc4", "#ffcc02"]


def _md_to_html(text: str) -> str:
    """Minimal Markdown → HTML conversion for export."""
    text = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    lines = text.split("\n")
    out = []
    for line in lines:
        s = line.strip()
        if s.startswith("### "):
            out.append(f'<h4 class="md-h4">{s[4:]}</h4>')
        elif s.startswith("## "):
            out.append(f'<h3 class="md-h3">{s[3:]}</h3>')
        elif s.startswith("# "):
            out.append(f'<h2 class="md-h2">{s[2:]}</h2>')
        elif s.startswith("- "):
            out.append(f'<li>{s[2:]}</li>')
        elif s == "---":
            out.append('<hr class="md-hr"/>')
        elif s == "":
            out.append('<br/>')
        else:
            # Inline bold
            s2 = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', line)
            out.append(f'<p>{s2}</p>')
    return "\n".join(out)


def _exchange_html(agent: dict, round_label: str, text: str) -> str:
    is_sec = agent["group"] == "secretary"
    border = agent["color"]
    bg = f"{agent['color']}0c" if is_sec else "#161b22"
    badge_bg = f"{agent['color']}18"
    prefix = "✦ " if is_sec else "⬡ "
    shape = "6px" if is_sec else "50%"
    body_html = _md_to_html(text)

    return f"""<div class="exchange {'sec' if is_sec else 'cou'}" style="border-color:{border}30;background:{bg}">
  <div class="ex-header">
    <div class="avatar" style="background:{badge_bg};border-color:{border}55;border-radius:{shape}">{agent['emoji']}</div>
    <span class="ex-name" style="color:{agent['color']}">{prefix}{agent['name']}</span>
    <span class="ex-handle">{agent['handle']}</span>
    <span class="ex-role" style="background:{badge_bg};color:{agent['color']};border-color:{border}30">{agent['role']}</span>
    <span class="ex-round">{round_label}</span>
  </div>
  <div class="ex-body">{body_html}</div>
</div>"""


def export_html(session: dict) -> str:
    topic = session.get("topic", "토론")
    created = session.get("created_at", "")
    session_id = session.get("id", "")

    agent_map = {a["id"]: a for a in ALL_AGENTS}

    # 요약 정보 (있으면 포함)
    summary_html = ""
    summary = session.get("summary")
    if summary and isinstance(summary, dict):
        one_liner = summary.get("one_liner", "")
        consensus = summary.get("consensus", [])
        open_issues = summary.get("open_issues", [])
        verdict = summary.get("overall_verdict", "")
        best_args = summary.get("best_arguments", [])
        suggested = summary.get("suggested_next", [])

        summary_html = f"""
<section class="round-sec" style="border:1px solid #388bfd33;border-radius:10px;padding:16px 20px;background:#0d1520;margin-bottom:28px">
  <div class="round-hdr" style="border-color:#388bfd44">
    <span class="rdot" style="background:#388bfd"></span>
    <span class="rtitle" style="color:#388bfd">✦ AI 토론 요약</span>
  </div>
  {"<p style='color:#4fc3f7;font-size:14px;font-weight:600;margin-bottom:12px;padding:10px 14px;background:#0a1929;border-radius:8px;border-left:3px solid #4fc3f7'>" + one_liner + "</p>" if one_liner else ""}
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:14px">
    {"<div><div style='font-size:10px;color:#484f58;margin-bottom:6px;text-transform:uppercase;letter-spacing:.1em'>합의점</div>" + "".join(f"<div style='font-size:12px;color:#c9d1d9;margin-bottom:4px;padding-left:12px'>• {c}</div>" for c in consensus) + "</div>" if consensus else ""}
    {"<div><div style='font-size:10px;color:#484f58;margin-bottom:6px;text-transform:uppercase;letter-spacing:.1em'>미해결 쟁점</div>" + "".join(f"<div style='font-size:12px;color:#c9d1d9;margin-bottom:4px;padding-left:12px'>• {i}</div>" for i in open_issues) + "</div>" if open_issues else ""}
  </div>
  {"<div style='font-size:11px;color:#8b949e;background:#161b22;border-radius:7px;padding:10px 14px;margin-bottom:10px'><span style=\"color:#484f58;font-size:10px\">결론</span><br>" + verdict + "</div>" if verdict else ""}
  {"<div style='font-size:10px;color:#484f58;margin-bottom:6px;text-transform:uppercase;letter-spacing:.1em'>최강 논거</div>" + "".join(f"<div style='font-size:12px;color:#c9d1d9;margin-bottom:6px;padding:6px 10px;background:#161b22;border-radius:6px'><span style=\"color:#ffd54f;font-size:11px\">{a.get('agent','')}</span>: {a.get('quote','')}<br><span style=\"color:#8b949e;font-size:10px\">{a.get('reason','')}</span></div>" for a in best_args[:3]) if best_args else ""}
</section>"""

    # Build rounds HTML
    rounds_html = ""
    for ri, rnd in enumerate(session.get("rounds", [])):
        exchanges = rnd.get("exchanges", [])
        if not exchanges:
            continue
        color = ROUND_COLORS[ri % len(ROUND_COLORS)]
        items = ""
        for ex in exchanges:
            agent = agent_map.get(ex["agent_id"])
            if agent:
                items += _exchange_html(agent, rnd["label"], ex["text"])

        rounds_html += f"""
<section class="round-sec">
  <div class="round-hdr" style="border-color:{color}33">
    <span class="rdot" style="background:{color}"></span>
    <span class="rtitle" style="color:{color}">⬡ {rnd['label']}</span>
    <span class="rcount">({len(exchanges)}명)</span>
  </div>
  <div class="round-body">{items}</div>
</section>"""

    # Secretary HTML
    sec_responses = session.get("sec_responses", [])
    sec_html = ""
    if sec_responses:
        items = ""
        for resp in sec_responses:
            agent = agent_map.get(resp["agent_id"])
            if agent:
                items += _exchange_html(agent, "간사 처리", resp["text"])
        sec_html = f"""
<section class="round-sec sec-sec">
  <div class="round-hdr" style="border-color:#ffd54f44">
    <span class="rdot" style="background:#ffd54f"></span>
    <span class="rtitle" style="color:#ffd54f">✦ 간사단 처리 결과</span>
    <span class="rcount">({len(sec_responses)}개 보고서)</span>
  </div>
  <div class="round-body">{items}</div>
</section>"""

    total_ex = sum(len(r.get("exchanges", [])) for r in session.get("rounds", []))
    num_rounds = len(session.get("rounds", []))

    css = """
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #0a0c10; color: #e6edf3; font-family: 'Pretendard','Apple SD Gothic Neo','Noto Sans KR',sans-serif; font-size: 14px; line-height: 1.75; }
    .page-header { background: linear-gradient(135deg,#0d1117 0%,#161b22 100%); border-bottom: 1px solid #30363d; padding: 36px 48px; }
    .page-header .logo { font-size: 11px; color: #484f58; letter-spacing: .15em; margin-bottom: 10px; display: flex; align-items: center; gap: 6px; }
    .page-header h1 { font-size: 13px; color: #8b949e; margin-bottom: 12px; letter-spacing: .05em; text-transform: uppercase; }
    .topic { font-size: 22px; font-weight: 700; color: #e6edf3; padding: 14px 20px; background: #161b22; border-radius: 10px; border-left: 4px solid #388bfd; margin-bottom: 16px; line-height: 1.4; }
    .meta { display: flex; gap: 16px; font-size: 11px; color: #7d8590; flex-wrap: wrap; align-items: center; }
    .meta-tag { background: #21262d; border: 1px solid #30363d; border-radius: 20px; padding: 2px 10px; }
    .main { max-width: 860px; margin: 0 auto; padding: 32px 28px; }
    .round-sec { margin-bottom: 32px; }
    .round-hdr { display: flex; align-items: center; gap: 10px; padding: 8px 0 12px; border-bottom: 1px solid #21262d; margin-bottom: 14px; }
    .rdot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; box-shadow: 0 0 8px currentColor; }
    .rtitle { font-size: 11px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; }
    .rcount { font-size: 10px; color: #484f58; background: #21262d; padding: 1px 8px; border-radius: 20px; }
    .round-body { display: flex; flex-direction: column; gap: 10px; padding-left: 14px; border-left: 2px solid #21262d; }
    .exchange { border: 1px solid; border-radius: 10px; padding: 16px 18px; transition: all .2s; background: #0d1117; }
    .ex-header { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
    .avatar { width: 30px; height: 30px; border: 1.5px solid; border-radius: 6px; display: flex; align-items: center; justify-content: center; font-size: 14px; flex-shrink: 0; }
    .ex-name { font-weight: 700; font-size: 13px; }
    .ex-handle { font-size: 10px; color: #484f58; }
    .ex-role { font-size: 10px; padding: 1px 8px; border-radius: 20px; border: 1px solid; }
    .ex-round { font-size: 9px; color: #484f58; background: #161b22; padding: 1px 7px; border-radius: 3px; margin-left: auto; border: 1px solid #21262d; }
    .ex-body { color: #c9d1d9; font-size: 13.5px; line-height: 1.8; }
    .ex-body .md-h2 { font-size: 17px; color: #e6edf3; margin: 16px 0 7px; border-bottom: 1px solid #21262d; padding-bottom: 4px; }
    .ex-body .md-h3 { font-size: 15px; color: #e6edf3; margin: 13px 0 6px; }
    .ex-body .md-h4 { font-size: 13px; color: #8b949e; margin: 11px 0 5px; }
    .ex-body p { margin: 6px 0; }
    .ex-body li { margin: 3px 0 3px 20px; list-style: disc; }
    .ex-body strong { color: #f0f6fc; }
    .ex-body code { background: #161b22; border: 1px solid #30363d; border-radius: 4px; padding: 1px 5px; font-size: 12px; }
    .ex-body .md-hr { border: none; border-top: 1px solid #21262d; margin: 12px 0; }
    .sec-sec .round-body { border-left-color: #ffd54f55; }
    .footer { text-align: center; padding: 32px; color: #3d444d; font-size: 11px; border-top: 1px solid #21262d; margin-top: 44px; }
    @media (max-width: 640px) { .page-header { padding: 20px; } .main { padding: 18px 14px; } .topic { font-size: 18px; } }
    @media print { body { background: white; color: #333; } .exchange { background: #f9f9f9 !important; border-color: #ddd !important; } .page-header { background: #f0f0f0 !important; } }
    """

    return f"""<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1.0"/>
  <title>Council Hub — {topic}</title>
  <style>{css}</style>
</head>
<body>
  <header class="page-header">
    <div class="logo">⬡ COUNCIL HUB &nbsp;·&nbsp; 멀티에이전트 토론 플랫폼</div>
    <h1>토론 결과 보고서</h1>
    <div class="topic">{topic}</div>
    <div class="meta">
      <span class="meta-tag">📅 {created}</span>
      <span class="meta-tag">⬡ {total_ex}회 발언</span>
      <span class="meta-tag">🔄 {num_rounds}라운드</span>
      <span class="meta-tag">✦ {len(sec_responses)}개 보고서</span>
      <span class="meta-tag" style="color:#484f58">#{session_id[:8]}</span>
    </div>
  </header>
  <main class="main">
    {summary_html}
    {rounds_html}
    {sec_html}
  </main>
  <footer class="footer">
    ⬡ Council Hub &nbsp;·&nbsp; 생성일: {created}
  </footer>
</body>
</html>"""
