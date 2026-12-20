"""Print legacy directory histogram (helper for authoring inventory rules)."""
import collections
import subprocess

L = "29f34c14c196cafe52ee4da996920f050924f308"
out = subprocess.check_output(["git", "ls-tree", "-r", "--name-only", L]).decode().split("\n")[:-1]
c = collections.Counter()
for p in out:
    s = p.split("/")
    d = s[:-1]
    depth = 2 if s[0] in ("impl-plans", "design-docs", "docs", "examples", "formal", "test-fixtures", "crates") else 3
    c["/".join(d[:depth]) if d else "."] += 1
for k, v in sorted(c.items()):
    print(v, k)
