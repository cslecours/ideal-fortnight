#!/bin/sh

set -eu

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$SCRIPT_DIR/database"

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

run_container() {
  if [ "$RUNTIME" = "container" ]; then
    container run "$@"
  else
    docker run "$@"
  fi
}

stop_container() {
  if [ "$RUNTIME" = "container" ]; then
    container stop "$@"
  else
    docker stop "$@"
  fi
}

remove_container() {
  if [ "$RUNTIME" = "container" ]; then
    container delete "$@"
  else
    docker rm "$@"
  fi
}

cleanup() {
  stop_container ejabberd >/dev/null 2>&1 || true
  remove_container ejabberd >/dev/null 2>&1 || true
}

trap cleanup EXIT

run_container --rm --name ejabberd -it \
  -v "$SCRIPT_DIR/ejabberd.yml:/opt/ejabberd/conf/ejabberd.yml" \
  -v "$SCRIPT_DIR/.certs:/opt/ejabberd/ideal-fortnight.example" \
  -v "$SCRIPT_DIR/database:/opt/ejabberd/database" \
  -p 5222:5222 \
  -p 5443:5443 \
  -p 1883:1883 \
  ghcr.io/processone/ejabberd live

