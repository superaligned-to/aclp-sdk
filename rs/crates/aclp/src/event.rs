use serde::Serialize;
use serde::de::DeserializeOwned;

pub(crate) mod sealed {
    pub trait Sealed {}
}

pub trait Event: sealed::Sealed + Serialize + DeserializeOwned + Send + 'static {
    const METHOD: &'static str;
}
