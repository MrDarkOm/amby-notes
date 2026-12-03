import type { TFunction } from "i18next"
import type { DatabaseKind } from "@/lib/storage"

/** The label keys of the task board; `amby-core` (`kind_label_keys`) takes exactly these. */
export const TASK_BOARD_LABEL_KEYS = [
  "property:status",
  "status:todo",
  "status:inProgress",
  "status:review",
  "status:done",
  "property:assignee",
  "assignee:agent",
  "assignee:owner",
  "property:labels",
  "property:dependsOn",
  "property:blocks",
  "property:session",
  "view:board",
  "view:table",
  "template:task",
  "heading:description",
  "heading:criteria",
  "heading:notes",
  "item:criterion",
] as const

/** What New → Database offers; Empty stays first, and the list can grow. */
export const DATABASE_KINDS: readonly {
  kind: DatabaseKind
  titleKey: string
  descriptionKey: string
  defaultNameKey?: string
}[] = [
  {
    kind: "empty",
    titleKey: "databaseKinds.empty",
    descriptionKey: "databaseKinds.emptyDesc",
  },
  {
    kind: "taskBoard",
    titleKey: "databaseKinds.taskBoard",
    descriptionKey: "databaseKinds.taskBoardDesc",
    defaultNameKey: "databaseKinds.defaultName",
  },
]

/** The names of the kind's parts in the interface language; nothing for an empty database. */
export function kindLabels(kind: DatabaseKind, t: TFunction): Record<string, string> {
  if (kind !== "taskBoard") return {}
  return Object.fromEntries(
    // A key holds a colon, which i18next would take for a namespace separator.
    TASK_BOARD_LABEL_KEYS.map((key) => [
      key,
      t(`databaseKinds.labels.${key}`, { nsSeparator: false }),
    ]),
  )
}

/** The name a new database of `kind` is offered under. */
export function defaultDatabaseName(kind: DatabaseKind, t: TFunction): string {
  const key = DATABASE_KINDS.find((entry) => entry.kind === kind)?.defaultNameKey
  return t(key ?? "defaults.untitled")
}

/** A name nobody typed follows the kind; a typed one stays. */
export function nameAfterKindChange(
  name: string,
  from: DatabaseKind,
  to: DatabaseKind,
  t: TFunction,
): string {
  return name === defaultDatabaseName(from, t) ? defaultDatabaseName(to, t) : name
}
