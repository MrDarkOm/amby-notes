//! What a rewrite step of the journal does, apart from the text it was planned for: a note that
//! somebody saved meanwhile gets the same change in the text it holds now.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::index::refactor::{render_rewrite, render_rewrite_again, PlannedWikiRewrite};
use crate::{bundle, frontmatter};

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub(super) struct RewriteRule {
    /// Wikilink texts, old and new.
    links: Vec<(String, String)>,
    /// Paths written out in full, old and new.
    literals: Vec<(String, String)>,
    /// The title of the renamed page.
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    /// The name inside a renamed database file.
    #[serde(skip_serializing_if = "Option::is_none")]
    manifest_name: Option<String>,
}

impl RewriteRule {
    pub(super) fn for_links(plan: PlannedWikiRewrite) -> Self {
        Self {
            links: plan.replacements,
            literals: plan.literal_replacements,
            ..Self::default()
        }
    }

    pub(super) fn for_manifest(name: &str) -> Self {
        Self {
            manifest_name: Some(name.to_owned()),
            ..Self::default()
        }
    }

    pub(super) fn with_title(mut self, name: &str) -> Self {
        self.title = Some(name.to_owned());
        self
    }

    /// The planned change of a text that was not rewritten yet. `None`: there is nothing to change.
    pub(super) fn render(&self, path: &Path, text: &str) -> Option<String> {
        self.apply(path, text, render_rewrite)
    }

    /// [`Self::render`] for a text that may hold the change already, whole or in part.
    pub(super) fn render_again(&self, path: &Path, text: &str) -> Option<String> {
        self.apply(path, text, render_rewrite_again)
    }

    fn apply(
        &self,
        path: &Path,
        text: &str,
        rewrite: fn(&PlannedWikiRewrite, &str) -> Option<String>,
    ) -> Option<String> {
        if let Some(name) = &self.manifest_name {
            return bundle::render_manifest_name(text.as_bytes(), name)
                .ok()
                .flatten();
        }
        let plan = PlannedWikiRewrite {
            source_path: path.to_owned(),
            replacements: self.links.clone(),
            literal_replacements: self.literals.clone(),
        };
        let mut next = rewrite(&plan, text).unwrap_or_else(|| text.to_owned());
        // The explicit Amby title of a renamed page, without reserializing YAML.
        if let Some(title) = &self.title {
            if frontmatter::parse_markdown(&next).display_title.is_some() {
                if let Ok(titled) = frontmatter::replace_yaml_binding_lossless(
                    &next,
                    frontmatter::AMBY_TITLE_FIELD,
                    &title.as_str().into(),
                ) {
                    next = titled;
                }
            }
        }
        (next != text).then_some(next)
    }
}
