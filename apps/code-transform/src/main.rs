use std::fs::{self, File};
use std::io::BufWriter;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result};
use clap::Parser;

use code_parser::graph::{CodeGraph, rfc3339_utc};
use code_transform::propose::{Options, Report, propose};
use code_transform::usage::UsageOptions;

/// Proposes a data-oriented regrouping of a graph: data used together is gathered in the same type.
#[derive(Debug, Parser)]
#[command(version, about, long_about = None)]
struct Cli {
    /// A `graph.json` file or a project folder holding one
    input: PathBuf,

    /// Directory holding the projects; the variant goes to <OUT>/<NAME>/graph.json
    #[arg(short, long, default_value = "data/projects")]
    out: PathBuf,

    /// Name of the variant (defaults to the source name followed by `-dop`)
    #[arg(short, long)]
    name: Option<String>,

    /// Above 1 gives more, smaller groups; below 1 fewer, larger ones
    #[arg(short, long, default_value_t = 1.0)]
    resolution: f64,

    /// Data pairs used less alike than this (0 to 1) are considered unrelated
    #[arg(long, default_value_t = 0.2)]
    min_similarity: f64,

    /// Weight of one write compared to one read
    #[arg(long, default_value_t = 2.0)]
    write_weight: f64,

    /// Also count accesses matched by name only (they blur the groups on real code)
    #[arg(long)]
    include_heuristic: bool,

    /// Print the report without writing anything
    #[arg(long)]
    dry_run: bool,
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    let source = read_graph(&cli.input)?;
    let options = Options {
        usage: UsageOptions {
            write_weight: cli.write_weight,
            exact_only: !cli.include_heuristic,
        },
        resolution: cli.resolution,
        min_similarity: cli.min_similarity,
        generated_at: rfc3339_utc(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |elapsed| elapsed.as_secs()),
        ),
    };

    let proposal = propose(&source, &options);
    print_summary(&proposal.report);
    if cli.dry_run {
        return Ok(());
    }

    let name = cli.name.unwrap_or_else(|| proposal.graph.meta.name.clone());
    let mut graph = proposal.graph;
    graph.meta.name.clone_from(&name);
    let directory = cli.out.join(&name);
    fs::create_dir_all(&directory).with_context(|| format!("creating {}", directory.display()))?;
    write_json(&directory.join("graph.json"), &graph)?;
    write_json(&directory.join("transform.json"), &proposal.report)?;
    println!("{}", directory.join("graph.json").display());
    Ok(())
}

fn read_graph(input: &Path) -> Result<CodeGraph> {
    let path = if input.is_dir() {
        input.join("graph.json")
    } else {
        input.to_path_buf()
    };
    let file = File::open(&path).with_context(|| format!("opening {}", path.display()))?;
    serde_json::from_reader(std::io::BufReader::new(file))
        .with_context(|| format!("reading {}", path.display()))
}

fn write_json<T: serde::Serialize>(path: &Path, value: &T) -> Result<()> {
    let file = File::create(path).with_context(|| format!("creating {}", path.display()))?;
    serde_json::to_writer_pretty(BufWriter::new(file), value)
        .with_context(|| format!("writing {}", path.display()))
}

fn print_summary(report: &Report) {
    eprintln!(
        "{}: {} proposed groups from the data of the graph",
        report.source,
        report.groups.len()
    );
    for (label, metrics) in [("before", &report.before), ("after ", &report.after)] {
        eprintln!(
            "  {label}: {} groups, modularity {:.3}, cohesion {:.3}, coupling {}",
            metrics.groups, metrics.modularity, metrics.cohesion, metrics.coupling
        );
    }
    eprintln!(
        "  {} data moved to another type, {} unused",
        report.moved.len(),
        report.unused.len()
    );
}
