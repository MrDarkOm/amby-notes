# AI panel map

The panel is [ai-panel.tsx](../ai-panel.tsx); the requests go through [storage](../../../lib/storage/MAP.md) to [the desktop AI](../../../../src-tauri/src/ai/MAP.md).

- [composer.tsx](composer.tsx), [attach-menu.tsx](attach-menu.tsx), [attachments.ts](attachments.ts) — Input field, attached files
- [message-view.tsx](message-view.tsx), [chat-markdown.ts](chat-markdown.ts) — A message and its safe Markdown
- [chat-list.tsx](chat-list.tsx), [use-ai-chat-store.ts](use-ai-chat-store.ts) — List of chats, their store
- [proposal-cards.tsx](proposal-cards.tsx), [use-proposal-store.ts](use-proposal-store.ts), [approval-mode.tsx](approval-mode.tsx), [unsaved-paths.ts](unsaved-paths.ts) — Changes the AI offers, how they are approved, notes with unsaved text
- [connections.ts](connections.ts), [connections-manager.tsx](connections-manager.tsx), [providers.ts](providers.ts) — Connections and providers
- [model-picker.tsx](model-picker.tsx), [provider-icon.tsx](provider-icon.tsx), [provider-marks.ts](provider-marks.ts) — Choice of a model, marks of the providers
- [empty-chat.tsx](empty-chat.tsx), [ai-module.tsx](ai-module.tsx) — Empty chat, the module

## How it works

AI provider definitions and versioned connection domain: [providers.ts](providers.ts), [connections.ts](connections.ts); [connections-manager.tsx](connections-manager.tsx) owns connection editing, catalog choices and the shared CLI-method card (Codex, Claude Code: status, install, sign-in; `cliProviderId` maps a method to its wire provider).

AI conversations: [ai-panel.tsx](../ai-panel.tsx) composes the panel;
[ai/](./) owns the conversation store, context budget, history list, safe
Markdown and the calm-document views ([message-view.tsx](message-view.tsx),
[composer.tsx](composer.tsx), [model-picker.tsx](model-picker.tsx),
[provider-icon.tsx](provider-icon.tsx), [empty-chat.tsx](empty-chat.tsx)). Proposal cards: [proposal-cards.tsx](proposal-cards.tsx). The [storage boundary](../../../lib/storage/MAP.md) persists chats and
consent; Rust owns the read-only tool loop and vault authorization.
