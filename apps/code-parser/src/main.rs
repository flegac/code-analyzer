use std::fs::{self, File};
use std::io::BufWriter;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use clap::Parser;

use code_parser::lang::Lang;
use code_parser::walk::WalkOptions;
use code_parser::{Options, analyze};

/// Parses a code base into a `code-graph/2` document for the 3D viewer.
#[derive(Debug, Parser)]
#[command(version, about, long_about = None)]
struct Cli {
    /// Directory to parse
    root: PathBuf,

    /// Project name (defaults to the directory name)
    #[arg(short, long)]
    name: Option<String>,

    /// Directory holding the projects; the graph goes to <OUT>/<NAME>/graph.json
    #[arg(short, long, default_value = "data/projects")]
    out: PathBuf,

    /// Only parse these languages (default: all)
    #[arg(short, long, value_enum, value_delimiter = ',')]
    lang: Vec<Lang>,

    /// Skip paths matching this glob, relative to ROOT (repeatable)
    #[arg(short = 'x', long = "exclude")]
    exclude: Vec<String>,

    /// SCIP index refining name resolution, e.g. from `rust-analyzer scip` (repeatable)
    #[arg(long)]
    scip: Vec<PathBuf>,

    /// Parse files ignored by .gitignore too
    #[arg(long)]
    no_ignore: bool,

    /// Skip files larger than this many KiB
    #[arg(long, default_value_t = 1024)]
    max_size_kib: u64,

    /// Print the statistics without writing anything
    #[arg(long)]
    dry_run: bool,
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    let name = cli
        .name
        .clone()
        .unwrap_or_else(|| directory_name(&cli.root));
    let options = Options {
        walk: WalkOptions {
            langs: cli.lang.clone(),
            excludes: cli.exclude.clone(),
            respect_ignore_files: !cli.no_ignore,
            max_bytes: cli.max_size_kib.saturating_mul(1024),
        },
        scip: cli.scip.clone(),
    };

    let (graph, stats) = analyze(&cli.root, &name, &options)?;
    eprintln!(
        "{name}: {} files, {} nodes, {} edges{}",
        stats.files,
        stats.nodes,
        stats.edges,
        if stats.scip_occurrences > 0 {
            format!(", {} SCIP occurrences", stats.scip_occurrences)
        } else {
            String::new()
        },
    );
    if stats.too_large + stats.unreadable + stats.duplicated_modules > 0 {
        eprintln!(
            "skipped: {} too large, {} unreadable, {} duplicated modules",
            stats.too_large, stats.unreadable, stats.duplicated_modules
        );
    }
    if cli.dry_run {
        return Ok(());
    }

    let directory = cli.out.join(&name);
    fs::create_dir_all(&directory).with_context(|| format!("creating {}", directory.display()))?;
    let target = directory.join("graph.json");
    let file = File::create(&target).with_context(|| format!("creating {}", target.display()))?;
    serde_json::to_writer_pretty(BufWriter::new(file), &graph)
        .with_context(|| format!("writing {}", target.display()))?;
    println!("{}", target.display());
    Ok(())
}

fn directory_name(root: &Path) -> String {
    std::path::absolute(root)
        .ok()
        .and_then(|path| {
            path.file_name()
                .map(|name| name.to_string_lossy().into_owned())
        })
        .unwrap_or_else(|| "project".to_owned())
}
