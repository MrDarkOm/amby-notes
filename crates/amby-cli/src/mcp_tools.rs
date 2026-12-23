//! MCP tool schemas and the CLI's local desktop dispatch.

use std::path::Path;

use amby_core::cli_ipc::{self, Action, Payload, Request};
pub use amby_core::tool_set::{
    argument, domain_definition, domain_read, get_properties_definition, validate_fields, Failure,
    WriteHost, DOMAIN_READS,
};
use amby_core::vault_tools::{self, Mutation};
use serde_json::Value;

pub const MAX_MUTATION_BYTES: usize = 32 * 1024;

/// [`execute`] whose refusal says what there is to choose from.
pub fn execute_explained(root: &Path, grant: &str, request: Mutation) -> Result<Value, Failure> {
    amby_core::tool_set::execute_explained(&CliHost { root, grant }, request)
}

/// The CLI's way into the shared write tools: under the vault's lease, or through the desktop
/// that holds it, waiting for either.
pub struct CliHost<'a> {
    pub root: &'a Path,
    pub grant: &'a str,
}

impl WriteHost for CliHost<'_> {
    fn root(&self) -> &Path {
        self.root
    }

    fn grant(&self) -> &str {
        self.grant
    }

    fn execute(&self, request: Mutation) -> Result<Value, String> {
        execute(self.root, self.grant, request)
    }

    fn recover(&self) -> Result<bool, String> {
        crate::recover_vault(self.root).map_err(|error| error.code.to_owned())
    }

    fn patient(&self) -> bool {
        true
    }
}

/// Use the same input ceiling locally and through desktop IPC.
pub fn encode_mutation(request: &Mutation) -> Result<Vec<u8>, &'static str> {
    let bytes = serde_json::to_vec(&request).map_err(|_| "invalidArguments")?;
    if bytes.len() > MAX_MUTATION_BYTES {
        return Err("operationTooLarge");
    }
    Ok(bytes)
}

pub fn execute(root: &Path, grant: &str, request: Mutation) -> Result<Value, String> {
    let bytes = encode_mutation(&request)?;
    let repeatable = request.repeatable_after_unread();
    // Set once the desktop has said that it could not read the request: later tries are repeats.
    let retried = std::cell::Cell::new(false);
    crate::busy::run(
        || vault_tools::execute_offline_as(root, grant, &request, retried.get()),
        || {
            let result = (|| -> Result<Value, String> {
                let profile = crate::config::app_data()?;
                let runtime = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                    .map_err(|_| "unavailable")?;
                let response = runtime.block_on(cli_ipc::dispatch(
                    &profile,
                    Request {
                        version: cli_ipc::VERSION,
                        vault: root.to_owned(),
                        action: Action::Tool {
                            grant: grant.into(),
                            request: serde_json::from_slice(&bytes)
                                .map_err(|_| "invalidArguments")?,
                        },
                    },
                ))?;
                match response {
                    Payload::Tool(result) => Ok(result),
                    _ => Err("desktopRequestInterrupted".into()),
                }
            })();
            if matches!(&result, Err(code) if matches!(code.as_str(), "invalidArguments" | "desktopProtocolVersion"))
            {
                retried.set(true);
            }
            result
        },
        repeatable,
    )
}

pub use amby_core::tool_set::BulkOp;

/// Applies `op` to each note `filter` finds (docs/cli.md, «Bulk edits»).
pub fn bulk(
    root: &Path,
    grant: &str,
    filter: amby_core::index::NoteFilter,
    op: &BulkOp,
    dry_run: bool,
) -> Result<Value, String> {
    amby_core::tool_set::bulk(&CliHost { root, grant }, filter, op, dry_run)
}

/// Copies a new attachment next to a note inside `scope`, and links it from the note
/// unless `link` is false.
pub fn attach(
    root: &Path,
    scope: &Path,
    note: &str,
    name: &str,
    source: vault_tools::attachments::Source<'_>,
    link: bool,
    ai: bool,
) -> Result<Value, &'static str> {
    amby_core::tool_set::attach(root, scope, note, name, source, link, ai, true)
}
