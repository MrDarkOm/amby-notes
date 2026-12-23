//! Generate the recognizable task Description headings from the desktop dictionaries.

use std::{env, fs, path::PathBuf};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let locales = PathBuf::from(env::var("CARGO_MANIFEST_DIR")?).join("../../src/locales");
    let registry = locales.join("resources.ts");
    println!("cargo:rerun-if-changed={}", registry.display());
    let mut headings = Vec::new();
    let registry_contents = fs::read_to_string(&registry)
        .map_err(|error| format!("Could not read {}: {error}", registry.display()))?;
    for line in registry_contents.lines() {
        let Some((_, rest)) = line.split_once(r#"code: ""#) else {
            continue;
        };
        let (code, _) = rest.split_once('"').ok_or("Malformed locale code")?;
        let path = locales.join(format!("{code}.ts"));
        println!("cargo:rerun-if-changed={}", path.display());
        let dictionary = fs::read_to_string(&path)
            .map_err(|error| format!("Could not read {}: {error}", path.display()))?;
        let heading = dictionary
            .lines()
            .find_map(|line| line.trim().strip_prefix(r#""heading:description": ""#))
            .and_then(|line| line.strip_suffix(r#"","#))
            .ok_or_else(|| {
                format!(
                    "Missing task-board Description heading in {}",
                    path.display()
                )
            })?;
        if !headings.iter().any(|known| known == heading) {
            headings.push(heading.to_owned());
        }
    }
    if headings.is_empty() {
        return Err("No task-board Description headings in the locale registry".into());
    }
    let output = PathBuf::from(env::var_os("OUT_DIR").ok_or("Missing OUT_DIR")?);
    fs::write(
        output.join("task_description_headings.rs"),
        format!("const DESCRIPTION_HEADINGS: &[&str] = &{headings:?};\n"),
    )?;
    Ok(())
}
