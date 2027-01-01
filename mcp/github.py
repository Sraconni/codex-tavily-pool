"""Read-only, pinned official skill sources. No executable or plugin metadata is deployed."""

import http.client
import io
import json
import re
import ssl
import time
import urllib.error
import urllib.request
import zipfile

import server
from local_files import Issue, check

PIN = "7805c202e844e1542d54a2458dbcec8e08245eef"
VERSION = "2.4.3"
EXA_PIN = "54f2e2d196b21b4cfc6d6464aed220cdb7b16752"
NAMES = {"tavily-" + x for x in ("search", "sdk", "entity", "list", "monitor", "research")}
LICENSE_PATHS = {name + "/LICENSE" for name in NAMES}


def skill_licenses(data):
    # Keep the notice from the same revision as the Markdown, including offline installs.
    text = data.decode("utf-8-sig")
    if not text.strip() or "\x00" in text or len(data) > 65536:
        raise ValueError("Invalid Skills license")
    return {name: data for name in LICENSE_PATHS}


def fetch(url, limit):
    # Retry a single public GET, never an installation or a plugin operation.
    req = urllib.request.Request(url, headers={"User-Agent": "research-switch/" + server.VERSION})
    for attempt in range(2):
        try:
            opener = urllib.request.build_opener(server.NoRedirect())
            with opener.open(req, timeout=15) as stream:
                data = stream.read(limit + 1)
            check(len(data) <= limit, "GitHub 响应超出大小限制，未安装。")
            return data
        except urllib.error.HTTPError as error:
            error.close()
            if error.code in (403, 429):
                raise Issue("GitHub 限制了本次请求。请稍后再试，首次安装也可使用离线包。")
            if error.code not in (502, 503, 504):
                raise Issue(f"GitHub 返回 HTTP {error.code}，未安装。请检查网络后重试。")
        except (OSError, http.client.HTTPException) as error:
            reason = getattr(error, "reason", error)
            if isinstance(reason, ssl.SSLCertVerificationError):
                raise Issue("GitHub 证书验证失败。请检查系统时间和网络环境。")
            if not isinstance(
                reason, (TimeoutError, ConnectionError, ssl.SSLEOFError, http.client.IncompleteRead)
            ):
                break
        if not attempt:
            time.sleep(0.6)
    raise Issue("无法连接 GitHub 或响应异常。可稍后重试，首次安装也可以使用离线包。")


def latest(provider="tavily"):
    repo = "tavily-ai/skills" if provider == "tavily" else "exa-labs/exa-mcp-server"
    try:
        commit = json.loads(fetch("https://api.github.com/repos/" + repo + "/commits/main", 2097152))["sha"]
        check(re.fullmatch("[a-f0-9]{40}", commit), "GitHub 提交格式无效。")
        return commit
    except Issue:
        raise
    except Exception:
        raise Issue("无法确认官方提交，未修改本机 Skills。")


def snapshot(commit, baseline):
    check(re.fullmatch("[a-f0-9]{40}", commit), "GitHub 提交格式无效。")
    body = fetch("https://codeload.github.com/tavily-ai/skills/zip/" + commit, 4 * 1024 * 1024)
    actual = {}
    try:
        prefix = "skills-" + commit + "/"
        with zipfile.ZipFile(io.BytesIO(body)) as archive:
            if (
                len(archive.infolist()) > 1500
                or sum(f.file_size for f in archive.infolist()) > 24 * 1024 * 1024
            ):
                raise ValueError()
            manifest = json.loads(archive.read(prefix + ".codex-plugin/plugin.json"))
            version = manifest["version"]
            if manifest.get("name") != "tavily" or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
                raise ValueError()
            (license_file,) = [f for f in archive.infolist() if f.filename == prefix + "LICENSE"]
            if license_file.file_size > 65536:
                raise ValueError()
            actual.update(skill_licenses(archive.read(license_file)))
            for f in archive.infolist():
                if not f.filename.startswith(prefix + "skills/"):
                    continue
                rel = f.filename[len(prefix + "skills/") :]
                if not re.fullmatch(
                    r"(core|tasks|developers)/tavily-[a-z]+/(references/)?[A-Za-z0-9-]+\.md", rel
                ):
                    continue
                name = rel.split("/", 1)[1]
                skill = name.split("/")[0]
                if skill not in NAMES:
                    continue
                if name in actual or f.file_size > 300000:
                    raise ValueError()
                data = archive.read(f)
                text = data.decode("utf-8-sig")
                if "\x00" in text:
                    raise ValueError()
                if name.endswith("/SKILL.md") and not re.search(
                    r"(?m)^name:\s*" + skill + r"\s*$", text[:1600]
                ):
                    raise ValueError()
                actual[name] = data
            if not {n + "/SKILL.md" for n in NAMES} <= actual.keys():
                raise ValueError()
            if commit == PIN and actual != baseline:
                raise ValueError()
            return version, actual
    except Exception:
        raise Issue("官方技能包结构或校验结果不符，未修改现有文件。")


def exa_snapshot(baseline):
    base = "https://raw.githubusercontent.com/exa-labs/exa-mcp-server/" + EXA_PIN + "/"
    data = {
        "LICENSE": fetch(base + "LICENSE", 65536),
        "SKILL.md": fetch(base + "skills/search/SKILL.md", 65536),
    }
    check(data == baseline, "官方技能包结构或校验结果不符，未修改现有文件。")
    return data
