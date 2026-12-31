"""Prepare a GitHub release from a tested Windows build of the selected master commit."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import package

VERSION = package.VERSION
ARTIFACT = f"{package.NAME}-{VERSION}-windows-x64"
ASSETS = ROOT / "release-files"
FILES = (*package.PUBLIC, package.BINARY.name, package.NAME + "-source.zip")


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
    if set(files) != {*FILES, "SHA256SUMS"}:
        raise ValueError("Unexpected release files.")
    hashes = {name: package.digest(path) for name, path in files.items()}
    checks = "".join(f"{hashes[name]}  {name}\n" for name in sorted(FILES, key=str.casefold))
    if files["SHA256SUMS"].read_text(encoding="ascii") != checks:
        raise ValueError("Invalid checksums.")
    for name in package.PUBLIC:
        if hashes[name] != package.digest(ROOT / name):
            raise ValueError(f"Unexpected {name}.")
    with zipfile.ZipFile(files[package.NAME + "-source.zip"]) as archive:
        if archive.namelist() != [f"{package.NAME}/{name}" for name in package.FILES]:
            raise ValueError("Unexpected source file list.")
        for name in package.FILES:
            if archive.read(f"{package.NAME}/{name}") != (ROOT / name).read_bytes():
                raise ValueError(f"Source does not match the selected commit: {name}")
    return hashes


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
        output("artifact", ARTIFACT)
        output("run_id", tested_build(commit))
    elif action == "draft":
        draft(commit, title, body)
    else:
        raise ValueError("Expected plan or draft.")


if __name__ == "__main__":
    main(sys.argv[1])
