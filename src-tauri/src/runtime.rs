//! Deploy only the verified embedded runtime. Never run a command, executable,
//! archive, or working directory supplied by the renderer.
use crate::storage::{digest, regular, Result, Store};
use serde_json::Value;
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{Cursor, Read, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use zip::ZipArchive;

const PAYLOAD: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/local-mcp.zip"));
const IO: &str = "无法准备内置 MCP，请检查本地文件权限和剩余空间。";
const BAD_RUNTIME: &str = "内置组件完整性校验未通过，未运行本地服务。";
const NO_OUTPUT: &str = "本地组件未返回有效结果，请刷新状态后重试。";
pub const CREATE_NO_WINDOW: u32 = 0x08000000;

pub fn allowed(action: &str) -> bool {
    matches!(
        action,
        "inspect"
            | "upgrade"
            | "test"
            | "install"
            | "uninstall"
            | "github"
            | "offline"
            | "check"
            | "update-skills"
            | "remove-skills"
            | "preference-on"
            | "preference-off"
    )
}

fn verify_dir(dir: &Path, fresh: bool) -> Result<()> {
    regular(dir)?;
    let mut zip = ZipArchive::new(Cursor::new(PAYLOAD)).map_err(|_| BAD_RUNTIME)?;
    let mut files = HashSet::new();
    let mut parents = HashSet::new();
    for idx in 0..zip.len() {
        let mut entry = zip.by_index(idx).map_err(|_| BAD_RUNTIME)?;
        let name = entry.enclosed_name().ok_or(BAD_RUNTIME)?;
        if entry.is_dir() || entry.size() > 32 * 1024 * 1024 {
            return Err(BAD_RUNTIME.into());
        }
        let file = dir.join(name);
        if !file.starts_with(dir) || !files.insert(file.clone()) {
            return Err(BAD_RUNTIME.into());
        }
        let parent = file.parent().ok_or(BAD_RUNTIME)?;
        for p in parent.ancestors().take_while(|&p| p != dir) {
            regular(p)?;
            parents.insert(p.to_owned());
        }
        if fresh {
            fs::create_dir_all(parent).map_err(|_| IO)?;
        }
        let mut data = Vec::new();
        entry.read_to_end(&mut data).map_err(|_| BAD_RUNTIME)?;
        if fresh {
            let mut output = File::create_new(&file).map_err(|_| IO)?;
            output.write_all(&data).map_err(|_| IO)?;
        } else {
            regular(&file)?;
            if fs::metadata(&file).map_err(|_| BAD_RUNTIME)?.len() != entry.size()
                || fs::read(file).map_err(|_| BAD_RUNTIME)? != data
            {
                return Err(BAD_RUNTIME.into());
            }
        }
    }
    for folder in std::iter::once(dir).chain(parents.iter().map(|p| p.as_path())) {
        for item in fs::read_dir(folder).map_err(|_| BAD_RUNTIME)? {
            let path = item.map_err(|_| BAD_RUNTIME)?.path();
            if !files.contains(&path) && !parents.contains(&path) {
                return Err(BAD_RUNTIME.into());
            }
        }
    }
    Ok(())
}

pub fn prepare(store: &Store) -> Result<PathBuf> {
    store.validate_path()?;
    let runtime = store.app_dir().join("runtime");
    regular(&runtime)?;
    fs::create_dir_all(&runtime).map_err(|_| IO)?;
    let hash = digest(PAYLOAD)[..20].to_ascii_uppercase();
    for attempt in 0..=5 {
        let target = runtime.join(if attempt == 0 {
            hash.clone()
        } else {
            format!("{hash}-{attempt}")
        });
        if target.try_exists().map_err(|_| IO)? {
            if verify_dir(&target, false).is_ok() {
                return Ok(target);
            }
            continue;
        }
        let staging = tempfile::Builder::new()
            .prefix("pending-")
            .tempdir_in(&runtime)
            .map_err(|_| IO)?;
        verify_dir(staging.path(), true)?;
        fs::rename(staging.path(), &target).map_err(|_| IO)?;
        return Ok(target);
    }
    Err(BAD_RUNTIME.into())
}

pub fn changes_profile(action: &str) -> bool {
    !matches!(action, "inspect" | "test" | "check")
}

pub fn run(store: &Store, action: &str, isolated: bool, review: Option<&str>) -> Result<Value> {
    if !allowed(action) {
        return Err("未知组件操作。".into());
    }
    let mut args = vec!["manage.py", action, store.provider.id()];
    if changes_profile(action) {
        let fingerprint = review
            .filter(|id| id.len() == 64 && id.bytes().all(|c| c.is_ascii_hexdigit()))
            .ok_or("请先刷新接入信息。")?;
        args.push(fingerprint);
    }
    let info = invoke(store, &args, isolated)?;
    if !info["codex"].is_string() || !info["current"].is_boolean() {
        return Err(NO_OUTPUT.into());
    }
    Ok(info)
}

fn invoke(store: &Store, args: &[&str], isolated: bool) -> Result<Value> {
    let dir = prepare(store)?;
    let mut proc = Command::new(dir.join("python.exe"));
    proc.current_dir(&dir)
        .args(["-I", "-B"])
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    if isolated {
        let sandbox = store.app_dir().parent().ok_or(IO)?;
        proc.env("CODEX_HOME", sandbox.join(".codex"))
            .env("HOME", sandbox)
            .env("USERPROFILE", sandbox)
            .env("LOCALAPPDATA", sandbox)
            .env("APPDATA", sandbox.join("Roaming"));
    }
    let output = proc.output().map_err(|_| NO_OUTPUT)?;
    if !output.status.success() || output.stdout.len() > 32768 {
        return Err(NO_OUTPUT.into());
    }
    let info: Value = serde_json::from_slice(&output.stdout).map_err(|_| NO_OUTPUT)?;
    if let Some(error) = info["error"].as_str() {
        return Err(error.to_owned());
    }
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_actions() {
        for v in [
            "restore",
            "test --anything",
            "update-12345",
            "../manage.py",
            "market",
            "migration.py",
            "migrate-data",
        ] {
            assert!(!allowed(v));
        }
        assert!(!allowed(&format!("update-{}", "a".repeat(40))));
        assert!(allowed("update-skills"));
        assert!(allowed("upgrade"));
    }

    #[test]
    fn stage_clean_copy_without_touching_modified_runtime() {
        let temp = tempfile::tempdir().unwrap();
        let store = Store::new(temp.path().join("test-app"));
        let dir = prepare(&store).unwrap();
        assert_eq!(prepare(&store).unwrap(), dir);
        fs::write(dir.join("server.py"), "user edit").unwrap();
        let second = prepare(&store).unwrap();
        assert_ne!(second, dir);
        assert_eq!(
            fs::read_to_string(dir.join("server.py")).unwrap(),
            "user edit"
        );
        fs::write(second.join("foreign.dll"), "marker").unwrap();
        assert_ne!(prepare(&store).unwrap(), second);
        assert!(run(&store, "test", true, None).unwrap()["message"]
            .as_str()
            .unwrap()
            .contains("5/5"));
    }
}
