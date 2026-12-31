//! The MCP reads only "tokens". Metadata follows the WPF manager's v1 format so
//! paused keys and their counters survive edits, and v0 vaults upgrade on save.
use crate::{
    health::{self, Health, BUSY, DB},
    storage::{digest, now, seal, unseal, Result, Store, CHANGED, INVALID},
    usage::{Cache, Meter},
};
use rusqlite::TransactionBehavior;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use uuid::Uuid;
use zeroize::ZeroizeOnDrop;

pub const VAULT: &str = "pool.dpapi";
pub const MAX_KEYS: usize = 64;
const DUPLICATE: &str = "这把密钥已经存在，请勿重复添加。";
const CAPACITY: &str = "密钥库最多可保存 64 把密钥。";

pub fn uid() -> String {
    Uuid::new_v4().simple().to_string()
}

fn pool_id() -> String {
    uid()[..24].to_owned()
}

fn hex(s: &str) -> bool {
    s.bytes()
        .all(|v| v.is_ascii_digit() || (b'a'..=b'f').contains(&v))
}

#[derive(Clone, Deserialize, Serialize, ZeroizeOnDrop)]
#[serde(transparent)]
pub struct Token(pub String);

impl Token {
    pub fn valid(&self) -> bool {
        self.0.strip_prefix("tvly-").is_some_and(|s| {
            (16..=200).contains(&s.len())
                && s.bytes()
                    .all(|v| v.is_ascii_alphanumeric() || b"_.-".contains(&v))
        })
    }
}

#[derive(Deserialize, Serialize)]
struct Metadata {
    rid: String,
    name: String,
    disabled: Option<Token>,
    held: Option<[i64; 5]>,
    #[serde(default)]
    until: i64,
    reason: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct Document {
    id: String,
    tokens: Vec<Token>,
    manager: Option<Vec<Metadata>>,
    #[serde(default)]
    version: u8,
}

// Entry is deliberately not serializable. Only KeyView can go back to WebView2.
#[derive(Clone)]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub token: Token,
    pub enabled: bool,
    pub calls: [i64; 5],
    pub until: i64,
    pub reason: String,
}

impl Entry {
    fn new(name: String, token: Token, enabled: bool) -> Self {
        Self {
            id: uid(),
            name,
            token,
            enabled,
            calls: [0; 5],
            until: 0,
            reason: String::new(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyView {
    pub id: String,
    pub name: String,
    pub suffix: String,
    pub enabled: bool,
    pub calls: [i64; 5],
    pub until: i64,
    pub reason: String,
    pub meter: Option<Meter>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub revision: String,
    pub keys: Vec<KeyView>,
    pub next: [Option<String>; 5],
    pub global_until: i64,
    pub global_reason: String,
    pub stats_online: bool,
    pub wait_until: i64,
    pub cache_warning: bool,
    pub legacy: bool,
}

pub struct Vault {
    original: Option<Vec<u8>>,
    pub id: String,
    pub entries: Vec<Entry>,
}

fn validate(entries: &[Entry]) -> Result<()> {
    if entries.len() > MAX_KEYS {
        return Err(CAPACITY.into());
    }
    let mut ids = HashSet::new();
    let mut tokens = HashSet::new();
    for k in entries {
        if !k.token.valid() {
            return Err("请输入以 tvly- 开头的完整 Tavily API Key。".into());
        }
        if !tokens.insert(&k.token.0) {
            return Err(DUPLICATE.into());
        }
        if k.name.trim().is_empty()
            || k.name.encode_utf16().count() > 28
            || k.name.chars().any(char::is_control)
            || k.name.to_ascii_lowercase().contains("tvly-")
        {
            return Err("名称须为 1 至 28 个字符，请勿将密钥写入名称。".into());
        }
        if !(26..=32).contains(&k.id.len())
            || !hex(&k.id)
            || !ids.insert(&k.id)
            || k.calls.iter().any(|&v| v < 0)
        {
            return Err(INVALID.into());
        }
    }
    Ok(())
}

impl Vault {
    fn from_bytes(bytes: Option<Vec<u8>>) -> Result<Self> {
        let Some(raw) = &bytes else {
            return Ok(Self {
                original: None,
                id: pool_id(),
                entries: vec![],
            });
        };
        let doc: Document = unseal(raw)?;
        if doc.id.len() != 24 || !hex(&doc.id) || doc.version > 1 || doc.tokens.len() > MAX_KEYS {
            return Err(INVALID.into());
        }
        let mut entries = vec![];
        if let Some(manager) = doc.manager {
            let mut tokens = doc.tokens.into_iter();
            for m in manager {
                let enabled = m.disabled.is_none();
                let token = m.disabled.or_else(|| tokens.next()).ok_or(INVALID)?;
                let mut key = Entry::new(m.name, token, enabled);
                key.id = m.rid;
                if !enabled {
                    key.calls = m.held.unwrap_or_default();
                    key.until = m.until;
                    if key.until > now() {
                        key.reason =
                            health::reason(m.reason.as_deref().unwrap_or_default()).to_owned();
                    }
                }
                entries.push(key);
            }
            if tokens.next().is_some() {
                return Err(INVALID.into());
            }
        } else if doc.version == 0 {
            for (i, token) in doc.tokens.into_iter().enumerate() {
                let mut key = Entry::new(format!("密钥 {:02}", i + 1), token, true);
                key.id = format!("{}{:02x}", doc.id, i);
                entries.push(key);
            }
        } else {
            return Err(INVALID.into());
        }
        validate(&entries)?;
        Ok(Self {
            original: bytes,
            id: doc.id,
            entries,
        })
    }

    pub fn revision(&self) -> String {
        self.original.as_deref().map(digest).unwrap_or_default()
    }

    pub fn guard(&self, revision: &str) -> Result<()> {
        if self.revision() != revision {
            return Err(CHANGED.into());
        }
        Ok(())
    }
}

fn encode(id: String, entries: &[Entry]) -> Result<Vec<u8>> {
    let doc = Document {
        version: 1,
        id,
        tokens: entries
            .iter()
            .filter(|k| k.enabled)
            .map(|k| k.token.clone())
            .collect(),
        manager: Some(
            entries
                .iter()
                .map(|k| Metadata {
                    rid: k.id.clone(),
                    name: k.name.clone(),
                    disabled: (!k.enabled).then(|| k.token.clone()),
                    held: (!k.enabled).then_some(k.calls),
                    until: if k.enabled { 0 } else { k.until },
                    reason: (!k.enabled).then(|| k.reason.clone()),
                })
                .collect(),
        ),
    };
    seal(&doc)
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Change {
    Add {
        name: String,
        token: Token,
        enabled: bool,
    },
    Edit {
        id: String,
        name: String,
        token: Option<Token>,
        enabled: bool,
    },
    Toggle {
        id: String,
        enabled: bool,
    },
    Delete {
        id: String,
    },
    #[serde(skip)]
    Import {
        prefix: String,
        tokens: Vec<Token>,
    },
}

impl Change {
    fn apply(self, keys: &mut Vec<Entry>) -> Result<()> {
        match self {
            Self::Add {
                name,
                token,
                enabled,
            } => keys.push(Entry::new(name.trim().into(), token, enabled)),
            Self::Edit {
                id,
                name,
                token,
                enabled,
            } => {
                let key = keys.iter_mut().find(|k| k.id == id).ok_or(CHANGED)?;
                key.name = name.trim().into();
                key.enabled = enabled;
                if let Some(value) = token {
                    if value.0 != key.token.0 {
                        *key = Entry::new(key.name.clone(), value, enabled);
                    }
                }
            }
            Self::Toggle { id, enabled } => {
                keys.iter_mut().find(|k| k.id == id).ok_or(CHANGED)?.enabled = enabled;
            }
            Self::Delete { id } => {
                let pos = keys.iter().position(|k| k.id == id).ok_or(CHANGED)?;
                keys.remove(pos);
            }
            Self::Import { tokens, prefix } => {
                let mut n = 1;
                for token in tokens {
                    while keys.iter().any(|k| k.name == format!("{prefix} {n:02}")) {
                        n += 1;
                    }
                    keys.push(Entry::new(format!("{prefix} {n:02}"), token, true));
                    n += 1;
                }
            }
        }
        validate(keys)
    }
}

impl Store {
    pub fn open_vault(&self) -> Result<Vault> {
        Vault::from_bytes(self.get(VAULT)?)
    }

    pub fn snapshot(&self) -> Result<Snapshot> {
        let mut vault = self.open_vault()?;
        let revision = vault.revision();
        let stats = if self.root.join(DB).try_exists().unwrap_or(true) {
            self.database(false).and_then(|mut conn| {
                let tx = conn.transaction().map_err(|_| BUSY)?;
                Health::read(&tx, &vault.id, &mut vault.entries).map_err(|_| BUSY.into())
            })
        } else {
            Ok(Health::default())
        };
        let stats_online = stats.is_ok();
        let health = stats.unwrap_or_default();
        let next = if stats_online {
            health.next(&vault.entries)
        } else {
            Default::default()
        };
        let cache = Cache::open(self);
        let cache_warning = cache.is_err();
        let mut cache = cache.unwrap_or_default();
        let keys = vault
            .entries
            .into_iter()
            .map(|k| {
                let len = k.token.0.len();
                KeyView {
                    meter: cache.items.remove(&k.id),
                    id: k.id,
                    name: k.name,
                    suffix: k.token.0[len - 4..].into(),
                    enabled: k.enabled,
                    until: k.until,
                    reason: k.reason,
                    calls: k.calls,
                }
            })
            .collect();
        Ok(Snapshot {
            keys,
            revision,
            next,
            stats_online,
            global_until: health.global_until,
            global_reason: health.global_reason,
            wait_until: cache.wait_until(),
            cache_warning,
            legacy: self.previous()?.join("server.py").is_file()
                && !self.root.join("mcp-install.dpapi").exists()
                && !self.root.join("mcp-switch.dpapi").exists(),
        })
    }

    pub fn change(&self, revision: &str, change: Change) -> Result<Snapshot> {
        let mut vault = self.open_vault()?;
        vault.guard(revision)?;
        self.ensure()?;
        let mut conn = self.database(true)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| BUSY)?;
        if self.get(VAULT)? != vault.original {
            return Err(CHANGED.into());
        }
        health::schema(&tx).map_err(|_| BUSY)?;
        let prior = Health::read(&tx, &vault.id, &mut vault.entries).map_err(|_| BUSY)?;
        let mut keys = vault.entries.clone();
        change.apply(&mut keys)?;
        let same = keys.iter().filter(|k| k.enabled).map(|k| &k.id).eq(vault
            .entries
            .iter()
            .filter(|k| k.enabled)
            .map(|k| &k.id));
        let id = if same {
            vault.id
        } else {
            let new = pool_id();
            prior
                .transfer(&tx, &new, &vault.entries, &keys)
                .map_err(|_| BUSY)?;
            new
        };
        let ciphertext = encode(id, &keys)?;
        // Only publish the new vault after its counter namespace is durable.
        // The old namespace stays intact even if the atomic replacement fails.
        tx.commit().map_err(|_| BUSY)?;
        self.replace(VAULT, vault.original.as_deref(), &ciphertext)?;
        let mut cache_warning = false;
        if let Ok(mut cache) = Cache::open(self) {
            let old = cache.items.len();
            cache.items.retain(|id, _| keys.iter().any(|k| k.id == *id));
            if old != cache.items.len() && cache.save(self).is_err() {
                cache_warning = true;
            }
        }
        let mut view = self.snapshot()?;
        view.cache_warning |= cache_warning;
        Ok(view)
    }

    pub fn prepare_import(&self, revision: &str, text: &str) -> Result<(Vec<Token>, usize)> {
        let vault = self.open_vault()?;
        vault.guard(revision)?;
        let mut seen: HashSet<_> = vault.entries.iter().map(|k| k.token.0.as_str()).collect();
        let mut tokens = Vec::new();
        let mut skipped = 0;
        for (idx, line) in text.lines().enumerate() {
            let raw = line.trim().trim_start_matches('\u{feff}').trim();
            if raw.is_empty() || raw.starts_with('#') {
                continue;
            }
            let token = Token(raw.to_owned());
            if !token.valid() {
                return Err(format!("第 {} 行不是完整密钥，未导入任何内容。", idx + 1));
            }
            if !seen.insert(raw) {
                skipped += 1;
                continue;
            }
            if seen.len() > MAX_KEYS {
                return Err(CAPACITY.into());
            }
            tokens.push(token);
        }
        if tokens.is_empty() {
            return Err(format!("没有可新增的密钥。已跳过 {skipped} 个重复项。"));
        }
        Ok((tokens, skipped))
    }
}
