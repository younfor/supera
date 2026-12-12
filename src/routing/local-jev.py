"""Opt-in local scorer. Only the SuperA process writes requests to stdin."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import urllib.request

ROOT = Path(sys.argv[1])
BASE = "https://huggingface.co/mizchi/laya-multilingual-onnx/resolve/d9d003d543e63d6d3375c21d44624136bd1e0bad/"
FILES = [
    ("model.onnx", 646870871, "0b095e005a4c295cae74d47b7eb6931c369d48f5b720b45278d774165798310c"),
    ("tokenizer/tokenizer.json", 34363188, "609d8f4c067cd3950f88594c5a802616cea245823836ef5848ee4fc40aab5b6f"),
]


def send(**fields):
    print(json.dumps(fields, ensure_ascii=False), flush=True)


def digest(path):
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(chunk)
    return sha.hexdigest()


def download():
    total = sum(size for _, size, _ in FILES)
    done = 0
    for name, size, sha in FILES:
        dest = ROOT / Path(name).name
        if dest.is_file() and dest.stat().st_size == size and digest(dest) == sha:
            done += size
            continue
        with tempfile.TemporaryDirectory(dir=ROOT) as temp:
            target = Path(temp) / "download"
            send(state="download", progress=done * 100 // total, received=done, total=total)
            with urllib.request.urlopen(BASE + name, timeout=60) as source, target.open("wb") as out:
                if not source.url.startswith("https://"):
                    raise ValueError("insecure redirect")
                while True:
                    block = source.read(1024 * 1024)
                    if not block:
                        break
                    if out.tell() + len(block) > size:
                        raise ValueError("unexpected size")
                    out.write(block)
                    received = done + out.tell()
                    send(state="download", progress=received * 100 // total, received=received, total=total)
            send(state="verify")
            if target.stat().st_size != size or digest(target) != sha:
                raise ValueError("invalid file")
            target.replace(dest)
            done += size


def start():
    os.umask(0o077)
    ROOT.mkdir(parents=True, exist_ok=True)
    # This private, versioned directory is never on the user's Python path.
    deps = ROOT / ("edgejev-0.3.2-" + sys.implementation.cache_tag)
    if not deps.is_dir():
        send(state="install")
        with tempfile.TemporaryDirectory(dir=ROOT) as temp:
            stage = Path(temp) / "packages"
            uv = shutil.which("uv")
            cmd = ([uv, "--no-config", "pip", "install", "--python", sys.executable] if uv
                   else [sys.executable, "-I", "-m", "pip", "install", "--disable-pip-version-check", "--no-input"])
            subprocess.run(cmd + ["--target", str(stage), "--only-binary=:all:", "edgejev==0.3.2"],
                           stdout=subprocess.DEVNULL, check=True, timeout=240)
            stage.replace(deps)
    send(state="verify")
    download()
    send(state="loading")
    (ROOT / "edgejev.json").write_text(json.dumps({
        "backend": "laya", "onnx_file": "model.onnx", "model_name": "laya-multilingual",
        "pad_id": 0, "mask_id": 4, "cls_id": 2, "sep_id": 1, "max_len": 1024, "head_max_len": 512,
    }))
    sys.path.insert(0, str(deps))
    from edgejev import Agent
    import onnxruntime
    onnxruntime.disable_telemetry_events()
    return Agent(str(ROOT), threads=4, provider="cpu")


def cancel(_signum, _frame):
    raise SystemExit(0)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, cancel)
    agent = start()
    send(state="ready")
    for line in sys.stdin:
        query = json.loads(line)
        try:
            answer = agent.system_one(query["text"], {"route": query["route"]})["answers"]["route"]
        except Exception:
            answer = None
        send(id=query["id"], answer=answer)
