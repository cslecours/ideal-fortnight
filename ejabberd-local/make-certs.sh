#!/bin/sh

set -eu

# Reference article : https://web.dev/articles/how-to-use-local-https

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
CERT_DIR="$SCRIPT_DIR/.certs"

if ! command -v mkcert >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    brew install mkcert
  else
    echo "Error: 'mkcert' is not installed. Install it from https://github.com/FiloSottile/mkcert and re-run." >&2
    exit 1
  fi
fi

mkdir -p "$CERT_DIR"
cd "$CERT_DIR"

mkcert -install

mkcert ideal-fortnight.example
mkcert conference.ideal-fortnight.example
mkcert proxy.ideal-fortnight.example
mkcert pubsub.ideal-fortnight.example
mkcert upload.ideal-fortnight.example
