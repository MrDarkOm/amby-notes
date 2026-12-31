#![allow(clippy::unwrap_used)]

use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use amby_core::index::{
    note_created_at, note_metadata, note_properties, open_connection, open_note_with_reason,
    read_note_with_reason, sync_vault,
};

fn make_long_note(id: &str, with_props: bool) -> String {
    let mut s = String::new();
    s.push_str("---\namby-id: ");
    s.push_str(id);
    s.push('\n');
    if with_props {
        for i in 0..25 {
            s.push_str(&format!("prop_{i}: value_{i}\n"));
        }
    }
    s.push_str("---\n# Long Note\n\n");
    for i in 1..=600 {
        s.push_str(&format!(
            "## Section {i}\n\nParagraph {i} with realistic prose for measuring disk read, frontmatter parsing, and SQLite lookup latency when opening a long note in Amby Notes. **Bold**, *italic*, `code`, and [link](https://example.com/{i}).\n\n"
        ));
    }
    s
}

fn make_normal_note(id: &str) -> String {
    format!(
        "---\namby-id: {id}\ntags:\n  - daily\n  - benchmark\nstatus: Active\n---\n# Normal Note\n\nA short everyday note with a **bold** phrase and a checklist.\n\n- [x] First\n- [ ] Second\n"
    )
}

fn make_image_note(id: &str) -> String {
    let mut s = format!("---\namby-id: {id}\n---\n# Image Note\n\n");
    for i in 1..=20 {
        s.push_str(&format!(
            "![Image {i}](assets/img-{i}.png)\nCaption for image {i}.\n\n"
        ));
    }
    s
}

fn stats(samples: &mut [Duration]) -> (f64, f64) {
    samples.sort();
    let mid = samples.len() / 2;
    let med = if samples.len() % 2 == 1 {
        samples[mid].as_secs_f64() * 1000.0
    } else {
        (samples[mid - 1].as_secs_f64() + samples[mid].as_secs_f64()) * 500.0
    };
    let idx = ((samples.len() as f64) * 0.95).floor() as usize;
    let p95 = samples[idx.min(samples.len() - 1)].as_secs_f64() * 1000.0;
    (med, p95)
}

fn main() {
    let root: PathBuf = std::env::temp_dir().join(format!("amby-bench-39a-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).unwrap();
    fs::create_dir_all(root.join(".amby")).unwrap();

    let id_normal = "01JQ0000000000000000000001";
    let id_long = "01JQ0000000000000000000002";
    let id_long_props = "01JQ0000000000000000000003";
    let id_images = "01JQ0000000000000000000004";

    fs::write(root.join("normal.md"), make_normal_note(id_normal)).unwrap();
    fs::write(root.join("long.md"), make_long_note(id_long, false)).unwrap();
    fs::write(
        root.join("long-props.md"),
        make_long_note(id_long_props, true),
    )
    .unwrap();
    fs::write(root.join("images.md"), make_image_note(id_images)).unwrap();
    fs::write(root.join("attachment.bin"), vec![0x5Au8; 1024 * 1024]).unwrap();

    let conn = open_connection(&root).unwrap();
    sync_vault(&conn, &root).unwrap();

    let cases = [
        ("normal (0.2KB)", id_normal, "normal.md"),
        ("images (1.1KB)", id_images, "images.md"),
        ("long (140KB)", id_long, "long.md"),
        ("long+25props (140KB)", id_long_props, "long-props.md"),
    ];

    println!("Card 39A backend baseline (macOS APFS, release profile, 50 warm iterations after 5 warmup)");
    println!(
        "{:<22} | {:>16} | {:>16} | {:>8}",
        "Fixture", "3-call med/p95", "1-read med/p95", "Speedup"
    );
    println!("{}", "-".repeat(72));

    for (label, id, file) in cases {
        let size = fs::metadata(root.join(file)).unwrap().len();
        // Warmup
        for _ in 0..5 {
            let _ = read_note_with_reason(&conn, &root, id).unwrap();
            let _ = note_metadata(&conn, &root, id).unwrap();
            let _ = note_created_at(&conn, id).unwrap();
            let _ = note_properties(&conn, &root, id).unwrap();
        }
        let mut old_samples = Vec::with_capacity(50);
        let mut new_samples = Vec::with_capacity(50);
        for _ in 0..50 {
            let t0 = Instant::now();
            let _n = read_note_with_reason(&conn, &root, id).unwrap();
            let _m = note_metadata(&conn, &root, id).unwrap();
            let _c = note_created_at(&conn, id).unwrap();
            let _p = note_properties(&conn, &root, id).unwrap();
            old_samples.push(t0.elapsed());

            let t1 = Instant::now();
            let _opened = open_note_with_reason(&conn, &root, id).unwrap();
            new_samples.push(t1.elapsed());
        }
        let (om, op) = stats(&mut old_samples);
        let (nm, np) = stats(&mut new_samples);
        println!(
            "{:<22} | {:>6.3} / {:>6.3}ms | {:>6.3} / {:>6.3}ms | {:>6.2}x  ({} B)",
            label,
            om,
            op,
            nm,
            np,
            om / nm,
            size
        );
    }

    let mut att_samples = Vec::with_capacity(20);
    for _ in 0..20 {
        let t0 = Instant::now();
        let bytes = fs::read(root.join("attachment.bin")).unwrap();
        std::hint::black_box(bytes.len());
        att_samples.push(t0.elapsed());
    }
    let (am, ap) = stats(&mut att_samples);
    println!("attachment (1MB bin): med={am:.3}ms p95={ap:.3}ms");

    drop(conn);
    let _ = fs::remove_dir_all(&root);
}
