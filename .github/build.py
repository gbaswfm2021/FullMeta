import os, subprocess, tarfile
from pathlib import Path
win = os.name == "nt"
suffix = ".exe" if win else ""
release = Path(os.environ["CARGO_TARGET_DIR"]) / "release"
research = "collections/research/"
fem = research + ".fem/.runtime/" + ("x86_64-pc-windows-gnu" if win else "linux") + "/release/"
with tarfile.open("runtime.tar", "w") as out:
    def add(src, dest):
        out.add(src, arcname=dest, recursive=False)
    for crate, name, dest in [
        (".kernel", "fullmeta-kernel", ".kernel/.runtime/native/release/"),
        (research + ".gerchbergsaxton/gs-rust", "gs-engine", research + ".gerchbergsaxton/gs-rust/"),
        (".core/core-rust", "fullmeta_core", fem),
        (".core/model-rust", "fullmeta_model", fem),
        (".core/operation-contracts-rust", "fullmeta_operation_contracts", fem),
        (research + ".fem/fem-rust", "fullmeta-fem", fem),
    ]:
        subprocess.run(["cargo","build","--locked","--release","--manifest-path",crate+"/Cargo.toml"], check=True)
        filename = name+suffix if "-" in name else (name+".dll" if win else "lib"+name+".so")
        add(release/filename, dest+filename)
    for name in ("core","model"):
        subprocess.run(["cargo","fetch","--locked","--manifest-path",f".core/{name}-rust/Cargo.toml"], check=True)
    subprocess.run(["node",".core/core-rust/build-wasm.mjs"], check=True)
    for name in ("core","model"):
        path = f".core/{name}-rust/wasm/fullmeta-{name}.wasm"
        add(path,path)
        add(path,research+".fem/js/runtime/wasm/fullmeta-"+name+".wasm")
