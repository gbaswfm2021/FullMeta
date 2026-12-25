"""Short-lived SSH entrypoint. A detached child owns each training job."""
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]
JOBS = ROOT / ".compute" / "jobs"
def training_backend():
    # Only the remote host operator selects the installed backend.
    location = os.environ.get("FULLMETA_TRAINING_BACKEND", "")
    path = Path(location)
    if not path.is_absolute() or not (path / "train.py").is_file():
        raise ValueError("Configure FULLMETA_TRAINING_BACKEND with the directory containing train.py")
    return path


def save(path, obj):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(obj, allow_nan=False))
    temp.replace(path)


def status(folder):
    result = json.loads((folder / "status.json").read_text())
    if result["state"] in ("running", "queued") and time.time() - result["updated"] > 60:
        with (folder / "active").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                result.update(state="failed", message="Worker stopped before completion.")
            except BlockingIOError:
                pass
    return result


def run(folder):
    record = status(folder)

    def update(**fields):
        record.update(fields, updated=time.time())
        save(folder / "status.json", record)

    with (folder / "active").open("a") as active, (JOBS / "gpu").open("a") as gpu:
        fcntl.flock(active, fcntl.LOCK_EX)
        try:
            fcntl.flock(gpu, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            update(state="failed", message="Another FullMeta GPU job is active.")
            return
        try:
            update(state="running", message="Loading PyTorch")
            sys.path.insert(0, str(training_backend()))
            from train import train
            result = train(folder, record["stride"], record["epochs"], update)
            if (folder / "cancel").exists():
                raise InterruptedError
            save(folder / "result.json", result)
            update(state="complete", message="Prediction ready")
        except InterruptedError:
            update(state="cancelled", message="Stopped by user")
        except Exception as exc:
            update(state="failed", message=str(exc)[:600])
            raise


def dispatch(req):
    action = req["action"]
    if action == "probe":
        gpu = subprocess.check_output(["nvidia-smi", "--query-gpu=name,driver_version",
                                       "--format=csv,noheader"], text=True, timeout=8)
        return {"gpu": gpu.strip(), "root": str(ROOT)}
    if action == "start":
        training_backend()
    JOBS.mkdir(parents=True, exist_ok=True)
    if action == "list":
        files = sorted(JOBS.glob("*/status.json"), key=lambda p: p.stat().st_mtime, reverse=True)
        return {"jobs": [status(p.parent) for p in files[:25]]}
    if action == "start":
        if type(req["epochs"]) is not int or not 1 <= req["epochs"] <= 5000 or req["stride"] not in [2, 4, 8]:
            raise ValueError("Invalid training settings")
        python = ROOT / ".venv" / "bin" / "python"
        config = ROOT / ".compute" / "python"
        if config.exists():
            python = Path(config.read_text().strip()).expanduser()
        if not python.is_file():
            raise ValueError("Configure ~/FullMeta/.venv with CUDA PyTorch")
        folder = JOBS / uuid.uuid4().hex
        folder.mkdir()
        record = dict(id=folder.name, state="queued", updated=time.time(), created=time.time(),
                      epochs=req["epochs"], stride=int(req["stride"]), epoch=0, message="Submitted")
        save(folder / "status.json", record)
        with (folder / "worker.log").open("w") as log:
            subprocess.Popen([python, "-B", __file__, folder.name], start_new_session=True,
                             cwd=ROOT, stdin=subprocess.DEVNULL, stdout=log, stderr=log)
        return record
    if action not in ("status", "cancel") or not re.fullmatch("[0-9a-f]{32}", req["id"]):
        raise ValueError("Invalid job request")
    folder = JOBS / req["id"]
    record = status(folder)
    if action == "cancel" and record["state"] in ("queued", "running"):
        (folder / "cancel").touch()
    if record["state"] == "complete":
        record["result"] = json.loads((folder / "result.json").read_text())
    return record


if __name__ == "__main__":
    os.umask(0o077)
    if len(sys.argv) == 2 and re.fullmatch("[0-9a-f]{32}", sys.argv[1]):
        run(JOBS / sys.argv[1])
    else:
        try:
            print(json.dumps(dispatch(json.load(sys.stdin))))
        except Exception as exc:
            print(json.dumps({"error": str(exc)[:600]}))
