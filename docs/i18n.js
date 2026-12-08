/*!
 * KO/EN bilingual switch — dictionary overlay, zero network requests.
 * Add:  <script src="/i18n.js" data-theme="dark" defer></script>
 * Read: ?lang=en  ·  Toggle: fixed pill (KO | EN), bottom-left.
 * Dictionary keys are the Korean strings as rendered; values are the English edition.
 * Optional inline markup (<b>, <em>) is allowed in values; everything else is plain text.
 */
(function () {
  'use strict';

  var DICT = {
"# 1) 백엔드": "# 1) backend",
"# 2) 프론트엔드": "# 2) frontend",
"12명": "12",
"18,258줄": "18,258 lines",
"21개": "21",
"41명 / 5그룹": "41 / 5 groups",
"41명 에이전트가 4가지 모드로 토론하는 멀티에이전트 플랫폼": "A multi-agent platform where 41 agents debate in four modes",
"41명의 토론": "41 agents debating",
"4가지 토론 모드": "Four debate modes",
"4명": "4",
"4종": "4",
"5개 그룹 41명": "5 groups, 41 agents",
"5개 그룹 · 4개 토론 모드 · 멀티 LLM 라우팅": "5 groups · 4 debate modes · multi-LLM routing",
"6명": "6",
"7명": "7",
"97~100개": "97–100",
"Claude 웹세션 산출물을 정리한 공개 아카이브 · 원본 저장소 changgi/council-hub · GitHub Pages(docs/)로 게시": "A public archive of Claude web-session output · source repo <code>changgi/council-hub</code> · published via GitHub Pages (<code>docs/</code>)",
"Claude 웹세션 아카이브 · 멀티에이전트 · 2026-12-06": "Claude web-session archive · Multi-agent · 2026-12-06",
"Council 12 · 간사단 7 · 법그룹 12 · 기록전문가 4 · 기록물관리기관 6.": "Council 12 · secretariat 7 · legal group 12 · records specialists 4 · records institutions 6.",
"Council Hub v9.5 카드 1": "Council Hub v9.5 card 1",
"Council Hub v9.5 카드 2": "Council Hub v9.5 card 2",
"Council Hub v9.5 카드 3": "Council Hub v9.5 card 3",
"Council Hub v9.5 카드 4": "Council Hub v9.5 card 4",
"Council Hub v9.5 카드 5": "Council Hub v9.5 card 5",
"Council Hub v9.5 카드 6": "Council Hub v9.5 card 6",
"Council Hub v9.5 카드 7": "Council Hub v9.5 card 7",
"Council Hub v9.5 카드 8": "Council Hub v9.5 card 8",
"Council Hub는 기록관리 조직을 닮은 41명의 AI 에이전트(5개 그룹)를 세워 토론시킵니다. 발언마다 LLM을 라우팅하고, 히스토리를 전문 보존하며, 토론이 끝나면 점수·요약·비교를 남깁니다. 프론트 8,600줄 · 백엔드 3,400줄 · API 100개.": "Council Hub seats 41 AI agents in five groups modelled on a records-management organisation and sets them debating. Every remark is routed to an LLM, the history is preserved in full, and each debate ends with scores, a summary and a comparison. 8,600 lines of frontend · 3,400 lines of backend · 100 APIs.",
"GitHub 저장소": "GitHub repo",
"README 전문": "Full README",
"council-hub/ ├── backend/ # FastAPI · 모듈 21개 · 포트 8765 │ ├── main.py # 앱 진입점·라우터 │ ├── agents.py # 41명 정의 (5그룹) │ ├── debate.py # 4개 토론 모드 │ ├── llm_router.py # 멀티 LLM 라우팅 │ ├── context_manager.py │ └── .env.example # 키 자리표시자 ├── frontend/ # React + TypeScript (Vite) ├── docs/carousel/ # 인스타 캐러셀 8장 ├── MANUAL.md # 723줄 실행·API 레퍼런스 └── start.bat / start.sh": "council-hub/\n├── backend/            # FastAPI · 21 modules · port 8765\n│   ├── main.py         # app entry · routers\n│   ├── agents.py       # 41 agent definitions (5 groups)\n│   ├── debate.py       # 4 debate modes\n│   ├── llm_router.py   # multi-LLM routing\n│   ├── context_manager.py\n│   └── .env.example    # key placeholders\n├── frontend/           # React + TypeScript (Vite)\n├── docs/carousel/      # Instagram carousel · 8 cards\n├── MANUAL.md           # 723-line run and API reference\n└── start.bat / start.sh",
"cp .env.example .env # ANTHROPIC_API_KEY 등": "cp .env.example .env # ANTHROPIC_API_KEY etc.",
"npm run dev # Vite 개발 서버": "npm run dev # Vite dev server",
"© 2026 송창기 · 공개 아카이브 저장소": "© 2026 Changgi Song · public archive repository",
"간사단": "Secretariat",
"같은 세션에서 만든 소개 카드 (1080×1080)": "Intro cards built in the same session (1080×1080)",
"공개 전 전수 스캔 후 마스킹했습니다. backend/.env.example·.env.template에는 키 자리표시자만 있고 실제 키는 저장소에 없습니다. public 저장소입니다.": "Everything was scanned and masked before release. <code>backend/.env.example</code>·<code>.env.template</code> hold key placeholders only — no real keys are in the repository. This is a <b>public</b> repository.",
"공개 전 점검": "Pre-release check",
"관측성": "Observability",
"구분": "Category",
"구조": "Structure",
"구조와 규모": "Structure & scale",
"그룹": "Group",
"기능": "Features",
"기록물관리기관": "Records institutions",
"기록전문가": "Records specialists",
"매뉴얼 보기": "Read the manual",
"멀티 LLM 라우팅": "Multi-LLM routing",
"발언 점수화, 키워드·입장 분석, 토론 요약, 문서 내보내기.": "Score every remark, analyse keywords and stances, summarise the debate, export documents.",
"백엔드 + 프론트": "Backend + frontend",
"백엔드 모듈": "Backend modules",
"법그룹": "Legal group",
"변경 이력": "Change log",
"본문으로 건너뛰기": "Skip to content",
"분석·요약·내보내기": "Analysis · summary · export",
"세션 로그·관측성 모듈과 API 레퍼런스 723줄 매뉴얼 포함.": "Session log and observability modules, plus a 723-line manual with an API reference.",
"송창기": "Changgi Song",
"송창기 · Archive": "Changgi Song · Archive",
"쇼케이스 v1.0.0 · 최종 갱신 2026-12-08": "Showcase v1.0.0 · last updated 2026-12-08",
"수치": "Value",
"실측 규모": "Measured scale",
"실행": "Run",
"실행 안내": "How to run",
"에이전트": "agents",
"에이전트 → 그룹 → 전역 → 기본 순으로 Claude·GPT·Gemini·Grok·Solar 배정.": "Assignments resolve agent → group → global → default across Claude, GPT, Gemini, Grok and Solar.",
"에이전트 그룹": "Agent groups",
"이 낫다.": ".",
"이 페이지는 docs/의 정적 쇼케이스입니다. 저장소를 클론한 뒤 위 03 / GET STARTED의 명령과 README.md 절차를 그대로 따르면 됩니다.": "This page is the static showcase for <code>docs/</code>. Clone the repository, then follow the commands in <b>03 / GET STARTED</b> above and the <code>README.md</code> steps as written.",
"인스타그램 캐러셀 8장": "Instagram carousel · 8 cards",
"인원": "Members",
"자유 토론 · 옥스포드 · 소크라테스 · 패널 — 같은 안건도 다른 방식으로.": "Free debate, Oxford, Socratic and panel — the same agenda, argued differently.",
"저장소 · 문서": "Repository · Docs",
"저장소입니다.": "repository.",
"전문 보존 히스토리": "Full-fidelity history",
"제품군": "Products",
"조직을 닮은 에이전트 구성": "An agent roster shaped like an organisation",
"주요 섹션": "Main sections",
"줄": "lines",
"출처 · 고지": "Source · notice",
"코드·문서": "Code · docs",
"키는 backend/.env에만": "keys live only in backend/.env",
"토론 모드": "debate modes",
"포트폴리오": "Portfolio",
"프론트": "Frontend",
"한 명의 답보다,": "Better than one answer,",
"항목": "Item",
"히스토리를 줄이지 않고 보존해 세션을 이어서 재개.": "History is kept without trimming, so a session resumes where it stopped."
};
  var RULES = [];
  var TITLE_EN = "Council Hub v9.5 — 41-agent debate platform with four debate modes";
  var SITE_CSS = "";

  var KO = /[\uac00-\ud7af]/;
  var script = document.currentScript || document.querySelector('script[src*="i18n.js"]');
  var theme = (script && script.dataset && script.dataset.theme) || 'dark';
  var useBlocks = !(script && script.dataset && script.dataset.blocks === 'off');
  // Server-rendered React (Next.js) hydrates on load; touching the DOM before that
  // makes React throw removeChild errors. Sites set data-when="load" to translate after it.
  var whenLoad = !!(script && script.dataset && script.dataset.when === 'load') || window.__I18N_WHEN__ === 'load';

  var params;
  try { params = new URLSearchParams(location.search); } catch (e) { params = null; }

  /* ── 접속 환경 자동 언어 (2026-12-08) ──────────────────────────────────────
     우선순위: ① ?lang=ko|en  ② KO|EN 을 직접 눌러 저장한 localStorage  ③ 자동 판별.
     시간대가 Asia/Seoul 이거나 브라우저 언어가 ko* 이면 한국어, 그 외(해외 시간대 +
     비한국어 브라우저)면 영어. 외부 네트워크 요청 없음 — Intl·localStorage 만 쓴다. */
  var LKEY = 'ls-lang:' + (location.pathname.split('/')[1] || 'root');
  var qLang = '', savedLang = '';
  try { qLang = String((params && params.get('lang')) || '').toLowerCase(); } catch (e) { qLang = ''; }
  try { savedLang = String(localStorage.getItem(LKEY) || '').toLowerCase(); } catch (e) { savedLang = ''; }

  function autoLang() {
    try {
      var tz = '';
      try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { tz = ''; }
      var nl = ((navigator.languages && navigator.languages[0]) || navigator.language || '').toLowerCase();
      if (tz === 'Asia/Seoul' || nl.indexOf('ko') === 0) return 'ko';
    } catch (e) { /* noop */ }
    return 'en';
  }

  var LANG = (qLang === 'ko' || qLang === 'en') ? qLang
           : (savedLang === 'ko' || savedLang === 'en') ? savedLang
           : autoLang();
  var isEN = LANG === 'en';

  /* 자동으로 정한 언어도 주소에 반영한다 — 일부 앱 스크립트가 ?lang= 을 직접 읽어
     데이터 라벨·영문 스냅샷을 고르기 때문(예: regional-balance-finder·semi-dashboard).
     방문 기록을 늘리지 않도록 replaceState 로만 바꾼다. */
  if (!qLang) {
    try {
      var u0 = new URL(location.href);
      u0.searchParams.set('lang', LANG);
      history.replaceState(null, '', u0.pathname + (u0.search || '') + u0.hash);
    } catch (e) { /* noop */ }
  }

  /* KO|EN 을 직접 누르면 그 선택을 저장한다 — 해외에서도 한국어로 고정되고 다음 방문에도 유지된다 */
  document.addEventListener('click', function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest('.ls a[lang], #lang-switch a[lang]') : null;
    if (!a) return;
    var v = String(a.getAttribute('hreflang') || a.getAttribute('lang') || '').toLowerCase();
    if (v !== 'ko' && v !== 'en') return;
    try { localStorage.setItem(LKEY, v); } catch (e) { /* noop */ }
  }, true);

  function norm(s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  }
  function lookup(s) {
    var k = norm(s);
    if (!k || !KO.test(k)) return null;
    return Object.prototype.hasOwnProperty.call(DICT, k) ? DICT[k] : null;
  }

  /* Dynamic strings (counts, dates) — a short ordered rule list per site. */
  function ruleify(s) {
    if (!KO.test(s)) return null;
    var out = s;
    for (var i = 0; i < RULES.length; i++) {
      try { out = out.replace(new RegExp(RULES[i][0], RULES[i][1] || 'g'), RULES[i][2]); } catch (e) {}
    }
    return KO.test(out) || out === s ? null : out;
  }

  var ATTRS = ['placeholder', 'aria-label', 'title', 'alt', 'aria-description'];

  function applyAttrs(root) {
    var els = root.querySelectorAll('[placeholder],[aria-label],[title],[alt],[aria-description]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i], a, v, t;
      for (var j = 0; j < ATTRS.length; j++) {
        a = ATTRS[j]; v = el.getAttribute(a);
        if (!v || !KO.test(v)) continue;
        t = lookup(v) || ruleify(v);
        if (t != null) el.setAttribute(a, t);
      }
    }
  }

  function applyTextNodes(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var jobs = [], n, t, r;
    while ((n = walker.nextNode())) {
      if (!n.nodeValue || !KO.test(n.nodeValue)) continue;
      t = lookup(n.nodeValue);
      if (t != null) { jobs.push([n, t, 1]); continue; }
      r = ruleify(n.nodeValue);
      if (r != null) jobs.push([n, r, 0]);
    }
    for (var i = 0; i < jobs.length; i++) {
      if (!jobs[i][2]) { jobs[i][0].nodeValue = jobs[i][1]; continue; }
      var raw = jobs[i][0].nodeValue;
      var lead = (raw.match(/^\s*/) || [''])[0];
      var trail = (raw.match(/\s*$/) || [''])[0];
      jobs[i][0].nodeValue = lead + jobs[i][1] + trail;
    }
  }

  /* Block pass: a paragraph whose Korean text is split by inline markup (<b>, <br>, <em>)
     is matched as a whole against the dictionary. Interactive or media descendants are
     never replaced, so links, buttons, images and players keep working. */
  var BLOCK_SEL = 'h1,h2,h3,h4,h5,h6,p,li,td,th,summary,figcaption,dt,dd,blockquote,caption,label,span,div,strong,em,b,small';
  var GUARD = 'a,button,input,select,textarea,img,svg,video,iframe,audio,[role="button"],[onclick]';

  function applyBlocks(root) {
    var els = root.querySelectorAll(BLOCK_SEL), i, el, t;
    for (i = 0; i < els.length; i++) {
      el = els[i];
      if (el.children.length === 0) continue;
      if (!KO.test(el.textContent)) continue;
      // Only paragraphs that are *split* by inline markup (own text + element children)
      // are block-replaced. A container whose Korean all lives in one styled child
      // (e.g. <div class="ph"><i></i><b>실측 규모</b></div>) keeps its structure and is
      // translated at the text-node level instead.
      var ownKo = false;
      for (var cn = el.firstChild; cn; cn = cn.nextSibling) {
        if (cn.nodeType === 3 && KO.test(cn.nodeValue)) { ownKo = true; break; }
      }
      if (!ownKo) continue;
      t = lookup(el.innerText) || lookup(el.textContent) || ruleify(el.innerText);
      if (t == null) continue;
      // A block that contains links or buttons is replaced only when the EN edition
      // carries its own <a> markup (interactive parts would otherwise be lost).
      if (el.querySelector(GUARD) && t.indexOf('<a ') === -1) continue;
      el.innerHTML = t;
    }
  }

  function applyAll() {
    if (useBlocks) applyBlocks(document.body);
    applyTextNodes(document.body);
    applyAttrs(document.body);
    if (TITLE_EN && document.title !== TITLE_EN) document.title = TITLE_EN;
    document.documentElement.lang = 'en';
  }

  // ── Toggle pill ────────────────────────────────────────────────────────────
  var CSS = '' +
    '#lang-switch{position:fixed;left:12px;bottom:12px;z-index:2147483000;display:flex;align-items:center;' +
    'gap:2px;padding:3px;border-radius:999px;border:1px solid var(--ls-line);background:var(--ls-bg);' +
    '-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);box-shadow:0 6px 22px rgba(0,0,0,.28);' +
    'font:700 12px/1 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;' +
    'letter-spacing:.04em}' +
    '#lang-switch .ls-sep{width:1px;height:16px;background:var(--ls-line)}' +
    '#lang-switch a{display:inline-flex;align-items:center;justify-content:center;min-width:44px;height:44px;' +
    'border-radius:999px;color:var(--ls-dim);text-decoration:none;transition:background-color .18s,color .18s}' +
    '#lang-switch a:hover{color:var(--ls-ink);background:var(--ls-hover)}' +
    '#lang-switch a:focus-visible{outline:2px solid var(--ls-focus);outline-offset:2px}' +
    '#lang-switch a[aria-current="true"]{background:var(--ls-on);color:var(--ls-onink)}' +
    '#lang-switch[data-theme="dark"]{--ls-bg:rgba(16,20,30,.82);--ls-line:rgba(255,255,255,.18);--ls-ink:#f8fafc;' +
    '--ls-dim:#c8d1e0;--ls-hover:rgba(255,255,255,.10);--ls-on:#e2e8f0;--ls-onink:#0b1220;--ls-focus:#7dd3fc}' +
    '#lang-switch[data-theme="light"]{--ls-bg:rgba(255,255,255,.88);--ls-line:rgba(15,23,42,.16);--ls-ink:#0f172a;' +
    '--ls-dim:#3f4a5c;--ls-hover:rgba(15,23,42,.06);--ls-on:#0f172a;--ls-onink:#ffffff;--ls-focus:#0ea5e9}' +
    '@media print{#lang-switch{display:none}}';

  function hrefFor(lang) {
    var u;
    try { u = new URL(location.href); } catch (e) { return lang === 'en' ? '?lang=en' : '?'; }
    /* KO 도 ?lang=ko 로 남긴다 — 해외 접속자가 링크를 복사·북마크해도 한국어로 고정된다 */
    u.searchParams.set('lang', lang === 'en' ? 'en' : 'ko');
    return u.pathname + (u.search || '') + u.hash;
  }

  function buildToggle() {
    if (document.getElementById('lang-switch')) return;
    var st = document.createElement('style');
    st.textContent = CSS + SITE_CSS;
    document.head.appendChild(st);
    var box = document.createElement('div');
    box.id = 'lang-switch';
    box.setAttribute('data-theme', theme);
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', isEN ? 'Language' : '언어 / Language');
    box.innerHTML =
      '<a href="' + hrefFor('ko').replace(/"/g, '%22') + '" lang="ko" hreflang="ko"' + (isEN ? '' : ' aria-current="true"') + '>KO</a>' +
      '<span class="ls-sep" aria-hidden="true"></span>' +
      '<a href="' + hrefFor('en').replace(/"/g, '%22') + '" lang="en" hreflang="en"' + (isEN ? ' aria-current="true"' : '') + '>EN</a>';
    document.body.appendChild(box);
  }

  function start() {
    buildToggle();
    if (!isEN) return;
    applyAll();
    // dynamic content (React views, hub-nav, tab panels) — re-apply as it appears
    var pending = false;
    var obs = new MutationObserver(function () {
      if (pending) return;
      pending = true;
      setTimeout(function () { pending = false; applyAll(); }, 40);
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
    // Heavy dashboards stream panels in for several seconds after hydration; keep
    // sweeping for a while so no panel is left in the source language.
    var sweeps = 0;
    var timer = setInterval(function () {
      applyAll();
      if (++sweeps >= 30) clearInterval(timer);
    }, 400);
  }

  function boot() {
    var delay = Number((script && script.dataset && script.dataset.delay) || window.__I18N_DELAY__ || 0);
    if (delay > 0) setTimeout(start, delay);
    else start();
  }
  function afterLoad() {
    var d = Number((script && script.dataset && script.dataset.delay) || 150);
    setTimeout(start, d > 0 ? d : 150);
  }
  if (document.readyState === 'complete') { whenLoad ? afterLoad() : boot(); }
  else if (whenLoad) window.addEventListener('load', afterLoad);
  else if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
