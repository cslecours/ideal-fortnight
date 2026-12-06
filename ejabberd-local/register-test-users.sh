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

DOMAIN="${XMPP_E2E_DOMAIN:-ideal-fortnight.example}"
ADMIN_USER="${XMPP_E2E_ADMIN_USER:-admin}"
ADMIN_PASS="${XMPP_E2E_ADMIN_PASS:-passw0rd}"
ALICE_USER="${XMPP_E2E_ALICE_USER:-alice}"
ALICE_PASS="${XMPP_E2E_ALICE_PASS:-alicepass}"
BOB_USER="${XMPP_E2E_BOB_USER:-bob}"
BOB_PASS="${XMPP_E2E_BOB_PASS:-bobpass}"

register_user() {
  USER="$1"
  PASS="$2"
  echo "Registering ${USER}@${DOMAIN}..."
  if [ "$RUNTIME" = "container" ]; then
    container exec ejabberd ejabberdctl register "$USER" "$DOMAIN" "$PASS" || true
  else
    docker exec ejabberd ejabberdctl register "$USER" "$DOMAIN" "$PASS" || true
  fi
}

register_user "$ADMIN_USER" "$ADMIN_PASS"
register_user "$ALICE_USER" "$ALICE_PASS"
register_user "$BOB_USER" "$BOB_PASS"
echo "Done."
