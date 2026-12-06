# ⬡ Council Hub v9.5

41명의 AI 에이전트가 4가지 토론 모드로 대결하는 멀티에이전트 토론 플랫폼.
Claude · GPT · Gemini · Grok · Solar(Upstage) + 커스텀 프로바이더 지원.

## 빠른 시작

```bash
cd backend && pip install -r requirements.txt
cp .env.example .env   # API 키 입력
python main.py         # → http://localhost:8765
```

## 에이전트 (41명)

| 그룹 | 인원 |
|---|---|
| ⬡ Council | 12명 |
| ✦ 간사단 | 7명 |
| ⚖️ 법그룹 | 12명 |
| 📚 기록전문가 | 4명 |
| 🏛️ 기록물관리기관 | 6명 |

## 토론 모드

🗣️ 자유 토론 · ⚖️ 옥스포드 · 🔍 소크라테스 · 🎓 패널

## LLM 프로바이더

| | 환경변수 |
|---|---|
| 🟠 Claude | ANTHROPIC_API_KEY |
| 🟢 GPT | OPENAI_API_KEY |
| 🔵 Gemini | GEMINI_API_KEY |
| ⚫ Grok | GROK_API_KEY |
| ☀️ Solar | UPSTAGE_API_KEY |
| 🔧 커스텀 | UI에서 직접 추가 |

우선순위: 에이전트 개별 → 그룹 → 전역 → 기본(Claude)

## 엔드포인트: 97개

자세한 내용은 MANUAL.md 참조.
