/**
 * Host shared-module registry for official dynamically loaded packages (e.g. `amby.creative`).
 *
 * Exposing these namespace objects on one global host object guarantees that a dynamically
 * imported package shares the exact same runtime instances as the host application (one React,
 * one ReactDOM, one i18next, one Zustand store per store, one React Context per context).
 *
 * `shared-modules.test.ts` checks this map against every non-test external value import in
 * `src/components/workspace/creative/**` so it cannot silently drift.
 */
import * as m_tauri_event from "@tauri-apps/api/event"
import * as m_lucide_react from "lucide-react"
import * as m_motion_react from "motion/react"
import * as m_react from "react"
import * as m_react_dom from "react-dom"
import * as m_react_i18next from "react-i18next"
import * as m_react_jsx_runtime from "react/jsx-runtime"
import * as m_zustand from "zustand"

import * as m_ui_amby_select from "@/components/ui/amby-select"
import * as m_ui_button from "@/components/ui/button"
import * as m_ui_context_menu from "@/components/ui/context-menu"
import * as m_ui_dialog from "@/components/ui/dialog"
import * as m_ui_dropdown_menu from "@/components/ui/dropdown-menu"
import * as m_ui_fold from "@/components/ui/fold"
import * as m_ui_input from "@/components/ui/input"
import * as m_ui_switch from "@/components/ui/switch"

import * as m_ws_app_config from "@/components/workspace/app-config"
import * as m_creative_nav_store from "@/components/workspace/creative/creative-nav-store"
import * as m_creative_placement_store from "@/components/workspace/creative/creative-placement-store"
import * as m_creative_settings_store from "@/components/workspace/creative/creative-settings-store"
import * as m_creative_project_store from "@/components/workspace/creative/project-store"
import * as m_db_cell from "@/components/workspace/database/database-cell"
import * as m_db_store from "@/components/workspace/database/database-store"
import * as m_db_icon_picker_button from "@/components/workspace/database/icon-picker-button"
import * as m_db_cover_resolver from "@/components/workspace/database/layouts/cover-resolver"
import * as m_db_gallery_cover from "@/components/workspace/database/layouts/gallery-cover"
import * as m_db_gallery_preview from "@/components/workspace/database/layouts/gallery-preview"
import * as m_db_use_cover_resolver from "@/components/workspace/database/layouts/use-cover-resolver"
import * as m_db_option_model from "@/components/workspace/database/option-model"
import * as m_db_property_value from "@/components/workspace/database/property-value"
import * as m_db_row_order from "@/components/workspace/database/row-order"
import * as m_db_value_format from "@/components/workspace/database/value-format"
import * as m_db_view_config from "@/components/workspace/database/view-config"
import * as m_editor_entity_names_ctx from "@/components/workspace/editor/entity-names-context"
import * as m_editor_heading_hints_ctx from "@/components/workspace/editor/heading-hints-context"
import * as m_editor_note_pages_ctx from "@/components/workspace/editor/note-pages-context"
import * as m_ws_icon_value from "@/components/workspace/icon-value"
import * as m_ws_icon_values from "@/components/workspace/icon-values"
import * as m_ws_notice_line from "@/components/workspace/notices/notice-line"
import * as m_page_floating_bar from "@/components/workspace/page-chrome/page-floating-bar"
import * as m_page_header_bar from "@/components/workspace/page-chrome/page-header-bar"
import * as m_page_menu_items from "@/components/workspace/page-chrome/page-menu-items"
import * as m_panels_panel_section from "@/components/workspace/panels/panel-section"
import * as m_panels_panel_sections_store from "@/components/workspace/panels/panel-sections-store"
import * as m_settings_common from "@/components/workspace/settings/settings-common"
import * as m_ws_show_in_file_manager from "@/components/workspace/show-in-file-manager"
import * as m_tiptap_asset_resolver from "@/components/workspace/tiptap/asset-resolver"
import * as m_tiptap_markdown_parser from "@/components/workspace/tiptap/markdown-parser"
import * as m_tiptap_missing_headings from "@/components/workspace/tiptap/missing-headings"
import * as m_ws_use_doc_store from "@/components/workspace/use-doc-store"
import * as m_ws_use_settings_store from "@/components/workspace/use-settings-store"
import * as m_ws_use_view_state_store from "@/components/workspace/use-view-state-store"
import * as m_ws_mutations from "@/components/workspace/workspace-mutations"
import * as m_ws_tree_utils from "@/components/workspace/workspace-tree-utils"

import * as m_lib_async_disposable from "@/lib/async-disposable"
import * as m_lib_keyboard from "@/lib/keyboard"
import * as m_lib_logger from "@/lib/logger"
import * as m_lib_creative_surfaces from "@/lib/modules/host/creative-surfaces"
import * as m_lib_motion from "@/lib/motion"
import * as m_lib_motion_config from "@/lib/motion-config"
import * as m_lib_operation_errors from "@/lib/operation-errors"
import * as m_lib_storage from "@/lib/storage"
import * as m_lib_fractional_index from "@/lib/storage/fractional-index"
import * as m_lib_manuscript_compiler from "@/lib/storage/manuscript-compiler"
import * as m_lib_themes from "@/lib/themes"
import * as m_lib_utils from "@/lib/utils"
import * as m_locales_resources from "@/locales/resources"
import * as m_themes_palettes from "@/themes/palettes"

export const SHARED_MODULES_GLOBAL_KEY = "__AMBY_SHARED_MODULES__"

export const SHARED_MODULES: Readonly<Record<string, Record<string, unknown>>> = Object.freeze({
  "@/components/ui/amby-select": m_ui_amby_select,
  "@/components/ui/button": m_ui_button,
  "@/components/ui/context-menu": m_ui_context_menu,
  "@/components/ui/dialog": m_ui_dialog,
  "@/components/ui/dropdown-menu": m_ui_dropdown_menu,
  "@/components/ui/fold": m_ui_fold,
  "@/components/ui/input": m_ui_input,
  "@/components/ui/switch": m_ui_switch,
  "@/components/workspace/app-config": m_ws_app_config,
  "@/components/workspace/creative/creative-nav-store": m_creative_nav_store,
  "@/components/workspace/creative/creative-placement-store": m_creative_placement_store,
  "@/components/workspace/creative/creative-settings-store": m_creative_settings_store,
  "@/components/workspace/creative/project-store": m_creative_project_store,
  "@/components/workspace/database/database-cell": m_db_cell,
  "@/components/workspace/database/database-store": m_db_store,
  "@/components/workspace/database/icon-picker-button": m_db_icon_picker_button,
  "@/components/workspace/database/layouts/cover-resolver": m_db_cover_resolver,
  "@/components/workspace/database/layouts/gallery-cover": m_db_gallery_cover,
  "@/components/workspace/database/layouts/gallery-preview": m_db_gallery_preview,
  "@/components/workspace/database/layouts/use-cover-resolver": m_db_use_cover_resolver,
  "@/components/workspace/database/option-model": m_db_option_model,
  "@/components/workspace/database/property-value": m_db_property_value,
  "@/components/workspace/database/row-order": m_db_row_order,
  "@/components/workspace/database/value-format": m_db_value_format,
  "@/components/workspace/database/view-config": m_db_view_config,
  "@/components/workspace/editor/entity-names-context": m_editor_entity_names_ctx,
  "@/components/workspace/editor/heading-hints-context": m_editor_heading_hints_ctx,
  "@/components/workspace/editor/note-pages-context": m_editor_note_pages_ctx,
  "@/components/workspace/icon-value": m_ws_icon_value,
  "@/components/workspace/icon-values": m_ws_icon_values,
  "@/components/workspace/notices/notice-line": m_ws_notice_line,
  "@/components/workspace/page-chrome/page-floating-bar": m_page_floating_bar,
  "@/components/workspace/page-chrome/page-header-bar": m_page_header_bar,
  "@/components/workspace/page-chrome/page-menu-items": m_page_menu_items,
  "@/components/workspace/panels/panel-section": m_panels_panel_section,
  "@/components/workspace/panels/panel-sections-store": m_panels_panel_sections_store,
  "@/components/workspace/settings/settings-common": m_settings_common,
  "@/components/workspace/show-in-file-manager": m_ws_show_in_file_manager,
  "@/components/workspace/tiptap/asset-resolver": m_tiptap_asset_resolver,
  "@/components/workspace/tiptap/markdown-parser": m_tiptap_markdown_parser,
  "@/components/workspace/tiptap/missing-headings": m_tiptap_missing_headings,
  "@/components/workspace/use-doc-store": m_ws_use_doc_store,
  "@/components/workspace/use-settings-store": m_ws_use_settings_store,
  "@/components/workspace/use-view-state-store": m_ws_use_view_state_store,
  "@/components/workspace/workspace-mutations": m_ws_mutations,
  "@/components/workspace/workspace-tree-utils": m_ws_tree_utils,
  "@/lib/async-disposable": m_lib_async_disposable,
  "@/lib/keyboard": m_lib_keyboard,
  "@/lib/logger": m_lib_logger,
  "@/lib/modules/host/creative-surfaces": m_lib_creative_surfaces,
  "@/lib/motion": m_lib_motion,
  "@/lib/motion-config": m_lib_motion_config,
  "@/lib/operation-errors": m_lib_operation_errors,
  "@/lib/storage": m_lib_storage,
  "@/lib/storage/fractional-index": m_lib_fractional_index,
  "@/lib/storage/manuscript-compiler": m_lib_manuscript_compiler,
  "@/lib/themes": m_lib_themes,
  "@/lib/utils": m_lib_utils,
  "@/locales/resources": m_locales_resources,
  "@/themes/palettes": m_themes_palettes,
  "@tauri-apps/api/event": m_tauri_event,
  "lucide-react": m_lucide_react,
  "motion/react": m_motion_react,
  react: m_react,
  "react-dom": m_react_dom,
  "react-i18next": m_react_i18next,
  "react/jsx-runtime": m_react_jsx_runtime,
  zustand: m_zustand,
})

/** Exposes the host shared-module registry on `globalThis` for dynamically imported packages. */
export function installSharedModulesRegistry(): Readonly<Record<string, Record<string, unknown>>> {
  ;(globalThis as Record<string, unknown>)[SHARED_MODULES_GLOBAL_KEY] = SHARED_MODULES
  return SHARED_MODULES
}
