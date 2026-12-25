#!/bin/sh
# Linux source launcher. Keep the server in the foreground for service managers.
set -eu
cd "$(dirname "$0")"
port=${FULLMETA_PORT:-8765}
if [ "$#" -eq 2 ] && [ "$1" = --port ]; then
    port=$2
elif [ "$#" -ne 0 ]; then
    echo "Usage: sh launch.sh [--port 1-65535]" >&2
    exit 2
fi
case "$port" in
    *[!0-9]*|'') echo "Invalid port" >&2; exit 2 ;;
esac
if ! [ "$port" -ge 1 ] || ! [ "$port" -le 65535 ]; then
    echo "Invalid port" >&2
    exit 2
fi
if ! command -v cargo >/dev/null && [ -f "$HOME/.cargo/env" ]; then
    . "$HOME/.cargo/env"
fi
export CARGO="${CARGO:-$(command -v cargo)}"
if [ -z "$CARGO" ]; then echo "Install Rust and Cargo first." >&2; exit 1; fi
unset FULLMETA_KERNEL_TARGET_DIR
export FULLMETA_COMPUTE_HOSTS="${FULLMETA_COMPUTE_HOSTS-}"
export FULLMETA_LIMIT_STATIC_ROOTS=1
"$CARGO" fetch --locked --manifest-path .kernel/Cargo.toml
node .kernel/build-kernel-server.mjs
if [ ! -s .core/core-rust/wasm/fullmeta-core.wasm ] || [ ! -s .core/model-rust/wasm/fullmeta-model.wasm ]; then
    for crate in core model; do
        "$CARGO" fetch --locked --manifest-path ".core/$crate-rust/Cargo.toml"
    done
    node .core/core-rust/build-wasm.mjs
fi
mkdir -p applications
exec .kernel/.runtime/native/release/fullmeta-kernel --root "$PWD" --port "$port"
