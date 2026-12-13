#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"

if [ ! -d "frontend/dist" ]; then
  echo "Building frontend..."
  (cd frontend && npm install && npm run build)
fi

if [ ! -d "backend/.venv" ]; then
  echo "Creating Python venv..."
  python3 -m venv backend/.venv
  backend/.venv/bin/pip install -r backend/requirements.txt
fi

PORT="${PORT:-8000}"
echo "Starting KTV Sync Hub at http://localhost:$PORT"
echo "Tip: To share privately with friends for free, run in another terminal:"
echo "  cloudflared tunnel --url http://localhost:$PORT"
exec backend/.venv/bin/uvicorn backend.app.main:app --host 0.0.0.0 --port "$PORT"
