import tailwindcss from "@tailwindcss/postcss"
import { densityScalePlugin } from "./scripts/postcss-density-scale.mjs"

export default {
  plugins: [tailwindcss(), densityScalePlugin()],
}
