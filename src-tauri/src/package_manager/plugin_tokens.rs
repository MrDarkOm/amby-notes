use std::collections::BTreeMap;
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Deserializer, Serialize};
use specta::Type;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "kebab-case")]
pub enum PluginTokenKind {
    Color,
    Length,
    Shadow,
    FontFamily,
}

impl PluginTokenKind {
    fn from_registry(kind: &str) -> Option<Self> {
        match kind {
            "color" => Some(Self::Color),
            "length" => Some(Self::Length),
            "shadow" => Some(Self::Shadow),
            "font-family" => Some(Self::FontFamily),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct PluginTokenDeclaration {
    // Serialization order is part of the signed manifest contract.
    pub dark: String,
    #[serde(
        default,
        deserialize_with = "deserialize_present",
        skip_serializing_if = "Option::is_none"
    )]
    #[specta(type = String)]
    pub description: Option<String>,
    pub kind: PluginTokenKind,
    pub light: String,
}

pub type PluginTokenDeclarations = BTreeMap<String, PluginTokenDeclaration>;

pub fn deserialize_present<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(deserializer).map(Some)
}

pub fn deserialize_tokens<'de, D>(
    deserializer: D,
) -> Result<Option<PluginTokenDeclarations>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    if !value
        .as_object()
        .is_some_and(|tokens| tokens.values().all(serde_json::Value::is_object))
    {
        return Err(serde::de::Error::custom(
            "Expected a map of plugin token declarations",
        ));
    }
    serde_json::from_value(value)
        .map(Some)
        .map_err(serde::de::Error::custom)
}

// Read the host registry at compile time so native validation recognizes the
// same named references as theme-values.ts, including component tokens.
static HOST_TOKEN_KINDS: LazyLock<BTreeMap<&str, PluginTokenKind>> = LazyLock::new(|| {
    let source = include_str!("../../../src/themes/tokens.ts");
    Regex::new(
        r#"name: "(--[a-z0-9-]+)",\s*tier: "[a-z-]+",\s*category: "[a-z-]+",\s*kind: "([a-z-]+)","#,
    )
    .expect("plugin token validation uses a static regular expression")
    .captures_iter(source)
    .filter_map(|entry| {
        Some((
            entry.get(1)?.as_str(),
            PluginTokenKind::from_registry(entry.get(2)?.as_str())?,
        ))
    })
    .collect()
});

const NUMBER: &str = r"[+-]?(?:[0-9]*\.[0-9]+|[0-9]+)(?:e[+-]?[0-9]+)?";
const UNIT: &str = "px|em|rem|ex|ch|cap|ic|lh|rlh|vw|vh|vi|vb|vmin|vmax|cm|mm|q|in|pt|pc";
static LENGTH: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(r"(?i)^({NUMBER})({UNIT})?$"))
        .expect("plugin token validation uses a static regular expression")
});
static RADIUS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(r"(?i)^({NUMBER})({UNIT}|%)?$"))
        .expect("plugin token validation uses a static regular expression")
});
static NUMERIC: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(r"^{NUMBER}$"))
        .expect("plugin token validation uses a static regular expression")
});
static PERCENT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(r"^{NUMBER}%$"))
        .expect("plugin token validation uses a static regular expression")
});
static ANGLE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(r"^{NUMBER}(?:deg|grad|rad|turn)?$"))
        .expect("plugin token validation uses a static regular expression")
});
static REFERENCE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^var\(\s*(--[a-z0-9-]+)\s*\)$")
        .expect("plugin token validation uses a static regular expression")
});
static HEX: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$")
        .expect("plugin token validation uses a static regular expression")
});
static TOKEN_NAME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
        .expect("plugin token validation uses a static regular expression")
});
static FORBIDDEN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)url\s*\(|@import|expression\s*\(|javascript:|[;{}\\]|/\*")
        .expect("plugin token validation uses a static regular expression")
});
static FONT_FAMILY: LazyLock<Regex> = LazyLock::new(|| {
    let item = r#"(?:"[^"\r\n]+"|'[^'\r\n]+'|[\p{L}_-][\p{L}\p{M}\p{N}_-]*(?:[ \t]+[\p{L}_-][\p{L}\p{M}\p{N}_-]*)*)"#;
    Regex::new(&format!(r"^{item}(?:[ \t]*,[ \t]*{item})*$"))
        .expect("plugin token validation uses a static regular expression")
});
static NAMED_COLORS: LazyLock<&str> = LazyLock::new(|| {
    include_str!("../../../src/themes/theme-values.ts")
        .split_once("const namedColors = new Set(")
        .and_then(|(_, tail)| tail.split('`').nth(1))
        .expect("theme-values.ts must define its named colors in a template literal")
});

fn is_length(value: &str, pattern: &Regex, signed: bool) -> bool {
    let Some(parts) = pattern.captures(value) else {
        return false;
    };
    parts[1].parse::<f64>().is_ok_and(|amount| {
        amount.is_finite() && (signed || amount >= 0.0) && (parts.get(2).is_some() || amount == 0.0)
    })
}

fn is_reference(value: &str, kind: PluginTokenKind) -> bool {
    REFERENCE
        .captures(value)
        .is_some_and(|parts| HOST_TOKEN_KINDS.get(&parts[1]) == Some(&kind))
}

fn is_color(value: &str) -> bool {
    if is_reference(value, PluginTokenKind::Color) {
        return true;
    }
    let lower = value.to_ascii_lowercase();
    if HEX.is_match(&lower) || NAMED_COLORS.split_whitespace().any(|name| name == lower) {
        return true;
    }
    let Some((function, args)) = lower.strip_suffix(')').and_then(|v| v.split_once('(')) else {
        return false;
    };
    if args.contains(['(', ')']) {
        return false;
    }
    let rgb = matches!(function, "rgb" | "rgba");
    let hsl = matches!(function, "hsl" | "hsla");
    let comma = args.contains(',');
    let (channels, alpha) = args
        .split_once('/')
        .map_or((args, None), |(channels, alpha)| {
            (channels, Some(alpha.trim()))
        });
    if comma && (alpha.is_some() || !(rgb || hsl)) {
        return false;
    }
    let mut parts: Vec<_> = if comma {
        channels.trim().split(',').map(str::trim).collect()
    } else {
        channels.split_whitespace().collect()
    };
    let alpha = if comma && parts.len() == 4 {
        parts.pop()
    } else {
        alpha
    };
    let channel = |value: &str| NUMERIC.is_match(value) || PERCENT.is_match(value);
    if alpha.is_some_and(|value| !(channel(value) || !comma && value == "none")) {
        return false;
    }
    if function == "color" {
        match parts.first().copied() {
            Some(
                "a98-rgb" | "display-p3" | "prophoto-rgb" | "rec2020" | "srgb" | "srgb-linear"
                | "xyz" | "xyz-d50" | "xyz-d65",
            ) => {
                parts.remove(0);
            }
            _ => return false,
        }
    }
    let [first, second, third] = parts.as_slice() else {
        return false;
    };
    let accepts = |pattern: &Regex, part: &str| pattern.is_match(part) || !comma && part == "none";
    match function {
        "rgb" | "rgba" if comma => {
            parts.iter().all(|part| NUMERIC.is_match(part))
                || parts.iter().all(|part| PERCENT.is_match(part))
        }
        "hsl" | "hsla" | "hwb" => {
            accepts(&ANGLE, first) && accepts(&PERCENT, second) && accepts(&PERCENT, third)
        }
        "lch" | "oklch" => {
            [first, second]
                .iter()
                .all(|part| channel(part) || **part == "none")
                && accepts(&ANGLE, third)
        }
        "rgb" | "rgba" | "lab" | "oklab" | "color" => {
            parts.iter().all(|part| channel(part) || *part == "none")
        }
        _ => false,
    }
}

fn shadow_layers(value: &str) -> Option<Vec<Vec<&str>>> {
    let mut layers = vec![vec![]];
    let mut depth = 0usize;
    let mut start = 0;
    for (index, ch) in value.char_indices().chain([(value.len(), ' ')]) {
        match ch {
            '(' => depth += 1,
            ')' => depth = depth.checked_sub(1)?,
            _ => (),
        }
        if depth != 0 || (ch != ',' && !ch.is_whitespace()) {
            continue;
        }
        if start < index {
            layers.last_mut()?.push(&value[start..index]);
        }
        if ch == ',' {
            layers.push(vec![]);
        }
        start = index + ch.len_utf8();
    }
    (depth == 0).then_some(layers)
}

fn is_shadow(value: &str) -> bool {
    value.eq_ignore_ascii_case("none")
        || shadow_layers(value).is_some_and(|layers| {
            layers.iter().all(|layer| {
                let Some(first) = layer.iter().position(|part| is_length(part, &LENGTH, true))
                else {
                    return false;
                };
                let dimensions = layer[first..]
                    .iter()
                    .take_while(|part| is_length(part, &LENGTH, true))
                    .count();
                if !(2..=4).contains(&dimensions)
                    || dimensions >= 3 && !is_length(layer[first + 2], &LENGTH, false)
                {
                    return false;
                }
                let rest = layer[..first].iter().chain(&layer[first + dimensions..]);
                let inset = rest
                    .clone()
                    .filter(|part| part.eq_ignore_ascii_case("inset"))
                    .count();
                let colors = rest.filter(|part| is_color(part)).count();
                inset <= 1 && colors <= 1 && layer.len() == dimensions + inset + colors
            })
        })
}

// Mirrors the portable theme grammar in src/themes/theme-values.ts.
fn is_value(kind: PluginTokenKind, raw: &str) -> bool {
    let value = raw.trim();
    if raw.encode_utf16().count() > 240
        || value.is_empty()
        || FORBIDDEN.is_match(value)
        || value
            .chars()
            .any(|ch| ch.is_control() && !matches!(ch, '\t' | '\r' | '\n'))
        || matches!(
            value.to_ascii_lowercase().as_str(),
            "inherit" | "initial" | "unset" | "revert" | "revert-layer"
        )
    {
        return false;
    }
    is_reference(value, kind)
        || match kind {
            PluginTokenKind::Color => is_color(value),
            PluginTokenKind::Length => is_length(value, &RADIUS, false),
            PluginTokenKind::Shadow => is_shadow(value),
            PluginTokenKind::FontFamily => FONT_FAMILY.is_match(value),
        }
}

pub fn validate_plugin_tokens(tokens: Option<&PluginTokenDeclarations>) -> Result<(), String> {
    let Some(tokens) = tokens else {
        return Ok(());
    };
    if tokens.len() > 64 {
        return Err("Manifest must declare at most 64 plugin tokens".into());
    }
    for (name, spec) in tokens {
        if name.len() > 40
            || !TOKEN_NAME.is_match(name)
            || !is_value(spec.kind, &spec.light)
            || !is_value(spec.kind, &spec.dark)
        {
            return Err(format!("Invalid plugin token declaration: {name}"));
        }
    }
    Ok(())
}
