use crate::error::{AppError, AppResult};
use crate::models::{OutputChunk, OutputStreamKind};
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

const MAX_STORED_OUTPUTS: usize = 16;

struct StoredOutput {
    stdout: String,
    stderr: String,
}

#[derive(Default, Clone)]
pub struct OutputStore {
    inner: Arc<Mutex<OutputStoreInner>>,
}

#[derive(Default)]
struct OutputStoreInner {
    order: VecDeque<String>,
    items: HashMap<String, StoredOutput>,
}

impl OutputStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn put(&self, stdout: String, stderr: String) -> String {
        let id = format!("out-{}", Uuid::new_v4());
        if let Ok(mut guard) = self.inner.lock() {
            while guard.order.len() >= MAX_STORED_OUTPUTS {
                if let Some(oldest) = guard.order.pop_front() {
                    guard.items.remove(&oldest);
                }
            }
            guard.order.push_back(id.clone());
            guard.items.insert(id.clone(), StoredOutput { stdout, stderr });
        }
        id
    }

    pub fn read_chunk(
        &self,
        output_ref_id: &str,
        stream: OutputStreamKind,
        offset_bytes: usize,
        max_bytes: usize,
    ) -> AppResult<OutputChunk> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| AppError::Storage("Output store lock poisoned".into()))?;
        let item = guard.items.get(output_ref_id).ok_or_else(|| {
            AppError::Storage("Output buffer expired; re-run the testcase to inspect".into())
        })?;

        let raw = match stream {
            OutputStreamKind::Stdout => item.stdout.as_str(),
            OutputStreamKind::Stderr => item.stderr.as_str(),
        };

        Ok(slice_utf8_chunk(raw, offset_bytes, max_bytes.max(1024)))
    }

    pub fn save_to_file(
        &self,
        output_ref_id: &str,
        stream: OutputStreamKind,
        path: &Path,
    ) -> AppResult<()> {
        let content = {
            let guard = self
                .inner
                .lock()
                .map_err(|_| AppError::Storage("Output store lock poisoned".into()))?;
            let item = guard.items.get(output_ref_id).ok_or_else(|| {
                AppError::Storage("Output buffer expired; re-run the testcase to save".into())
            })?;
            match stream {
                OutputStreamKind::Stdout => item.stdout.clone(),
                OutputStreamKind::Stderr => item.stderr.clone(),
            }
        };

        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(path, content.as_bytes())?;
        Ok(())
    }
}

pub fn slice_utf8_chunk(raw: &str, offset_bytes: usize, max_bytes: usize) -> OutputChunk {
    let total_bytes = raw.len();
    let mut start = offset_bytes.min(total_bytes);
    while start < total_bytes && !raw.is_char_boundary(start) {
        start += 1;
    }

    let mut end = start.saturating_add(max_bytes).min(total_bytes);
    while end > start && !raw.is_char_boundary(end) {
        end -= 1;
    }
    if end == start && start < total_bytes {
        // Advance past a single multi-byte character if max_bytes was smaller than 1 char.
        end = start + 1;
        while end < total_bytes && !raw.is_char_boundary(end) {
            end += 1;
        }
    }

    OutputChunk {
        text: raw[start..end].to_string(),
        offset_bytes: start,
        next_offset_bytes: end,
        total_bytes,
        has_more: end < total_bytes,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_large_utf8_output_in_safe_chunks() {
        let store = OutputStore::new();
        let big = "가나다라".repeat(20_000); // 240,000 bytes
        let id = store.put(big.clone(), String::new());

        let mut reconstructed = String::new();
        let mut offset = 0;
        loop {
            let chunk = store
                .read_chunk(&id, OutputStreamKind::Stdout, offset, 64 * 1024)
                .unwrap();
            reconstructed.push_str(&chunk.text);
            offset = chunk.next_offset_bytes;
            if !chunk.has_more {
                break;
            }
        }
        assert_eq!(reconstructed, big);
    }

    #[test]
    fn evicts_oldest_entries_beyond_capacity() {
        let store = OutputStore::new();
        let mut ids = Vec::new();
        for i in 0..(MAX_STORED_OUTPUTS + 3) {
            ids.push(store.put(format!("out-{i}"), String::new()));
        }
        assert!(store
            .read_chunk(&ids[0], OutputStreamKind::Stdout, 0, 1024)
            .is_err());
        assert!(store
            .read_chunk(ids.last().unwrap(), OutputStreamKind::Stdout, 0, 1024)
            .is_ok());
    }
}
