//! A separate DPAPI vault per provider. Only enabled credentials are exposed
//! to its MCP server; stable random record IDs preserve health across reordering.
use crate::{
    health::{self, Activity, Health, BUSY, DB},
    provider::Provider,
    storage::{digest, seal, unseal, Result, Store, CHANGED, INVALID},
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
    pub fn valid(&self, provider: Provider) -> bool {
        let raw = self.0.as_str();
        let body = match provider {
            Provider::Tavily => raw.strip_prefix("tvly-").unwrap_or_default(),
            Provider::Exa if raw.to_ascii_lowercase().starts_with("tvly-") => return false,
            Provider::Exa => raw,
        };
        (16..=200).contains(&body.len())
            && body
                .bytes()
                .all(|v| v.is_ascii_alphanumeric() || b"_.-".contains(&v))
    }
}

#[derive(Deserialize, Serialize)]
struct Metadata {
    rid: String,
    name: String,
    #[serde(default)]
    team: String,
    disabled: Option<Token>,
}

#[derive(Deserialize, Serialize)]
struct Document {
    provider: Provider,
    id: String,
    tokens: Vec<Token>,
    manager: Vec<Metadata>,
    version: u8,
}

// Entry is deliberately not serializable. Only KeyView can go back to WebView2.
#[derive(Clone)]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub team: String,
    pub token: Token,
    pub enabled: bool,
    pub calls: Vec<i64>,
    pub until: i64,
    pub reason: String,
}

impl Entry {
    fn new(provider: Provider, name: String, token: Token, enabled: bool) -> Self {
        Self {
            id: uid(),
            team: String::new(),
            name,
            token,
            enabled,
            calls: vec![0; provider.channels().len()],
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
    pub team: String,
    pub suffix: String,
    pub enabled: bool,
    pub calls: Vec<i64>,
    pub until: i64,
    pub reason: String,
    pub meter: Option<Meter>,
    pub activity: Activity,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub provider: Provider,
    pub channels: &'static [&'static str],
    pub revision: String,
    pub keys: Vec<KeyView>,
    pub next: Vec<Option<String>>,
    pub global_until: i64,
    pub global_reason: String,
    pub stats_online: bool,
    pub wait_until: i64,
    pub cache_warning: bool,
}

pub struct Vault {
    original: Option<Vec<u8>>,
    pub id: String,
    pub entries: Vec<Entry>,
}

fn validate(provider: Provider, entries: &[Entry]) -> Result<()> {
    if entries.len() > MAX_KEYS {
        return Err(CAPACITY.into());
    }
    let mut ids = HashSet::new();
    let mut tokens = HashSet::new();
    for k in entries {
        if !k.token.valid(provider) {
            if provider == Provider::Exa {
                return Err("请输入完整的 Exa API Key。".into());
            }
            return Err("请输入以 tvly- 开头的完整 Tavily API Key。".into());
        }
        if !tokens.insert(&k.token.0) {
            return Err(DUPLICATE.into());
        }
        if (provider == Provider::Tavily && !k.team.is_empty())
            || k.team.encode_utf16().count() > 28
            || k.team.chars().any(char::is_control)
            || k.team.to_ascii_lowercase().contains("tvly-")
            || entries
                .iter()
                .any(|other| k.name.contains(&other.token.0) || k.team.contains(&other.token.0))
            || k.name.trim().is_empty()
            || k.name.encode_utf16().count() > 28
            || k.name.chars().any(char::is_control)
            || k.name.to_ascii_lowercase().contains("tvly-")
        {
            return Err("名称须为 1 至 28 个字符，请勿将密钥写入名称。".into());
        }
        if k.id.len() != 32
            || !hex(&k.id)
            || !ids.insert(&k.id)
            || k.calls.len() != provider.channels().len()
            || k.calls.iter().any(|&v| v < 0)
        {
            return Err(INVALID.into());
        }
    }
    Ok(())
}

impl Vault {
    fn from_bytes(provider: Provider, bytes: Option<Vec<u8>>) -> Result<Self> {
        let Some(raw) = &bytes else {
            return Ok(Self {
                original: None,
                id: pool_id(),
                entries: vec![],
            });
        };
        let doc: Document = unseal(raw)?;
        if doc.provider != provider
            || doc.id.len() != 24
            || !hex(&doc.id)
            || doc.version != 1
            || doc.tokens.len() > MAX_KEYS
        {
            return Err(INVALID.into());
        }
        let mut entries = Vec::with_capacity(doc.manager.len());
        let mut tokens = doc.tokens.into_iter();
        for m in doc.manager {
            let enabled = m.disabled.is_none();
            let token = m.disabled.or_else(|| tokens.next()).ok_or(INVALID)?;
            let mut key = Entry::new(provider, m.name, token, enabled);
            key.team = m.team;
            key.id = m.rid;
            entries.push(key);
        }
        if tokens.next().is_some() {
            return Err(INVALID.into());
        }
        validate(provider, &entries)?;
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

fn encode(provider: Provider, id: String, entries: &[Entry]) -> Result<Vec<u8>> {
    let doc = Document {
        provider,
        version: 1,
        id,
        tokens: entries
            .iter()
            .filter(|k| k.enabled)
            .map(|k| k.token.clone())
            .collect(),
        manager: entries
            .iter()
            .map(|k| Metadata {
                rid: k.id.clone(),
                team: k.team.clone(),
                name: k.name.clone(),
                disabled: (!k.enabled).then(|| k.token.clone()),
            })
            .collect(),
    };
    seal(&doc)
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Change {
    Add {
        #[serde(default)]
        team: String,
        name: String,
        token: Token,
        enabled: bool,
    },
    Edit {
        #[serde(default)]
        team: Option<String>,
        id: String,
        name: String,
        token: Option<Token>,
        enabled: bool,
    },
    Toggle {
        id: String,
        enabled: bool,
    },
    Move {
        id: String,
        position: usize,
    },
    SetNext {
        id: String,
        channel: String,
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
    fn apply(self, provider: Provider, keys: &mut Vec<Entry>) -> Result<()> {
        match self {
            Self::Add {
                team,
                name,
                token,
                enabled,
            } => {
                let mut key = Entry::new(provider, name.trim().into(), token, enabled);
                key.team = team.trim().into();
                keys.push(key);
            }
            Self::Edit {
                team,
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
                        let old_team = key.team.clone();
                        *key = Entry::new(provider, key.name.clone(), value, enabled);
                        key.team = old_team;
                    }
                }
                if let Some(t) = team {
                    key.team = t.trim().to_owned();
                }
            }
            Self::Move { id, position } => {
                if position >= keys.len() {
                    return Err(CHANGED.into());
                }
                let index = keys.iter().position(|k| k.id == id).ok_or(CHANGED)?;
                let key = keys.remove(index);
                keys.insert(position, key);
            }
            Self::SetNext { .. } => return Err(CHANGED.into()),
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
                    keys.push(Entry::new(
                        provider,
                        format!("{prefix} {n:02}"),
                        token,
                        true,
                    ));
                    n += 1;
                }
            }
        }
        validate(provider, keys)
    }
}

impl Store {
    pub fn open_vault(&self) -> Result<Vault> {
        Vault::from_bytes(self.provider, self.get(VAULT)?)
    }

    pub fn snapshot(&self) -> Result<Snapshot> {
        let mut vault = self.open_vault()?;
        let revision = vault.revision();
        let stats = if self.root.join(DB).try_exists().unwrap_or(true) {
            self.database(false).and_then(|mut conn| {
                let tx = conn.transaction().map_err(|_| BUSY)?;
                Health::read(&tx, self.provider, &vault.id, &mut vault.entries)
                    .map_err(|_| BUSY.into())
            })
        } else {
            Ok(Health::empty(self.provider))
        };
        let stats_online = stats.is_ok();
        let mut health = stats.unwrap_or_else(|_| Health::empty(self.provider));
        let next = if stats_online {
            health.next(&vault.entries)
        } else {
            vec![None; self.provider.channels().len()]
        };
        let cache = Cache::open(self);
        let cache_warning = cache.is_err();
        let mut cache = cache.unwrap_or_default();
        let keys = vault
            .entries
            .into_iter()
            .map(|k| {
                let len = k.token.0.len();
                let (until, reason) = health.effective_pause(&k);
                KeyView {
                    activity: health.activity.remove(&k.id).unwrap_or_default(),
                    team: k.team,
                    meter: cache.items.remove(&k.id),
                    id: k.id,
                    name: k.name,
                    suffix: k.token.0[len - 4..].into(),
                    enabled: k.enabled,
                    until,
                    reason,
                    calls: k.calls,
                }
            })
            .collect();
        Ok(Snapshot {
            provider: self.provider,
            channels: self.provider.channels(),
            keys,
            revision,
            next,
            stats_online,
            global_until: health.global_until,
            global_reason: health.global_reason,
            wait_until: cache.wait_until(),
            cache_warning,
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
        let prior =
            Health::read(&tx, self.provider, &vault.id, &mut vault.entries).map_err(|_| BUSY)?;
        if let Change::SetNext { id, channel } = change {
            prior.set_next(&tx, &vault.id, &vault.entries, &channel, &id)?;
            tx.commit().map_err(|_| BUSY)?;
            return self.snapshot();
        }
        let mut keys = vault.entries.clone();
        change.apply(self.provider, &mut keys)?;
        prior
            .reconcile(&tx, &vault.id, &vault.entries, &keys)
            .map_err(|_| BUSY)?;
        let ciphertext = encode(self.provider, vault.id, &keys)?;
        // Keep the same SQLite write lock used by the router throughout the
        // atomic replace. A router loaded before this edit checks the file
        // identity under that lock before it can claim a key.
        self.replace(VAULT, vault.original.as_deref(), &ciphertext)?;
        if tx.commit().is_err() {
            // Never overwrite a concurrent edit. Failed first writes keep the
            // encrypted vault and explicitly direct the user to re-check it.
            if let Some(previous) = vault.original {
                if self.replace(VAULT, Some(&ciphertext), &previous).is_ok() {
                    return Err(BUSY.into());
                }
            }
            return Err("密钥库已变化，统计保存失败。请刷新后核对密钥。".into());
        }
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
            if !token.valid(self.provider) {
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
