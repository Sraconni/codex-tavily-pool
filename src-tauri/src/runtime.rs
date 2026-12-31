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
            | "test"
            | "install"
            | "install-prefer"
            | "uninstall"
            | "clean-runtime"
            | "github"
            | "offline"
            | "github-switch"
            | "offline-switch"
            | "check"
            | "finish"
            | "remove-skills"
            | "preference-on"
            | "preference-off"
    ) || action.strip_prefix("update-").is_some_and(|sha| {
        sha.len() == 40
            && sha
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    })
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
    regular(store.app_dir())?;
    regular(&store.root)?;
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

pub fn run(store: &Store, action: &str, isolated: bool) -> Result<Value> {
    if !allowed(action) {
        return Err("未知组件操作。".into());
    }
    if isolated && (action.ends_with("-switch") || action == "finish") {
        return Err("隔离开发环境不会卸载 Codex 的实际插件。".into());
    }
    let info = invoke(store, &["manage.py", action], isolated)?;
    if !info["codex"].is_string() || !info["current"].is_boolean() {
        return Err(NO_OUTPUT.into());
    }
    Ok(info)
}

// Only called before opening the main window, while the original manager mutex
// is held. No migration entry point is exposed to the renderer.
pub fn migrate(store: &Store, isolated: bool) -> Result<()> {
    const INVALID: &str = "无法核验本地数据或配置。请使用原 Windows 账户，检查数据目录和 Codex 配置后重试。\nCouldn’t verify the local data or configuration. Check both folders and your Codex profile under the original Windows account.";
    let previous = store.previous()?;
    let journal = store.app_dir().join(".migration.dpapi");
    for path in [store.app_dir(), &store.root, &previous, &journal] {
        regular(path).map_err(|_| INVALID)?;
    }
    if previous.try_exists().map_err(|_| INVALID)? || journal.try_exists().map_err(|_| INVALID)? {
        let old = Store { root: previous };
        old.open_vault().map_err(|_| INVALID)?;
        crate::usage::Cache::open(&old).map_err(|_| INVALID)?;
        let result = invoke(store, &["migration.py"], isolated).map_err(|_| INVALID)?;
        match result["migration"].as_str() {
            Some("done") => (),
            Some("busy") => return Err("旧数据正在使用。请完全退出 Codex 和旧版管理器，再重新打开本程序。\nThe old data is in use. Quit Codex and the previous manager completely, then reopen this app.".into()),
            Some("conflict") => return Err("新旧目录存在数据冲突，未自动合并。请核对 TavilyCodex 与新目录中的 data 后重试。\nConflicting data found. Check TavilyCodex and the new data folder before retrying. No automatic merge was performed.".into()),
            Some("config") => return Err("旧目录仍被其他服务引用，或本地 MCP 配置与安装记录不符。请核对原 CODEX_HOME 和 config.toml。\nAnother service uses the old folder, or the MCP entry differs from its installation record. Check CODEX_HOME and config.toml.".into()),
            Some("cleanup") => return Err("新数据已核验，旧文件尚未清理完毕。请退出 Codex，检查文件占用和权限，再重新打开本程序。\nNew data verified. Quit Codex, check file locks and permissions, then reopen this app to finish cleanup.".into()),
            _ => return Err(INVALID.into()),
        }
    }
    store.ensure().map_err(|_| INVALID.into())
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
        assert!(allowed(&format!("update-{}", "a".repeat(40))));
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
        assert!(run(&store, "test", true).unwrap()["message"]
            .as_str()
            .unwrap()
            .contains("5/5"));
    }
}
