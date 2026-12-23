//! Signing in with any OpenID Connect provider (Dex, Keycloak, a hosted one): authorisation code flow with PKCE.
//! Changing of provider is a matter of settings.

use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use openidconnect::core::{CoreAuthenticationFlow, CoreClient, CoreProviderMetadata};
use openidconnect::{
    AuthorizationCode, ClientId, ClientSecret, CsrfToken, HttpRequest, HttpResponse, IssuerUrl,
    Nonce, PkceCodeChallenge, PkceCodeVerifier, RedirectUrl, Scope, TokenResponse,
};

use crate::server::model::Identity;
use crate::server::port::{IdentityProvider, SignIn};

const TIMEOUT: Duration = Duration::from_secs(10);
const MAX_ANSWER: u64 = 1024 * 1024;

#[derive(Debug, Clone)]
pub struct OidcSettings {
    /// The address of the provider, as its tokens name it.
    pub issuer: String,
    /// Where the server itself reaches the provider, when not at the address the browsers use (containers).
    pub internal_url: Option<String>,
    pub client_id: String,
    pub client_secret: String,
    /// Where the provider sends people back.
    pub redirect_url: String,
}

#[derive(Debug, thiserror::Error)]
#[error("{0}")]
struct TransportError(String);

pub struct OidcProvider {
    settings: OidcSettings,
    agent: ureq::Agent,
    /// Read from the provider at the first sign-in, so that the server starts even when the provider is not up yet.
    metadata: Mutex<Option<CoreProviderMetadata>>,
}

impl OidcProvider {
    pub fn new(settings: OidcSettings) -> Self {
        let agent = ureq::Agent::config_builder()
            .timeout_global(Some(TIMEOUT))
            // an answer is read whatever its status, and no redirection is followed
            .http_status_as_error(false)
            .max_redirects(0)
            .build()
            .into();
        Self {
            settings,
            agent,
            metadata: Mutex::default(),
        }
    }

    fn send(&self, request: HttpRequest) -> Result<HttpResponse, TransportError> {
        let (mut parts, body) = request.into_parts();
        if let Some(internal) = &self.settings.internal_url {
            let asked = parts.uri.to_string();
            if let Some(path) = asked.strip_prefix(self.settings.issuer.trim_end_matches('/')) {
                parts.uri = format!("{}{path}", internal.trim_end_matches('/'))
                    .parse()
                    .map_err(|error| TransportError(format!("{error}")))?;
            }
        }
        let mut answer = self
            .agent
            .run(openidconnect::http::Request::from_parts(parts, body))
            .map_err(|error| TransportError(error.to_string()))?;
        let bytes = answer
            .body_mut()
            .with_config()
            .limit(MAX_ANSWER)
            .read_to_vec()
            .map_err(|error| TransportError(error.to_string()))?;
        let (parts, _) = answer.into_parts();
        Ok(HttpResponse::from_parts(parts, bytes))
    }

    fn metadata(&self) -> Result<CoreProviderMetadata, String> {
        let mut kept = self.metadata.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(metadata) = kept.as_ref() {
            return Ok(metadata.clone());
        }
        let issuer = IssuerUrl::new(self.settings.issuer.clone()).map_err(|e| e.to_string())?;
        let metadata = CoreProviderMetadata::discover(&issuer, &|request| self.send(request))
            .map_err(|error| {
                format!("the identity provider cannot be reached: {}", chain(&error))
            })?;
        *kept = Some(metadata.clone());
        Ok(metadata)
    }
}

/// An error and what caused it, on one line.
fn chain(error: &dyn std::error::Error) -> String {
    let mut text = error.to_string();
    let mut cause = error.source();
    while let Some(next) = cause {
        text = format!("{text}: {next}");
        cause = next.source();
    }
    text
}

macro_rules! client {
    ($provider:ident) => {
        CoreClient::from_provider_metadata(
            $provider.metadata()?,
            ClientId::new($provider.settings.client_id.clone()),
            Some(ClientSecret::new($provider.settings.client_secret.clone())),
        )
        .set_redirect_uri(
            RedirectUrl::new($provider.settings.redirect_url.clone()).map_err(|e| e.to_string())?,
        )
    };
}

impl IdentityProvider for OidcProvider {
    fn begin(&self) -> Result<SignIn, String> {
        let client = client!(self);
        let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
        let (url, state, nonce) = client
            .authorize_url(
                CoreAuthenticationFlow::AuthorizationCode,
                CsrfToken::new_random,
                Nonce::new_random,
            )
            .add_scope(Scope::new("profile".to_owned()))
            .add_scope(Scope::new("email".to_owned()))
            .set_pkce_challenge(challenge)
            .url();
        Ok(SignIn {
            url: url.to_string(),
            state: state.secret().clone(),
            nonce: nonce.secret().clone(),
            verifier: verifier.secret().clone(),
        })
    }

    fn complete(&self, sign_in: &SignIn, code: &str) -> Result<Identity, String> {
        let client = client!(self);
        let answer = client
            .exchange_code(AuthorizationCode::new(code.to_owned()))
            .map_err(|error| error.to_string())?
            .set_pkce_verifier(PkceCodeVerifier::new(sign_in.verifier.clone()))
            .request(&|request| self.send(request))
            .map_err(|error| chain(&error))?;
        let token = answer
            .id_token()
            .ok_or_else(|| "the provider sent no identity".to_owned())?;
        // checks the signature, the issuer, the audience, the expiry and the nonce
        let claims = token
            .claims(
                &client.id_token_verifier(),
                &Nonce::new(sign_in.nonce.clone()),
            )
            .map_err(|error| chain(&error))?;
        let email = claims
            .email()
            .filter(|_| claims.email_verified() == Some(true))
            .map(|email| email.as_str().to_owned());
        let name = claims
            .preferred_username()
            .map(|name| name.as_str().to_owned())
            .or_else(|| {
                claims
                    .name()
                    .and_then(|name| name.get(None))
                    .map(|name| name.as_str().to_owned())
            })
            .or_else(|| email.clone())
            .unwrap_or_else(|| claims.subject().as_str().to_owned());
        Ok(Identity {
            issuer: claims.issuer().as_str().to_owned(),
            subject: claims.subject().as_str().to_owned(),
            name,
            email,
        })
    }
}
