#!/usr/bin/env bash
set -euo pipefail
if command -v brew >/dev/null 2>&1; then
  brew install ollama
else
  echo "Installing via official script from https://ollama.com/install.sh"
  curl -fsSL https://ollama.com/install.sh | sh
fi
