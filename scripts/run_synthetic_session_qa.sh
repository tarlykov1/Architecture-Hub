#!/usr/bin/env bash
# The signed-in checks may only run on a disposable, loopback-only fixture.
set -euo pipefail
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
py="$(command -v python)"
temp="$(mktemp -d)"
api_pid=''
web_pid=''
cleanup() {
  if [[ -n "$web_pid" ]]; then kill "$web_pid" 2>/dev/null || true; wait "$web_pid" 2>/dev/null || true; fi
  if [[ -n "$api_pid" ]]; then kill "$api_pid" 2>/dev/null || true; wait "$api_pid" 2>/dev/null || true; fi
  rm -rf -- "$temp"
}
trap cleanup EXIT
mkdir "$temp/home"
key="$("$py" -c 'import secrets; print("synthetic-qa-" + secrets.token_hex(24))')"
cd "$root/frontend"
# Fixed loopback ports; refuse to test against a previously running service.
if ! "$py" - <<'PYTHON'
import socket
with socket.socket() as api, socket.socket() as web:
    api.bind(("127.0.0.1", 8012))
    web.bind(("127.0.0.1", 5182))
PYTHON
then
  echo 'Synthetic session QA: loopback fixture ports unavailable.'
  exit 1
fi
env -i PATH="$PATH" HOME="$temp/home" PYTHONPATH="$root/backend" \
  DATABASE_URL="sqlite:///$temp/session.sqlite3" ARCH_HUB_ACCESS_KEYS="{\"$key\":\"viewer\"}" \
  "$py" -m uvicorn app.main:app --host 127.0.0.1 --port 8012 >/dev/null 2>&1 &
api_pid=$!
env -i PATH="$PATH" HOME="$temp/home" VITE_API_TARGET=http://127.0.0.1:8012 \
  node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5182 --strictPort >/dev/null 2>&1 &
web_pid=$!
for _ in {1..30}; do
  if ! kill -0 "$api_pid" "$web_pid" 2>/dev/null; then break; fi
  if curl --noproxy '*' -fsS --max-time 1 -o /dev/null http://127.0.0.1:8012/api/health 2>/dev/null &&
     curl --noproxy '*' -fsS --max-time 1 -o /dev/null http://127.0.0.1:5182/ 2>/dev/null; then
    # Clean environment, with only the local browser install forwarded.
    env -i PATH="$PATH" HOME="$HOME" CI=1 \
      PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}" \
      ARCH_HUB_QA_VIEWER_KEY="$key" ARCH_HUB_QA_OUTPUT="$temp/output" \
      node node_modules/@playwright/test/cli.js test --config=playwright.synthetic-auth.config.ts 2>/dev/null
    exit $?
  fi
  sleep 1
done
echo 'Synthetic session QA: isolated fixture did not start.'
exit 1
