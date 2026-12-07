---
name: amby-ui-strings
description: Use in Amby Notes when adding or changing any text a person sees — labels, buttons, menus, tooltips, aria-labels, placeholders, notices, errors, confirmations, empty states.
---

# Adding or changing visible text in Amby

The rules live in [agent-guidelines.md](../../../docs/ai/agent-guidelines.md) ("Localization and
Themes") and in [notice rules](../../../docs/notices.md) §10 "Текст". If anything here
disagrees with those files, they win.

## Where the strings are

One dictionary per language in `src/locales/`: `ru.ts` (the source), `en.ts`, and
`de`, `es`, `fr`, `it`, `pl`, `pt-BR`, `tr`, `uk`, `ja`, `zh-CN`, `ko`. Each is about 250 KB. **Do not read one whole.** Find the
section first:

```bash
rg -n 'myKey|neighbourKey' src/locales/
```

- Add every visible string to all 13 dictionaries. Every dictionary but `ru` is typed `LocaleDictionary` (`src/locales/shape.ts`), so a key missing
  from one (or present only in one) is a **type error**. Add the key to every file at the same
  dotted path, then read only the few lines around each insertion point.
- Use the product terms of [the glossary](../../../docs/localization-glossary.md) for each
  language. Write every language as carefully as English; when unsure,
  say so in the report so a native speaker can check it.
- Interpolation is `{{name}}`. Plurals: Russian, Ukrainian and Polish `_one`, `_few`, `_many` plus the
  bare key; English, German and Turkish `_one` plus the bare key (or `_other`); Spanish, French,
  Italian and Portuguese also `_many` for counts in the millions; Japanese, Chinese and Korean only the bare key (or `_other`). `src/locales/resources-structure.test.ts` checks the forms per language.
- A new language: add its dictionary, an entry in `SUPPORTED_LANGUAGES` and a loader in
  `lazyLocales` (`resources.ts`), its plural forms in the structure test, a glossary column, and
  its Excalidraw code in the registry.

## In components

- `const { t } = useTranslation()` and `t("area.section.key")`. No literal words in TSX.
  `src/lib/localization-guard.test.ts` fails on them.
- An error shown to a person comes from a machine code mapped to a key (pattern:
  `src/lib/sync/sync-errors.ts`, `src/lib/operation-errors.ts`). Never show raw Rust, server or
  library error text.

## How the text should read (from notices §10, short form)

- What happened, what happened to the data, what to do. Say plainly when data is safe.
- Buttons are verbs ("Сохранить снова", "Открыть"), never "ОК". At most two buttons, one main.
- Name the object: which note, which vault. Note names without extensions or paths.
- No jargon: "шапка заметки", not "frontmatter"; "другой компьютер", not "узел".

## Check

```bash
npx vitest run src/lib/localization-guard.test.ts
npm run typecheck
```
