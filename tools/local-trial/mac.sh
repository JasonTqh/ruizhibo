#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")/../.."
for runtime in "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin" /opt/homebrew/bin /usr/local/bin; do
  if [ -x "$runtime/node" ]; then export PATH="$runtime:$PATH"; break; fi
done
if ! command -v node >/dev/null 2>&1; then echo "本地验收需要 Node.js 22 或 24。"; exit 1; fi
exec node tools/local-trial/start.cjs "$@"
