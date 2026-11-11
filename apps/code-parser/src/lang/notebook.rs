//! The code of a Jupyter notebook: its code cells, read as one Python script.

use std::borrow::Cow;

use serde_json::Value;

const EXTENSION: &[u8] = b".ipynb";

pub fn is_notebook(rel: &str) -> bool {
    rel.as_bytes().ends_with(EXTENSION)
}

/// The code cells joined by blank lines, with shell and magic lines blanked; the raw bytes when not a notebook.
pub fn readable(source: &[u8]) -> Cow<'_, [u8]> {
    match script(source) {
        Some(code) => Cow::Owned(code.into_bytes()),
        None => Cow::Borrowed(source),
    }
}

fn script(source: &[u8]) -> Option<String> {
    let notebook: Value = serde_json::from_slice(source).ok()?;
    let cells = notebook
        .get("cells")
        .or_else(|| notebook.pointer("/worksheets/0/cells"))?
        .as_array()?;
    let code: Vec<String> = cells
        .iter()
        .filter(|cell| cell["cell_type"] == "code")
        .filter_map(|cell| cell.get("source").or_else(|| cell.get("input")))
        .map(text)
        .map(|cell| blank_magics(&cell))
        .collect();
    Some(code.join("\n\n"))
}

fn text(source: &Value) -> String {
    match source {
        Value::String(text) => text.clone(),
        Value::Array(lines) => lines.iter().filter_map(Value::as_str).collect(),
        _ => String::new(),
    }
}

fn blank_magics(cell: &str) -> String {
    cell.lines()
        .map(|line| {
            let trimmed = line.trim_start();
            if trimmed.starts_with('%') || trimmed.starts_with('!') {
                ""
            } else {
                line
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joins_code_cells_and_blanks_magics() {
        let raw = br##"{"cells":[
            {"cell_type":"markdown","source":["# title"]},
            {"cell_type":"code","source":["%matplotlib inline\n","import os\n","def f():\n","    return 1"]},
            {"cell_type":"code","source":"!pip install x\nf()"}
        ]}"##;
        let code = String::from_utf8(readable(raw).into_owned()).unwrap();
        assert_eq!(code, "\nimport os\ndef f():\n    return 1\n\n\nf()");
    }

    #[test]
    fn leaves_other_content_untouched() {
        assert_eq!(&*readable(b"print(1)"), b"print(1)");
    }
}
