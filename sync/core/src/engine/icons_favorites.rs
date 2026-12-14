//! Keyed three-way merge for the vault's icon and favorite sidecars.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::Value;

use super::merge::{MergeOutcome, MERGE_MAX_BYTES};

/// The only two keyed workspace sidecars.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// An unordered map from item id to icon.
    Icons,
    /// An ordered set of item ids.
    Favorites,
}

impl Kind {
    /// File name relative to the vault's metadata directory.
    pub fn file(self) -> &'static str {
        match self {
            Self::Icons => "icons.jsonl",
            Self::Favorites => "favorites.jsonl",
        }
    }

    /// Classify only the exact files admitted by the sync rules.
    pub fn from_path(path: &str) -> Option<Self> {
        match path.to_ascii_lowercase().as_str() {
            ".amby/icons.jsonl" => Some(Self::Icons),
            ".amby/favorites.jsonl" => Some(Self::Favorites),
            _ => None,
        }
    }
}

/// Item IDs are opaque except for path-based folder keys.
pub fn is_portable_id(id: &str) -> bool {
    if let Some(path) = id.strip_prefix("folder:") {
        !path.contains(['\\', ':', '\0'])
            && path
                .split('/')
                .all(|segment| !matches!(segment, "" | "." | ".."))
    } else {
        !id.is_empty() && !id.contains(['/', '\\', '\0']) && !id.ends_with(':')
    }
}

struct Row<'a> {
    raw: &'a str,
    value: Value,
}

struct File<'a> {
    rows: BTreeMap<String, Row<'a>>,
    order: Vec<String>,
}

fn parse(kind: Kind, bytes: &[u8]) -> Option<File<'_>> {
    if bytes.len() > MERGE_MAX_BYTES {
        return None;
    }
    let text = std::str::from_utf8(bytes).ok()?;
    let mut rows = BTreeMap::new();
    let mut order = Vec::new();
    for raw in text.split_terminator('\n') {
        let value: Value = serde_json::from_str(raw).ok()?;
        let id = value.get("id")?.as_str()?.to_owned();
        if !is_portable_id(&id)
            || (kind == Kind::Icons && value.get("icon").and_then(Value::as_str).is_none())
            || rows.insert(id.clone(), Row { raw, value }).is_some()
        {
            return None;
        }
        order.push(id);
    }
    Some(File { rows, order })
}

/// Admit only readable, unambiguous rows into the merge base.
pub fn is_mergeable(kind: Kind, bytes: &[u8]) -> bool {
    parse(kind, bytes).is_some()
}

fn same(a: Option<&Row<'_>>, b: Option<&Row<'_>>) -> bool {
    a.map(|row| &row.value) == b.map(|row| &row.value)
}

/// Merge by item id, retaining the chosen row's original spelling. A malformed
/// or opaque row, or a divergent update to a row, uses the whole-file conflict.
pub fn merge(kind: Kind, base: &[u8], local: &[u8], remote: &[u8]) -> MergeOutcome {
    let (Some(base), Some(local), Some(remote)) =
        (parse(kind, base), parse(kind, local), parse(kind, remote))
    else {
        return MergeOutcome::Conflict(Vec::new());
    };
    let ids: BTreeSet<_> = base
        .rows
        .keys()
        .chain(local.rows.keys())
        .chain(remote.rows.keys())
        .collect();
    let mut rows = BTreeMap::new();
    for id in ids {
        let (before, left, right) = (base.rows.get(id), local.rows.get(id), remote.rows.get(id));
        if kind == Kind::Favorites && before.is_some() && (left.is_none() || right.is_none()) {
            continue;
        }
        let row = if same(left, right) || same(right, before) {
            left
        } else if same(left, before) {
            right
        } else {
            return MergeOutcome::Conflict(Vec::new());
        };
        if let Some(row) = row {
            rows.insert(id.as_str(), row.raw);
        }
    }

    let order = match kind {
        Kind::Icons => rows.keys().copied().collect(),
        Kind::Favorites => favorite_order(&base, [&local, &remote], &rows),
    };
    let mut out = Vec::new();
    for id in order {
        out.extend_from_slice(rows[id].trim_end_matches('\r').as_bytes());
        out.push(b'\n');
    }
    MergeOutcome::Clean(out)
}

fn favorite_order<'a>(
    base: &'a File<'_>,
    sides: [&'a File<'_>; 2],
    rows: &BTreeMap<&str, &str>,
) -> Vec<&'a str> {
    // An addition belongs immediately before the next surviving base item in
    // its source. Use source order within each gap, with local first on ties.
    let mut seen = BTreeSet::new();
    let mut inserts = BTreeMap::<Option<&str>, Vec<&str>>::new();
    for side in sides {
        let mut pending = Vec::new();
        for id in side
            .order
            .iter()
            .map(String::as_str)
            .filter(|id| rows.contains_key(id))
        {
            if base.rows.contains_key(id) {
                inserts.entry(Some(id)).or_default().append(&mut pending);
            } else if seen.insert(id) {
                pending.push(id);
            }
        }
        inserts.entry(None).or_default().append(&mut pending);
    }
    let mut result = Vec::new();
    for id in base
        .order
        .iter()
        .map(String::as_str)
        .filter(|id| rows.contains_key(id))
    {
        result.extend(inserts.remove(&Some(id)).into_iter().flatten());
        result.push(id);
    }
    result.extend(inserts.remove(&None).into_iter().flatten());
    result
}
