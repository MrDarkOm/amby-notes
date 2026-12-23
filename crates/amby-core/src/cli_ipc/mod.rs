//! Versioned request and response shared by the desktop and standalone CLI.

#[cfg(unix)]
#[path = "unix.rs"]
mod transport;
#[cfg(windows)]
#[path = "windows.rs"]
mod transport;

use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::time::timeout;

use crate::structural::{Operation, Outcome};

pub use transport::{Listener, Stream};

pub const VERSION: u32 = 1;
const REQUEST_BYTES: usize = 64 * 1024;
const RESPONSE_BYTES: usize = 8 * 1024 * 1024;
const FRAME_TIMEOUT: Duration = Duration::from_secs(5);
const CLOSE_WAIT: Duration = Duration::from_secs(1);
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub version: u32,
    pub vault: PathBuf,
    pub action: Action,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Action {
    Rename {
        path: String,
        name: String,
    },
    Move {
        path: String,
        folder: String,
    },
    Archive {
        path: String,
    },
    Restore {
        path: String,
    },
    Recover,
    Status,
    RestoreVersion {
        path: String,
        id: String,
    },
    SetModules {
        change: crate::vault_tools::modules::Change,
    },
    Tool {
        grant: String,
        request: crate::vault_tools::Mutation,
    },
}

impl Action {
    pub fn operation(&self) -> Option<Operation<'_>> {
        Some(match self {
            Self::Rename { path, name } => Operation::Rename { path, name },
            Self::Move { path, folder } => Operation::Move { path, folder },
            Self::Archive { path } => Operation::Archive { path },
            Self::Restore { path } => Operation::Restore { path },
            Self::Recover
            | Self::Status
            | Self::RestoreVersion { .. }
            | Self::SetModules { .. }
            | Self::Tool { .. } => return None,
        })
    }
}

impl From<Operation<'_>> for Action {
    fn from(operation: Operation<'_>) -> Self {
        match operation {
            Operation::Rename { path, name } => Self::Rename {
                path: path.into(),
                name: name.into(),
            },
            Operation::Move { path, folder } => Self::Move {
                path: path.into(),
                folder: folder.into(),
            },
            Operation::Archive { path } => Self::Archive { path: path.into() },
            Operation::Restore { path } => Self::Restore { path: path.into() },
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Response {
    pub version: u32,
    pub result: Result<Payload, String>,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum Payload {
    Mutation(Outcome),
    Recovery(bool),
    Status {
        #[serde(rename = "holdsLease")]
        holds_lease: bool,
    },
    RestoreVersion(serde_json::Value),
    Tool(serde_json::Value),
    Modules(crate::vault_tools::modules::Plan),
}

async fn read_frame<T: DeserializeOwned>(
    stream: &mut (impl AsyncRead + Unpin),
    limit: usize,
) -> io::Result<T> {
    let length = stream.read_u32().await? as usize;
    if length == 0 || length > limit {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid CLI frame length",
        ));
    }
    let mut bytes = vec![0; length];
    stream.read_exact(&mut bytes).await?;
    serde_json::from_slice(&bytes).map_err(io::Error::other)
}

async fn write_frame(stream: &mut (impl AsyncWrite + Unpin), data: &[u8]) -> io::Result<()> {
    let length = u32::try_from(data.len()).map_err(io::Error::other)?;
    stream.write_u32(length).await?;
    stream.write_all(data).await?;
    stream.flush().await
}

pub async fn read_request(stream: &mut Stream) -> io::Result<Result<Request, &'static str>> {
    let envelope: serde_json::Value =
        timeout(FRAME_TIMEOUT, read_frame(stream, REQUEST_BYTES)).await??;
    let version = envelope.get("version").and_then(serde_json::Value::as_u64);
    if version != Some(u64::from(VERSION)) {
        return Ok(Err("desktopProtocolVersion"));
    }
    Ok(serde_json::from_value(envelope).map_err(|_| "invalidArguments"))
}

pub async fn write_response(
    stream: &mut Stream,
    result: Result<Payload, String>,
) -> io::Result<()> {
    let response = Response {
        version: VERSION,
        result,
    };
    let mut bytes = serde_json::to_vec(&response).map_err(io::Error::other)?;
    if bytes.len() > RESPONSE_BYTES {
        // The mutation may already have committed. Do not report a retryable failure.
        bytes = serde_json::to_vec(&Response {
            version: VERSION,
            result: Err("desktopRequestInterrupted".into()),
        })
        .map_err(io::Error::other)?;
    }
    timeout(FRAME_TIMEOUT, write_frame(stream, &bytes)).await??;
    // Keep the server endpoint alive briefly so the client finishes draining
    // the reply before the pipe closes, without stalling a subsequent status
    // check for a full FRAME_TIMEOUT if the peer lingers.
    let _ = timeout(CLOSE_WAIT, stream.read_u8()).await;
    Ok(())
}

pub async fn dispatch(profile: &Path, request: Request) -> Result<Payload, String> {
    let status = matches!(request.action, Action::Status);
    let data = serde_json::to_vec(&request).map_err(|_| "invalidArguments")?;
    if data.len() > REQUEST_BYTES {
        return Err("invalidArguments".into());
    }
    let mut stream = timeout(FRAME_TIMEOUT, transport::connect(profile))
        .await
        .map_err(|_| "vaultBusy")?
        .map_err(|_| "vaultBusy")?;
    // After connecting there is no retry or fallback. A lost response cannot
    // distinguish a rejected request from one that was already published.
    timeout(FRAME_TIMEOUT, write_frame(&mut stream, &data))
        .await
        .map_err(|_| "desktopRequestInterrupted")?
        .map_err(|_| "desktopRequestInterrupted")?;
    let response_timeout = if status {
        FRAME_TIMEOUT
    } else {
        RESPONSE_TIMEOUT
    };
    let response: Response = timeout(response_timeout, read_frame(&mut stream, RESPONSE_BYTES))
        .await
        .map_err(|_| "desktopRequestInterrupted")?
        .map_err(|_| "desktopRequestInterrupted")?;
    drop(stream);
    // On Windows, mio keeps the named-pipe handle alive until the IOCP driver
    // drains the cancelled overlapped read. One zero-duration turn releases it
    // before a current-thread caller parks its runtime.
    #[cfg(windows)]
    tokio::time::sleep(Duration::ZERO).await;
    if response.version != VERSION {
        return Err(if status {
            "desktopProtocolVersion".into()
        } else {
            "desktopRequestInterrupted".into()
        });
    }
    response.result
}

fn profile_key(profile: &Path) -> io::Result<String> {
    use sha2::{Digest, Sha256};
    let profile = profile.canonicalize()?;
    let digest = Sha256::digest(profile.as_os_str().as_encoded_bytes());
    Ok(format!("{digest:x}")[..24].to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[tokio::test]
    async fn sequential_pipe_requests_receive_complete_errors() {
        let profile =
            std::env::temp_dir().join(format!("amby-pipe-test-{}", ulid::Ulid::generate()));
        std::fs::create_dir(&profile).unwrap();
        let mut listener = Listener::bind(profile.as_path()).unwrap();
        let server = tokio::spawn(async move {
            for step in 0..3 {
                let mut stream = listener.accept().await.expect("accept pipe");
                let request = read_request(&mut stream).await.unwrap();
                let result = match request {
                    Ok(req) if matches!(req.action, Action::Status) => {
                        Ok(Payload::Status { holds_lease: true })
                    }
                    Ok(_) => Err("vaultNotActive".to_owned()),
                    Err(code) => Err(code.to_owned()),
                };
                write_response(&mut stream, result)
                    .await
                    .unwrap_or_else(|e| panic!("write_response step {step}: {e}"));
            }
        });
        for (version, expected) in [
            (VERSION, "vaultNotActive"),
            (VERSION + 1, "desktopProtocolVersion"),
        ] {
            let result = dispatch(
                profile.as_path(),
                Request {
                    version,
                    vault: profile.as_path().to_owned(),
                    action: Action::Recover,
                },
            )
            .await;
            assert!(
                matches!(result, Err(ref code) if code == expected),
                "expected {expected}, got {}",
                result.err().unwrap_or_default()
            );
        }
        let status = dispatch(
            profile.as_path(),
            Request {
                version: VERSION,
                vault: profile.as_path().to_owned(),
                action: Action::Status,
            },
        )
        .await;
        assert!(
            matches!(status, Ok(Payload::Status { holds_lease: true })),
            "expected Ok(Payload::Status {{ holds_lease: true }}), got {:?}",
            status.err()
        );
        server.await.unwrap();
        std::fs::remove_dir(&profile).unwrap();
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn parked_current_thread_client_does_not_stall_next_status() {
        let profile =
            std::env::temp_dir().join(format!("amby-pipe-park-{}", ulid::Ulid::generate()));
        std::fs::create_dir(&profile).unwrap();
        let mut listener = Listener::bind(profile.as_path()).unwrap();
        let server = tokio::spawn(async move {
            for _ in 0..2 {
                let mut stream = listener.accept().await.expect("accept pipe");
                let result = match read_request(&mut stream).await.unwrap() {
                    Ok(req) if matches!(req.action, Action::Status) => {
                        Ok(Payload::Status { holds_lease: true })
                    }
                    Ok(_) => Err("vaultNotActive".to_owned()),
                    Err(code) => Err(code.to_owned()),
                };
                write_response(&mut stream, result).await.unwrap();
            }
        });
        let client_profile = profile.clone();
        let elapsed = tokio::task::spawn_blocking(move || {
            let parked = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let err = parked
                .block_on(dispatch(
                    client_profile.as_path(),
                    Request {
                        version: VERSION + 1,
                        vault: client_profile.clone(),
                        action: Action::Recover,
                    },
                ))
                .err();
            assert_eq!(err.as_deref(), Some("desktopProtocolVersion"));
            // Keep `parked` alive without polling it again while a fresh client
            // asks for Action::Status.
            let started = std::time::Instant::now();
            let fresh = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let status = fresh.block_on(dispatch(
                client_profile.as_path(),
                Request {
                    version: VERSION,
                    vault: client_profile.clone(),
                    action: Action::Status,
                },
            ));
            let elapsed = started.elapsed();
            assert!(matches!(status, Ok(Payload::Status { holds_lease: true })));
            drop(parked);
            elapsed
        })
        .await
        .unwrap();
        server.await.unwrap();
        std::fs::remove_dir(&profile).unwrap();
        assert!(
            elapsed < Duration::from_secs(2),
            "status stalled for {elapsed:?} behind parked current-thread client"
        );
    }

    #[tokio::test]
    async fn frames_reject_an_invalid_length_before_reading_a_body() {
        for length in [0, REQUEST_BYTES as u32 + 1] {
            let (mut sender, mut receiver) = tokio::io::duplex(8);
            sender.write_u32(length).await.unwrap();
            let result = read_frame::<Request>(&mut receiver, REQUEST_BYTES).await;
            assert!(matches!(result, Err(error) if error.kind() == io::ErrorKind::InvalidData));
        }
    }
}
