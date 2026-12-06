#!/bin/sh

set -eu

RUNTIME="${1:-${CONTAINER_RUNTIME:-}}"
if [ -z "$RUNTIME" ]; then
  if command -v container >/dev/null 2>&1; then
    RUNTIME="container"
  elif command -v docker >/dev/null 2>&1; then
    RUNTIME="docker"
  else
    echo "Error: Neither Apple 'container' nor 'docker' was found on PATH." >&2
    exit 1
  fi
fi

if [ "$RUNTIME" != "container" ] && [ "$RUNTIME" != "docker" ]; then
  echo "Error: Unsupported runtime '$RUNTIME' (expected 'container' or 'docker')." >&2
  exit 1
fi

DOMAIN="${XMPP_E2E_DOMAIN:-ideal-fortnight.example}"
ADMIN_USER="${XMPP_E2E_ADMIN_USER:-admin}"
ADMIN_PASS="${XMPP_E2E_ADMIN_PASS:-passw0rd}"
ALICE_USER="${XMPP_E2E_ALICE_USER:-alice}"
ALICE_PASS="${XMPP_E2E_ALICE_PASS:-alicepass}"
BOB_USER="${XMPP_E2E_BOB_USER:-bob}"
BOB_PASS="${XMPP_E2E_BOB_PASS:-bobpass}"

exec_register() {
  if [ "$RUNTIME" = "container" ]; then
    container exec ejabberd ejabberdctl register "$1" "$2" "$3" 2>&1
  else
    docker exec ejabberd ejabberdctl register "$1" "$2" "$3" 2>&1
  fi
}

register_user() {
  USER="$1"
  PASS="$2"
  echo "Registering ${USER}@${DOMAIN}..."
  if OUTPUT=$(exec_register "$USER" "$DOMAIN" "$PASS"); then
    [ -n "$OUTPUT" ] && printf '%s\n' "$OUTPUT"
  elif printf '%s\n' "$OUTPUT" | grep -qi "already registered"; then
    echo "  ${USER}@${DOMAIN} already registered"
  else
    printf '%s\n' "$OUTPUT" >&2
    exit 1
  fi
}

register_user "$ADMIN_USER" "$ADMIN_PASS"
register_user "$ALICE_USER" "$ALICE_PASS"
register_user "$BOB_USER" "$BOB_PASS"
echo "Done."
