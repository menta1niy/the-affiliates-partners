"""Package the pinned Partners web tree for the static-only verified installer.

Usage: python3 deployment/build-static-archive.py /tmp/partners-ui-release.tar.gz
Run from a clean checkout of the intended release commit. No backend changes.
"""

import hashlib
import io
import json
import re
import subprocess
import sys
import tarfile
from pathlib import Path


def build(archive_path: Path) -> tuple[str, str]:
    root = Path(__file__).resolve().parents[1]
    git = lambda *args: subprocess.check_output(
        ["git", *args], cwd=root, text=True
    ).strip()
    commit = git("rev-parse", "HEAD")
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("Invalid commit")
    if git("status", "--porcelain", "--untracked-files=no"):
        raise ValueError("Refusing archive from checkout with uncommitted tracked changes")
    paths = [root / path for path in git("ls-files", "web").splitlines()]
    if not paths or any(not p.is_file() for p in paths):
        raise ValueError("Incomplete tracked web source")
    files = {
        path.relative_to(root / "web").as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in paths
    }
    manifest = {
        "commit": commit,
        "theme": "rounded-float-amber-v3.2",
        "legal_version": json.loads(
            (root / "deployment/legal-approval.json").read_text("utf-8")
        )["version"],
        "files": files,
    }
    archive_path.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive_path, "w:gz") as tar:
        for path in paths:
            tar.add(path, arcname="web/" + path.relative_to(root / "web").as_posix(), recursive=False)
        data = (json.dumps(manifest, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8")
        info = tarfile.TarInfo("manifest.json")
        info.size = len(data)
        info.mode = 0o644
        tar.addfile(info, io.BytesIO(data))
    return commit, hashlib.sha256(archive_path.read_bytes()).hexdigest()


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    dest = Path(sys.argv[1]).resolve()
    sha, archive_sha = build(dest)
    print("STATIC_COMMIT=" + sha)
    print("STATIC_ARCHIVE=" + str(dest))
    print("STATIC_ARCHIVE_SHA256=" + archive_sha)
