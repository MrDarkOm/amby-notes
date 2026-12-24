//! Property values to and from the YAML header of a note, and the header key a property reads.

use std::collections::BTreeMap;

use super::{FileValue, PropertyDefinition, PropertyValue};

pub fn property_value_to_frontmatter_value(
    value: &PropertyValue,
    property_def: &PropertyDefinition,
) -> Option<serde_yaml::Value> {
    match value {
        PropertyValue::Text { value, .. } => {
            if value.trim().is_empty() {
                None
            } else {
                Some(serde_yaml::Value::String(value.clone()))
            }
        }
        PropertyValue::Number { decimal, .. } => {
            if decimal.trim().is_empty() {
                None
            } else if let Ok(n) = decimal.parse::<i64>() {
                Some(serde_yaml::Value::Number(serde_yaml::Number::from(n)))
            } else {
                Some(serde_yaml::Value::String(decimal.clone()))
            }
        }
        PropertyValue::Checkbox { checked, .. } => Some(serde_yaml::Value::Bool(*checked)),
        PropertyValue::Date {
            start,
            end,
            time_zone,
            extra,
        } => {
            if start.trim().is_empty() {
                None
            } else if end.is_none() && time_zone.is_none() && extra.is_empty() {
                Some(serde_yaml::Value::String(start.clone()))
            } else {
                let mut map = serde_yaml::Mapping::new();
                map.insert(
                    serde_yaml::Value::String("start".to_string()),
                    serde_yaml::Value::String(start.clone()),
                );
                if let Some(end) = end {
                    map.insert(
                        serde_yaml::Value::String("end".to_string()),
                        serde_yaml::Value::String(end.clone()),
                    );
                }
                if let Some(tz) = time_zone {
                    map.insert(
                        serde_yaml::Value::String("timeZone".to_string()),
                        serde_yaml::Value::String(tz.clone()),
                    );
                }
                for (k, v) in extra {
                    if let Ok(yv) = serde_yaml::to_value(v) {
                        map.insert(serde_yaml::Value::String(k.clone()), yv);
                    }
                }
                Some(serde_yaml::Value::Mapping(map))
            }
        }
        PropertyValue::Select { option_id, .. } | PropertyValue::Status { option_id, .. } => {
            let name = property_def
                .find_option_name(option_id)
                .unwrap_or(option_id);
            if name.trim().is_empty() {
                None
            } else {
                Some(serde_yaml::Value::String(name.to_string()))
            }
        }
        PropertyValue::MultiSelect { option_ids, .. } => {
            let names: Vec<serde_yaml::Value> = option_ids
                .iter()
                .map(|id| {
                    let name = property_def.find_option_name(id).unwrap_or(id);
                    serde_yaml::Value::String(name.to_string())
                })
                .collect();
            if names.is_empty() {
                None
            } else {
                Some(serde_yaml::Value::Sequence(names))
            }
        }
        PropertyValue::Url { value, .. } => {
            if value.trim().is_empty() {
                None
            } else {
                Some(serde_yaml::Value::String(value.clone()))
            }
        }
        PropertyValue::Relation {
            target_note_ids, ..
        } => {
            let items: Vec<serde_yaml::Value> = target_note_ids
                .iter()
                .map(|id| serde_yaml::Value::String(id.clone()))
                .collect();
            if items.is_empty() {
                None
            } else {
                Some(serde_yaml::Value::Sequence(items))
            }
        }
        PropertyValue::Files { items, .. } => {
            if items.is_empty() {
                None
            } else {
                let mut file_items = Vec::new();
                for item in items {
                    let mut map = serde_yaml::Mapping::new();
                    map.insert(
                        serde_yaml::Value::String("assetId".to_string()),
                        serde_yaml::Value::String(item.asset_id.clone()),
                    );
                    map.insert(
                        serde_yaml::Value::String("kind".to_string()),
                        serde_yaml::Value::String(item.kind.clone()),
                    );
                    map.insert(
                        serde_yaml::Value::String("relativePath".to_string()),
                        serde_yaml::Value::String(item.relative_path.clone()),
                    );
                    map.insert(
                        serde_yaml::Value::String("name".to_string()),
                        serde_yaml::Value::String(item.name.clone()),
                    );
                    map.insert(
                        serde_yaml::Value::String("mimeType".to_string()),
                        serde_yaml::Value::String(item.mime_type.clone()),
                    );
                    map.insert(
                        serde_yaml::Value::String("sizeBytes".to_string()),
                        serde_yaml::Value::Number(serde_yaml::Number::from(item.size_bytes)),
                    );
                    for (k, v) in &item.extra {
                        if let Ok(yv) = serde_yaml::to_value(v) {
                            map.insert(serde_yaml::Value::String(k.clone()), yv);
                        }
                    }
                    file_items.push(serde_yaml::Value::Mapping(map));
                }
                Some(serde_yaml::Value::Sequence(file_items))
            }
        }
        PropertyValue::Opaque(val) => serde_yaml::to_value(val).ok(),
    }
}

#[allow(clippy::needless_borrows_for_generic_args)]
pub fn frontmatter_value_to_property_value(
    yaml: &serde_yaml::Value,
    property_def: &PropertyDefinition,
) -> Option<PropertyValue> {
    match property_def {
        PropertyDefinition::Text(_) => {
            let s = match yaml {
                serde_yaml::Value::String(s) => s.clone(),
                serde_yaml::Value::Number(n) => n.to_string(),
                serde_yaml::Value::Bool(b) => b.to_string(),
                _ => return None,
            };
            Some(PropertyValue::Text {
                value: s,
                extra: BTreeMap::new(),
            })
        }
        PropertyDefinition::Number(_) => {
            let s = match yaml {
                serde_yaml::Value::Number(n) => n.to_string(),
                serde_yaml::Value::String(s) => s.clone(),
                _ => return None,
            };
            Some(PropertyValue::Number {
                decimal: s,
                extra: BTreeMap::new(),
            })
        }
        PropertyDefinition::Checkbox(_) => {
            let b = match yaml {
                serde_yaml::Value::Bool(b) => *b,
                serde_yaml::Value::String(s) => {
                    s.eq_ignore_ascii_case("true")
                        || s.trim() == "1"
                        || s.eq_ignore_ascii_case("yes")
                }
                serde_yaml::Value::Number(n) => n.as_i64() == Some(1),
                _ => false,
            };
            Some(PropertyValue::Checkbox {
                checked: b,
                extra: BTreeMap::new(),
            })
        }
        PropertyDefinition::Date(_) => match yaml {
            serde_yaml::Value::String(s) => {
                if s.trim().is_empty() {
                    return None;
                }
                Some(PropertyValue::Date {
                    start: s.clone(),
                    end: None,
                    time_zone: None,
                    extra: BTreeMap::new(),
                })
            }
            serde_yaml::Value::Mapping(map) => {
                let start = map
                    .get(&serde_yaml::Value::String("start".to_string()))
                    .or_else(|| map.get(&serde_yaml::Value::String("from".to_string())))
                    .and_then(|v| match v {
                        serde_yaml::Value::String(s) => Some(s.clone()),
                        serde_yaml::Value::Number(n) => Some(n.to_string()),
                        _ => None,
                    })?;
                let end = map
                    .get(&serde_yaml::Value::String("end".to_string()))
                    .or_else(|| map.get(&serde_yaml::Value::String("to".to_string())))
                    .and_then(|v| match v {
                        serde_yaml::Value::String(s) => Some(s.clone()),
                        serde_yaml::Value::Number(n) => Some(n.to_string()),
                        _ => None,
                    });
                let time_zone = map
                    .get(&serde_yaml::Value::String("timeZone".to_string()))
                    .or_else(|| map.get(&serde_yaml::Value::String("time_zone".to_string())))
                    .and_then(|v| match v {
                        serde_yaml::Value::String(s) => Some(s.clone()),
                        _ => None,
                    });
                let mut extra = BTreeMap::new();
                for (k, v) in map {
                    if let serde_yaml::Value::String(k_str) = k {
                        if !matches!(
                            k_str.as_str(),
                            "start" | "from" | "end" | "to" | "timeZone" | "time_zone"
                        ) {
                            if let Ok(jv) = serde_json::to_value(v) {
                                extra.insert(k_str.clone(), jv);
                            }
                        }
                    }
                }
                Some(PropertyValue::Date {
                    start,
                    end,
                    time_zone,
                    extra,
                })
            }
            _ => None,
        },
        PropertyDefinition::Select(_) => {
            let text = match yaml {
                serde_yaml::Value::String(s) => s.as_str(),
                _ => return None,
            };
            let option_id = property_def
                .find_option_id(text)
                .map(|id| id.to_string())
                .unwrap_or_else(|| text.to_string());
            Some(PropertyValue::Select {
                option_id,
                extra: BTreeMap::new(),
            })
        }
        PropertyDefinition::Status(_) => {
            let text = match yaml {
                serde_yaml::Value::String(s) => s.as_str(),
                _ => return None,
            };
            let option_id = property_def
                .find_option_id(text)
                .map(|id| id.to_string())
                .unwrap_or_else(|| text.to_string());
            Some(PropertyValue::Status {
                option_id,
                extra: BTreeMap::new(),
            })
        }
        PropertyDefinition::MultiSelect(_) => {
            let mut option_ids = Vec::new();
            match yaml {
                serde_yaml::Value::Sequence(items) => {
                    for item in items {
                        if let serde_yaml::Value::String(s) = item {
                            let opt_id = property_def
                                .find_option_id(s)
                                .map(|id| id.to_string())
                                .unwrap_or_else(|| s.clone());
                            option_ids.push(opt_id);
                        }
                    }
                }
                serde_yaml::Value::String(s) => {
                    for part in s.split(',') {
                        let trimmed = part.trim();
                        if !trimmed.is_empty() {
                            let opt_id = property_def
                                .find_option_id(trimmed)
                                .map(|id| id.to_string())
                                .unwrap_or_else(|| trimmed.to_string());
                            option_ids.push(opt_id);
                        }
                    }
                }
                _ => return None,
            }
            Some(PropertyValue::MultiSelect {
                option_ids,
                extra: BTreeMap::new(),
            })
        }
        PropertyDefinition::Url(_) => {
            let s = match yaml {
                serde_yaml::Value::String(s) => s.clone(),
                _ => return None,
            };
            Some(PropertyValue::Url {
                value: s,
                extra: BTreeMap::new(),
            })
        }
        PropertyDefinition::Files(_) => match yaml {
            serde_yaml::Value::Sequence(items) => {
                let mut file_items = Vec::new();
                for item in items {
                    match item {
                        serde_yaml::Value::Mapping(map) => {
                            let get_str = |key: &str| {
                                map.get(&serde_yaml::Value::String(key.to_string()))
                                    .and_then(|v| v.as_str())
                                    .map(str::to_owned)
                            };
                            let name = get_str("name").unwrap_or_default();
                            let asset_id = get_str("assetId")
                                .or_else(|| get_str("asset_id"))
                                .unwrap_or_else(|| ulid::Ulid::generate().to_string());
                            let kind = get_str("kind").unwrap_or_else(|| "asset".to_string());
                            let relative_path = get_str("relativePath")
                                .or_else(|| get_str("relative_path"))
                                .unwrap_or_else(|| format!("assets/{name}"));
                            let mime_type = get_str("mimeType")
                                .or_else(|| get_str("mime_type"))
                                .unwrap_or_default();
                            let size_bytes = map
                                .get(&serde_yaml::Value::String("sizeBytes".to_string()))
                                .or_else(|| {
                                    map.get(&serde_yaml::Value::String("size_bytes".to_string()))
                                })
                                .and_then(|v| v.as_u64())
                                .unwrap_or(0);
                            let mut extra = BTreeMap::new();
                            for (k, v) in map {
                                if let serde_yaml::Value::String(k_str) = k {
                                    if !matches!(
                                        k_str.as_str(),
                                        "assetId"
                                            | "asset_id"
                                            | "kind"
                                            | "relativePath"
                                            | "relative_path"
                                            | "name"
                                            | "mimeType"
                                            | "mime_type"
                                            | "sizeBytes"
                                            | "size_bytes"
                                    ) {
                                        if let Ok(jv) = serde_json::to_value(v) {
                                            extra.insert(k_str.clone(), jv);
                                        }
                                    }
                                }
                            }
                            file_items.push(FileValue {
                                asset_id,
                                kind,
                                relative_path,
                                name,
                                mime_type,
                                size_bytes,
                                extra,
                            });
                        }
                        serde_yaml::Value::String(name) => {
                            file_items.push(FileValue {
                                asset_id: ulid::Ulid::generate().to_string(),
                                kind: "asset".to_string(),
                                relative_path: format!("assets/{name}"),
                                name: name.clone(),
                                mime_type: "".to_string(),
                                size_bytes: 0,
                                extra: BTreeMap::new(),
                            });
                        }
                        _ => {}
                    }
                }
                Some(PropertyValue::Files {
                    items: file_items,
                    extra: BTreeMap::new(),
                })
            }
            _ => None,
        },
        PropertyDefinition::Relation(_) => {
            let mut target_note_ids = Vec::new();
            match yaml {
                serde_yaml::Value::Sequence(items) => {
                    for item in items {
                        if let serde_yaml::Value::String(s) = item {
                            let clean = s.trim().trim_start_matches("[[").trim_end_matches("]]");
                            target_note_ids.push(clean.to_string());
                        }
                    }
                }
                serde_yaml::Value::String(s) => {
                    let clean = s.trim().trim_start_matches("[[").trim_end_matches("]]");
                    target_note_ids.push(clean.to_string());
                }
                _ => return None,
            }
            Some(PropertyValue::Relation {
                target_note_ids,
                extra: BTreeMap::new(),
            })
        }
        _ => None,
    }
}

pub fn is_reserved_system_key(key: &str) -> bool {
    let lower = key.trim().to_ascii_lowercase();
    lower == "amby-id"
        || lower == "amby-title"
        || lower == "amby-views"
        || lower == "amby-database"
        || lower.starts_with("amby-")
}

pub fn resolve_property_yaml_value<'a>(
    mapping: &'a serde_yaml::Mapping,
    property_def: &PropertyDefinition,
) -> Option<&'a serde_yaml::Value> {
    let storage_key = property_def.storage_key();
    let prop_id = property_def.id();
    let prop_name = property_def.name();

    // 1. Exact match on storage_key (yaml_binding.key if present)
    if let Some(sk) = storage_key {
        if !is_reserved_system_key(sk) {
            for (k, v) in mapping {
                if let serde_yaml::Value::String(k_str) = k {
                    if k_str == sk {
                        return Some(v);
                    }
                }
            }
        }
    }

    // 2. Exact match on property_id
    if let Some(id) = prop_id {
        if !is_reserved_system_key(id) {
            for (k, v) in mapping {
                if let serde_yaml::Value::String(k_str) = k {
                    if k_str == id {
                        return Some(v);
                    }
                }
            }
        }
    }

    // 3. Case-insensitive match on storage_key
    if let Some(sk) = storage_key {
        if !is_reserved_system_key(sk) {
            let matches: Vec<&'a serde_yaml::Value> = mapping
                .iter()
                .filter_map(|(k, v)| {
                    if let serde_yaml::Value::String(k_str) = k {
                        if !is_reserved_system_key(k_str) && k_str.trim().eq_ignore_ascii_case(sk) {
                            return Some(v);
                        }
                    }
                    None
                })
                .collect();
            if !matches.is_empty() {
                return Some(matches[0]);
            }
        }
    }

    // 4. Exact match on display name (legacy fallback)
    if let Some(name) = prop_name {
        if !is_reserved_system_key(name) && Some(name) != storage_key {
            for (k, v) in mapping {
                if let serde_yaml::Value::String(k_str) = k {
                    if k_str == name && !is_reserved_system_key(k_str) {
                        return Some(v);
                    }
                }
            }
        }
    }

    // 5. Case-insensitive match on display name (legacy fallback)
    if let Some(name) = prop_name {
        if !is_reserved_system_key(name) && Some(name) != storage_key {
            let matches: Vec<&'a serde_yaml::Value> = mapping
                .iter()
                .filter_map(|(k, v)| {
                    if let serde_yaml::Value::String(k_str) = k {
                        if !is_reserved_system_key(k_str) && k_str.trim().eq_ignore_ascii_case(name)
                        {
                            return Some(v);
                        }
                    }
                    None
                })
                .collect();
            if !matches.is_empty() {
                return Some(matches[0]);
            }
        }
    }

    None
}
