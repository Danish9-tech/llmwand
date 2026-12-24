#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "Starting LLMWand Middle Bridge..."
if command -v open >/dev/null 2>&1; then
  (sleep 2 && open "http://127.0.0.1:4100") &
elif command -v xdg-open >/dev/null 2>&1; then
  (sleep 2 && xdg-open "http://127.0.0.1:4100") &
fi

if [ -f "dist/server.js" ]; then
  exec node dist/server.js
else
  exec npm run start
fi
