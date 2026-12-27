use tokio::io::{AsyncRead, AsyncReadExt};

pub struct CappedReadResult {
    pub bytes: Vec<u8>,
    pub exceeded: bool,
}

/// Reads from an async stream up to `limit_bytes`.
/// Stops immediately once accumulated bytes exceed `limit_bytes` so the caller can kill the child (OLE).
pub async fn read_stream_capped<R: AsyncRead + Unpin>(
    mut reader: R,
    limit_bytes: usize,
) -> std::io::Result<CappedReadResult> {
    let mut output = Vec::new();
    let mut chunk = [0u8; 8192];

    loop {
        let n = reader.read(&mut chunk).await?;
        if n == 0 {
            return Ok(CappedReadResult {
                bytes: output,
                exceeded: false,
            });
        }

        let remaining = limit_bytes.saturating_sub(output.len());
        if n > remaining {
            output.extend_from_slice(&chunk[..remaining]);
            return Ok(CappedReadResult {
                bytes: output,
                exceeded: true,
            });
        }

        output.extend_from_slice(&chunk[..n]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn stops_reading_when_limit_exceeded() {
        let data = vec![b'a'; 1024];
        let res = read_stream_capped(&data[..], 100).await.unwrap();
        assert!(res.exceeded);
        assert_eq!(res.bytes.len(), 100);
    }

    #[tokio::test]
    async fn reads_full_payload_within_limit() {
        let data = b"hello world";
        let res = read_stream_capped(&data[..], 100).await.unwrap();
        assert!(!res.exceeded);
        assert_eq!(res.bytes, data);
    }
}
