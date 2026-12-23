import { describe, expect, it } from "vitest"

import { auditCss, auditTsx, designRegressions } from "../scripts/design-audit.mjs"

describe("design audit matchers", () => {
  it("counts static utility tokens and JSX without counting comments or lookalikes", () => {
    const source = `
      // text-xl bg-red-500 <button />
      const colors = "dark:hover:bg-red-500/30 !text-white fill-black/50 bg-red-500ish not-bg-red-500"
      const sizes = "sm:text-[13px] text-[.8rem]/6 text-[12em] z-auto z-20 hover:z-20 -z-[2] z-[var(--layer)]"
      const elevation = "shadow-md hover:shadow-xl/50 dark:shadow-[0_1px_#000] shadow-1 shadow-none shadow-panel shadow-md-ish z-40 sm:z-100 z-dropdown z-30 -z-10"
      const arbitrary = "bg-[#abc]/50 text-[rgb(1_2_3)] hover:border-[hsl(0_10%_30%)] bg-[var(--token)]"
      const other = { color: "red" }
      const view = <button role='menu' style={{ color: "red", "backgroundColor": tint, width: 10 }}>
        <Button style={active ? { stroke: tint, fill: tint } : undefined} />
        <ButtonGroup /><div data-role="menu" />
      </button>
    `
    expect(auditTsx(source)).toEqual({
      paletteColors: 3,
      arbitraryColors: 3,
      inlineStyleColors: 4,
      arbitraryFontSizes: 2,
      arbitraryZIndices: 1,
      zIndexValues: [
        "-z-10",
        "-z-[2]",
        "z-100",
        "z-20",
        "z-30",
        "z-40",
        "z-[var(--layer)]",
        "z-auto",
        "z-dropdown",
      ],
      rawShadows: 3,
      rawZIndices: 4,
      rawButtons: 1,
      styledRawButtonsOutsideUi: 0,
      sharedButtons: 1,
      menuRolesOutsideUi: 1,
    })
    expect(auditTsx(source, "src/components/ui/menu.tsx").menuRolesOutsideUi).toBe(0)
  })

  it("rejects raw shadows and numeric or arbitrary layers above the local range everywhere", () => {
    const path = "src/components/ui/example.tsx"
    const counts = auditTsx(
      '<div className="shadow-lg z-50 z-[300] shadow-[0_0_#000] z-30" />',
      path,
    )
    expect(counts.rawShadows).toBe(2)
    expect(counts.rawZIndices).toBe(2)
    expect(designRegressions({ [path]: counts }, {})).toEqual([
      `${path}: rawShadows 2 > 0`,
      `${path}: rawZIndices 2 > 0`,
    ])
    expect(
      auditTsx('<div className="shadow-1 shadow-4 z-popover z-0 z-39" />', path),
    ).toMatchObject({
      rawShadows: 0,
      rawZIndices: 0,
    })
  })

  it("rejects new styled raw buttons, arbitrary sizes and every external menu role per file", () => {
    const path = "src/components/example.tsx"
    const removed = "src/components/removed.tsx"
    const counts = auditTsx(
      `
      <><button className={classes} /><button className="" /><button />
        <div role={condition ? "menu" : "group"} className="text-[13px]" />
      </>`,
      path,
    )
    expect(counts.styledRawButtonsOutsideUi).toBe(1)
    expect(designRegressions({ [path]: counts }, { [removed]: counts })).toEqual([
      `${path}: menuRolesOutsideUi 1 > 0`,
      `${path}: styledRawButtonsOutsideUi 1 > 0`,
      `${path}: arbitraryFontSizes 1 > 0`,
    ])
    expect(designRegressions({ [path]: { arbitraryFontSizes: 1 } }, { [path]: counts })).toEqual([])
    expect(
      auditTsx('<button className="x" />', "src/components/ui/button.tsx")
        .styledRawButtonsOutsideUi,
    ).toBe(0)
  })

  it("counts CSS color literals by declaration kind and counts shadow declarations once", () => {
    expect(
      auditCss(`
        /* color: #bad; box-shadow: none; */
        #abc {
          --accent: #abcd;
          --triplet: 0 0% 40%;
          --mixed: rgb(1 2 3 / .5) hsl(0, 0%, 50%) color(display-p3 1 0 0);
          color: var(--accent, #12345678);
          background: hsl(var(--surface) / .5);
          outline-color: hsl(from #fed h s l);
          box-shadow: 0 0 #000, 0 1px rgba(0, 0, 0, .5);
          box-shadow: var(--shadow);
          content: "#abcd";
          background: url(illustration.svg#abc);
        }
      `),
    ).toEqual({
      customPropertyColors: 4,
      declarationColors: 4,
      selectorColors: 0,
      literalDurations: 0,
      boxShadows: 2,
    })
  })

  it("hard-fails CSS colours and times even when the baseline already contains them", () => {
    const path = "src/themes/areas/nested/example.css"
    const counts = auditCss(
      `[data-marker="#abc"] {
        --delay: -2.5e-1s;
        --fallback: var(--color-example, #abcd);
        fill: BLACK;
        animation: 120ms example, var(--duration-fast) linear 0.2S example;
        transition-delay: calc(var(--duration-normal) + 10ms);
        content: "15ms #bad";
        background: url(120ms.svg#bad);
      }`,
      path,
    )
    expect(counts).toMatchObject({
      customPropertyColors: 1,
      declarationColors: 1,
      selectorColors: 1,
      literalDurations: 4,
    })
    expect(designRegressions({ [path]: counts }, { [path]: counts })).toEqual([
      `${path}: customPropertyColors 1 > 0`,
      `${path}: declarationColors 1 > 0`,
      `${path}: selectorColors 1 > 0`,
      `${path}: literalDurations 4 > 0`,
    ])
    expect(designRegressions({ "src/themes/tokens/example.css": counts }, {})).toEqual([])
    expect(designRegressions({ "src/themes/emoji-mart-base.css": counts }, {})).toEqual([])
    expect(designRegressions({ "src/themes/index.css": { declarationColors: 1 } }, {})).toEqual([
      "src/themes/index.css: declarationColors 1 > 0",
    ])
  })

  it("scopes fixed-mask and stored-colour exceptions to their specific uses", () => {
    expect(
      auditCss(
        ".amby-help-mask-base { fill: white; stroke: white } .other { fill: white }",
        "src/themes/areas/help.css",
      ),
    ).toMatchObject({ declarationColors: 2 })
    expect(
      auditCss(
        '.amby-tiptap .ProseMirror [data-amby-highlight="#7f1d1d"] { color: #abc } [data-other="#7f1d1d"] {}',
        "src/themes/areas/editor.css",
      ),
    ).toMatchObject({ declarationColors: 1, selectorColors: 1 })
  })
})
