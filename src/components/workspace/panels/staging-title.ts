import type { StagingRecoveryEntry } from "@/lib/storage"

/** The file name a person knows: the staged name `.a.md.amby-tmp-1-2` stands for `a.md`. */
export function stagingTitle(entry: StagingRecoveryEntry): string {
  const leaf = (entry.originalPath ?? entry.fileName).replace(/\\/g, "/").split("/").pop() ?? ""
  const target = /^\.(.+)\.amby-tmp-\d+-\d+$/u.exec(leaf)?.[1]
  return target ?? leaf.replace(/^\./u, "") ?? entry.fileName
}
