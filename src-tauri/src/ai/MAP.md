# AI backend map

Details of the `src-tauri/src/ai/` folder. Where everything else of the desktop backend is:
[backend map](../MAP.md).

| File | What is there |
| --- | --- |
| [ai.rs](../ai.rs) | Providers over HTTP, keys, endpoint rules, the plain chat request |
| [turn.rs](turn.rs) | One AI turn: provider calls and tool execution |
| [provider_stream.rs](provider_stream.rs) | Decoding of a streamed answer |
| [catalog.rs](catalog.rs) | The list of models of a provider |
| [connections.rs](connections.rs) | `ai-connections.json` and the native checks that read it |
| [chats.rs](chats.rs), [consent.rs](consent.rs), [store_error.rs](store_error.rs) | Saved conversations, consent to cloud search, why one was not read or written; IPC in [commands/ai_chats.rs](../commands/ai_chats.rs) |
| [proposals.rs](proposals.rs) | Proposal cards: store, apply, reject, undo |
| [codex.rs](codex.rs), [codex/agent.rs](codex/agent.rs), [codex/launch.rs](codex/launch.rs), [codex/home.rs](codex/home.rs), [codex/mcp.rs](codex/mcp.rs) | The user's own Codex: protocol, agent mode, process, isolated home, MCP bridge |
| [claude_code.rs](claude_code.rs), [claude_code/launch.rs](claude_code/launch.rs), [claude_code/home.rs](claude_code/home.rs) | The user's own Claude Code: protocol, process, isolated home |
| [local_apps.rs](local_apps.rs) | Installed programs that serve local models |
| [credentials.rs](../credentials.rs) | AI keys in the system key store |
| [dictation.rs](../dictation.rs) | System dictation (macOS) |

## Details

- **AI providers and conversations** — [ai.rs](../ai.rs), [ai/catalog.rs](catalog.rs), [ai/connections.rs](connections.rs), [ai/turn.rs](turn.rs), [ai/provider_stream.rs](provider_stream.rs), [read-only AI tools](../../../crates/amby-core/src/ai_tools.rs) (panel list: every shared read tool but the listed exceptions, plus the proposal tools of every shared write tool; [shared definitions](../../../crates/amby-core/src/tool_set/mod.rs); Claude Code names are derived from it in [ai/claude_code.rs](claude_code.rs)), [index snapshot](../../../crates/amby-core/src/index/snapshot.rs), [ai/consent.rs](consent.rs), [ai/codex.rs](codex.rs), [ai/codex/agent.rs](codex/agent.rs), [ai/codex/launch.rs](codex/launch.rs), [ai/codex/home.rs](codex/home.rs), [ai/codex/mcp.rs](codex/mcp.rs), [ai/local_apps.rs](local_apps.rs) (detects installed local model programs; runs nothing), [dictation.rs](../dictation.rs) (system dictation, macOS), [ai/proposals.rs](proposals.rs) (proposal cards: store, apply / reject / undo under the mutation gate), [ai/claude_code.rs](claude_code.rs) (Claude Code CLI: protocol, argv, boundary guard), [ai/claude_code/launch.rs](claude_code/launch.rs) (process lifecycle, sign-in, catalog, IPC), [ai/claude_code/home.rs](claude_code/home.rs) (isolated `CLAUDE_CONFIG_DIR`, environment), [ai/chats.rs](chats.rs), [commands/ai_chats.rs](../commands/ai_chats.rs), [credentials.rs](../credentials.rs) (AI keys: keyring `com.ambynotes.ai` on desktop, Keystore store `amby-ai` via [secrets_android.rs](../sync/secrets_android.rs) on Android; keyring is a desktop-only dependency)

AI connections live only in `ai-connections.json` (an `ai` section of version 1); a missing file means no connections. The old `ai` section of `settings.json` and the files `settings.ai-v1.*`, `settings.pre-ai-connections.backup.json` (runtime backup) are no longer read, rewritten or deleted. The native checks that read the file are in [ai/connections.rs](connections.rs).

Desktop and harness bootstrap use the same profile decision for AI API keys and sync secrets. Isolated profiles keep each in memory until the process exits. Regular profiles use the original OS services.

Tests are `tests.rs` files beside the module they cover.
