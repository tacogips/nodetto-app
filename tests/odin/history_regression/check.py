"""Run the production editor against capacity, allocation and resize histories."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

root = Path(__file__).resolve().parents[3]
os.chdir(root)
raven = Path(".raven/raven")
base = Path("tests/odin/history_regression")
spec = base / "spec/Diagram.qnt"
home = Path(subprocess.check_output([raven, "home"], text=True).strip()).resolve(strict=True)
out = Path(tempfile.mkdtemp(prefix="history.", dir=home))
runner = base / "replay"


def run(*args, **kwargs):
    return subprocess.run(args, check=True, text=True, **kwargs)


run(raven, "lean", "prove", base / "spec/Capacity.lean")
run(raven, "quint", "check", spec)
run("quint", "test", spec, "--backend", "rust", "--seed=12345", "--out-itf", out / "{test}.itf.json")
directed = [out / (name + "Test.itf.json") for name in ("resize", "releaseFailure", "retainedCapacity")]
result = run(raven, "quint", "test", spec, "safe", "100", "60", "12345",
             env=dict(os.environ, RAVEN_RUNNER=str(runner)), stdout=subprocess.PIPE)
print(result.stdout, end="")
directory = re.search(r"^ITF directory (.+) \(seed 12345\)$", result.stdout, re.M)
traces = Path(directory[1]).resolve(strict=True)
random = sorted(traces.glob("*.itf.json"))
if len(random) != 100 or not traces.is_relative_to(home):
    raise RuntimeError("unexpected Raven trace corpus")
bad = json.loads(directed[2].read_bytes())
failed = bad["states"][13]
if failed["status"] != "out_of_memory":
    raise RuntimeError("missing allocation failure witness")
failed["scene"]["timeline"][0]["#bigint"] = "-1"
wrong = out / "wrong.itf.json"
wrong.write_text(json.dumps(bad))
for mode in ("none", "speed"):
    binary = out / mode
    for package in ("odin/editor", "tests/shared_geometry", base):
        run("odin", "test", package, "-vet", "-o:" + mode, "-define:ODIN_TEST_FAIL_ON_BAD_MEMORY=true",
            f"-out:{out / ('test-' + mode)}")
    run("odin", "build", runner, "-vet", "-o:" + mode, f"-out:{binary}")
    run(binary, *directed, *random)
    invalid = subprocess.run([binary, wrong], text=True, capture_output=True)
    if invalid.returncode != 1 or "step 13 action up expected" not in invalid.stderr:
        raise RuntimeError(f"incorrect failure detection: {invalid.stderr}")
    print(mode, "matched 103 histories and rejected a lost entry on failed reserve")

probe = out / "config"
run("odin", "build", base / "config", "-vet", f"-out:{probe}")
for value, expected in ((None, 1000), ("0", 0), ("57", 57), ("1000", 1000), ("1001", 1000), ("bad", 1000)):
    env = os.environ.copy()
    env.pop("NODETTO_HISTORY_LIMIT", None)
    if value is not None:
        env["NODETTO_HISTORY_LIMIT"] = value
    if run(probe, env=env, capture_output=True).stdout.strip() != str(expected):
        raise RuntimeError(f"incorrect startup limit for {value!r}")
print("Checked six startup settings")
