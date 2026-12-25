#!/bin/sh
# Use the same Gmsh geometry language version as the Windows bundle.
set -eu
cd "$(dirname "$0")"
root="$PWD/.runtime/linux"
dist="$root/gmsh-4.15.2"
mkdir -p "$root/release"
if [ ! -x "$dist/bin/gmsh" ]; then
    "${MICROMAMBA:-micromamba}" --no-rc create -y -c conda-forge -p "$dist" 'gmsh=4.15.2' --no-pyc
fi
version=$("$dist/bin/gmsh" -version 2>&1)
[ "$version" = 4.15.2 ] || { echo "Gmsh check failed: $version" >&2; exit 1; }
cat > "$root/release/gmsh.new" <<'EOF'
#!/bin/sh
set -eu
exec "$(dirname "$0")/../gmsh-4.15.2/bin/gmsh" "$@"
EOF
chmod +x "$root/release/gmsh.new"
mv "$root/release/gmsh.new" "$root/release/gmsh"
"$root/release/gmsh" -version
