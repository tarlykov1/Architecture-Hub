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
# actions/setup-python uses a tool-cache libpython outside the system loader
# paths; carry that runtime path without forwarding application environment.
local_py=(env -i PATH="$PATH" HOME="$temp/home" LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}"
  PYTHONPATH="$root/backend" DATABASE_URL="sqlite:///$temp/session.sqlite3")
qa_password="$("$py" -c 'import secrets; print("synthetic-pass-" + secrets.token_hex(24))')"
qa_secret="$("$py" -c 'import secrets; print(secrets.token_hex(32))')"
if ! qa_hash="$("${local_py[@]}" "$py" -c 'import secrets; from app.password_auth import make_password_hash; print(make_password_hash(secrets.token_hex(24)))' 2>/dev/null)"; then
  echo 'Synthetic session QA: password fixture setup failed.'
  exit 1
fi
if ! "${local_py[@]}" ARCH_HUB_QA_FIXTURE_DIR="$temp" ARCH_HUB_QA_PASSWORD="$qa_password" \
  "$py" "$root/scripts/seed_synthetic_qa_roles.py" >/dev/null 2>&1; then
  echo 'Synthetic session QA: named fixture setup failed.'
  exit 1
fi
"${local_py[@]}" ARCH_HUB_ACCESS_KEYS="{\"$key\":\"viewer\"}" \
  ARCH_HUB_LOGIN_PASSWORD_HASH="$qa_hash" ARCH_HUB_SESSION_SECRET="$qa_secret" \
  "$py" -m uvicorn app.main:app --host 127.0.0.1 --port 8012 >/dev/null 2>&1 &
api_pid=$!
env -i PATH="$PATH" HOME="$temp/home" VITE_API_TARGET=http://127.0.0.1:8012 \
  node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5182 --strictPort >/dev/null 2>&1 &
web_pid=$!
probe() { curl --noproxy '*' -fsS --max-time 2 -o /dev/null "$1" 2>/dev/null; }
api_ready=0
web_ready=0
for _ in {1..30}; do
  if ! kill -0 "$api_pid" 2>/dev/null; then
    echo 'Synthetic session QA: API fixture exited before readiness.'
    exit 1
  fi
  if ! kill -0 "$web_pid" 2>/dev/null; then
    echo 'Synthetic session QA: UI fixture exited before readiness.'
    exit 1
  fi
  api_ready=0
  web_ready=0
  probe http://127.0.0.1:8012/api/health && api_ready=1
  probe http://127.0.0.1:5182/ && web_ready=1
  if (( api_ready && web_ready )); then
    # Clean environment, with only the local browser install forwarded.
    env -i PATH="$PATH" HOME="$HOME" CI=1 \
      PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}" \
      ARCH_HUB_QA_VIEWER_KEY="$key" ARCH_HUB_QA_PASSWORD="$qa_password" ARCH_HUB_QA_OUTPUT="$temp/output" \
      node node_modules/@playwright/test/cli.js test --config=playwright.synthetic-auth.config.ts 2>/dev/null
    exit $?
  fi
  sleep 1
done
printf 'Synthetic session QA: fixture readiness timed out (API=%d, UI=%d).\n' "$api_ready" "$web_ready"
exit 1
