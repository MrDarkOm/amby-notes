import { describe, expect, it } from "vitest"

import { auditCss, auditTsx, designRegressions } from "../scripts/design-audit.mjs"

describe("design audit matchers", () => {
  it("counts static utility tokens and JSX without counting comments or lookalikes", () => {
    const source = `
      // text-xl bg-red-500 <button />
      const colors = "dark:hover:bg-red-500/30 !text-white fill-black/50 bg-red-500ish not-bg-red-500"
      const sizes = "sm:text-[13px] text-[.8rem]/6 text-[12em] z-auto z-20 hover:z-20 -z-[2] z-[var(--layer)]"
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
      zIndexValues: ["-z-[2]", "z-20", "z-[var(--layer)]", "z-auto"],
      rawButtons: 1,
      styledRawButtonsOutsideUi: 0,
      sharedButtons: 1,
      menuRolesOutsideUi: 1,
    })
    expect(auditTsx(source, "src/components/ui/menu.tsx").menuRolesOutsideUi).toBe(0)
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
          --mixed: rgb(1 2 3 / .5) hsl(0, 0%, 50%);
          color: var(--accent, #12345678);
          background: hsl(var(--surface) / .5);
          outline-color: hsl(from #fed h s l);
          box-shadow: 0 0 #000, 0 1px rgba(0, 0, 0, .5);
          box-shadow: var(--shadow);
          content: "#abcd";
          background: url(illustration.svg#abc);
        }
      `),
    ).toEqual({ customPropertyColors: 3, declarationColors: 4, boxShadows: 2 })
  })
})
