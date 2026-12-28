use crate::ai::types::{AiKeySource, AiProviderId};
use crate::error::{AppError, AppResult};

const SERVICE_NAME: &str = "cp-editor-ai";

fn keyring_entry(provider: AiProviderId) -> AppResult<keyring::Entry> {
    keyring::Entry::new(SERVICE_NAME, provider.storage_key())
        .map_err(|err| AppError::Ai(format!("OS 자격증명 저장소 접근 오류: {err}")))
}

/// Checks whether the OS credential store is reachable in the current runtime.
pub fn is_keyring_available() -> bool {
    match keyring::Entry::new(SERVICE_NAME, "__probe__") {
        Ok(entry) => match entry.get_password() {
            Ok(_) | Err(keyring::Error::NoEntry) => true,
            Err(_) => false,
        },
        Err(_) => false,
    }
}

/// Reads an API key strictly from the OS credential store.
pub fn get_stored_api_key(provider: AiProviderId) -> Option<String> {
    let entry = keyring_entry(provider).ok()?;
    match entry.get_password() {
        Ok(secret) => {
            let trimmed = secret.trim().to_string();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        }
        Err(_) => None,
    }
}

/// Saves an API key into the OS credential store.
pub fn set_stored_api_key(provider: AiProviderId, api_key: &str) -> AppResult<()> {
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        return delete_stored_api_key(provider);
    }
    let entry = keyring_entry(provider)?;
    entry
        .set_password(trimmed)
        .map_err(|err| AppError::Ai(format!("OS 키체인에 API 키를 저장하지 못했습니다: {err}")))
}

/// Removes an API key from the OS credential store.
pub fn delete_stored_api_key(provider: AiProviderId) -> AppResult<()> {
    let entry = keyring_entry(provider)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(err) => Err(AppError::Ai(format!(
            "OS 키체인에서 API 키를 삭제하지 못했습니다: {err}"
        ))),
    }
}

/// Resolves an API key from OS Keychain first, falling back to read-only environment variables.
pub fn resolve_api_key(provider: AiProviderId) -> Option<(String, AiKeySource)> {
    if let Some(key) = get_stored_api_key(provider) {
        return Some((key, AiKeySource::Keychain));
    }

    if let Some(env_name) = provider.env_var_name() {
        if let Ok(val) = std::env::var(env_name) {
            let trimmed = val.trim().to_string();
            if !trimmed.is_empty() {
                return Some((trimmed, AiKeySource::Env));
            }
        }
    }

    None
}
