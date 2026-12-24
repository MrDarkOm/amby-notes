import { logger } from "../logger"
import type {
  FsMutationResult,
  UndoRecord,
  DeleteMode,
  LayerKind,
  LayerResult,
  NoteLayers,
} from "./types"
import { getAdapter, mutationsRepository } from "./adapter-instance"

// Mutations & Canvas / Layers
export const createFolder = (vaultPath: string, name: string): Promise<string> =>
  mutationsRepository.createFolder(vaultPath, name)
export const createCanvasFile = (
  vaultPath: string,
  parentPath: string | null,
  name: string,
): Promise<string> => mutationsRepository.createCanvasFile(vaultPath, parentPath, name)
export const attachCanvasToNote = (
  vaultPath: string,
  canvasPath: string,
): Promise<FsMutationResult> => mutationsRepository.attachCanvasToNote(vaultPath, canvasPath)
export const createSketchFile = (
  vaultPath: string,
  parentPath: string | null,
  name: string,
): Promise<string> => mutationsRepository.createSketchFile(vaultPath, parentPath, name)
export const attachSketchToNote = (
  vaultPath: string,
  sketchPath: string,
): Promise<FsMutationResult> => mutationsRepository.attachSketchToNote(vaultPath, sketchPath)
export const renameItem = (
  vaultPath: string,
  path: string,
  newName: string,
): Promise<FsMutationResult> => mutationsRepository.renameItem(vaultPath, path, newName)
export const moveItem = (
  vaultPath: string,
  sourcePath: string,
  targetPath: string,
): Promise<FsMutationResult> => mutationsRepository.moveItem(vaultPath, sourcePath, targetPath)
export const deleteItem = (
  vaultPath: string,
  path: string,
  mode?: DeleteMode,
): Promise<FsMutationResult> => mutationsRepository.deleteItem(vaultPath, path, mode)
export const archiveItem = (vaultPath: string, path: string): Promise<FsMutationResult> =>
  mutationsRepository.archiveItem(vaultPath, path)
export const undoMutation = (record: UndoRecord): Promise<FsMutationResult> => {
  logger.info("storage.undo_mutation", { kind: record.kind })
  return getAdapter().undoMutation(record)
}
export const beginMerge = (targetPath: string): Promise<string | null> =>
  getAdapter().beginMerge(targetPath)
export const finishMerge = (
  vaultPath: string,
  sourcePath: string,
  targetPath: string,
  snapshotId: string,
): Promise<FsMutationResult> => {
  logger.info("storage.finish_merge", { sourcePath, targetPath })
  return getAdapter().finishMerge(vaultPath, sourcePath, targetPath, snapshotId)
}
export const noteLayers = (notePath: string): Promise<NoteLayers> =>
  mutationsRepository.noteLayers(notePath)
export const createLayer = (notePath: string, kind: LayerKind): Promise<LayerResult> =>
  mutationsRepository.createLayer(notePath, kind)
export const unlinkLayer = (
  vaultPath: string,
  notePath: string,
  kind: LayerKind,
): Promise<FsMutationResult> => mutationsRepository.unlinkLayer(vaultPath, notePath, kind)
export const deleteLayer = (
  vaultPath: string,
  notePath: string,
  kind: LayerKind,
): Promise<FsMutationResult> => mutationsRepository.deleteLayer(vaultPath, notePath, kind)
