use std::path::PathBuf;

use anyhow::{Context, Result, bail};
use clap::{Parser, ValueEnum};

use code_parser::server::{CatalogueBackend, Settings, router};

#[derive(Debug, Clone, Copy, ValueEnum)]
enum CatalogueKind {
    /// Read from the project folders (every graph is read to list the projects)
    Files,
    /// A SQLite database
    Sqlite,
}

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

    /// Where the metadata of the projects is kept
    #[arg(long, value_enum, default_value = "sqlite")]
    catalogue: CatalogueKind,

    /// SQLite file of the catalogue (with `--catalogue sqlite`)
    #[arg(long, default_value = "data/catalogue.db")]
    database: PathBuf,

    /// Folder holding the placements (yaml files); created with the shipped ones when missing
    #[arg(long, default_value = "data/layouts")]
    layouts: PathBuf,
    /// Folder holding the filters (yaml files); created with the shipped ones when missing
    #[arg(long, default_value = "data/filters")]
    filters: PathBuf,
    /// Folder holding the styles (yaml files); created with the shipped ones when missing
    #[arg(long, default_value = "data/styles")]
    styles: PathBuf,
    /// Folder holding the language plugins added at run time (zip archives uploaded to `/api/plugins`)
    #[arg(long, default_value = "data/plugins")]
    plugins: PathBuf,
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    let settings = Settings {
        data_dir: std::path::absolute(&cli.data).context("resolving the data folder")?,
        catalogue: match cli.catalogue {
            CatalogueKind::Files => CatalogueBackend::Files,
            CatalogueKind::Sqlite => CatalogueBackend::Sqlite(
                std::path::absolute(&cli.database).context("resolving the database file")?,
            ),
        },
        layouts_dir: std::path::absolute(&cli.layouts).context("resolving the layouts folder")?,
        filters_dir: std::path::absolute(&cli.filters).context("resolving the filters folder")?,
        profiles_dir: std::path::absolute(&cli.styles).context("resolving the styles folder")?,
        plugins_dir: std::path::absolute(&cli.plugins).context("resolving the plugins folder")?,
        repo_root: std::env::current_dir().context("reading the working directory")?,
    };

    let listener = match tokio::net::TcpListener::bind((cli.host.as_str(), cli.port)).await {
        Ok(listener) => listener,
        Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => bail!(
            "port {} is already in use, probably by another code-parser server (`just api` or `just viz` still running?): stop it or pass --port",
            cli.port
        ),
        Err(error) => {
            return Err(error).with_context(|| format!("listening on {}:{}", cli.host, cli.port));
        }
    };
    eprintln!(
        "code-parser server on http://{} (projects: {})",
        listener.local_addr()?,
        settings.data_dir.display()
    );

    axum::serve(listener, router(settings).context("opening the catalogue")?)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
