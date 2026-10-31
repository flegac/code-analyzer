use std::path::PathBuf;

use anyhow::{Context, Result};
use clap::Parser;

use code_parser::server::{Settings, router};

/// REST backend of the viewer: parse jobs and the catalogue of graphs.
#[derive(Debug, Parser)]
#[command(version, about, long_about = None)]
struct Cli {
    #[arg(long, default_value = "127.0.0.1")]
    host: String,

    #[arg(long, default_value_t = 4201)]
    port: u16,

    /// Folder holding the projects
    #[arg(long, default_value = "data/projects")]
    data: PathBuf,
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    let settings = Settings {
        data_dir: std::path::absolute(&cli.data).context("resolving the data folder")?,
        repo_root: std::env::current_dir().context("reading the working directory")?,
    };

    let listener = tokio::net::TcpListener::bind((cli.host.as_str(), cli.port))
        .await
        .with_context(|| format!("listening on {}:{}", cli.host, cli.port))?;
    eprintln!(
        "code-parser server on http://{} (projects: {})",
        listener.local_addr()?,
        settings.data_dir.display()
    );

    axum::serve(listener, router(settings))
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
