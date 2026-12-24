use std::time::Duration;

use reqwest::StatusCode;

pub const MAX_TRANSIENT_RETRIES: u32 = 3;
const MAX_RETRY_DELAY_SECS: u64 = 15;

pub fn is_retryable_status(status: StatusCode) -> bool {
    matches!(
        status,
        StatusCode::TOO_MANY_REQUESTS
            | StatusCode::INTERNAL_SERVER_ERROR
            | StatusCode::BAD_GATEWAY
            | StatusCode::SERVICE_UNAVAILABLE
            | StatusCode::GATEWAY_TIMEOUT
    )
}

pub fn is_retryable_transport_error(err: &reqwest::Error) -> bool {
    err.is_connect() || err.is_timeout() || err.is_request() || err.is_body()
}

pub fn parse_retry_after(resp: &reqwest::Response) -> Option<u64> {
    resp.headers()
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
}

pub fn compute_retry_delay(attempt: u32, retry_after_secs: Option<u64>) -> Duration {
    let secs = retry_after_secs.unwrap_or_else(|| 1u64 << attempt.min(3));
    Duration::from_secs(secs.clamp(1, MAX_RETRY_DELAY_SECS))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifies_retryable_http_statuses() {
        assert!(is_retryable_status(StatusCode::TOO_MANY_REQUESTS));
        assert!(is_retryable_status(StatusCode::INTERNAL_SERVER_ERROR));
        assert!(is_retryable_status(StatusCode::BAD_GATEWAY));
        assert!(is_retryable_status(StatusCode::SERVICE_UNAVAILABLE));
        assert!(is_retryable_status(StatusCode::GATEWAY_TIMEOUT));
        assert!(!is_retryable_status(StatusCode::BAD_REQUEST));
        assert!(!is_retryable_status(StatusCode::UNAUTHORIZED));
    }

    #[test]
    fn computes_exponential_and_clamped_retry_delays() {
        assert_eq!(compute_retry_delay(0, None), Duration::from_secs(1));
        assert_eq!(compute_retry_delay(1, None), Duration::from_secs(2));
        assert_eq!(compute_retry_delay(2, None), Duration::from_secs(4));
        assert_eq!(compute_retry_delay(0, Some(5)), Duration::from_secs(5));
        assert_eq!(compute_retry_delay(0, Some(120)), Duration::from_secs(15));
    }
}
