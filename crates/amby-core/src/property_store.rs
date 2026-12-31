//! The first format of the properties, `.amby/properties.json`. The new version only **reads** it
//! (the list shown before the migration, appendix З: З59).

use crate::model::CustomProperty;
use crate::property_groups::PropertyError;
use rusqlite::{params, Connection};
use serde::Deserialize;
use std::{collections::HashMap, fs, path::Path};

const FORMAT_VERSION: u32 = 1;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PropertyFile {
    version: u32,
    notes: HashMap<String, Vec<CustomProperty>>,
}

fn path(vault: &Path) -> std::path::PathBuf {
    vault.join(".amby").join("properties.json")
}

fn read(vault: &Path) -> Result<PropertyFile, PropertyError> {
    let file_path = path(vault);
    if !file_path.exists() {
        return Ok(PropertyFile {
            version: FORMAT_VERSION,
            notes: HashMap::new(),
        });
    }
    let raw = fs::read_to_string(file_path)?;
    let file: PropertyFile = serde_json::from_str(&raw)?;
    if file.version != FORMAT_VERSION {
        return Err(PropertyError::Damaged(format!(
            "Unsupported properties format version: {}",
            file.version
        )));
    }
    Ok(file)
}

fn replace_note_cache(
    conn: &Connection,
    note_id: &str,
    properties: &[CustomProperty],
) -> Result<(), PropertyError> {
    conn.execute(
        "DELETE FROM note_custom_properties WHERE note_id = ?1",
        [note_id],
    )?;
    for (position, property) in properties.iter().enumerate() {
        conn.execute(
            r#"INSERT INTO note_custom_properties
               (id, note_id, name, icon, property_type, value, settings, position)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)"#,
            params![
                property.id,
                note_id,
                property.name,
                property.icon,
                property.property_type,
                property.value,
                property.settings,
                position as i64,
            ],
        )?;
    }
    Ok(())
}

pub(crate) fn read_legacy_cache(
    vault: &Path,
) -> Result<HashMap<String, Vec<CustomProperty>>, PropertyError> {
    Ok(read(vault)?.notes)
}

pub(crate) fn apply_legacy_cache(
    conn: &Connection,
    notes: &HashMap<String, Vec<CustomProperty>>,
) -> Result<(), PropertyError> {
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM note_custom_properties", [])?;
    for (note_id, properties) in notes {
        replace_note_cache(&tx, note_id, properties)?;
    }
    tx.commit()?;
    Ok(())
}

pub fn restore_cache(conn: &Connection, vault: &Path) -> Result<(), PropertyError> {
    let notes = read_legacy_cache(vault)?;
    apply_legacy_cache(conn, &notes)
}

pub fn list(conn: &Connection, note_id: &str) -> Result<Vec<CustomProperty>, PropertyError> {
    let mut statement = conn.prepare(
        r#"SELECT id, name, icon, property_type, value, settings
               FROM note_custom_properties WHERE note_id = ?1 ORDER BY position, rowid"#,
    )?;
    let rows = statement.query_map([note_id], |row| {
        Ok(CustomProperty {
            id: row.get(0)?,
            name: row.get(1)?,
            icon: row.get(2)?,
            property_type: row.get(3)?,
            value: row.get(4)?,
            settings: row.get(5)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(PropertyError::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIDECAR: &str = r#"{
  "version": 1,
  "notes": {
    "01TEST": [
      {
        "id": "01PROPERTY",
        "name": "Status",
        "icon": "📌",
        "propertyType": "select",
        "value": "Done",
        "settings": "Idea,Done"
      }
    ]
  }
}
"#;

    fn fixture() -> (std::path::PathBuf, Connection) {
        let unique = ulid::Ulid::generate();
        let vault = std::env::temp_dir().join(format!("amby-properties-{unique}"));
        fs::create_dir_all(vault.join(".amby")).unwrap();
        fs::write(path(&vault), SIDECAR).unwrap();
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE note_custom_properties (
                id TEXT NOT NULL, note_id TEXT NOT NULL, name TEXT NOT NULL,
                icon TEXT NOT NULL, property_type TEXT NOT NULL, value TEXT NOT NULL,
                settings TEXT NOT NULL, position INTEGER NOT NULL,
                PRIMARY KEY (note_id, id)
            );
            "#,
        )
        .unwrap();
        (vault, conn)
    }

    fn property() -> CustomProperty {
        CustomProperty {
            id: "01PROPERTY".to_string(),
            name: "Status".to_string(),
            icon: "📌".to_string(),
            property_type: "select".to_string(),
            value: "Done".to_string(),
            settings: "Idea,Done".to_string(),
        }
    }

    #[test]
    fn restores_sqlite_cache_from_the_sidecar() {
        let (vault, conn) = fixture();
        restore_cache(&conn, &vault).unwrap();
        assert_eq!(list(&conn, "01TEST").unwrap(), vec![property()]);
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn malformed_sidecar_is_refused_and_not_overwritten() {
        let (vault, conn) = fixture();
        restore_cache(&conn, &vault).unwrap();
        let file_path = path(&vault);
        fs::write(&file_path, "not-json").unwrap();
        assert!(restore_cache(&conn, &vault).is_err());
        assert_eq!(fs::read_to_string(file_path).unwrap(), "not-json");
        assert_eq!(list(&conn, "01TEST").unwrap(), vec![property()]);
        fs::remove_dir_all(vault).unwrap();
    }
}
