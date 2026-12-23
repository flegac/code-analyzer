use std::path::{Path, PathBuf};

use anyhow::Result;
use clap::Parser;

use code_parser::lang::Lang;
use code_parser::walk::WalkOptions;
use code_parser::{Options, analyze, write_project};

/// Parses a code base into a `code-graph/3` document for the 3D viewer.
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
            owner: None,
            langs: cli.lang.clone(),
            excludes: cli.exclude.clone(),
            respect_ignore_files: !cli.no_ignore,
            max_bytes: cli.max_size_kib.saturating_mul(1024),
        },
        scip: cli.scip.clone(),
    };

    let (graph, stats) = analyze(&cli.root, &name, &options)?;
    eprintln!("{}", stats.summary(&name));
    if cli.dry_run {
        return Ok(());
    }

    let target = write_project(&cli.out, &name, &graph)?;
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
