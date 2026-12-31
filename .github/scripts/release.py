"""Prepare a GitHub release from a tested Windows build of the selected master commit."""
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import time
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import package

VERSION = package.VERSION
ARTIFACT = f"{package.NAME}-{VERSION}-windows-x64"
ASSETS = ROOT / "release-files"


def api(path, *flags):
    endpoint = "repos/" + os.environ["GITHUB_REPOSITORY"] + "/" + path
    return json.loads(subprocess.check_output(["gh", "api", endpoint, *flags]))


def output(key, value):
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as stream:
        print(f"{key}={value}", file=stream)


def notes(commit):
    text = (ROOT / ".github/releases" / f"{VERSION}.md").read_text(encoding="utf-8")
    heading, _, body = text.partition("\n")
    if not heading.startswith(f"# [{VERSION}] ") or not body.strip():
        raise ValueError(f"Expected a title for [{VERSION}] followed by release notes.")
    return heading[2:].strip(), body.strip().replace("{commit}", commit)


def available():
    refs = api(f"git/matching-refs/tags/{VERSION}")
    if any(ref["ref"] == f"refs/tags/{VERSION}" for ref in refs):
        raise RuntimeError(f"Tag {VERSION} already exists. It will not be moved.")
    pages = api("releases?per_page=100", "--paginate", "--slurp")
    if any(item["tag_name"] == VERSION for page in pages for item in page):
        raise RuntimeError(f"Release or draft {VERSION} already exists. Open it in Releases.")


def tested_build(commit):
    # A dispatch immediately after a push should wait for that build, not pay for a second one.
    repo = os.environ["GITHUB_REPOSITORY"]
    runs = api(f"actions/workflows/build.yml/runs?branch=master&head_sha={commit}")["workflow_runs"]
    for run in runs:
        if (run["event"] not in ("push", "workflow_dispatch") or run["head_sha"] != commit
                or run["head_branch"] != "master" or run["head_repository"]["full_name"] != repo):
            continue
        run_id = run["id"]
        while run["status"] != "completed":
            print(f"Waiting for {run['html_url']}", flush=True)
            time.sleep(30)
            run = api(f"actions/runs/{run_id}")
        if run["conclusion"] != "success":
            continue
        artifacts = api(f"actions/runs/{run_id}/artifacts")["artifacts"]
        if any(a["name"] == ARTIFACT and not a["expired"] for a in artifacts):
            print(f"Using {ARTIFACT} from {run['html_url']}")
            return run_id
    print(f"No reusable Windows build for {commit}. Starting Build & Test.")
    return ""


def verify_assets():
    files = {p.name: p for p in ASSETS.iterdir()}
    if set(files) != {*package.ASSETS, package.RECEIPT.name}:
        raise ValueError("Unexpected release files.")
    # The receipt travels only between jobs. Check it against this checkout
    # before selecting the two public assets by name.
    binary = files[package.BINARY.name]
    package.verify_build(binary, files[package.RECEIPT.name])
    if package.checked(files["SHA256SUMS"]).read_bytes() != package.checksums(binary).encode("ascii"):
        raise ValueError("Invalid checksums.")
    return {name: package.digest(files[name]) for name in package.ASSETS}


def verify_archive(data, kind, tracked):
    """Compare files, not compressed bytes or the tag-dependent archive prefix."""
    remaining = set(tracked)
    prefix = None

    def check(path, size, read):
        nonlocal prefix
        top, _, name = path.partition("/")
        if not top or top in (".", "..") or name not in remaining or prefix not in (None, top):
            raise ValueError(f"Unexpected {kind} entry: {path}")
        prefix = top
        expected = package.checked(ROOT / name)
        if size != expected.stat().st_size or read() != expected.read_bytes():
            raise ValueError(f"{kind} differs from the selected commit: {name}")
        remaining.remove(name)

    if kind == "zipball":
        with zipfile.ZipFile(BytesIO(data)) as archive:
            for entry in archive.infolist():
                if not entry.is_dir():
                    check(entry.filename, entry.file_size, lambda: archive.read(entry))
    elif kind == "tarball":
        with tarfile.open(fileobj=BytesIO(data), mode="r:gz") as archive:
            for entry in archive:
                if entry.isdir():
                    continue
                if not entry.isfile():
                    raise ValueError(f"Unexpected tar entry: {entry.name}")
                check(entry.name, entry.size, lambda: archive.extractfile(entry).read())
    else:
        raise ValueError("Unsupported source archive.")
    if remaining:
        raise ValueError(f"{kind} is missing {sorted(remaining)}")


def verify_sources(commit):
    if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip() != commit:
        raise ValueError("Checkout does not match the selected commit.")
    tracked = set(subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT).decode().split("\0")) - {""}
    missing = set(package.FILES) - tracked
    if missing:
        raise ValueError(f"Build inputs missing from Git: {sorted(missing)}")
    # GitHub generates the tag archives from this same tree when the draft
    # is published. No tag is created or moved during this read-only check.
    for kind in ("zipball", "tarball"):
        path = f"repos/{os.environ['GITHUB_REPOSITORY']}/{kind}/{commit}"
        data = subprocess.check_output(["gh", "api", path])
        verify_archive(data, kind, tracked)
        print(f"Verified {len(tracked)} files in the GitHub {kind}.")


def draft(commit, title, body):
    hashes = verify_assets()
    available()
    subprocess.run([
        "gh", "release", "create", VERSION, "--draft", "--target", commit,
        "--repo", os.environ["GITHUB_REPOSITORY"], "--title", title, "--notes-file", "-",
        *(str(ASSETS / name) for name in sorted(hashes)),
    ], input=body.encode("utf-8"), check=True)

    pages = api("releases?per_page=100", "--paginate", "--slurp")
    release, = [item for page in pages for item in page if item["tag_name"] == VERSION]
    uploaded = {asset["name"]: asset["digest"] for asset in release["assets"]}
    if (not release["draft"] or release["target_commitish"] != commit or release["name"] != title
            or release["body"].replace("\r\n", "\n").strip() != body
            or uploaded != {name: "sha256:" + value for name, value in hashes.items()}):
        raise RuntimeError("Draft verification failed. Inspect the release before publishing.")
    output("release_id", release["id"])
    print(f"Verified {len(uploaded)} assets for {VERSION} at {commit}.")


def main(action):
    if os.environ["GITHUB_REF"] != "refs/heads/master":
        raise RuntimeError("Only master may be released.")
    package.check_versions()
    commit = os.environ["GITHUB_SHA"]
    title, body = notes(commit)
    if action == "plan":
        available()
        verify_sources(commit)
        output("artifact", ARTIFACT)
        output("run_id", tested_build(commit))
    elif action == "draft":
        draft(commit, title, body)
    else:
        raise ValueError("Expected plan or draft.")


if __name__ == "__main__":
    main(sys.argv[1])
