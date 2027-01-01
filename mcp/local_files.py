"""Conservative, compare-before-write operations for a single local Codex profile."""

import hashlib
import json
import os
import tempfile
import tomllib
from pathlib import Path

import server
import tomlkit


class Issue(Exception):
    """Only explicit, non-sensitive messages may be shown in the desktop UI."""


def check(ok, reason):
    if not ok:
        raise Issue(reason)


def safe(path):
    check(
        path.is_absolute()
        and not str(path).startswith("\\\\")
        and path.resolve() == path
        and not path.is_junction()
        and not path.is_symlink(),
        "目标目录包含链接或不是本机绝对路径，请确认文件位置。",
    )
    return path


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read(path):
    safe(path)
    try:
        with path.open("rb") as f:
            data = f.read(8 * 1024 * 1024 + 1)
    except FileNotFoundError:
        return None
    check(len(data) <= 8 * 1024 * 1024, "目标文件异常大，已停止操作。")
    return data


def put(path, original, new):
    if original == new:
        return
    check(read(path) == original, "文件已被其他程序修改，请刷新后重试。")
    if new is None:
        path.unlink()
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=".research-switch-", dir=safe(path.parent))
    tmp = Path(name)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(new)
            f.flush()
            os.fsync(f.fileno())
        check(read(path) == original, "文件已被其他程序修改，请刷新后重试。")
        if original is None:
            # Windows rename refuses to replace a file created after our read.
            os.rename(tmp, path)
        else:
            os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def commit(changes, verify=None):
    """Compensate only operations from this transaction, never external edits."""
    done, created = [], set()
    try:
        for path, original, new in changes:
            if original == new:
                continue
            for parent in path.parents:
                if parent.exists():
                    break
                created.add(parent)
            put(path, original, new)
            done.append((path, new, original))
        check(all(read(path) == new for path, _, new in changes), "文件已被其他程序修改，请刷新后重试。")
        if verify:
            verify()
            # A second writer can save during a subprocess handshake.
            check(all(read(path) == new for path, _, new in changes), "文件已被其他程序修改，请刷新后重试。")
    except Exception:
        failed = False
        for path, after, before in reversed(done):
            try:
                put(path, after, before)
            except Exception:
                failed = True
        for path in sorted(created, key=lambda p: len(p.parts), reverse=True):
            try:
                safe(path).rmdir()
            except (OSError, Issue):
                pass
        if failed:
            raise Issue("回滚时遇到外部修改或文件占用，请检查配置后重试。")
        raise


def cfg(data):
    try:
        text = (data or b"").decode("utf-8-sig")
        plain = tomllib.loads(text)
        doc = tomlkit.parse(text)
        check(doc.unwrap() == plain, "不兼容的 TOML 字段。")
        return doc
    except Exception as error:
        raise Issue("无法安全解析 config.toml，请先检查 TOML 语法。") from error


def dump(doc, old):
    new = tomlkit.dumps(doc).encode("utf-8")
    if (old or b"").startswith(b"\xef\xbb\xbf"):
        new = b"\xef\xbb\xbf" + new
    check(cfg(new).unwrap() == doc.unwrap(), "保存前校验失败，未修改配置。")
    return new


def encrypt(value):
    return server.protect(json.dumps(value, ensure_ascii=False).encode("utf-8"))


def state(raw, home, owner):
    if raw is None:
        return {}
    try:
        obj = json.loads(server.protect(raw, True))
    except Exception as error:
        raise Issue("无法读取加密记录，请使用原 Windows 账户。") from error
    check(
        obj.get("home") == str(home) and obj.get("owner") == owner,
        "记录属于另一处 Codex 配置或服务商，未更改任何文件。",
    )
    return obj
