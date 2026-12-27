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
"1080×1080 · 같은 편집 체계로 다시 그렸습니다.": "1080×1080, redrawn in the same editorial system.",
"19,771줄": "19,771 lines",
"41명 · 5그룹": "41 · 5 groups",
"41명 에이전트가 4가지 모드로 토론하는 멀티에이전트 플랫폼": "A multi-agent platform where 41 agents debate in four modes",
"4가지 토론 모드": "Four debate modes",
"4종": "4",
"5개 그룹 41명": "41 agents in five groups",
"5개 그룹 · 4개 토론 모드 · 멀티 LLM 라우팅": "Five groups · four debate modes · multi-LLM routing",
"8,691줄 · 모듈 19": "8,691 lines · 19 modules",
"9,567줄 · React 18": "9,567 lines · React 18",
"Claude 웹세션 산출물을 정리한 공개 아카이브입니다. 원본 저장소 changgi/council-hub, GitHub Pages의 docs/로 게시합니다.": "A public archive of Claude web-session output. Source repository changgi/council-hub, published from docs/ on GitHub Pages.",
"Council 12 · 간사단 7 · 법그룹 12 · 기록전문가 4 · 기록물관리기관 6.": "Council 12 · Secretariat 7 · Legal 12 · Records experts 4 · Archives institutions 6.",
"Council Hub v9.5": "Council Hub v9.5",
"Council Hub 카드 1": "Council Hub card 1",
"Council Hub 카드 2": "Council Hub card 2",
"Council Hub 카드 3": "Council Hub card 3",
"Council Hub 카드 4": "Council Hub card 4",
"Council Hub 카드 5": "Council Hub card 5",
"Council Hub 카드 6": "Council Hub card 6",
"Council Hub 카드 7": "Council Hub card 7",
"Council Hub 카드 8": "Council Hub card 8",
"Council Hub는 기록관리 조직을 닮은 41명의 AI 에이전트를 다섯 그룹으로 세워 토론시킵니다. 발언마다 LLM을 라우팅하고, 히스토리를 줄이지 않고 보존하며, 토론이 끝나면 점수·요약·비교를 남깁니다. 백엔드 8,691줄 · 프론트 9,567줄 · HTTP API 97개.": "Council Hub seats 41 AI agents in five groups modelled on a records-management organisation. Every turn routes to an LLM, history is preserved rather than trimmed, and each debate ends with scores, a summary and a comparison. Backend 8,691 lines · frontend 9,567 · 97 HTTP APIs.",
"GitHub 저장소": "GitHub repository",
"HTTP API": "HTTP APIs",
"README 전문": "Full README",
"backend/.env.example과 .env.template에는 자리표시자만 있고 실제 키는 저장소에 없습니다. 공개 전 전수 스캔 후 마스킹했으며 이 저장소는 public입니다.": "backend/.env.example and .env.template hold placeholders only; no real key is in the repository. Everything was scanned and masked before publication, and this repository is public.",
"v9.5 · 송창기 아카이브": "v9.5 · Changgi archive",
"© 2026 송창기 · 공개 아카이브 저장소": "© 2026 Changgi Song · public archive repository",
"간사단": "Secretariat",
"공개 아카이브 저장소": "Public archive repository",
"공개 전 점검": "Pre-release check",
"관측성": "Observability",
"구분": "Area",
"구조": "Structure",
"구조도 3장": "Architecture in three diagrams",
"구조와 규모": "Structure and scale",
"그룹": "Group",
"그룹": "Groups",
"기능": "Features",
"기록물관리기관": "Archives institutions",
"기록전문가": "Records experts",
"마흔한 명의 토론.": "than forty-one arguments.",
"매뉴얼 723줄": "723-line manual",
"매뉴얼 보기": "Read the manual",
"멀티 LLM 라우팅": "Multi-LLM routing",
"발언 점수화, 키워드·입장 분석, 토론 요약, 문서 내보내기.": "Turn scoring, keyword and stance analysis, debate summaries and document export.",
"백엔드": "Backend",
"백엔드와 프론트엔드": "Backend and frontend",
"법그룹": "Legal group",
"본문으로 건너뛰기": "Skip to content",
"분석·요약·내보내기": "Analysis, summary, export",
"세션 로그와 관측성 모듈, API 레퍼런스 723줄 매뉴얼을 갖췄습니다.": "Session logs, an observability module and a 723-line API reference in the manual.",
"송창기 · Archive": "Changgi Song · Archive",
"쇼케이스 v2.0.0 · 최종 갱신 2026-12-11": "Showcase v2.0.0 · last updated 2026-12-11",
"수치": "Value",
"실측 규모": "Measured scale",
"실행": "Run",
"실행 안내": "How to run",
"에이전트": "Agents",
"에이전트 → 그룹 → 전역 → 기본 순으로 Claude·GPT·Gemini·Grok·Solar를 배정합니다.": "Claude, GPT, Gemini, Grok and Solar assigned in the order agent → group → global → default.",
"에이전트 그룹": "Agent groups",
"이 페이지는 docs/의 정적 쇼케이스입니다. 저장소를 클론한 뒤 03의 명령과 MANUAL.md 절차를 그대로 따르면 됩니다.": "This page is the static showcase in docs/. Clone the repository, then follow the commands in 03 and the steps in MANUAL.md.",
"인스타그램 카드 8장": "Instagram cards · 8",
"인원": "Members",
"자리표시자만 남긴 키": "Nothing but placeholders",
"자유 토론 · 옥스포드 · 소크라테스 · 패널. 같은 안건도 다른 방식으로 다룹니다.": "Free debate, Oxford, Socratic and panel — the same agenda handled four different ways.",
"저장소 · 문서": "Repository · Docs",
"저장소 구조": "Repository",
"전문 보존 히스토리": "History kept whole",
"제품군 G3 · 교육·강연·미디어 — 멀티에이전트": "Suite G3 · Education & media — Multi-agent",
"제품군 지도 218점": "Product map · 218 entries",
"조직을 닮은 에이전트 구성": "An agent roster shaped like an organisation",
"주요 섹션": "Main sections",
"출처 · 고지": "Source · notice",
"코드·문서": "Code · docs",
"코드·문서 19,771줄 · 저장소 파일 53개": "19,771 lines of code and docs · 53 files",
"키는 backend/.env에만 둡니다.": "Keys live only in backend/.env.",
"터미널": "Terminal",
"토론 모드": "Debate modes",
"프론트엔드": "Frontend",
"한 명의 답보다,": "One answer is less",
"히스토리를 줄이지 않고 보존해 세션을 이어서 재개합니다.": "History is preserved rather than trimmed, so a session can resume where it stopped.",
/* 2026-12-15 첫 화면·실측·처리 위치·밝은 종이 추가 */
"실측": "Measured",
"로컬": "Local",
"로컬 실행": "Runs locally",
"밝은 종이": "Light paper",
"어두운 화면": "Dark screen",
"안건을 검토하는 담당자 · 다관점 토론 · v9.5": "For the people who review proposals · many viewpoints · v9.5",
"안건 하나를,": "One proposal,",
"마흔한 관점으로 먼저 읽습니다.": "read from forty-one sides first.",
"보고서·규정·정책 안건을 올리면, 기록관리 조직을 닮은": "Put up a report, a rule or a policy proposal and",
"41명 에이전트": "41 agents",
"가 다섯 그룹으로 나뉘어 토론합니다. 발언마다 모델을 라우팅하고 히스토리를 줄이지 않고 보존하며, 끝나면 점수·요약·찬반 비교를 남깁니다. 백엔드는 내 PC에서 돌고, 모델은 쓰는 사람의 키로 부릅니다.": "modelled on a records office, split into five groups, argue it through. Every speech is routed to a model, the history is kept without trimming, and scores, a summary and a for/against comparison are left at the end. The backend runs on your own PC; the model is called with your own key.",
"지금 하는 방식과 이 도구를 쓴 뒤의 방식": "The way it is done now, and the way it goes with this tool",
"지금": "Today",
"안건을 한 사람이 읽고 의견을 정리한다": "one person reads the proposal and writes the opinion up",
"여기서는": "Here",
"41명이 관점별로 발언하고 반대 의견도 같이 남는다": "41 speak from their own angle, and the objections stay on the record",
"회의 뒤에 누가 무슨 말을 했는지 다시 정리한다": "after the meeting, someone retypes who said what",
"발언·점수·요약이 세션 파일로 남는다": "speeches, scores and the summary stay as session files",
"모델을 바꾸려면 도구를 통째로 바꿔야 한다": "changing the model means changing the tool",
"에이전트·그룹마다 다른 모델을 배정한다": "each agent and group can be given a different model",
"수작업 소요 시간은 재지 않았습니다 — 위 비교는 과정 비교이고, 잰 숫자는 01 / 실측에만 적었습니다.": "Manual work time was not measured — the rows above compare steps; measured numbers live only in 01 / MEASURED.",
"01 / 실측": "01 / MEASURED",
"잰 것만 숫자로": "Only what was measured",
"표본·측정 조건·한계를 같이 적습니다. 못 잰 것은 못 잼이라고 적습니다.": "Sample, conditions and limits sit with every number. What could not be measured says so.",
"항목 · 표본/조건": "Item · sample/conditions",
"측정값": "Measured",
"한계 · 가정": "Limit · assumption",
"에이전트 구성": "Agent make-up",
"표본 · agents.py를 불러 그룹별로 셈": "Sample · agents.py loaded and counted per group",
"한계": "Limit",
"· 코드에 적힌 정의 기준이고, 실행 중 추가한 커스텀 에이전트는 빠졌습니다": "· counted from the definitions in code; agents added at runtime are not included",
"표본 · FastAPI 앱에 등록된 라우트를 셈": "Sample · routes registered on the FastAPI app, counted",
"97개": "97",
"· 기본 문서 라우트 4개를 뺀 수 — 라우트 수는 기능 수와 다릅니다": "· the four built-in document routes are excluded — a route count is not a feature count",
"백엔드 초기화": "Backend start-up",
"조건 · 이 PC에서 모듈 불러오기와 앱 생성 1회": "Conditions · one import and app build on this PC",
"8.1초": "8.1s",
"· 모델 키 없이 기동한 값 — 모델 호출 시간은 포함되지 않았습니다": "· measured with no model key, so no model call time is included",
"토론 품질": "Debate quality",
"표본 · 실제 안건과 실제 모델": "Sample · a real proposal and a real model",
"재지 않음": "Not measured",
"· 재사용 가능한 벤치마크가 없고, 재려면 모델 키와 표본 안건이 필요해 이번에 재지 않았습니다": "· there is no reusable benchmark yet, and it needs a model key and sample proposals, so it was not measured this time",
"라우팅 정확도": "Routing accuracy",
"표본 · DB에 임시로 3단 설정(에이전트1 · 그룹council · 전역)을 넣고 resolve 결과를 대조": "Sample · three levels set temporarily in the database (agent 1, group council, global), then the resolve results compared",
"5/5 일치": "5/5 match",
"· 모델 답변 품질이 아니라 「어느 설정이 이기는가」만 확인했습니다": "· this checks which setting wins, not the quality of the model's answers",
"로컬 모델 경로": "Local model path",
"조건 · 커스텀 공급자 base_url을 127.0.0.1:11434/v1로, OpenAI 호환 스텁 서버에 발언 1건 요청": "Conditions · a custom provider with base_url 127.0.0.1:11434/v1, one speech requested from an OpenAI-compatible stub server",
"1건 반환 · 0.45초": "1 returned · 0.45s",
"· 스텁 응답으로 경로와 왕복만 확인했습니다. 실제 로컬 모델의 발언 품질은 재지 않았습니다": "· the stub confirms the path and the round trip only; the quality of a real local model was not measured",
"좁은 화면 가로 넘침": "Narrow-screen overflow",
"조건 · 390×844 한 기기": "Conditions · one 390×844 device",
"· 여러 단말의 글꼴 크기·확대 설정은 재지 않았습니다": "· font sizes and zoom settings on other devices were not measured",
"측정일 2026-12-15 · 이 작업 환경(Linux, 파이썬 3.12) · 같은 저장소 커밋. 에이전트 수·라우트 수·초기화 시간은 명령을 그대로 다시 돌리면 같은 값이 나옵니다.": "Measured 2026-12-15 · this work environment (Linux, Python 3.12) · the same repository commit. Agent count, route count and start-up time come back the same when the commands are run again.",
"02 / 로컬": "02 / LOCAL",
"백엔드는 이 PC에서, 모델은 고른 곳에서": "The backend on this PC, the model where you point it",
"무엇이 로컬이고, 무엇을 밖에서 불러오는지": "What is local, and what is called from outside",
"PC 안에서 끝남": "Finishes on this PC",
"서버": "Server",
"백엔드가 127.0.0.1에서 돕니다 — 외부 서버 없음": "the backend listens on 127.0.0.1 — no external server",
"기록": "Records",
"세션·히스토리·점수가 로컬 DB와 파일에 남습니다": "sessions, history and scores stay in a local database and files",
"모델 선택": "Model choice",
"에이전트·그룹마다 공급자를 지정합니다": "a provider can be set per agent and per group",
"밖에서 부르는 것": "Called from outside",
"키가 있을 때만": "Only with a key",
"발언 생성": "Speech generation",
"고른 공급자의 모델 1회 호출 = 발언 1건": "one call to the chosen model = one speech",
"키": "Key",
"backend/.env에만 둡니다 — 브라우저로 나가지 않습니다": "it stays in backend/.env and never reaches the browser",
"로컬 모델": "Local model",
"커스텀 공급자에 127.0.0.1 주소를 넣으면 로컬 모델(Ollama·vLLM OpenAI 호환)로 같은 토론이 돕니다": "point a custom provider at a 127.0.0.1 address and the same debate runs on a local model (Ollama, vLLM, OpenAI-compatible)",
"망분리에서 쓰는 길": "The air-gap route",
"· 커스텀 공급자를 127.0.0.1의 로컬 모델로 두면 발언 생성도 PC 안에서 끝납니다. 다만 모델 가중치와 품질은 직접 준비해야 하고, 이 페이지는 아직 그 조합으로 토론 품질을 재지 않았습니다.": "· with the custom provider set to a local model on 127.0.0.1, even speech generation finishes inside the PC. The weights and their quality are yours to prepare, and this page has not yet measured debate quality in that setup.",
"이 페이지는 docs/의 정적 쇼케이스입니다. 저장소를 클론한 뒤 05의 명령과 MANUAL.md 절차를 그대로 따르면 됩니다.": "This page is the static showcase in docs/. Clone the repository and follow the commands in 05 and the steps in MANUAL.md.",
"실측 보기": "See the measurements",
};
  var RULES = [];
  var TITLE_EN = "Council Hub v9.5 — A multi-agent platform where 41 agents debate in four modes";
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
      el.innerHTML = t; // nextsast:ignore KR-GOV-KISA-1-04-XSS-001 — 정적 영문 번역 사전의 값(사용자 입력 아님)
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
    box.innerHTML = // nextsast:ignore KR-GOV-KISA-1-04-XSS-001 — 언어 토글 링크(같은 페이지 주소만 만든다)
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
