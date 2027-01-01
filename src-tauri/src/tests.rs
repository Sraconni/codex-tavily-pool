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
        team: String::new(),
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
    let ids = ["0".repeat(32), "1".repeat(32), "2".repeat(32)];
    let metadata: Vec<_> = ids
        .iter()
        .enumerate()
        .map(|(i, rid)| json!({"rid":rid,"name":format!("Example {i}")}))
        .collect();
    let data = json!({"id":id,"provider":"tavily","version":1,"manager":metadata,"tokens":[key(1),key(2),key(3)]});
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
            params![id, channel, ids[slot], count],
        )
        .unwrap();
    }
    tx.execute("INSERT INTO turns VALUES(?,'search',?)", [&id, &ids[1]])
        .unwrap();
    tx.execute("INSERT INTO turns VALUES(?,'research',?)", [&id, &ids[2]])
        .unwrap();
    tx.commit().unwrap();
}

#[test]
fn opening_a_vault_never_imports_old_data_without_consent() {
    let temp = tempfile::tempdir().unwrap();
    for old in ["TavilyCodex", "io.github.sraconni.codex-tavily-pool/data"] {
        let previous = temp.path().join(old);
        fs::create_dir_all(&previous).unwrap();
        fs::write(previous.join(VAULT), b"do not import").unwrap();
    }
    let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let id = config["identifier"].as_str().unwrap();
    assert_eq!(id, "io.github.sraconni.research-switch");
    let store = Store::new(temp.path().join(id));
    store.ensure().unwrap();
    assert!(store.snapshot().unwrap().keys.is_empty());
    store.change("", add(1)).unwrap();
    for old in ["TavilyCodex", "io.github.sraconni.codex-tavily-pool/data"] {
        assert_eq!(
            fs::read(temp.path().join(old).join(VAULT)).unwrap(),
            b"do not import"
        );
    }
    assert!(!temp.path().join(".codex").exists());
}

#[test]
fn survivors_keep_calls_cursors_and_pauses() {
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
                team: None,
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
                team: None,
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
        "INSERT INTO pauses VALUES(?,?,?,'authentication')",
        params![pool, c, now() + 900],
    )
    .unwrap();
    let s = store.change(&s.revision, toggle(c, false)).unwrap();
    let s = store.change(&s.revision, toggle(c, true)).unwrap();
    assert!(s.keys[1].until > now());
    assert_ne!(s.next[4].as_ref(), Some(c));
    let pool = store.open_vault().unwrap().id;
    conn.execute(
        "INSERT INTO pauses VALUES(?,'*',?,'rate limit')",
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
    assert!(plain["manager"][1].get("held").is_none());
    assert_eq!(plain["manager"][1]["rid"], *c);
    let s = store.change(&s.revision, toggle(c, true)).unwrap();
    assert_eq!(s.keys[1].calls[3], 3);
    assert!(s.next.iter().all(Option::is_none));
}

#[test]
fn reordering_around_a_paused_cursor_preserves_the_visible_next_key() {
    let (_tmp, store) = isolated();
    seed(&store);
    let pool = store.open_vault().unwrap().id;
    let snap = store.snapshot().unwrap();
    let (a, b, c) = (&snap.keys[0].id, &snap.keys[1].id, &snap.keys[2].id);
    let db = store.database(true).unwrap();
    db.execute(
        "INSERT INTO pauses VALUES(?,?,?,'authentication')",
        params![pool, a, now() + 600],
    )
    .unwrap();
    let initial = store.snapshot().unwrap();
    assert_eq!(initial.next[1].as_ref(), Some(b));
    // The stored cursor for extract is A. Moving C before B while A is
    // cooling must still leave B next for extract, and C for research.
    let moved = store
        .change(
            &snap.revision,
            Change::Move {
                id: c.clone(),
                position: 1,
            },
        )
        .unwrap();
    assert_eq!(moved.next, initial.next);
    assert_eq!(moved.next[4].as_ref(), Some(c));
    let disabled = store.change(&moved.revision, toggle(b, false)).unwrap();
    assert!(disabled.next.iter().all(|key| key.as_ref() == Some(c)));
    db.execute("DELETE FROM pauses WHERE rid=?", [a]).unwrap();
    assert!(store
        .snapshot()
        .unwrap()
        .next
        .iter()
        .all(|key| key.as_ref() == Some(c)));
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
            team: String::new(),
            name: key(22).0.clone(),
            token: key(5),
            enabled: true,
        },
        Change::Add {
            team: String::new(),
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
        storage::seal(&json!({"id":"a".repeat(24),"tokens":[key(1)]})).unwrap(),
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
fn encrypted_usage_cache_and_rate_limits() {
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
manager=[dict(name='Key '+str(i),rid=str(i)*32) for i in (1,2,3)]
data=dict(id='b'*24,provider='tavily',version=1,manager=manager,tokens=tokens)
server.VAULT.write_bytes(server.protect(json.dumps(data).encode()))
db=server.local_router().pauses
assert db.reserve('search',3,set())[0]==0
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
db=server.local_router().pauses
assert db.reserve('search',2,set())[0]==0
db.close()"#);
    let result = store.snapshot().unwrap();
    assert_eq!(result.keys[1].calls[0], 1);
    assert_eq!(result.next[0].as_ref(), Some(&s.keys[2].id));
}

#[test]
fn independent_pools_and_per_tool_queue_controls() {
    use crate::provider::Provider;
    let (_tmp, tavily) = isolated();
    let exa = tavily.for_provider(Provider::Exa);
    assert_ne!(tavily.root, exa.root);
    let original = tavily.change("", add(1)).unwrap();
    assert!(exa.change("", add(1)).is_err());
    let mut snap = exa.snapshot().unwrap();
    assert_eq!(snap.channels, ["search", "contents"]);
    for i in 1..=3 {
        snap = exa
            .change(
                &snap.revision,
                Change::Add {
                    name: format!("Key {i}"),
                    token: Token(format!("fixture-local-research-{i:04}")),
                    team: if i == 3 {
                        "other".into()
                    } else {
                        String::new()
                    },
                    enabled: true,
                },
            )
            .unwrap();
    }
    let ids = snap.keys.iter().map(|k| k.id.clone()).collect::<Vec<_>>();
    let choose = |index: usize, tool: &str| Change::SetNext {
        id: ids[index].clone(),
        channel: tool.to_owned(),
    };
    assert!(exa.change(&snap.revision, choose(0, "map")).is_err());
    let snap = exa.change(&snap.revision, choose(1, "contents")).unwrap();
    assert_eq!(snap.next, [Some(ids[0].clone()), Some(ids[1].clone())]);
    let moved = exa
        .change(
            &snap.revision,
            Change::Move {
                id: ids[1].clone(),
                position: 0,
            },
        )
        .unwrap();
    assert_eq!(moved.next, snap.next);
    assert_eq!(moved.keys[0].id, ids[1]);
    let conn = exa.database(true).unwrap();
    conn.execute(
        "INSERT INTO team_pauses VALUES(?,?,'team limit')",
        params![storage::digest(b""), now() + 120],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO activity VALUES(?,?,'ok', 5000000, 1, 1)",
        params![ids[0], now()],
    )
    .unwrap();
    let view = exa.snapshot().unwrap();
    assert_eq!(view.next, [Some(ids[2].clone()), Some(ids[2].clone())]);
    assert_eq!(view.keys[1].activity.known_cost, 0.005);
    assert!(exa.change(&view.revision, choose(1, "contents")).is_err());
    let s = exa.change(&view.revision, toggle(&ids[2], false)).unwrap();
    assert!(s.next.iter().all(Option::is_none));
    assert_eq!(tavily.snapshot().unwrap().revision, original.revision);
    assert_eq!(tavily.snapshot().unwrap().next, original.next);
    assert_eq!(tavily.snapshot().unwrap().channels.len(), 5);
    assert!(!serde_json::to_string(&s).unwrap().contains("fixture-local"));
    fs::copy(exa.root.join(VAULT), tavily.root.join(VAULT)).unwrap();
    assert!(tavily.snapshot().is_err());
}

#[test]
fn late_mcp_result_follows_its_key_when_reordered_in_the_gui() {
    use std::io::{BufRead, BufReader, Write};
    use std::process::Stdio;
    let (_tmp, store) = isolated();
    let initial = store.change("", add(1)).unwrap();
    let two = store.change(&initial.revision, add(2)).unwrap();
    let dir = runtime::prepare(&store).unwrap();
    // Block at the same point as an in-flight request, without a network call.
    let script = r#"import server
db=server.local_router().pauses
slot,attempt=db.reserve('search',2,set())
assert slot==0
print("reserved",flush=True)
input()
db.finish(slot,attempt,"auth")
db.pause(slot,120,'authentication')
try:
    db.reserve('search',2,set())
    raise AssertionError('Stale router claimed a key')
except server.Unavailable:
    pass
db.close()
current=server.local_router().pauses
assert current.stats('search',2)['attempts']==[0,1]
assert current.paused(1) and not current.paused(0)
current.close()"#;
    let mut child = Command::new(dir.join("python.exe"))
        .current_dir(&dir)
        .args(["-I", "-B", "-c", script])
        .creation_flags(runtime::CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut line = String::new();
    BufReader::new(child.stdout.take().unwrap())
        .read_line(&mut line)
        .unwrap();
    assert_eq!(line.trim(), "reserved");
    let moved = store
        .change(
            &two.revision,
            Change::Move {
                id: two.keys[0].id.clone(),
                position: 1,
            },
        )
        .unwrap();
    assert_eq!(moved.keys[1].calls[0], 1);
    child.stdin.take().unwrap().write_all(b"done\n").unwrap();
    assert!(child.wait().unwrap().success());
    let view = store.snapshot().unwrap();
    assert_eq!(view.keys[1].id, two.keys[0].id);
    assert_eq!(view.keys[1].activity.last_status, "auth");
    assert!(view.keys[1].until > now());
    assert_eq!(view.keys[0].until, 0);
    assert_eq!(view.next[0], Some(view.keys[0].id.clone()));
    store
        .change(
            &view.revision,
            Change::Delete {
                id: two.keys[0].id.clone(),
            },
        )
        .unwrap();
    for table in ["counts", "pauses", "activity", "turns"] {
        let rows: i64 = store
            .database(false)
            .unwrap()
            .query_row(
                &format!("SELECT COUNT(*) FROM {table} WHERE rid=?"),
                [&two.keys[0].id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(rows, 0);
    }
}
