use std::path::PathBuf;

use anyhow::{Context, Result, bail};
use clap::{Parser, ValueEnum};

use code_parser::server::{
    AccountAuth, AuthSettings, CatalogueBackend, OidcAuth, OidcSettings, PresetAccount, Secret,
    Settings, logging, router,
};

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

#[derive(Debug, Clone, Copy, PartialEq, ValueEnum)]
enum AuthKind {
    /// Whoever reaches the server is its single user
    None,
    /// People sign in with an account of the server; the viewer creates the first administrator
    Password,
    /// People sign in with an OpenID Connect provider
    Oidc,
}

#[derive(Debug, clap::Args)]
struct AuthArgs {
    #[arg(long, value_enum, default_value = "none", env = "CODE_ANALYZER_AUTH")]
    auth: AuthKind,
    /// Address of the OpenID Connect provider, as its tokens name it
    #[arg(long, env = "CODE_ANALYZER_OIDC_ISSUER")]
    oidc_issuer: Option<String>,
    /// Where the server reaches the provider, when not at the address of the issuer (containers)
    #[arg(long, env = "CODE_ANALYZER_OIDC_INTERNAL_URL")]
    oidc_internal_url: Option<String>,
    #[arg(
        long,
        default_value = "code-analyzer",
        env = "CODE_ANALYZER_OIDC_CLIENT_ID"
    )]
    oidc_client_id: String,
    #[arg(long, env = "CODE_ANALYZER_OIDC_CLIENT_SECRET", hide_env_values = true)]
    oidc_client_secret: Option<String>,
    /// Address people reach the application at
    #[arg(long, env = "CODE_ANALYZER_PUBLIC_URL")]
    public_url: Option<String>,
    /// Email or subject of an administrator (repeatable, or comma separated)
    #[arg(long = "admin", value_delimiter = ',', env = "CODE_ANALYZER_ADMINS")]
    admins: Vec<String>,
    /// Let people try the application without an account, in a space all guests share
    #[arg(long, env = "CODE_ANALYZER_GUESTS")]
    guests: bool,
    /// Accept to listen beyond this machine without authentication
    #[arg(long, env = "CODE_ANALYZER_ALLOW_UNAUTHENTICATED")]
    allow_unauthenticated: bool,
    /// File of the accounts of the server, with `--auth password`
    #[arg(long, default_value = "data/accounts.json")]
    accounts: PathBuf,
    /// Name of the administrator given before the start
    #[arg(long, default_value = "admin", env = "CODE_ANALYZER_ADMIN_NAME")]
    admin_name: String,
    #[arg(skip = std::env::var("CODE_ANALYZER_ADMIN_PASSWORD").ok())]
    admin_password: Option<String>,
    #[arg(skip = std::env::var("CODE_ANALYZER_ADMIN_HASH").ok())]
    admin_hash: Option<String>,
    /// Name of a second account, without administration rights
    #[arg(long, env = "CODE_ANALYZER_USER_NAME")]
    user_name: Option<String>,
    #[arg(skip = std::env::var("CODE_ANALYZER_USER_PASSWORD").ok())]
    user_password: Option<String>,
    #[arg(skip = std::env::var("CODE_ANALYZER_USER_HASH").ok())]
    user_hash: Option<String>,
    /// Address the application is published on, when another than the one listened on (containers)
    #[arg(long, env = "CODE_ANALYZER_BIND")]
    published_on: Option<String>,
    /// Folder holding the space of each user, with authentication
    #[arg(long, default_value = "data/spaces")]
    spaces: PathBuf,
}

impl AuthArgs {
    fn settings(&self, host: &str) -> Result<AuthSettings> {
        if self.auth == AuthKind::None {
            let local = matches!(host, "localhost" | "127.0.0.1" | "::1");
            if !local && !self.allow_unauthenticated {
                bail!(
                    "listening on {host} without authentication would give everyone who reaches the server all its rights: use --auth oidc, or --allow-unauthenticated"
                );
            }
            if self.guests {
                bail!("--guests needs --auth password or oidc");
            }
            return Ok(AuthSettings::Disabled);
        }
        if self.auth == AuthKind::Password {
            return self.accounts(host);
        }
        let needed = |value: &Option<String>, name: &str| {
            value
                .clone()
                .filter(|value| !value.is_empty())
                .with_context(|| format!("--auth oidc needs {name}"))
        };
        let public_url = needed(&self.public_url, "--public-url")?;
        let public_url = public_url.trim_end_matches('/').to_owned();
        Ok(AuthSettings::Oidc(Box::new(OidcAuth {
            provider: OidcSettings {
                issuer: needed(&self.oidc_issuer, "--oidc-issuer")?,
                internal_url: self.oidc_internal_url.clone().filter(|url| !url.is_empty()),
                client_id: self.oidc_client_id.clone(),
                client_secret: needed(
                    &self.oidc_client_secret,
                    "CODE_ANALYZER_OIDC_CLIENT_SECRET",
                )?,
                redirect_url: format!("{public_url}/api/auth/callback"),
            },
            public_url,
            admins: self
                .admins
                .iter()
                .filter(|a| !a.is_empty())
                .cloned()
                .collect(),
            guests: self.guests,
        })))
    }
}

impl AuthArgs {
    fn accounts(&self, host: &str) -> Result<AuthSettings> {
        let secret = |password: &Option<String>, hash: &Option<String>| {
            let given = |value: &Option<String>| value.clone().filter(|v| !v.is_empty());
            given(hash)
                .map(Secret::Hash)
                .or_else(|| given(password).map(Secret::Password))
        };
        let mut preset = Vec::new();
        if let Some(secret) = secret(&self.admin_password, &self.admin_hash) {
            preset.push(PresetAccount {
                name: self.admin_name.clone(),
                secret,
                admin: true,
            });
        }
        if let Some(name) = self.user_name.clone().filter(|name| !name.is_empty()) {
            let secret = secret(&self.user_password, &self.user_hash)
                .context("CODE_ANALYZER_USER_NAME needs a password or a hash")?;
            preset.push(PresetAccount {
                name,
                secret,
                admin: false,
            });
        }
        let published = self.published_on.as_deref().unwrap_or(host);
        Ok(AuthSettings::Accounts(Box::new(AccountAuth {
            accounts: std::path::absolute(&self.accounts).context("resolving the accounts file")?,
            preset,
            public_url: self.public_url.clone().filter(|url| !url.is_empty()),
            local_only: matches!(published, "localhost" | "127.0.0.1" | "::1"),
            guests: self.guests,
        })))
    }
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
    /// Name of the machine where a database address says `localhost`, for a server in a container
    #[arg(long, env = "CODE_ANALYZER_MACHINE_HOST")]
    machine_host: Option<String>,
    #[command(flatten)]
    auth: AuthArgs,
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
        spaces_dir: std::path::absolute(&cli.auth.spaces).context("resolving the spaces folder")?,
        auth: cli.auth.settings(&cli.host)?,
        machine_host: cli.machine_host.filter(|host| !host.is_empty()),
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
    let auth = match &settings.auth {
        AuthSettings::Disabled => "none".to_owned(),
        AuthSettings::Accounts(auth) => format!(
            "accounts of {}{}",
            auth.accounts.display(),
            if auth.guests { ", guests allowed" } else { "" }
        ),
        AuthSettings::Oidc(auth) => format!(
            "OpenID Connect {}{}",
            auth.provider.issuer,
            if auth.guests { ", guests allowed" } else { "" }
        ),
    };
    let startup = format!(
        "code-parser server on http://{}\n  auth       {auth}\n  catalogue  {catalogue}\n  projects   {}\n  layouts    {}\n  filters    {}\n  styles     {}\n  plugins    {}\n  vault      {}\n  workspace  {}\n  hosts      {hosts}",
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
