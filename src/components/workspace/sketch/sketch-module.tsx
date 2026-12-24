import { defineSketchModule } from "./sketch-definition"

export const SKETCH_MODULE_DEFINITION = defineSketchModule(() => import("./sketch-editor"))
