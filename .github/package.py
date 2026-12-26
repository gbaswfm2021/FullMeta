import os, subprocess, shutil, sys, tarfile, zipfile
from pathlib import Path
win = os.name == "nt"
def run(*args):
    subprocess.run(args,check=True)
root = Path("FullMeta")
root.mkdir()
# Only ship the tagged source, excluding development links and automation.
# Preserve exact signed module bytes on Windows, independent of core.autocrlf.
subprocess.run(["git","-c","core.autocrlf=false","archive","--format=tar","-o","source.tar","HEAD"],check=True)
with tarfile.open("source.tar") as source:
    for member in source:
        if not member.isfile() or member.name.startswith((".agents/",".claude/",".github/")): continue
        if member.name.startswith(("projects/", "collection/research/projects/", "collections/research/projects/")):
            if member.name != "collections/research/projects/README.md":
                raise ValueError("Private project file in source archive")
        source.extract(member,root,filter="data")
with tarfile.open("runtime.tar") as tar:
    assert all(f.isfile() for f in tar)
    tar.extractall(root, filter="data")
rcwa=root/"collections/research/.rcwa/rcwa-rust"
manifest="collections/research/.rcwa/rcwa-rust/Cargo.toml"
for action in ("build","test"):
    run("cargo",action,"--locked","--release","--manifest-path",manifest)
binary="rcwa-engine.exe" if win else "rcwa-engine"
shutil.copy2(Path(os.environ["CARGO_TARGET_DIR"])/"release"/binary,rcwa)
for lib in ("core","operation_contracts"):
    name="fullmeta_"+lib+".dll" if win else "libfullmeta_"+lib+".so"
    shutil.copy2(next((root/"collections/research/.fem/.runtime").glob("*/release/"+name)),rcwa)
run("rustc","--edition","2021","-O",".github/launcher.rs","-o",root/("FullMeta.exe" if win else "fullmeta"))
# The kernel verifies module hashes via .metadata/dependencies.py even with indexing off.
run(sys.executable,"-m","pip","install","uv")
run("uv","python","install","3.12","--no-bin","--install-dir","py-runtime")
py=next(d for d in Path("py-runtime").glob("cpython-3.12.*") if d.is_dir())
runtime=root/".runtime-build/python"
shutil.copytree(py,runtime,symlinks=not win,ignore=shutil.ignore_patterns("__pycache__","*.pyc","site-packages","idlelib","test","tests","tkinter","ensurepip"))
python=runtime/("python.exe" if win else "bin/python3.12")
run(python,"-I","-B","-c","import hashlib,json,pathlib")
ray=root/"collections/research/.raytracing"
if win:
    run("powershell","-NoProfile","-ExecutionPolicy","Bypass","-File",ray/"solver/build.ps1")
else:
    build=Path("raybuild")
    build.mkdir()
    shutil.copy2(ray/"solver/RayTrace2D.cs",build)
    shutil.copy2(".github/RayJson.cs",build)
    (build/"raytrace2d.csproj").write_text("""<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup>
    <OutputType>Exe</OutputType><TargetFramework>net8.0</TargetFramework>
    <PublishSingleFile>true</PublishSingleFile><IncludeNativeLibrariesForSelfExtract>true</IncludeNativeLibrariesForSelfExtract>
    </PropertyGroup></Project>""")
    run("dotnet","publish",build,"-r","linux-x64","--self-contained","true","-c","Release","-o",ray/".runtime")
(root/"START-HERE.txt").write_text("""FullMeta 3.0.2 | Portable x64
Extract the entire folder into a writable location. Keep all hidden folders.
On Windows double-click FullMeta.exe. On Linux run ./fullmeta from a terminal.
Open http://127.0.0.1:9876/ if the browser does not open automatically.
Keep the terminal open. Use Ctrl+C to stop. Set FULLMETA_PORT to choose another port.
Back up collections/research/projects before replacing or upgrading this folder.

Includes the kernel, browser modules, portable Python for module verification,
FEM and Gerchberg-Saxton engines and ray tracer.
Advanced metadata indexing is disabled. PlotStudio Python rendering and external
Gmsh meshing dependencies are not bundled. RCWA includes acoustic and optical
1D and 2D scenarios. Local projects belong in collections/research/projects.
""")
archive=shutil.make_archive("FullMeta-v3.0.2-"+("windows-x64" if win else "linux-x64"), "zip" if win else "gztar", ".", "FullMeta")
shutil.unpack_archive(archive,"Extracted Test")
