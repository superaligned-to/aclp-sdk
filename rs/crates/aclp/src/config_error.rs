#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, thiserror::Error)]
#[non_exhaustive]
pub enum ConfigError {
    #[error("ACLP requires an HTTP or HTTPS endpoint without URL credentials or a fragment")]
    Endpoint,

    #[error("ACLP timeout must be positive and at most 2147483647 ms")]
    Timeout,

    #[error("authorization must contain an HTTP scheme and credential")]
    Authorization,

    #[error("ACLP client identity must match ClientInfo and be printable ASCII")]
    Identity,

    #[error("ACLP CA bundle has no usable PEM certificate")]
    Certificate,

    #[error("ACLP public hosts must be plain host names and require authorization")]
    Hosts,

    #[error("ACLP discovery document is invalid")]
    Discovery,
}
