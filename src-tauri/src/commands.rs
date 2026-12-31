use crate::{
    runtime,
    storage::{now, Result, Store, CHANGED},
    usage::{self, Cache},
    vault::{uid, Change, Snapshot, Token},
};
use serde::Serialize;
use std::{
    fs::File,
    io::Read,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard,
    },
};
use tauri::{async_runtime::spawn_blocking, State};
use tokio::sync::Notify;
use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
use zeroize::Zeroizing;

const FAILED: &str = "操作未完成，请刷新后重试。";

fn allowed_about_link(url: &str) -> bool {
    matches!(
        url,
        "https://github.com/Sraconni/codex-tavily-pool"
            | "https://github.com/kubai087/kubai-icons"
            | "https://icons.kubai.design/"
    )
}

// Let Windows open only the three HTTPS destinations shown in About and Credits.
// The renderer has no general shell or URL-opening permission.
#[tauri::command]
pub fn open_about_link(url: String) -> bool {
    if !allowed_about_link(&url) {
        return false;
    }
    let target: Vec<u16> = url.encode_utf16().chain([0]).collect();
    // SAFETY: Both strings are NUL-terminated and valid throughout this call.
    // ShellExecuteW returns an integer status, not a handle to close.
    let status = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            windows_sys::w!("open"),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    status as isize > 32
}

#[cfg(test)]
#[test]
fn only_about_links_can_open() {
    for url in [
        "https://github.com/Sraconni/codex-tavily-pool",
        "https://github.com/kubai087/kubai-icons",
        "https://icons.kubai.design/",
    ] {
        assert!(allowed_about_link(url));
        for suffix in ["/other", "?redirect=x", "#extra", "\0suffix"] {
            assert!(!allowed_about_link(&format!("{url}{suffix}")));
        }
    }
    for url in [
        "",
        "file:///sample",
        "https://github.com/another/project",
        "http://github.com/kubai087/kubai-icons",
        "https://icons.kubai.design.example/",
    ] {
        assert!(!allowed_about_link(url));
    }
}

#[derive(serde::Deserialize, Clone, Copy)]
pub enum Language {
    #[serde(rename = "zh-CN")]
    Chinese,
    #[serde(rename = "en")]
    English,
}

struct Pending {
    prefix: &'static str,
    receipt: String,
    revision: String,
    tokens: Vec<Token>,
}

pub struct Native {
    pub store: Store,
    isolated: bool,
    write: Mutex<()>,
    import: Mutex<Option<Pending>>,
    usage: Mutex<Option<Arc<Notify>>>,
    pub setting_up: Arc<AtomicBool>,
}

impl Native {
    pub fn new(store: Store, isolated: bool) -> Self {
        Self {
            store,
            isolated,
            write: Mutex::new(()),
            import: Mutex::new(None),
            usage: Mutex::new(None),
            setting_up: Arc::default(),
        }
    }

    fn write_lock(&self) -> Result<MutexGuard<'_, ()>> {
        self.write.lock().map_err(|_| FAILED.into())
    }

    fn save(&self, revision: &str, change: Change) -> Result<Snapshot> {
        let _lock = self.write_lock()?;
        if self.usage.lock().map_err(|_| FAILED)?.is_some() {
            return Err("请先停止用量检测。".into());
        }
        self.store.change(revision, change)
    }
}

#[derive(Serialize)]
pub struct Profile {
    data: String,
    isolated: bool,
}

#[tauri::command]
pub fn profile(app: State<'_, Native>) -> Profile {
    Profile {
        data: app.store.root.display().to_string(),
        isolated: app.isolated,
    }
}

#[tauri::command]
pub async fn snapshot(app: State<'_, Native>) -> Result<Snapshot> {
    let _lock = app.write_lock()?;
    app.store.snapshot()
}

#[tauri::command]
pub async fn change_key(
    app: State<'_, Native>,
    revision: String,
    change: Change,
) -> Result<Snapshot> {
    app.save(&revision, change)
}

#[derive(Serialize)]
pub struct Preview {
    receipt: String,
    count: usize,
    skipped: usize,
}

#[tauri::command]
pub async fn choose_import(
    window: tauri::Window,
    app: State<'_, Native>,
    revision: String,
    language: Language,
) -> Result<Option<Preview>> {
    *app.import.lock().map_err(|_| FAILED)? = None;
    let (title, filter, prefix) = match language {
        Language::Chinese => ("导入 Tavily 密钥", "UTF-8 文本文件", "密钥"),
        Language::English => ("Import Tavily keys", "UTF-8 text files", "Key"),
    };
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_title(title)
        .set_parent(&window)
        .add_filter(filter, &["txt"]);
    if app.isolated {
        // Isolated runs shouldn't enumerate the actual user's last-used folder.
        app.store.ensure()?;
        dialog = dialog.set_directory(app.store.app_dir().parent().ok_or(FAILED)?);
    }
    let file = dialog.pick_file().await;
    let Some(file) = file else { return Ok(None) };
    if !file
        .path()
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("txt"))
    {
        return Err("请选择 TXT 文本文件。".into());
    }
    let bytes = spawn_blocking(move || -> Result<_> {
        let mut bytes = Zeroizing::new(Vec::new());
        let reader = File::open(file.path()).map_err(|_| "无法打开所选文件。")?;
        reader
            .take(256 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "无法读取所选文件。")?;
        if bytes.len() > 256 * 1024 {
            return Err("文件超过 256 KB，请检查是否选对了文件。".into());
        }
        Ok(bytes)
    })
    .await
    .map_err(|_| FAILED)??;
    let text = std::str::from_utf8(&bytes).map_err(|_| "请将文件保存为 UTF-8 编码后重试。")?;
    let (tokens, skipped) = app.store.prepare_import(&revision, text)?;
    let receipt = uid();
    let count = tokens.len();
    *app.import.lock().map_err(|_| FAILED)? = Some(Pending {
        prefix,
        receipt: receipt.clone(),
        revision,
        tokens,
    });
    Ok(Some(Preview {
        receipt,
        count,
        skipped,
    }))
}

#[tauri::command]
pub async fn finish_import(
    app: State<'_, Native>,
    receipt: String,
    accept: bool,
) -> Result<Option<Snapshot>> {
    let pending = app
        .import
        .lock()
        .map_err(|_| FAILED)?
        .take()
        .ok_or(CHANGED)?;
    if receipt != pending.receipt {
        return Err(CHANGED.into());
    }
    if !accept {
        return Ok(None);
    }
    app.save(
        &pending.revision,
        Change::Import {
            prefix: pending.prefix.into(),
            tokens: pending.tokens,
        },
    )
    .map(Some)
}

struct InFlight<'a>(&'a Native);
impl Drop for InFlight<'_> {
    fn drop(&mut self) {
        if let Ok(mut running) = self.0.usage.lock() {
            *running = None;
        }
    }
}

#[derive(Serialize)]
pub struct Checked {
    snapshot: Snapshot,
    completed: bool,
}

#[tauri::command]
pub async fn check_key(app: State<'_, Native>, revision: String, id: String) -> Result<Checked> {
    let cancel = Arc::new(Notify::new());
    {
        let mut running = app.usage.lock().map_err(|_| FAILED)?;
        if running.is_some() {
            return Err("已有用量检测正在运行。".into());
        }
        *running = Some(cancel.clone());
    }
    let _active = InFlight(&app);
    let (token, mut cache) = {
        let _lock = app.write_lock()?;
        let vault = app.store.open_vault()?;
        vault.guard(&revision)?;
        let key = vault
            .entries
            .into_iter()
            .find(|k| k.id == id)
            .ok_or(CHANGED)?;
        let mut cache =
            Cache::open(&app.store).map_err(|_| "无法读取检测缓存，已停止发送请求。")?;
        if !cache.reserve(&app.store)? {
            return Ok(Checked {
                snapshot: app.store.snapshot()?,
                completed: false,
            });
        }
        (key.token, cache)
    };
    let (meter, wait) = tokio::select! {
        biased;
        _=cancel.notified()=>return Err(usage::STOPPED.into()),
        value=usage::query(&token)=>value?,
    };
    let _lock = app.write_lock()?;
    app.store.open_vault()?.guard(&revision)?;
    cache.items.insert(id, meter);
    if wait > 0 {
        cache.hold_until = now().saturating_add(wait);
    }
    cache.save(&app.store)?;
    Ok(Checked {
        snapshot: app.store.snapshot()?,
        completed: true,
    })
}

#[tauri::command]
pub fn stop_check(app: State<'_, Native>) {
    if let Ok(running) = app.usage.lock() {
        if let Some(cancel) = running.as_ref() {
            cancel.notify_one();
        }
    }
}

struct SetupGuard(Arc<AtomicBool>);
impl Drop for SetupGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[tauri::command]
pub async fn component(app: State<'_, Native>, action: String) -> Result<serde_json::Value> {
    if app.setting_up.swap(true, Ordering::AcqRel) {
        return Err("正在处理另一项组件操作，请稍候。".into());
    }
    let guard = SetupGuard(app.setting_up.clone());
    let store = app.store.clone();
    let isolated = app.isolated;
    spawn_blocking(move || {
        let _guard = guard;
        runtime::run(&store, &action, isolated)
    })
    .await
    .map_err(|_| FAILED)?
}
