use std::collections::HashMap;
use std::sync::{LazyLock, OnceLock};

use jsonschema::{Draft, Registry, RegistryBuilder, Validator};
use serde_json::{Value, json};

use crate::events::DEFINITIONS;
use crate::local_schema;
use crate::semantics;

const MAX_ID_BYTES: usize = 128;

const SCHEMA_URI: &str = "urn:aclp:callbacks:v1";

static SCHEMA: LazyLock<Registry<'static>> = LazyLock::new(|| {
    let root: Value =
        serde_json::from_str(include_str!("../schema.json")).expect("the pinned schema is JSON");

    Registry::new()
        .draft(Draft::Draft7)
        .add(SCHEMA_URI, root)
        .and_then(RegistryBuilder::prepare)
        .expect("the pinned schema resolves locally")
});

struct LazyValidator {
    schema: Value,
    compiled: OnceLock<Validator>,
}

impl LazyValidator {
    fn new(schema: Value) -> Self {
        LazyValidator {
            schema,
            compiled: OnceLock::new(),
        }
    }

    fn compile(&self) -> &Validator {
        self.compiled.get_or_init(|| {
            local_schema::draft_07()
                .with_registry(&SCHEMA)
                .build(&self.schema)
                .expect("the pinned schema compiles")
        })
    }

    fn is_valid(&self, val: &Value) -> bool {
        self.compile().is_valid(val)
    }
}

struct Validators {
    envelope: LazyValidator,
    response: LazyValidator,
    discovery: LazyValidator,
    client: LazyValidator,
    params: HashMap<&'static str, LazyValidator>,
}

impl Validators {
    fn iter(&self) -> impl Iterator<Item = &LazyValidator> {
        [
            &self.envelope,
            &self.response,
            &self.discovery,
            &self.client,
        ]
        .into_iter()
        .chain(self.params.values())
    }
}

static VALIDATORS: LazyLock<Validators> = LazyLock::new(|| {
    let reference = |name: &str| json!({ "$ref": format!("{SCHEMA_URI}#/definitions/{name}") });

    Validators {
        envelope: LazyValidator::new(reference("InvocationEnvelope")),
        response: LazyValidator::new(json!({
            "oneOf": [reference("SuccessResponse"), reference("ErrorResponse")],
        })),
        discovery: LazyValidator::new(reference("DiscoveryDocument")),
        client: LazyValidator::new(reference("ClientInfo")),
        params: DEFINITIONS
            .iter()
            .map(|(method, def)| (*method, LazyValidator::new(reference(def))))
            .collect(),
    }
});

pub(crate) fn warm() {
    for validator in VALIDATORS.iter() {
        validator.compile();
    }
}

fn bounded_id(val: &Value) -> bool {
    match val.get("id") {
        None | Some(Value::Null) => true,
        Some(Value::String(id)) => id.len() <= MAX_ID_BYTES,
        Some(_) => false,
    }
}

pub(crate) fn is_envelope(val: &Value) -> bool {
    val.is_object() && bounded_id(val) && VALIDATORS.envelope.is_valid(val)
}

pub(crate) fn is_response(val: &Value) -> bool {
    val.is_object() && bounded_id(val) && VALIDATORS.response.is_valid(val)
}

pub(crate) fn is_event_method(method: &str) -> bool {
    VALIDATORS.params.contains_key(method)
}

pub(crate) fn validate_params(method: &str, params: &Value) -> bool {
    VALIDATORS
        .params
        .get(method)
        .is_some_and(|v| v.is_valid(params))
        && semantics::validate(method, params)
}

pub(crate) fn request_id(val: &Value) -> Option<&str> {
    val.get("id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty() && id.len() <= MAX_ID_BYTES)
}

pub(crate) fn is_notification(val: &Value) -> bool {
    val.get("jsonrpc").and_then(Value::as_str) == Some("2.0")
        && val
            .get("method")
            .and_then(Value::as_str)
            .is_some_and(|m| !m.is_empty())
        && val.get("id").is_none()
}

fn http_endpoint(url: &str) -> bool {
    url.parse::<hyper::Uri>().is_ok_and(|uri| {
        matches!(uri.scheme_str(), Some("http" | "https"))
            && uri
                .authority()
                .is_some_and(|a| !a.as_str().contains('@') && !a.host().is_empty())
            && !url.contains('#')
    })
}

pub(crate) fn is_discovery_document(val: &Value) -> bool {
    let methods = |key: &str| -> Vec<&str> {
        val[key]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect()
    };

    let events = methods("events");

    VALIDATORS.discovery.is_valid(val)
        && val["endpoint"].as_str().is_some_and(http_endpoint)
        && methods("requests").iter().all(|m| events.contains(m))
}

pub(crate) fn is_client_info(val: &Value) -> bool {
    VALIDATORS.client.is_valid(val)
}

#[cfg(test)]
mod tests;
