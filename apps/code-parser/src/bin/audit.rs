//! `code-audit`: reads a `code-graph/3` and writes the `problem-report/1` of one notion (see `docs/problem-report-format.md`).

use std::fs;
use std::path::PathBuf;

use anyhow::{Context, Result, bail};
use clap::Parser;
use code_parser::audit::{AuditOptions, Notion, audit};
use code_parser::graph::CodeGraph;

#[derive(Parser)]
#[command(
    about = "Audits a code-graph/3: finds what is wrong in its design and writes a problem-report/1"
)]
struct Cli {
    /// The graph: a `graph.json`, or the folder of a project holding one
    graph: PathBuf,

    /// The reading to judge by
    #[arg(short, long, default_value = "data-oriented", value_parser = ["data-oriented", "hierarchy", "dead-code"])]
    notion: String,

    /// Audit the nodes of libraries too
    #[arg(long)]
    external: bool,

    /// Audit the tests too
    #[arg(long)]
    tests: bool,

    /// Where to write the report (default: the standard output)
    #[arg(short, long)]
    out: Option<PathBuf>,
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    let path = if cli.graph.is_dir() {
        cli.graph.join("graph.json")
    } else {
        cli.graph.clone()
    };
    let bytes = fs::read(&path).with_context(|| format!("reading {}", path.display()))?;
    let graph: CodeGraph = serde_json::from_slice(&bytes)
        .with_context(|| format!("{} is not a code-graph/3", path.display()))?;
    let Some(notion) = Notion::parse(&cli.notion) else {
        bail!("unknown notion {}", cli.notion);
    };
    let report = audit(
        &graph,
        notion,
        AuditOptions {
            external: cli.external,
            tests: cli.tests,
        },
    );
    let text = serde_json::to_string_pretty(&report)?;
    match cli.out {
        Some(out) => fs::write(&out, text).with_context(|| format!("writing {}", out.display()))?,
        None => println!("{text}"),
    }
    eprintln!(
        "{}: {} findings ({} nodes, {} links audited)",
        notion.id(),
        report.summary.findings,
        report.summary.nodes,
        report.summary.links
    );
    Ok(())
}
