import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

function readRepoFile(relativeFromWorkspaceDir: string) {
  return readFileSync(new URL(relativeFromWorkspaceDir, import.meta.url), "utf8")
}

describe("startup lazy-load boundaries", () => {
  it("lazy-loads SourceEditor in document-body so Live Preview does not pull CodeMirror", () => {
    const body = readRepoFile("./editor/document-body.tsx")
    expect(body).not.toMatch(
      /import\s+\{[^}]*SourceEditor[^}]*\}\s+from\s+["']\.\.\/source-editor["']/u,
    )
    expect(body).toMatch(/import\(["']\.\.\/source-editor["']\)/u)
  })

  it("assigns w3c-keyname outside vendor-codemirror-core so vendor-tiptap does not pull CodeMirror", () => {
    const viteConfig = readRepoFile("../../../vite.config.ts")
    expect(viteConfig).toMatch(/["']w3c-keyname["']/u)
  })

  it("lazy-loads AiPanel behind the AI module definition boundary", () => {
    const aiModule = readRepoFile("./ai/ai-module.tsx")
    expect(aiModule).not.toMatch(/import\s+\{[^}]*AiPanel[^}]*\}\s+from\s+["']\.\.\/ai-panel["']/u)
    expect(aiModule).toMatch(/import\(["']\.\.\/ai-panel["']\)/u)
  })

  it("lazy-loads HistoryPanel behind the History module definition boundary", () => {
    const historyModule = readRepoFile("./history/history-module.tsx")
    expect(historyModule).not.toMatch(
      /import\s+\{[^}]*HistoryPanel[^}]*\}\s+from\s+["']\.\.\/panels\/history-panel["']/u,
    )
    expect(historyModule).toMatch(/import\(["']\.\.\/panels\/history-panel["']\)/u)
  })
})
