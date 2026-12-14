//! Regression coverage for synchronized workspace metadata.

use amby_sync_core::engine::{
    icons_favorites::{merge, Kind},
    merge::MergeOutcome,
};

fn favorites(ids: &[&str]) -> Vec<u8> {
    ids.iter()
        .map(|id| format!("{{\"id\":\"{id}\"}}\n"))
        .collect::<String>()
        .into_bytes()
}

#[test]
fn favorites_keep_base_order_insert_both_sides_and_honor_removals() {
    assert_eq!(
        merge(
            Kind::Favorites,
            &favorites(&["a", "b", "c"]),
            &favorites(&["local", "a", "c", "end"]),
            &favorites(&["a", "remote", "b", "c", "end"])
        ),
        MergeOutcome::Clean(favorites(&["local", "a", "remote", "c", "end"]))
    );
}

#[test]
fn icons_merge_by_key_and_conflict_on_divergent_edits() {
    let base = b"{\"id\":\"a\",\"icon\":\"old\"}\n";
    let local =
        b"{\"id\":\"a\",\"icon\":\"local\"}\n{\"id\":\"b\",\"icon\":\"new\", \"future\": 1}\n";
    let remote = b"{\"id\":\"a\",\"icon\":\"old\"}\n{\"id\":\"c\",\"icon\":\"new\"}\n";
    let mut expected = local.to_vec();
    expected.extend_from_slice(b"{\"id\":\"c\",\"icon\":\"new\"}\n");
    assert_eq!(
        merge(Kind::Icons, base, local, remote),
        MergeOutcome::Clean(expected)
    );
    assert_eq!(
        merge(Kind::Icons, base, local, local),
        MergeOutcome::Clean(local.to_vec())
    );
    assert!(matches!(
        merge(
            Kind::Icons,
            base,
            local,
            b"{\"id\":\"a\",\"icon\":\"remote\"}\n"
        ),
        MergeOutcome::Conflict(_)
    ));
    assert!(matches!(
        merge(Kind::Icons, base, local, b""),
        MergeOutcome::Conflict(_)
    ));
}

#[test]
fn malformed_input_conflicts_even_if_one_side_matches() {
    for (base, local, remote) in [
        (b"broken\n".as_slice(), b"".as_slice(), b"".as_slice()),
        (b"".as_slice(), b"broken\n".as_slice(), b"".as_slice()),
        (b"".as_slice(), b"".as_slice(), b"broken\n".as_slice()),
    ] {
        assert!(matches!(
            merge(Kind::Favorites, base, local, remote),
            MergeOutcome::Conflict(_)
        ));
    }
}
