#!/bin/bash
# ============================================================
# Council Hub v9.5 — 시작 스크립트
# ============================================================

set -e
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$SCRIPT_DIR/backend"
FRONTEND_DIR="$SCRIPT_DIR/frontend"

echo "⬡ Council Hub v9.5 시작"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

# .env 파일 확인
if [ ! -f "$BACKEND_DIR/.env" ]; then
    if [ -f "$BACKEND_DIR/.env.example" ]; then
        echo "⚠  .env 파일 없음 → .env.example 복사"
        cp "$BACKEND_DIR/.env.example" "$BACKEND_DIR/.env"
        echo "✏  $BACKEND_DIR/.env 에 API 키를 입력하세요."
        echo ""
    fi
fi

# Python 의존성 확인
echo "📦 Python 의존성 확인..."
cd "$BACKEND_DIR"
if ! python3 -c "import fastapi, anthropic" 2>/dev/null; then
    echo "   pip install -r requirements.txt 실행 중..."
    pip install -r requirements.txt -q
fi
echo "   ✓ 의존성 OK"

# 프론트엔드 빌드 확인
if [ ! -d "$FRONTEND_DIR/dist" ]; then
    echo "🔨 프론트엔드 빌드 중..."
    cd "$FRONTEND_DIR"
    npm install -q
    npm run build -q
    cd "$BACKEND_DIR"
    echo "   ✓ 빌드 완료"
fi

echo ""
echo "🚀 서버 시작: http://localhost:8765"
echo "   종료: Ctrl+C"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
python3 main.py
