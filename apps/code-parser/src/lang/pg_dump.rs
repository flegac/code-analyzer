//! The definitions of a PostgreSQL custom-format archive (`pg_dump -Fc`, which pgAdmin's backup writes and people name
//! `.sql`). They are kept as plain text between binary blocks, so they are cut out and read as a script.

use std::borrow::Cow;

const MAGIC: &[u8] = b"PGDMP";
const TABLE: &[u8] = b"CREATE TABLE ";
const CONSTRAINT: &[u8] = b"ALTER TABLE ONLY ";

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

/// The next table definition or `ALTER TABLE` at or after `from`: where it starts and where its `;` is.
fn next_statement(source: &[u8], from: usize) -> Option<(usize, usize)> {
    let rest = &source[from..];
    let start = [TABLE, CONSTRAINT]
        .iter()
        .filter_map(|word| find(rest, word))
        .min()?
        + from;
    let end = source[start..].iter().position(|&byte| byte == b';')? + start;
    Some((start, end))
}

/// The script of an archive, or the source itself when it is no archive (or holds no definition).
pub fn readable(source: &[u8]) -> Cow<'_, [u8]> {
    if !source.starts_with(MAGIC) {
        return Cow::Borrowed(source);
    }
    let mut script = String::new();
    let mut from = 0;
    while let Some((start, end)) = next_statement(source, from) {
        match std::str::from_utf8(&source[start..end]) {
            Ok(statement) => {
                script.push_str(&statement.replacen("ALTER TABLE ONLY ", "ALTER TABLE ", 1));
                script.push_str(";\n\n");
                from = end + 1;
            }
            Err(_) => from = start + 1,
        }
    }
    if script.is_empty() {
        Cow::Borrowed(source)
    } else {
        Cow::Owned(script.into_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cuts_the_definitions_out_of_an_archive() {
        let mut archive = b"PGDMP\x01\x0e\x00\xff\xfe".to_vec();
        archive.extend_from_slice(b"\x00\x01 CREATE TABLE public.album (\n    id integer NOT NULL\n);\n\x00\x07 DROP TABLE public.album;\n");
        archive.extend_from_slice(
            b"\xff\xfe ALTER TABLE ONLY public.album\n    ADD CONSTRAINT k PRIMARY KEY (id);\n\x00",
        );
        let script = String::from_utf8(readable(&archive).into_owned()).unwrap();
        assert_eq!(
            script,
            "CREATE TABLE public.album (\n    id integer NOT NULL\n);\n\nALTER TABLE public.album\n    ADD CONSTRAINT k PRIMARY KEY (id);\n\n"
        );
    }

    #[test]
    fn leaves_other_files_alone() {
        assert!(matches!(
            readable(b"CREATE TABLE a (id int);"),
            Cow::Borrowed(_)
        ));
        assert!(matches!(
            readable(b"PGDMP\x00 nothing to read"),
            Cow::Borrowed(_)
        ));
    }
}
