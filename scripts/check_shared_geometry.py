"""Check the bridge against both complete source modules, without copied definitions."""
from pathlib import Path
import subprocess
import os
import re
import tempfile

repo = Path(__file__).resolve().parents[1]
raven = repo / ".raven/raven"
home = subprocess.check_output([raven, "home"], cwd=repo, text=True).strip()
out = Path(tempfile.mkdtemp(prefix="geometry-", dir=os.environ.get("RAVEN_RUN_DIR", home)))
sources = [
    "formal/Nodetto/Overlap/Model.lean",
    "vendor/emaki/odin/diagram/proofs/Geometry.lean",
    "tests/shared_geometry/Bridge.lean",
]
model = out / "SharedGeometry.lean"
model.write_text("\n".join((repo / f).read_text() for f in sources))
subprocess.run([raven, "lean", "prove", model], cwd=repo, check=True)
for pkg in ("odin/viewport", "odin/editor", "tests/shared_geometry"):
    result = subprocess.run(["odin", "test", pkg, "-vet", f"-out:{out / Path(pkg).name}"],
                            cwd=repo, capture_output=True, text=True)
    print(result.stdout, end="")
    print(result.stderr, end="")
    if result.returncode != 0:
        raise SystemExit(f"odin test failed for {pkg} with status {result.returncode}")
    if not re.search(r"Finished [1-9][0-9]* tests?\b", result.stdout + result.stderr):
        raise RuntimeError(f"empty or incomplete Odin suite: {pkg}")
