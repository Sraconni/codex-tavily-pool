//! Only slot numbers, channel identifiers and random pool IDs cross the SQLite boundary.
use crate::storage::{now, regular, Result, Store};
use crate::vault::Entry;
use rusqlite::{params, Connection, OpenFlags, Transaction};
use std::time::Duration;

pub const CHANNELS: [&str; 5] = ["search", "extract", "map", "crawl", "research"];
pub const BUSY: &str = "无法读取最新轮询统计。请关闭占用统计文件的程序后重试。";
pub const DB: &str = "health.sqlite3";

#[derive(Default)]
pub struct Health {
    cursor: [usize; 5],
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
        | "service unavailable" => tag,
        _ => "cooldown",
    }
}

impl Store {
    pub fn database(&self, write: bool) -> Result<Connection> {
        let path = self.root.join(DB);
        regular(&path)?;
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
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS pauses (pool TEXT, slot INTEGER, until REAL, tag TEXT, PRIMARY KEY(pool,slot));
         CREATE TABLE IF NOT EXISTS turns (pool TEXT, channel TEXT, position INTEGER, PRIMARY KEY(pool,channel));
         CREATE TABLE IF NOT EXISTS counts (pool TEXT, channel TEXT, slot INTEGER, calls INTEGER, PRIMARY KEY(pool,channel,slot));"
    )
}

impl Health {
    pub fn read(tx: &Transaction<'_>, id: &str, entries: &mut [Entry]) -> rusqlite::Result<Self> {
        let mut state = Self::default();
        let mut live: Vec<_> = entries.iter_mut().filter(|k| k.enabled).collect();
        for k in &mut live {
            k.calls = [0; 5];
            k.until = 0;
            k.reason.clear();
        }
        let mut stmt = tx.prepare("SELECT channel,slot,calls FROM counts WHERE pool=?")?;
        let mut rows = stmt.query([id])?;
        while let Some(row) = rows.next()? {
            let channel: String = row.get(0)?;
            if let (Some(c), Some(k)) = (
                CHANNELS.iter().position(|x| *x == channel),
                live.get_mut(row.get::<_, i64>(1)? as usize),
            ) {
                k.calls[c] = row.get::<_, i64>(2)?.max(0);
            }
        }
        let mut stmt = tx.prepare("SELECT channel,position FROM turns WHERE pool=?")?;
        let mut rows = stmt.query([id])?;
        while let Some(row) = rows.next()? {
            let channel: String = row.get(0)?;
            if let Some(c) = CHANNELS.iter().position(|x| *x == channel) {
                state.cursor[c] = row.get::<_, i64>(1)?.max(0) as usize % live.len().max(1);
            }
        }
        let mut stmt = tx.prepare("SELECT slot,until,tag FROM pauses WHERE pool=?")?;
        let mut rows = stmt.query([id])?;
        while let Some(row) = rows.next()? {
            let slot: i64 = row.get(0)?;
            let until = row.get::<_, f64>(1)?.ceil() as i64;
            if until <= now() {
                continue;
            }
            let tag = reason(&row.get::<_, String>(2)?).to_owned();
            if slot == -1 {
                state.global_until = until;
                state.global_reason = tag;
            } else if let Some(k) = live.get_mut(slot as usize) {
                k.until = until;
                k.reason = tag;
            }
        }
        Ok(state)
    }

    pub fn next(&self, entries: &[Entry]) -> [Option<String>; 5] {
        let live: Vec<_> = entries.iter().filter(|k| k.enabled).collect();
        let instant = now();
        self.cursor.map(|start| {
            if self.global_until > instant {
                return None;
            }
            live.iter()
                .cycle()
                .skip(start)
                .take(live.len())
                .find(|k| k.until <= instant)
                .map(|k| k.id.clone())
        })
    }

    // Preserve the next surviving key for each independent cursor. Previous
    // namespaces remain valid for any MCP call that already loaded an older vault.
    pub fn transfer(
        &self,
        tx: &Transaction<'_>,
        pool: &str,
        before: &[Entry],
        after: &[Entry],
    ) -> rusqlite::Result<()> {
        let old: Vec<_> = before.iter().filter(|k| k.enabled).collect();
        let live: Vec<_> = after.iter().filter(|k| k.enabled).collect();
        let mut pause = tx.prepare("INSERT INTO pauses VALUES(?,?,?,?)")?;
        if self.global_until > now() {
            pause.execute(params![pool, -1, self.global_until, self.global_reason])?;
        }
        let mut count = tx.prepare("INSERT INTO counts VALUES(?,?,?,?)")?;
        for (slot, key) in live.iter().enumerate() {
            let slot = slot as i64;
            if key.until > now() {
                pause.execute(params![pool, slot, key.until, key.reason])?;
            }
            for (c, channel) in CHANNELS.iter().enumerate() {
                if key.calls[c] > 0 {
                    count.execute(params![pool, channel, slot, key.calls[c]])?;
                }
            }
        }
        let mut turn = tx.prepare("INSERT INTO turns VALUES(?,?,?)")?;
        for (c, channel) in CHANNELS.iter().enumerate() {
            let next = old
                .iter()
                .cycle()
                .skip(self.cursor[c])
                .take(old.len())
                .find_map(|key| live.iter().position(|x| x.id == key.id))
                .unwrap_or(0);
            turn.execute(params![pool, channel, next as i64])?;
        }
        Ok(())
    }
}
