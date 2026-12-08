//! One tool set for every Amby surface (docs/road/ai-panel-tools.md). Schemas live in
//! [`definitions`], read dispatch in [`reads`]; the `amby mcp` server, the desktop AI bridge and
//! the API providers all build their tool lists from here.

pub mod daily;
mod definitions;
pub mod edit;
mod extra_reads;
mod failure;
mod patience;
mod reads;
#[cfg(test)]
mod tests;
mod writes;

pub use definitions::*;
pub use extra_reads::extra_read;
pub use failure::Failure;
pub use patience::Patience;
pub use reads::*;
pub use writes::*;

use serde_json::Value;

/// Every read-only tool the vault offers, in the `amby mcp` server's order and without
/// module filtering. The panel offers a subset (`ai_tools::panel_definitions`).
pub fn read_definitions() -> Vec<Value> {
    let mut tools = crate::ai_tools::mcp_definitions(true);
    tools.push(crate::ai_tools::list_tags_definition());
    tools.push(get_properties_definition());
    tools.extend(notes_read_definitions());
    tools.extend(extra_read_definitions());
    tools.extend(
        DOMAIN_READS.iter().map(|(name, description, fields, _)| {
            domain_definition(name, description, fields, true)
        }),
    );
    tools
}

/// The shared definition of a read-only tool.
pub fn definition_of(name: &str) -> Option<Value> {
    read_definitions()
        .into_iter()
        .find(|tool| tool["name"] == name)
}

/// Every write tool, in the `amby mcp` server's order, for the workspace modules `enabled`
/// accepts (the module filter of a tool that belongs to one).
pub fn write_definitions(
    enabled: &dyn Fn(Option<crate::vault_tools::modules::Module>) -> bool,
) -> Vec<Value> {
    let offered = |tool: &Value| enabled(tool["name"].as_str().and_then(module_of));
    let mut tools: Vec<Value> = DOMAIN_WRITES
        .iter()
        .filter(|(_, _, _, module)| enabled(*module))
        .map(|(name, description, fields, _)| domain_definition(name, description, fields, false))
        .collect();
    tools.extend(
        STRUCTURAL
            .iter()
            .map(|(name, description, fields)| definition(name, description, fields, true, false)),
    );
    tools.extend(notes_write_definitions());
    tools.extend(extra_write_definitions().into_iter().filter(offered));
    tools.extend(
        PROPERTY_WRITES
            .iter()
            .map(|(name, description, fields)| property_definition(name, description, fields)),
    );
    tools.extend(text_write_definitions());
    tools
}

/// The shared definition of a write tool, whatever its module.
pub fn write_definition_of(name: &str) -> Option<Value> {
    write_definitions(&|_| true)
        .into_iter()
        .find(|tool| tool["name"] == name)
}

/// The workspace module a write tool needs, if it belongs to one.
pub fn write_module_of(name: &str) -> Option<crate::vault_tools::modules::Module> {
    DOMAIN_WRITES
        .iter()
        .find(|(tool, _, _, _)| *tool == name)
        .and_then(|(_, _, _, module)| *module)
        .or_else(|| module_of(name))
}

/// The workspace module a read tool needs, if it belongs to one.
pub fn read_module_of(name: &str) -> Option<crate::vault_tools::modules::Module> {
    DOMAIN_READS
        .iter()
        .find(|(tool, _, _, _)| *tool == name)
        .and_then(|(_, _, _, module)| *module)
        .or_else(|| module_of(name))
}
