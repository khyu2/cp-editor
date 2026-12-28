use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Serialization error: {0}")]
    Serde(#[from] serde_json::Error),

    #[error("Toolchain error: {0}")]
    Toolchain(String),

    #[error("Storage error: {0}")]
    Storage(String),

    #[error("Companion server error: {0}")]
    Companion(String),

    #[error("AI error: {0}")]
    Ai(String),

    #[error("Database error: {0}")]
    Db(String),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
