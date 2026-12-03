use std::error::Error;

#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum ClientError {
    #[error("ACLP client capacity exhausted")]
    Capacity,

    #[error("invalid ACLP parameters for {method}")]
    InvalidParams { method: &'static str },

    #[error("ACLP method {method} is not consented")]
    NotConsented { method: &'static str },

    #[error("ACLP authorization provider returned an invalid header value")]
    Authorization,

    #[error("invalid ACLP discovery document")]
    InvalidDiscovery,

    #[error("ACLP message exceeds protocol bounds")]
    TooLarge,

    #[error("ACLP request deadline exceeded")]
    Deadline,

    #[error("ACLP transport failed")]
    Transport(#[source] Box<dyn Error + Send + Sync>),

    #[error("ACLP does not support HTTP protocol upgrades")]
    Upgrade,

    #[error("ACLP call was not accepted (HTTP {0})")]
    Status(u16),

    #[error("ACLP result requires Content-Type application/json")]
    ContentType,

    #[error("ACLP response exceeds 1 MiB")]
    ResponseTooLarge,

    #[error("invalid or mismatched ACLP response")]
    InvalidResponse,

    #[error("ACLP callback failed ({code}): {message}")]
    Callback { code: i64, message: String },

    #[error("ACLP callback result does not match its installed schema")]
    InvalidResult,
}

impl ClientError {
    pub(crate) fn transport(err: impl Into<Box<dyn Error + Send + Sync>>) -> Self {
        ClientError::Transport(err.into())
    }
}

#[derive(Debug, thiserror::Error)]
#[error("ACLP notification delivery failed ({} failures)", failures.len())]
pub struct FlushError {
    failures: Vec<ClientError>,
}

impl FlushError {
    pub(crate) fn new(failures: Vec<ClientError>) -> Self {
        FlushError { failures }
    }

    pub fn failures(&self) -> &[ClientError] {
        &self.failures
    }

    pub fn into_failures(self) -> Vec<ClientError> {
        self.failures
    }
}
