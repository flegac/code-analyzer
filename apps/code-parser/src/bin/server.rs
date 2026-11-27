use std::path::PathBuf;

use anyhow::{Context, Result, bail};
use clap::{Parser, ValueEnum};

use code_parser::server::{CatalogueBackend, Settings, logging, router};

// musl's allocator serialises the threads that parse: a container build would crawl without this one
#[cfg(target_env = "musl")]
#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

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
    /// Folder holding the code bases to parse, where the file explorer opens (default: next to the working directory)
    #[arg(long)]
    workspace: Option<PathBuf>,
    /// YAML file holding the prefixes and the layer words used to read a Data Vault; written with the defaults when missing
    #[arg(long, default_value = "data/vault.yaml")]
    vault_config: PathBuf,
    /// Host name the server is reached under besides the local ones, e.g. behind a proxy (repeatable, or comma separated)
    #[arg(long = "allow-host", value_delimiter = ',')]
    allowed_hosts: Vec<String>,
}

#[tokio::main]
async fn main() -> Result<()> {
    logging::init();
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
        repo_root: match &cli.workspace {
            Some(workspace) => std::path::absolute(workspace).context("resolving the workspace")?,
            None => std::env::current_dir().context("reading the working directory")?,
        },
        workspace: cli
            .workspace
            .as_deref()
            .map(std::path::absolute)
            .transpose()
            .context("resolving the workspace")?,
        vault_config: std::path::absolute(&cli.vault_config)
            .context("resolving the vault configuration")?,
        allowed_hosts: cli.allowed_hosts,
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
    // say what the server is connected to, once the stores have actually opened
    let catalogue = match &settings.catalogue {
        CatalogueBackend::Files => "the project folders (no database)".to_owned(),
        CatalogueBackend::Sqlite(path) => format!("SQLite {}", path.display()),
    };
    let workspace = settings.workspace.as_ref().unwrap_or(&settings.repo_root);
    let hosts = if settings.allowed_hosts.is_empty() {
        "local only".to_owned()
    } else {
        settings.allowed_hosts.join(", ")
    };
    let startup = format!(
        "code-parser server on http://{}\n  catalogue  {catalogue}\n  projects   {}\n  layouts    {}\n  filters    {}\n  styles     {}\n  plugins    {}\n  vault      {}\n  workspace  {}\n  hosts      {hosts}",
        listener.local_addr()?,
        settings.data_dir.display(),
        settings.layouts_dir.display(),
        settings.filters_dir.display(),
        settings.profiles_dir.display(),
        settings.plugins_dir.display(),
        settings.vault_config.display(),
        workspace.display(),
    );

    let app = router(settings).context("opening the catalogue")?;
    tracing::info!("{startup}");

    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    tracing::info!("server stopped");
    Ok(())
}
