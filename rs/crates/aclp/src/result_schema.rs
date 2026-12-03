use std::fmt;
use std::marker::PhantomData;
use std::sync::Arc;

use jsonschema::Validator;
use serde_json::Value;

use crate::json;
use crate::local_schema::{self, SchemaError};

pub struct ResultSchema<T> {
    schema: Arc<Value>,
    validator: Arc<Validator>,
    ty: PhantomData<fn() -> T>,
}

impl<T> ResultSchema<T> {
    pub fn new(schema: Value) -> Result<Self, SchemaError> {
        let validator = local_schema::compile(&schema)?;

        Ok(ResultSchema {
            schema: Arc::new(schema),
            validator: Arc::new(validator),
            ty: PhantomData,
        })
    }

    pub fn schema(&self) -> &Value {
        &self.schema
    }

    pub fn is_valid(&self, val: &Value) -> bool {
        json::check_bounds(val).is_ok() && self.validator.is_valid(val)
    }

    pub(crate) fn erase(&self) -> ResultSchema<Value> {
        ResultSchema {
            schema: Arc::clone(&self.schema),
            validator: Arc::clone(&self.validator),
            ty: PhantomData,
        }
    }
}

impl<T> Clone for ResultSchema<T> {
    fn clone(&self) -> Self {
        ResultSchema {
            schema: Arc::clone(&self.schema),
            validator: Arc::clone(&self.validator),
            ty: PhantomData,
        }
    }
}

impl<T> fmt::Debug for ResultSchema<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ResultSchema")
            .field("schema", &self.schema)
            .finish_non_exhaustive()
    }
}
