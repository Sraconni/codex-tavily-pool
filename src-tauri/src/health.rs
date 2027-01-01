//! Stable random record IDs keep usage and pauses attached to a key across edits.
use crate::provider::Provider;
use crate::storage::{digest, now, regular, Result, Store};
use crate::vault::Entry;
use rusqlite::{params, Connection, OpenFlags, Transaction};
use serde::Serialize;
use std::{collections::HashMap, time::Duration};

pub const BUSY: &str = "无法读取最新轮询统计。请关闭占用统计文件的程序后重试。";
pub const DB: &str = "health.sqlite3";

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub last_used: i64,
    pub last_status: String,
    pub known_cost: f64,
    pub priced: i64,
}

pub struct Health {
    channels: &'static [&'static str],
    cursor: Vec<usize>,
    pub activity: HashMap<String, Activity>,
    team_pauses: HashMap<String, (i64, String)>,
    pub global_until: i64,
    pub global_reason: String,
}

pub fn reason(tag: &str) -> &str {
    match tag {
        "authentication"
        | "individual limit"
        | "plan or unconfirmed limit"
        | "paygo cap"
        | "rate limit"
        | "team limit"
        | "service unavailable" => tag,
        _ => "cooldown",
    }
}

impl Store {
    pub fn database(&self, write: bool) -> Result<Connection> {
        self.validate_path()?;
        let path = self.root.join(DB);
        regular(&path)?;
        for suffix in ["-wal", "-shm", "-journal"] {
            regular(&self.root.join(format!("{DB}{suffix}")))?;
        }
        let flags = if write {
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE
        } else {
            OpenFlags::SQLITE_OPEN_READ_ONLY
        };
        let conn = Connection::open_with_flags(path, flags | OpenFlags::SQLITE_OPEN_NOFOLLOW)
            .map_err(|_| BUSY)?;
        conn.busy_timeout(Duration::from_millis(if write { 1800 } else { 250 }))
            .map_err(|_| BUSY)?;
        conn.execute_batch("PRAGMA trusted_schema=OFF;")
            .map_err(|_| BUSY)?;
        Ok(conn)
    }
}

pub fn schema(tx: &Transaction<'_>) -> rusqlite::Result<()> {
    tx.execute_batch(include_str!("../../mcp/health.sql"))
}

impl Health {
    pub fn empty(provider: Provider) -> Self {
        let channels = provider.channels();
        Self {
            channels,
            cursor: vec![0; channels.len()],
            activity: HashMap::new(),
            team_pauses: HashMap::new(),
            global_until: 0,
            global_reason: String::new(),
        }
    }

    pub fn read(
        tx: &Transaction<'_>,
        provider: Provider,
        id: &str,
        entries: &mut [Entry],
    ) -> rusqlite::Result<Self> {
        let mut state = Self::empty(provider);
        let channels = state.channels;
        let mut stmt =
            tx.prepare("SELECT last_used,last_status,cost_nanos,priced FROM activity WHERE rid=?")?;
        for key in entries.iter_mut() {
            let mut rows = stmt.query([&key.id])?;
            if let Some(row) = rows.next()? {
                let status: String = row.get(1)?;
                state.activity.insert(
                    key.id.clone(),
                    Activity {
                        last_used: row.get::<_, i64>(0)?.max(0),
                        last_status: match status.as_str() {
                            "pending" if row.get::<_, i64>(0)? < now() - 310 => {
                                "unavailable".into()
                            }
                            "ok" | "partial" | "auth" | "budget" | "rate" | "denied"
                            | "bad_input" | "unavailable" | "pending" => status,
                            _ => String::new(),
                        },
                        known_cost: row.get::<_, i64>(2)?.max(0) as f64 / 1e9,
                        priced: row.get::<_, i64>(3)?.max(0),
                    },
                );
            }
        }
        if provider == Provider::Exa {
            let mut stmt = tx.prepare("SELECT team,until,tag FROM team_pauses WHERE until>?")?;
            let mut rows = stmt.query([now()])?;
            while let Some(row) = rows.next()? {
                state.team_pauses.insert(
                    row.get(0)?,
                    (
                        row.get::<_, f64>(1)?.ceil() as i64,
                        reason(&row.get::<_, String>(2)?).to_string(),
                    ),
                );
            }
        }
        let by_id: HashMap<_, _> = entries
            .iter()
            .enumerate()
            .map(|(index, k)| (k.id.clone(), index))
            .collect();
        let mut stmt = tx.prepare("SELECT channel,rid,calls FROM counts WHERE pool=?")?;
        let mut rows = stmt.query([id])?;
        while let Some(row) = rows.next()? {
            let channel: String = row.get(0)?;
            if let (Some(c), Some(&index)) = (
                channels.iter().position(|x| *x == channel),
                by_id.get(&row.get::<_, String>(1)?),
            ) {
                entries[index].calls[c] = row.get::<_, i64>(2)?.max(0);
            }
        }
        let mut stmt = tx.prepare("SELECT channel,rid FROM turns WHERE pool=?")?;
        let mut rows = stmt.query([id])?;
        while let Some(row) = rows.next()? {
            let channel: String = row.get(0)?;
            let rid: String = row.get(1)?;
            if let Some(c) = channels.iter().position(|x| *x == channel) {
                state.cursor[c] = entries
                    .iter()
                    .filter(|k| k.enabled)
                    .position(|k| k.id == rid)
                    .unwrap_or(0);
            }
        }
        let mut stmt = tx.prepare("SELECT rid,until,tag FROM pauses WHERE pool=? AND until>?")?;
        let mut rows = stmt.query(params![id, now()])?;
        while let Some(row) = rows.next()? {
            let rid: String = row.get(0)?;
            let until = row.get::<_, f64>(1)?.ceil() as i64;
            let tag = reason(&row.get::<_, String>(2)?).to_owned();
            if rid == "*" {
                state.global_until = until;
                state.global_reason = tag;
            } else if let Some(&index) = by_id.get(&rid) {
                entries[index].until = until;
                entries[index].reason = tag;
            }
        }
        Ok(state)
    }

    // Team cooldowns live independently of the vault order and apply to newly
    // added keys too. Never copy a team pause into a credential's health record.
    pub fn effective_pause(&self, key: &Entry) -> (i64, String) {
        if !self.team_pauses.is_empty() {
            if let Some((until, reason)) = self.team_pauses.get(&digest(key.team.as_bytes())) {
                if *until > key.until {
                    return (*until, reason.clone());
                }
            }
        }
        (key.until, key.reason.clone())
    }

    pub fn next(&self, entries: &[Entry]) -> Vec<Option<String>> {
        let live: Vec<_> = entries.iter().filter(|k| k.enabled).collect();
        let instant = now();
        self.cursor
            .iter()
            .map(|&start| {
                if self.global_until > instant {
                    return None;
                }
                live.iter()
                    .cycle()
                    .skip(start)
                    .take(live.len())
                    .find(|k| self.effective_pause(k).0 <= instant)
                    .map(|k| k.id.clone())
            })
            .collect()
    }

    pub fn set_next(
        &self,
        tx: &Transaction<'_>,
        pool: &str,
        entries: &[Entry],
        channel: &str,
        id: &str,
    ) -> Result<()> {
        if !self.channels.contains(&channel) || self.global_until > now() {
            return Err("工具不可用或服务商正在冷却。".into());
        }
        if !entries
            .iter()
            .any(|k| k.enabled && k.id == id && self.effective_pause(k).0 <= now())
        {
            return Err("请先启用密钥并等待冷却结束。".into());
        }
        tx.execute(
            "INSERT OR REPLACE INTO turns(pool,channel,rid) VALUES(?,?,?)",
            params![pool, channel, id],
        )
        .map_err(|_| BUSY)?;
        Ok(())
    }

    // Preserve the next surviving key, including when the user disables or
    // removes the one a tool was about to use. In-flight calls retain their ID.
    pub fn reconcile(
        &self,
        tx: &Transaction<'_>,
        pool: &str,
        before: &[Entry],
        after: &[Entry],
    ) -> rusqlite::Result<()> {
        for old in before
            .iter()
            .filter(|old| !after.iter().any(|k| k.id == old.id))
        {
            tx.execute("DELETE FROM activity WHERE rid=?", [&old.id])?;
            tx.execute(
                "DELETE FROM counts WHERE pool=? AND rid=?",
                params![pool, old.id],
            )?;
            tx.execute(
                "DELETE FROM pauses WHERE pool=? AND rid=?",
                params![pool, old.id],
            )?;
        }
        let old: Vec<_> = before.iter().filter(|k| k.enabled).collect();
        // A rename alone must not change the underlying turn when a pause expires.
        if old
            .iter()
            .map(|k| &k.id)
            .eq(after.iter().filter(|k| k.enabled).map(|k| &k.id))
        {
            return Ok(());
        }
        let instant = now();
        let mut turn = tx.prepare("INSERT OR REPLACE INTO turns VALUES(?,?,?)")?;
        for (c, channel) in self.channels.iter().enumerate() {
            // A saved pointer can be cooling down. Keep the visible next key,
            // then fall back to the stored order when none are currently usable.
            let mut survivors = old
                .iter()
                .cycle()
                .skip(self.cursor[c])
                .take(old.len())
                .filter_map(|previous| after.iter().find(|k| k.enabled && k.id == previous.id));
            let visible = if self.global_until <= instant {
                survivors
                    .clone()
                    .find(|k| self.effective_pause(k).0 <= instant)
            } else {
                None
            };
            let next = visible
                .or_else(|| survivors.next())
                .or_else(|| after.iter().find(|k| k.enabled));
            if let Some(k) = next {
                turn.execute(params![pool, channel, k.id])?;
            } else {
                tx.execute(
                    "DELETE FROM turns WHERE pool=? AND channel=?",
                    params![pool, channel],
                )?;
            }
        }
        Ok(())
    }
}
