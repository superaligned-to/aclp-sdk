use std::time::Duration;

use hyper::Method;
use hyper::body::Bytes;
use hyper::header::{ACCEPT, HeaderMap, HeaderValue};

use crate::client_error::ClientError;
use crate::config_error::ConfigError;
use crate::connection::Endpoint;
use crate::events::DiscoveryDocument;
use crate::json;
use crate::validation;

pub const DISCOVERY_PATH: &str = "/.well-known/aclp";

#[derive(Debug, Clone)]
pub struct DiscoverOptions {
    timeout: Duration,
    ca: Option<String>,
}

impl Default for DiscoverOptions {
    fn default() -> Self {
        DiscoverOptions {
            timeout: Duration::from_secs(5),
            ca: None,
        }
    }
}

impl DiscoverOptions {
    pub fn new() -> Self {
        DiscoverOptions::default()
    }

    #[must_use]
    pub fn timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    #[must_use]
    pub fn ca(mut self, pem: impl Into<String>) -> Self {
        self.ca = Some(pem.into());
        self
    }
}

pub async fn discover(url: &str, opts: DiscoverOptions) -> Result<DiscoveryDocument, ClientError> {
    let endpoint = Endpoint::parse(url, opts.ca.as_deref())
        .map_err(|err: ConfigError| ClientError::transport(err))?
        .with_path(DISCOVERY_PATH);

    let mut headers = HeaderMap::new();

    headers.insert(ACCEPT, HeaderValue::from_static("application/json"));

    let reply = tokio::time::timeout(
        opts.timeout,
        endpoint.exchange(Method::GET, headers, Bytes::new()),
    )
    .await
    .unwrap_or(Err(ClientError::Deadline))?;

    if reply.status != hyper::StatusCode::OK {
        return Err(ClientError::Status(reply.status.as_u16()));
    }

    if !reply.json {
        return Err(ClientError::ContentType);
    }

    let doc = json::decode(&reply.body).map_err(|_| ClientError::InvalidDiscovery)?;

    if !validation::is_discovery_document(&doc) {
        return Err(ClientError::InvalidDiscovery);
    }

    serde_json::from_value(doc).map_err(|_| ClientError::InvalidDiscovery)
}
