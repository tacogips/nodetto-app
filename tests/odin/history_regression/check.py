"""Run the production editor against capacity, allocation and resize histories."""
import json
import os
import re
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
os.chdir(root)
raven = Path(".raven/raven")
base = Path("tests/odin/history_regression")
spec = base / "spec/Diagram.qnt"
runner = base / "replay"

def run(*args, **kwargs):
    return subprocess.run(args, check=True, text=True, **kwargs)


def callback(out):
    value = os.environ.get("RAVEN_TRACE_DIR", "")
    traces = Path(value)
    if not value or not traces.is_absolute() or not traces.is_dir():
        raise RuntimeError("invalid Raven trace directory")
    random = sorted(traces.glob("*.itf.json"))
    if len(random) != 100:
        raise RuntimeError("unexpected Raven trace count")
    directed = [out / (name + "Test.itf.json") for name in ("resize", "releaseFailure", "retainedCapacity")]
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
            result = run("odin", "test", package, "-vet", "-o:" + mode, "-define:ODIN_TEST_FAIL_ON_BAD_MEMORY=true",
                         f"-out:{out / ('test-' + mode)}", capture_output=True)
            print(result.stdout, end="")
            print(result.stderr, end="")
            if not re.search(r"Finished [1-9][0-9]* tests?\b", result.stdout + result.stderr):
                raise RuntimeError(f"empty or incomplete Odin suite: {package}")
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


def main():
    argv = sys.argv[1:]
    if len(argv) == 2 and argv[0] == "--raven-replay-callback":
        callback(Path(argv[1]))
    elif argv == ["--raven-history-probe"]:
        out = Path(os.environ["RAVEN_RUN_DIR"])
        run(raven, "lean", "prove", base / "spec/Capacity.lean")
        run(raven, "quint", "check", spec)
        run("quint", "test", spec, "--backend", "rust", "--seed=12345", "--out-itf", out / "{test}.itf.json")
        run(raven, "quint", "test", spec, "safe", "100", "60", "12345", "--after-replay",
            sys.executable, "-B", str(Path(__file__).resolve()), "--raven-replay-callback", str(out),
            env=dict(os.environ, RAVEN_RUNNER=str(runner)))
    else:
        if argv:
            raise SystemExit("unexpected arguments")
        run(raven, "builds", "run", "--", sys.executable, "-B", str(Path(__file__).resolve()), "--raven-history-probe")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        sys.exit(exc.returncode if exc.returncode >= 0 else 128 - exc.returncode)
