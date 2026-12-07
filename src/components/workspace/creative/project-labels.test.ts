import { describe, expect, it } from "vitest"

import sentKeys from "./interface-label-keys.json"
import { creativeFixedT } from "./locales/test-setup.test-support"
import { linkLabels, projectLabels, projectRequestKind, sectionDisplayName } from "./project-labels"

describe("project labels", () => {
  it("localizes built-in storyline names and preserves customized names", () => {
    const section = { role: "arcs", name: "Арки", databaseName: "Arcs" }
    expect(sectionDisplayName(section, "Storylines")).toBe("Storylines")
    expect(sectionDisplayName({ ...section, databaseName: "Threads of Fate" }, "Storylines")).toBe(
      "Threads of Fate",
    )
    expect(sectionDisplayName({ ...section, role: "custom" }, "Storylines")).toBe("Арки")
    expect(section.name).toBe("Арки")
  })

  it("names the base sections and groups in the language that is active", () => {
    const ru = projectLabels(creativeFixedT("ru"))
    const en = projectLabels(creativeFixedT("en"))
    expect(ru).toMatchObject({
      "section:stories": "Истории",
      "section:arcs": "Сюжетные линии",
      "section:notes": "Заметки",
      "section:characters": "Персонажи",
      "section:locations": "Локации",
      "property:level": "Уровень",
      "property:parent": "Родитель",
      "property:order": "Порядок",
      "property:format": "Формат",
      "property:status": "Статус",
      "level:book": "Книга",
      "level:arc": "Арка",
      "level:chapter": "Глава",
      "level:page": "Страница",
      "format:manuscript": "Рукопись",
      "format:screenplay": "Сценарий",
      "format:comic": "Комикс",
      "format:note": "Заметка",
      "status:draft": "Черновик",
      "status:inProgress": "В работе",
      "status:done": "Готово",
    })
    expect(en["section:stories"]).toBe("Stories")
    expect(en["section:characters"]).toBe("Characters")
    expect(en["level:chapter"]).toBe("Chapter")
    expect(ru["importance:main"]).toBe("Главные")
    expect(ru["heading:biography"]).toBe("Биография")
    expect(ru["template:dossier"]).toBe("Досье")
    expect(en["preset:portrait"]).toBe("Portrait")
    expect(en["view:gallery"]).toBe("Gallery")
    expect(en["property:parent"]).toBe("Parent")
    expect(en["status:inProgress"]).toBe("In progress")
  })

  it("names the universes and the link properties in both languages", () => {
    const ru = projectLabels(creativeFixedT("ru"))
    const en = projectLabels(creativeFixedT("en"))
    expect(ru["section:universes"]).toBe("Вселенные")
    expect(en["section:universes"]).toBe("Universes")
    expect(ru["property:stories"]).toBe("Истории")
    expect(ru["property:universe"]).toBe("Вселенная")
    expect(en["property:stories"]).toBe("Stories")
    expect(en["property:universe"]).toBe("Universe")
    expect(ru["property:anchors"]).toBe("Якоря")
    expect(ru["property:arcs"]).toBe("Арки")
    expect(en["property:anchors"]).toBe("Anchors")
    expect(en["property:arcs"]).toBe("Arcs")
    // Adding the links later sends only these four.
    expect(Object.keys(linkLabels(creativeFixedT("en"))).sort()).toEqual([
      "property:anchors",
      "property:arcs",
      "property:stories",
      "property:universe",
    ])
  })

  it("sends exactly the keys the backend test feeds to every creation", () => {
    // `interface-label-keys.json` is also read by the Rust test
    // `the_labels_the_interface_sends_are_accepted_by_every_creation`, so a key added here
    // without being accepted by the real backend fails there, and vice versa.
    for (const language of ["ru", "en"]) {
      expect(Object.keys(projectLabels(creativeFixedT(language))).sort()).toEqual(sentKeys)
    }
  })

  it("only uses keys the backend accepts", () => {
    for (const key of Object.keys(projectLabels(creativeFixedT("en")))) {
      expect(key).toMatch(
        /^(section:(stories|notes|characters|locations|universes|arcs|anchors)|property:(stories|universe|anchors|arcs|level|parent|order|format|status)|level:(book|arc|chapter|page)|format:(manuscript|screenplay|comic|note)|status:(draft|inProgress|done)|preset:(role|importance|kind|portrait|image|status|synopsis|description|participants|characters)|importance:(main|side|episode)|kind:(city|district|place|nature)|arcKind:(character|plot|mini)|heading:(basic|traits|appearance|biography|description|history)|view:gallery|template:dossier)$/u,
      )
    }
  })

  it("maps what the dialog offers onto the backend kinds", () => {
    expect(projectRequestKind("story")).toEqual({ kind: "story", baseSections: true })
    expect(projectRequestKind("universe")).toEqual({ kind: "collection", baseSections: true })
    expect(projectRequestKind("collection")).toEqual({ kind: "collection", baseSections: false })
  })
})
