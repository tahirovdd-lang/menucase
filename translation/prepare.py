"""Install the optional local translator without holding up the web server."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import urllib.request
import venv

ROOT = Path(os.environ.get("MENUCASE_DATA_DIR", "/app/data")) / "translator"
MODEL = ROOT / "madlad400-3b-mt-q2_k.gguf"
READY = ROOT / "ready-madlad-v1"
PYTHON = ROOT / "venv" / "bin" / "python"
URL = "https://huggingface.co/mtsdurica/madlad400-3b-mt-Q2_K-GGUF/resolve/main/madlad400-3b-mt-q2_k.gguf"
SHA256 = "05a7956426ec2b7492dc66b79730636d3e8157adaa35d4bfaf0b54ff880da4eb"


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def prepare():
    os.environ['OPENBLAS_NUM_THREADS'] = '1'
    os.environ['OMP_NUM_THREADS'] = '1'
    ROOT.mkdir(parents=True, exist_ok=True)
    READY.unlink(missing_ok=True)
    if not PYTHON.exists():
        venv.EnvBuilder(with_pip=True).create(ROOT / "venv")
    check = subprocess.run([str(PYTHON), "-c", "import llama_cpp; assert llama_cpp.__version__ == '0.3.28'"])
    if check.returncode:
        subprocess.run([
            str(PYTHON), "-m", "pip", "install", "--disable-pip-version-check",
            "--only-binary=:all:", "--extra-index-url", "https://abetlen.github.io/llama-cpp-python/whl/cpu",
            "llama-cpp-python==0.3.28",
        ], check=True, timeout=600)
    if not MODEL.exists() or digest(MODEL) != SHA256:
        temporary = MODEL.with_suffix(".part")
        try:
            with urllib.request.urlopen(URL, timeout=60) as response, temporary.open("wb") as output:
                checksum = hashlib.sha256()
                size = 0
                while chunk := response.read(1024 * 1024):
                    size += len(chunk)
                    if size > 1_200_000_000:
                        raise ValueError("Unexpected model size")
                    output.write(chunk)
                    checksum.update(chunk)
            if checksum.hexdigest() != SHA256:
                raise ValueError("Model checksum mismatch")
            temporary.replace(MODEL)
        finally:
            temporary.unlink(missing_ok=True)
    # Verify that the model can actually be opened and inference completes before
    # advertising readiness. This also catches incompatible CPU wheels and RAM limits.
    smoke = subprocess.run(
        [str(PYTHON), str(Path(__file__).with_name("worker.py"))],
        input='{"target":"en","texts":["Свежий салат"]}', text=True,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=45,
        env={**os.environ, "MENUCASE_MODEL_PATH": str(MODEL), "PYTHONUNBUFFERED": "1"},
    )
    if smoke.returncode or not any(json.loads(line).get("value","").strip() for line in smoke.stdout.splitlines()):
        raise RuntimeError("Local model startup or smoke translation failed; check RAM and CPU compatibility")
    READY.write_text("ready\n")
    print("MenuCase: local translator ready", flush=True)


if __name__ == "__main__":
    try:
        prepare()
    except Exception as error:
        print("MenuCase: local translator preparation failed: " + str(error), file=sys.stderr, flush=True)
        sys.exit(1)
