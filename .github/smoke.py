import os,subprocess,time,sys,urllib.request,signal
from pathlib import Path
from playwright.sync_api import sync_playwright
win=os.name=="nt"
root=Path("Extracted Test/FullMeta").resolve()
research=root/"collections/research"
assert not (root/"projects").exists()
assert sorted((research/"projects").iterdir()) == [research/"projects/README.md"]
ray=research/".raytracing"
rcwa=research/".rcwa/rcwa-rust"/("rcwa-engine.exe" if win else "rcwa-engine")
operations=subprocess.check_output([rcwa,"--describe-operations"],timeout=20)
assert b"rcwa.studyRun" in operations,operations[:300]
def probe(path,args,expected):
    binary=next(research.glob(path+(".exe" if win else "")))
    result=subprocess.run([binary,*args],capture_output=True,timeout=20)
    assert expected in result.stdout+result.stderr,(binary,result)
probe(".fem/.runtime/*/release/fullmeta-fem",["--scenario-module"],b"requires a registered module")
probe(".gerchbergsaxton/gs-rust/gs-engine",[],b"run-study")
for wasm in (root/".core").glob("*/wasm/*.wasm"):
    assert wasm.read_bytes().startswith(b"\x00asm")
result=subprocess.run([ray/".runtime"/("raytrace2d.exe" if win else "raytrace2d"),"--trace",ray/"templates/lens-2d.json"],check=True,stdout=subprocess.PIPE)
assert b"raytrace" in result.stdout
exe=root/("FullMeta.exe" if win else "fullmeta")
p=subprocess.Popen([exe],env=dict(os.environ,FULLMETA_NO_BROWSER="1"),start_new_session=not win)
url="http://127.0.0.1:9876/"
try:
    for _ in range(80):
        assert p.poll() is None
        try:
            with urllib.request.urlopen(url,timeout=2) as f: assert b"loader.html" in f.read()
            break
        except OSError: time.sleep(.25)
    else: raise RuntimeError("Server failed to start")
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        page=browser.new_page()
        page.on("pageerror",lambda e:print("Page error",e))
        page.on("response",lambda r:print(r.status,r.url) if r.status>=400 else None)
        page.goto(url)
        page.wait_for_timeout(6000)
        text=page.locator("body").inner_text()
        print(ascii(page.title()),ascii(text[:600]))
        assert "loading editor" not in text.lower() and "workspace" in (text+page.title()).lower()
        assert page.locator("button").count()>1
        browser.close()
finally:
    if win: subprocess.run(["taskkill","/PID",str(p.pid),"/T","/F"])
    else: os.killpg(p.pid,signal.SIGTERM)
