#!/usr/bin/env bash
set -euo pipefail

# LLMWand One-Liner Installer (Docker Compose)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/Danish9-tech/llmwand/main/scripts/install.sh | bash
# Optional overrides:
#   LLMWAND_DIR=~/llmwand PORT=4100 HOST_BIND=127.0.0.1

REPO_URL="${LLMWAND_REPO_URL:-https://github.com/Danish9-tech/llmwand.git}"
INSTALL_DIR="${LLMWAND_DIR:-$HOME/llmwand}"
PORT="${PORT:-4100}"
HOST_BIND="${HOST_BIND:-127.0.0.1}"

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: Docker is required. Install Docker Desktop or Docker Engine first."
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  echo "Error: git is required."
  exit 1
fi

echo "==> Installing LLMWand into $INSTALL_DIR"

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "==> Existing install found — updating repository (preserving .env and data/)"
  git -C "$INSTALL_DIR" pull --ff-only
else
  git clone "$REPO_URL" "$INSTALL_DIR"
fi

cd "$INSTALL_DIR"

if [ ! -f ".env" ]; then
  echo "==> Generating .env with random encryption key"
  if command -v openssl >/dev/null 2>&1; then
    ENC_KEY="$(openssl rand -hex 32)"
  else
    ENC_KEY="$(od -vAn -N32 -tx1 /dev/urandom | tr -d ' \n')"
  fi
  cat > .env <<EOF
ENCRYPTION_KEY=${ENC_KEY}
PORT=${PORT}
HOST_BIND=${HOST_BIND}
EOF
  chmod 600 .env
else
  echo "==> Keeping existing .env"
fi

echo "==> Building and starting LLMWand container..."
docker compose up -d --build

echo ""
echo "LLMWand is running!"
echo "Dashboard:  http://${HOST_BIND}:${PORT}"
echo "API Base:   http://${HOST_BIND}:${PORT}/v1"
echo "Logs:       cd \"$INSTALL_DIR\" && docker compose logs -f"
