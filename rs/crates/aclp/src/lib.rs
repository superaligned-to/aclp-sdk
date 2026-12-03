mod callback_error;
mod callbacks;
mod client;
mod client_error;
mod client_options;
mod config_error;
mod connection;
mod discover;
mod event;
#[expect(
    missing_docs,
    reason = "generated fields mirror the pinned schema, whose event catalog documents them"
)]
pub mod events;
mod json;
mod local_schema;
mod on_error;
mod result_schema;
mod semantics;
mod server;
mod server_options;
mod transport;
mod validation;

pub use callback_error::CallbackError;
pub use callbacks::{CallContext, Callbacks};
pub use client::Client;
pub use client_error::{ClientError, FlushError};
pub use client_options::ClientOptions;
pub use config_error::ConfigError;
pub use discover::{DISCOVERY_PATH, DiscoverOptions, discover};
pub use event::Event;
pub use local_schema::SchemaError;
pub use on_error::OnError;
pub use result_schema::ResultSchema;
pub use server::Server;
pub use server_options::{Discovery, ServerOptions};
