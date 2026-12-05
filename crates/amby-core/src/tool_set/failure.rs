//! A refused tool call: its stable code and what it leaves to choose from.

use std::path::Path;

use serde_json::{json, Value};

use crate::vault_tools::{self, Mutation};

#[derive(Debug)]
pub struct Failure {
    code: String,
    detail: serde_json::Map<String, Value>,
}

impl Failure {
    pub fn into_json(self) -> Value {
        let mut reply = json!({"error": self.code});
        for (key, value) in self.detail {
            reply[key] = value;
        }
        reply
    }

    /// The code with the detail of a refused change.
    pub fn explained(root: &Path, code: String, request: &Mutation) -> Self {
        Self {
            detail: vault_tools::database_values::explain(root, &code, request),
            code,
        }
    }

    pub fn with_detail(code: String, detail: serde_json::Map<String, Value>) -> Self {
        Self { code, detail }
    }

    pub fn into_parts(self) -> (String, serde_json::Map<String, Value>) {
        (self.code, self.detail)
    }

    pub fn code(&self) -> &str {
        &self.code
    }
}

impl From<String> for Failure {
    fn from(code: String) -> Self {
        Self {
            code,
            detail: serde_json::Map::new(),
        }
    }
}

impl From<&'static str> for Failure {
    fn from(code: &'static str) -> Self {
        code.to_owned().into()
    }
}
