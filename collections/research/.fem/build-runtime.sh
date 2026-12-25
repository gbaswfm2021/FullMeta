#!/bin/sh
set -eu
app=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
root=$app
while [ ! -f "$root/module.module" ]; do
    [ "$root" != / ] || exit 1
    root=$(dirname "$root")
done
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$app/.build/linux}"
export CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=32
for crate in "$root/.core/core-rust" "$root/.core/model-rust" "$root/.core/operation-contracts-rust" "$app/fem-rust"; do
    cargo build --release --locked -j "${CARGO_BUILD_JOBS:-12}" --manifest-path "$crate/Cargo.toml"
done
dest="${FULLMETA_STAGE_DIR:-$app/.runtime/linux/release}"
mkdir -p "$dest"
for file in fullmeta-fem libfullmeta_core.so libfullmeta_model.so libfullmeta_operation_contracts.so; do
    install -m 755 "$CARGO_TARGET_DIR/release/$file" "$dest/$file.new"
    mv "$dest/$file.new" "$dest/$file"
done
