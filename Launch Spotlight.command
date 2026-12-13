#!/bin/zsh
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 16) ? 0 : 1)'; then
  echo 'Spotlight requires Node.js 22.16 or newer.'
  if [[ -t 0 ]]; then read -r '?Press Return to close.'; fi
  exit 1
fi
node server/launch-local.mjs
