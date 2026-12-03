use std::error::Error;

#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum CallbackError {
    #[error("ACLP callback for {method} failed")]
    Failed {
        method: &'static str,

        #[source]
        source: Box<dyn Error + Send + Sync>,
    },

    #[error("ACLP callback for {method} panicked or was cancelled")]
    Aborted { method: &'static str },

    #[error("ACLP parameters for {method} do not fit their typed view")]
    Params {
        method: &'static str,

        #[source]
        source: serde_json::Error,
    },

    #[error("ACLP callback result for {method} does not satisfy its schema")]
    InvalidResult { method: &'static str },
}
