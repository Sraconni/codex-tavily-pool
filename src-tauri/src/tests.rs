//! Compatibility tests never open the user's vault, profile or API.
use crate::{
    health::DB,
    runtime,
    storage::{self, now, Store},
    usage::{Cache, Meter},
    vault::{Change, Token, VAULT},
};
use rusqlite::params;
use serde_json::{json, Value};
use std::{fs, os::windows::process::CommandExt, process::Command};

fn isolated() -> (tempfile::TempDir, Store) {
    let tmp = tempfile::tempdir().unwrap();
    let store = Store::new(tmp.path().join("test-app"));
    store.ensure().unwrap();
    (tmp, store)
}

#[test]
fn window_fits_the_scaled_work_area() {
    assert_eq!(crate::fit_axis(1100, 1920, 1.0), 1100);
    assert_eq!(crate::fit_axis(1110, 1020, 1.5), 984);
    assert_eq!(crate::fit_axis(740, 700, 1.0), 676);
    assert_eq!(crate::fit_axis(2200, 1366, 2.0), 1318);
}

fn key(i: usize) -> Token {
    Token(format!("tvly-local-simulation-only-{i:04}"))
}

fn add(i: usize) -> Change {
    Change::Add {
        name: format!("示例 {i}"),
        token: key(i),
        enabled: true,
    }
}

fn toggle(id: &str, enabled: bool) -> Change {
    Change::Toggle {
        id: id.into(),
        enabled,
    }
}

fn seed(store: &Store) {
    let id = "a".repeat(24);
    let data = json!({"id":id,"tokens":[key(1),key(2),key(3)]});
    fs::write(store.root.join(VAULT), storage::seal(&data).unwrap()).unwrap();
    let mut conn = store.database(true).unwrap();
    let tx = conn.transaction().unwrap();
    crate::health::schema(&tx).unwrap();
    for (channel, slot, count) in [
        ("search", 0, 4),
        ("map", 0, 2),
        ("search", 1, 7),
        ("crawl", 2, 3),
    ] {
        tx.execute(
            "INSERT INTO counts VALUES(?,?,?,?)",
            params![id, channel, slot, count],
        )
        .unwrap();
    }
    tx.execute("INSERT INTO turns VALUES(?,'search',1)", [&id])
        .unwrap();
    tx.execute("INSERT INTO turns VALUES(?,'research',2)", [&id])
        .unwrap();
    tx.commit().unwrap();
}

#[test]
fn relocate_the_flat_profile_before_first_snapshot() {
    let (tmp, store) = isolated();
    let previous = tmp.path().join("TavilyCodex");
    let old = Store {
        root: previous.clone(),
    };
    old.ensure().unwrap();
    seed(&old);
    let s = old.snapshot().unwrap();
    let s = old
        .change(&s.revision, toggle(&s.keys[0].id, false))
        .unwrap();
    let mut cache = Cache::default();
    cache.hold_until = now() + 180;
    cache.save(&old).unwrap();
    let view = store.app_dir().join("EBWebView");
    fs::create_dir(&view).unwrap();
    fs::write(view.join("Preferences"), b"preserve").unwrap();
    let vault = old.get(VAULT).unwrap();
    let usage = old.get("manager-usage.dpapi").unwrap();
    runtime::migrate(&store, true).unwrap();
    assert!(!previous.exists());
    assert_eq!(store.root, tmp.path().join("test-app/data"));
    assert!(store.app_dir().join("runtime").is_dir());
    assert!(!store.root.join("runtime").exists());
    assert!(!tmp.path().join(".codex/config.toml").exists());
    assert_eq!(fs::read(view.join("Preferences")).unwrap(), b"preserve");
    assert_eq!(store.get(VAULT).unwrap(), vault);
    assert_eq!(store.get("manager-usage.dpapi").unwrap(), usage);
    let migrated = store.snapshot().unwrap();
    assert_eq!(migrated.next, s.next);
    assert!(migrated.stats_online && !migrated.cache_warning);
    assert!(!migrated.keys[0].enabled);
    assert_eq!(migrated.keys[0].calls, s.keys[0].calls);
    assert_eq!(migrated.keys[1].calls, s.keys[1].calls);
    store.change(&migrated.revision, add(4)).unwrap();
    runtime::migrate(&store, true).unwrap();
    assert_eq!(store.snapshot().unwrap().keys.len(), 4);
    assert!(!previous.exists());
}

#[test]
fn reject_unreadable_or_incompatible_legacy_data_before_moving_anything() {
    let temp = tempfile::tempdir().unwrap();
    let store = Store::new(temp.path().join("test-app"));
    let old = store.previous().unwrap();
    fs::create_dir(&old).unwrap();
    for name in [VAULT, "manager-usage.dpapi"] {
        let bytes = storage::seal(&json!({"unexpected":true})).unwrap();
        fs::write(old.join(name), &bytes).unwrap();
        assert!(runtime::migrate(&store, true).is_err());
        assert_eq!(fs::read(old.join(name)).unwrap(), bytes);
        assert!(!store.root.exists());
        fs::remove_file(old.join(name)).unwrap();
    }
}

#[test]
fn v0_survivors_keep_calls_cursors_and_pauses() {
    let (_tmp, store) = isolated();
    seed(&store);
    let base = store.snapshot().unwrap();
    let (a, b, c) = (&base.keys[0].id, &base.keys[1].id, &base.keys[2].id);
    assert_eq!(base.next[0].as_ref(), Some(b));
    assert_eq!(base.next[4].as_ref(), Some(c));
    assert_eq!(base.keys[0].calls, [4, 0, 2, 0, 0]);
    assert_eq!(base.keys[1].suffix, "0002");
    assert!(!serde_json::to_string(&base).unwrap().contains("tvly-"));
    let s = store.change(&base.revision, add(4)).unwrap();
    assert!(store.change(&base.revision, add(5)).is_err());
    assert_eq!(s.next[0].as_ref(), Some(b));
    let s = store.change(&s.revision, toggle(b, false)).unwrap();
    assert_eq!(s.keys[1].calls[0], 7);
    assert_eq!(s.next[0].as_ref(), Some(c));
    let s = store.change(&s.revision, toggle(b, true)).unwrap();
    assert_eq!(s.keys[1].calls[0], 7);
    let s = store
        .change(&s.revision, Change::Delete { id: a.clone() })
        .unwrap();
    assert_eq!(s.keys[0].calls[0], 7);
    assert_eq!(s.keys[1].calls[3], 3);
    let s = store
        .change(
            &s.revision,
            Change::Edit {
                id: b.clone(),
                token: Some(key(8)),
                name: "新密钥".into(),
                enabled: true,
            },
        )
        .unwrap();
    assert_ne!(&s.keys[0].id, b);
    assert_eq!(s.keys[0].calls, [0; 5]);
    assert_eq!(s.keys[1].calls[3], 3);
    let pool = store.open_vault().unwrap().id;
    let s = store
        .change(
            &s.revision,
            Change::Edit {
                id: c.clone(),
                token: None,
                name: "只改名称".into(),
                enabled: true,
            },
        )
        .unwrap();
    assert_eq!(pool, store.open_vault().unwrap().id);
    let conn = store.database(true).unwrap();
    conn.execute(
        "INSERT INTO pauses VALUES(?,1,?,'authentication')",
        params![pool, now() + 900],
    )
    .unwrap();
    let s = store.change(&s.revision, toggle(c, false)).unwrap();
    let s = store.change(&s.revision, toggle(c, true)).unwrap();
    assert!(s.keys[1].until > now());
    assert_ne!(s.next[4].as_ref(), Some(c));
    let pool = store.open_vault().unwrap().id;
    conn.execute(
        "INSERT INTO pauses VALUES(?,-1,?,'rate limit')",
        params![pool, now() + 600],
    )
    .unwrap();
    let mut s = store.change(&s.revision, add(7)).unwrap();
    assert!(s.next.iter().all(Option::is_none));
    assert_eq!(s.global_reason, "rate limit");
    for id in s.keys.iter().map(|k| k.id.clone()).collect::<Vec<_>>() {
        s = store.change(&s.revision, toggle(&id, false)).unwrap();
    }
    assert!(s.keys.iter().all(|k| !k.enabled));
    assert_eq!(s.keys[1].calls[3], 3);
    let plain: Value = storage::unseal(&fs::read(store.root.join(VAULT)).unwrap()).unwrap();
    assert_eq!(plain["tokens"], json!([]));
    assert_eq!(plain["manager"][1]["held"][3], 3);
    let s = store.change(&s.revision, toggle(c, true)).unwrap();
    assert_eq!(s.keys[1].calls[3], 3);
    assert!(s.next.iter().all(Option::is_none));
}

#[test]
fn import_is_atomic_and_deduplicates_the_whole_vault() {
    let (_tmp, store) = isolated();
    let s = store.change("", add(1)).unwrap();
    let s = store
        .change(&s.revision, toggle(&s.keys[0].id, false))
        .unwrap();
    let text = format!(
        "\u{feff}# sample\r\n{}\n{}\n{}\n{}\n\n",
        key(1).0,
        key(2).0,
        key(3).0,
        key(3).0
    );
    let (tokens, skipped) = store.prepare_import(&s.revision, &text).unwrap();
    assert_eq!((tokens.len(), skipped), (2, 2));
    let s = store
        .change(
            &s.revision,
            Change::Import {
                tokens,
                prefix: "Key".into(),
            },
        )
        .unwrap();
    assert_eq!(s.keys.len(), 3);
    assert_eq!(s.keys[1].name, "Key 01");
    assert_eq!(s.keys[2].name, "Key 02");
    assert!(store
        .prepare_import(&s.revision, &format!("{}\nbad", key(6).0))
        .is_err());
    let many = (10..77)
        .map(|i| key(i).0.clone())
        .collect::<Vec<String>>()
        .join("\n");
    assert!(store.prepare_import(&s.revision, &many).is_err());
    for invalid in [
        add(2),
        Change::Add {
            name: key(22).0.clone(),
            token: key(5),
            enabled: true,
        },
        Change::Add {
            name: "ok".into(),
            token: Token("bad".into()),
            enabled: true,
        },
    ] {
        assert!(store.change(&s.revision, invalid).is_err());
    }
    assert_eq!(s.revision, store.snapshot().unwrap().revision);
    assert!(!String::from_utf8_lossy(&fs::read(store.root.join(VAULT)).unwrap()).contains("tvly-"));
}

#[test]
fn invalid_vault_and_corrupt_stats_are_never_overwritten() {
    let (_tmp, store) = isolated();
    let path = store.root.join(VAULT);
    for raw in [
        vec![],
        b"invalid".to_vec(),
        storage::seal(&json!({"id":"a".repeat(24),"tokens":[key(1)],"version":9})).unwrap(),
    ] {
        fs::write(&path, &raw).unwrap();
        assert!(store.snapshot().is_err());
        assert!(store.change("", add(2)).is_err());
        assert_eq!(fs::read(&path).unwrap(), raw);
    }
    seed(&store);
    let prior = fs::read(&path).unwrap();
    fs::write(store.root.join(DB), b"not a db").unwrap();
    let s = store.snapshot().unwrap();
    assert!(!s.stats_online);
    assert!(store.change(&s.revision, add(2)).is_err());
    assert_eq!(fs::read(&path).unwrap(), prior);
}

#[test]
fn legacy_usage_cache_and_rate_limits() {
    let (_tmp, store) = isolated();
    let s = store.change("", add(1)).unwrap();
    let id = &s.keys[0].id;
    let file = store.root.join("manager-usage.dpapi");
    let data = json!({"Items":{(id):{"Time":now(),"Status":"有效","Plan":"free","PlanUsed":33,"PlanCap":1000}},
        "Sent":vec![now();10],"HoldUntil":0});
    fs::write(&file, storage::seal(&data).unwrap()).unwrap();
    let s = store.snapshot().unwrap();
    assert!(s.wait_until > now() + 590);
    assert_eq!(s.keys[0].meter.as_ref().unwrap().plan_used, Some(33.));
    let mut cache = Cache::open(&store).unwrap();
    assert!(!cache.reserve(&store).unwrap());
    cache.sent[0] -= 610;
    assert!(cache.reserve(&store).unwrap());
    cache.items.insert(id.clone(), Meter::from_http(401, &[]));
    cache.save(&store).unwrap();
    assert_eq!(
        store.snapshot().unwrap().keys[0]
            .meter
            .as_ref()
            .unwrap()
            .status,
        "无效"
    );
    store
        .change(&s.revision, Change::Delete { id: id.clone() })
        .unwrap();
    assert!(Cache::open(&store).unwrap().items.is_empty());
}

#[test]
fn python_mcp_can_read_rust_changes_and_vice_versa() {
    let (_tmp, store) = isolated();
    let dir = runtime::prepare(&store).unwrap();
    let run = |script: &str| {
        let status = Command::new(dir.join("python.exe"))
            .current_dir(&dir)
            .args(["-I", "-B", "-c", script])
            .creation_flags(runtime::CREATE_NO_WINDOW)
            .status()
            .unwrap();
        assert!(status.success());
    };
    run(r#"import server,json
tokens=['tvly-local-simulation-only-'+str(i).zfill(4) for i in (1,2,3)]
server.VAULT.write_bytes(server.protect(json.dumps(dict(id='b'*24,tokens=tokens)).encode()))
db=server.Cooldowns(server.ROOT/'health.sqlite3','b'*24)
assert db.reserve('search',3,set())==0
db.close()"#);
    let s = store.snapshot().unwrap();
    assert_eq!(s.keys[0].calls[0], 1);
    store
        .change(&s.revision, toggle(&s.keys[0].id, false))
        .unwrap();
    run(r#"import server
data=server.load_vault()
assert len(data['tokens'])==2 and data['tokens'][0].endswith('0002')
assert data['manager'][0]['disabled'].endswith('0001')
db=server.Cooldowns(server.ROOT/'health.sqlite3',data['id'])
assert db.reserve('search',2,set())==0
db.close()"#);
    let result = store.snapshot().unwrap();
    assert_eq!(result.keys[1].calls[0], 1);
    assert_eq!(result.next[0].as_ref(), Some(&s.keys[2].id));
}
