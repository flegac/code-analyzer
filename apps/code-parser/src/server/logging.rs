//! Installs the tracing subscriber used by the server: the standard `tracing-subscriber` format on stderr.
//!
//! `RUST_LOG` follows the usual tracing rules, from `off` to `trace`, and can name a module as in
//! `info,code_parser::server::api=debug`. Without it, the level is `info`: startup, the connections made, the calls
//! to the API and the warnings from the services are shown.

use tracing_subscriber::EnvFilter;

/// Writes tracing events to stderr, with a timestamp, a level and the module that emitted them.
pub fn init() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_writer(std::io::stderr)
        .init();
}
