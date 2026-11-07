use super::*;

fn assets() -> Assets {
    Assets::from([
        (MANIFEST_FILE.to_owned(), br#"{"id":"demo"}"#.to_vec()),
        ("queries/a.scm".to_owned(), b"(x)".to_vec()),
    ])
}

#[test]
fn an_archive_round_trips() {
    assert_eq!(unpack(&pack(&assets()).unwrap()).unwrap(), assets());
}

#[test]
fn the_plugin_may_sit_in_a_folder_of_the_archive() {
    let nested: Assets = assets()
        .into_iter()
        .map(|(path, bytes)| (format!("demo-plugin/{path}"), bytes))
        .collect();
    assert_eq!(unpack(&pack(&nested).unwrap()).unwrap(), assets());
}

#[test]
fn an_archive_without_manifest_is_refused() {
    let mut files = assets();
    files.remove(MANIFEST_FILE);
    assert!(matches!(
        unpack(&pack(&files).unwrap()),
        Err(PluginsError::Archive(_))
    ));
}

#[test]
fn what_is_not_an_archive_is_refused() {
    assert!(matches!(
        unpack(b"not a zip"),
        Err(PluginsError::Archive(_))
    ));
}
