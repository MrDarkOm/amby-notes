//! Workshop authoring from the CLI and interoperability with the MCP tools.
#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

mod common;

use common::{vault, Vault};
use serde_json::json;
use std::fs;

fn creative() -> Vault {
    let vault = vault(false);
    fs::create_dir(vault.root.join(".amby")).unwrap();
    fs::write(
        vault.root.join(".amby/workspace.json"),
        r#"{"profile":{"id":"custom"},"enabledModules":["amby.databases","amby.creative"]}"#,
    )
    .unwrap();
    vault
}

#[test]
fn workshop_metadata_and_sections_share_mcp_ids_revisions_and_replay() {
    let vault = creative();
    assert_eq!(vault.ok(&["workshop", "list"])["workshops"], json!([]));
    let created = vault.ok(&[
        "workshop",
        "new",
        "Projects",
        "World",
        "--operation-id",
        "world",
    ]);
    let id = created["workshopId"].as_str().unwrap();
    let replay = vault.tool(
        Some("--allow-write"),
        "create_workshop",
        json!({"parent":"Projects","name":"World","operationId":"world"}),
    );
    assert_eq!(replay["workshopId"], id);
    assert_eq!(replay["replayed"], true);

    let listed = vault.ok(&["workshop", "list"]);
    assert_eq!(listed, vault.tool(None, "list_workshops", json!({})));
    let revision = listed["workshops"][0]["revision"].as_str().unwrap();
    let section = vault.ok(&[
        "workshop",
        "section",
        "add",
        id,
        "Research",
        "--expected-revision",
        revision,
        "--operation-id",
        "research",
    ]);
    assert!(section["section"]["databaseId"].is_string());
    let update = [
        "workshop",
        "update",
        id,
        "--name",
        "Worldbuilding",
        "--tags",
        r#"["draft","world"]"#,
        "--expected-revision",
        revision,
        "--operation-id",
        "details",
    ];
    let marker = "Projects/World/amby-workshop.json";
    let before = vault.read(marker);
    assert_eq!(vault.error(&update), (Some(6), "revisionConflict".into()));
    assert_eq!(vault.read(marker), before);
    let mut update = update;
    update[8] = section["revision"].as_str().unwrap();
    let updated = vault.ok(&update);
    assert_eq!(updated["tags"], json!(["draft", "world"]));
    assert_eq!(updated["name"], "Worldbuilding");
    let cleared = vault.ok(&[
        "workshop",
        "update",
        id,
        "--tags",
        "[]",
        "--expected-revision",
        updated["revision"].as_str().unwrap(),
        "--operation-id",
        "clear",
    ]);
    assert_eq!(cleared["tags"], json!([]));

    let shown = vault.ok(&["workshop", "show", id]);
    assert_eq!(
        shown,
        vault.tool(None, "read_workshop", json!({"workshopId":id}))
    );
    assert_eq!(shown["workshop"]["name"], "Worldbuilding");
    let output = vault.run(&["workshop", "show", id, "--lang", "ru"]);
    let text = String::from_utf8(output.stdout).unwrap();
    assert!(
        output.status.success() && text.contains("Разделы") && text.contains("Research"),
        "{text}"
    );
}

#[test]
fn story_details_supply_the_ids_for_root_and_child_text_pages() {
    let vault = creative();
    let workshop = vault.ok(&["workshop", "new", ".", "World", "--operation-id", "world"]);
    let id = workshop["workshopId"].as_str().unwrap();
    let story = vault.ok(&[
        "workshop",
        "story",
        "new",
        id,
        "Beginning",
        "--operation-id",
        "beginning",
    ]);
    let story_id = story["storyId"].as_str().unwrap();
    let text = vault.ok(&["workshop", "story", "show", story_id]);
    assert_eq!(
        text,
        vault.tool(None, "read_story", json!({"storyId":story_id}))
    );
    let top = text["text"]["levels"][0]["id"].as_str().unwrap();
    let child = text["text"]["levels"][1]["id"].as_str().unwrap();
    let page = vault.ok(&[
        "workshop",
        "page",
        "new",
        story_id,
        "Chapter One",
        "--level-id",
        top,
        "--order-key",
        "a0",
    ]);
    let parent = page["noteId"].as_str().unwrap();
    assert!(vault.root.join(page["path"].as_str().unwrap()).is_file());

    let format = text["text"]["formats"][0]["id"].as_str().unwrap();
    let page = vault.ok(&[
        "workshop",
        "page",
        "new",
        story_id,
        "Scene One",
        "--level-id",
        child,
        "--order-key",
        "a1",
        "--parent-note-id",
        parent,
        "--format-id",
        format,
    ]);
    assert_eq!(page["parentNoteId"], parent);
    assert_eq!(page["formatId"], format);
    assert!(vault.root.join(page["path"].as_str().unwrap()).is_file());
}

#[test]
fn workshop_requires_the_modules_and_rejects_unsupported_previews() {
    let disabled = vault(false);
    assert_eq!(disabled.error(&["workshop", "list"]).1, "moduleDisabled");
    assert_eq!(
        disabled
            .error(&["workshop", "new", ".", "World", "--operation-id", "world"])
            .1,
        "moduleDisabled"
    );
    assert!(!disabled.root.join("World").exists());
    let vault = creative();
    assert_eq!(
        vault.error(&[
            "workshop",
            "new",
            ".",
            "World",
            "--operation-id",
            "world",
            "--dry-run"
        ]),
        (Some(2), "usage".into())
    );
    assert!(!vault.root.join("World").exists());
}

#[test]
fn a_workshop_write_uses_the_tool_action_when_desktop_holds_the_lease() {
    use amby_core::cli_ipc::{self, Action, Payload};
    use amby_core::vault_tools::Mutation;

    let vault = creative();
    let _lease = amby_core::structural::try_lease(&vault.root).unwrap();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let mut listener = {
        let _scope = runtime.enter();
        cli_ipc::Listener::bind(&vault.home).unwrap()
    };
    std::thread::scope(|scope| {
        let cli =
            scope.spawn(|| vault.ok(&["workshop", "new", ".", "World", "--operation-id", "world"]));
        runtime.block_on(async {
            let mut stream =
                tokio::time::timeout(std::time::Duration::from_secs(10), listener.accept())
                    .await
                    .unwrap()
                    .unwrap();
            let request = cli_ipc::read_request(&mut stream).await.unwrap().unwrap();
            assert_eq!(request.vault, vault.root);
            assert_eq!(request.version, cli_ipc::VERSION);
            let Action::Tool { grant, request } = request.action else {
                panic!("expected a tool action");
            };
            assert_eq!(grant, "");
            assert!(
                matches!(&request, Mutation::CreateWorkshop { parent, name, operation_id }
                if parent == "." && name == "World" && operation_id == "world")
            );
            let published = amby_core::vault_tools::execute(
                &vault.root,
                &grant,
                &request,
                None,
                &Default::default(),
                |_| {},
            )
            .unwrap();
            cli_ipc::write_response(&mut stream, Ok(Payload::Tool(published.output)))
                .await
                .unwrap();
        });
        assert_eq!(cli.join().unwrap()["name"], "World");
    });
    assert!(vault.root.join("World/amby-workshop.json").is_file());
}
