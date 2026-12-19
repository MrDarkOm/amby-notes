//! Run just the sync engine in a disposable child. An abrupt exit skips Rust destructors,
//! including the staged file cleanup. The parent owns the server and both test vaults.
use super::*;
use amby_sync_core::crypto::keys::SpaceKey;
use std::cell::Cell;
use std::process::{Command, Stdio};

const INTERRUPTED: i32 = 73;
const WORKER: &str = "sync::ports_scenarios_tests::process_restart::worker";
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) enum Boundary {
    Uploaded,
    Committed,
    Staged,
    Published,
}

thread_local! {
    static STOP: Cell<Option<Boundary>> = const { Cell::new(None) };
}

impl Boundary {
    pub(crate) fn checkpoint(self) {
        if STOP.get() == Some(self) {
            std::process::exit(INTERRUPTED);
        }
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Input {
    point: Boundary,
    root: std::path::PathBuf,
    url: String,
    token: String,
    space: [u8; 16],
    key: [u8; 32],
    epoch: u32,
}

#[test]
#[ignore = "child process only, receives a disposable account on stdin"]
fn worker() {
    let input: Input = serde_json::from_reader(std::io::stdin().lock()).unwrap();
    assert!(input.url.starts_with("http://127.0.0.1:"));
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let url = amby_sync_client::ServerUrl::parse(&input.url, true).unwrap();
    let ports = Ports {
        fs: Box::new(VaultFs::new(input.root.clone())),
        remote: Box::new(HttpRemote::new(
            runtime.handle().clone(),
            amby_sync_client::SyncClient::new(&url).unwrap(),
            amby_sync_client::DeviceToken::new(input.token),
            input.space,
        )),
        state: Box::new(SqliteStateStore::open(&input.root).unwrap()),
        clock: Box::new(SystemClock),
        rng: Box::new(OsRandom),
    };
    let config = EngineConfig::new(
        SpaceId::from_bytes(input.space),
        SpaceKey::from_bytes(input.key, input.epoch),
    );
    STOP.set(Some(input.point));
    let _ = Engine::new(ports, config).sync_cycle(&CycleRequest::default());
    panic!("sync finished without reaching {:?}", input.point);
}

fn interrupt(env: &Env, device: &Computer, point: Boundary) {
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--ignored", "--exact", WORKER])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    // Never put credentials on the command line, in the environment or on disk.
    serde_json::to_writer(
        child.stdin.take().unwrap(),
        &Input {
            point,
            root: device.vault.root.clone(),
            url: env.target.api.base().to_owned(),
            token: device.account.token.clone(),
            space: env.space_id,
            key: *env.vk.as_bytes(),
            epoch: env.vk.epoch(),
        },
    )
    .unwrap();
    let output = child.wait_with_output().unwrap();
    assert_eq!(
        output.status.code(),
        Some(INTERRUPTED),
        "{point:?}: {}",
        String::from_utf8_lossy(&output.stdout)
    );
}

#[test]
fn interrupted_transfer_recovers_one_version_and_one_snapshot() {
    let env = Env::with_target(amby_sync_conformance::Target::in_process());
    let (a, b) = pair(&env);
    let path = "Notes/a.md";
    let before = env.head();
    let body = vec![b'x'; amby_sync_proto::PART_SIZE as usize + 123];
    a.vault.put(path, &body);
    interrupt(&env, &a, Boundary::Uploaded);
    assert_eq!(env.head(), before);
    interrupt(&env, &a, Boundary::Committed);
    assert_eq!(env.head(), before + 1);
    a.pass(&env);
    interrupt(&env, &b, Boundary::Staged);
    assert_eq!(b.vault.text(path).as_deref(), Some("base"));
    let partial = std::fs::read_dir(b.vault.root.join("Notes"))
        .unwrap()
        .filter_map(|entry| {
            let path = entry.unwrap().path();
            crate::watcher::is_amby_temporary_file(&path).then_some(path)
        })
        .collect::<Vec<_>>();
    assert_eq!(partial.len(), 1);
    let len = partial[0].metadata().unwrap().len();
    assert!(len > 0 && len < body.len() as u64);
    interrupt(&env, &b, Boundary::Published);
    assert!(b.vault.bytes(path).as_ref() == Some(&body));
    b.pass(&env);
    a.pass(&env);
    b.pass(&env);
    assert_eq!(env.head(), before + 1);
    for device in [&a, &b] {
        assert!(device.vault.bytes(path).as_ref() == Some(&body));
        assert!(device.conflicts().is_empty());
    }
    assert!(
        partial[0].exists(),
        "fresh staging stays local for recovery"
    );
    assert!(!a.vault.exists(
        partial[0]
            .strip_prefix(&b.vault.root)
            .unwrap()
            .to_str()
            .unwrap()
    ));
    assert_eq!(
        b.vault.snapshots(path),
        vec![("sync-overwrite".to_string(), "base".to_string())]
    );
}
