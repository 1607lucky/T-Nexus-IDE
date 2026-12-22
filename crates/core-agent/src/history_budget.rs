//! History compaction budget derived from the model context window.
//!
//! The character budgets are anchored to a ~128k window with tuned constants;
//! a smaller or larger configured window scales them proportionally. Real
//! API-reported prompt usage (which includes the char budget's blind spots —
//! system prompt, tool definitions) tightens the budget so compaction
//! triggers before the actual request overflows.

const MAX_HISTORY_CHARS: usize = 384_000;
const AUTO_COMPACT_CHARS: usize = 320_000;

/// Extra headroom reserved for the next completion: the gap between the last
/// real prompt usage and the window that must stay free for the model's reply.
const COMPLETION_RESERVE_TOKENS: u64 = 16_000;

/// Character budgets derived from the model context window (tokens).
#[derive(Debug, Clone, Copy)]
pub struct HistoryBudget {
    /// Prune old tool outputs / verbose messages above this many chars.
    pub max_chars: usize,
    /// LLM-summarize older turns above this many chars.
    pub auto_compact_chars: usize,
    /// The model context window this budget was derived from.
    pub window_tokens: u64,
}

impl HistoryBudget {
    pub const DEFAULT_WINDOW_TOKENS: u64 = 128_000;

    pub fn from_window(context_window_tokens: Option<u64>) -> Self {
        let window_tokens = context_window_tokens
            .unwrap_or(Self::DEFAULT_WINDOW_TOKENS)
            .max(1);
        let scale = window_tokens as f64 / Self::DEFAULT_WINDOW_TOKENS as f64;
        Self {
            max_chars: ((MAX_HISTORY_CHARS as f64 * scale) as usize).max(1),
            auto_compact_chars: ((AUTO_COMPACT_CHARS as f64 * scale) as usize).max(1),
            window_tokens,
        }
    }

    /// Tightens the budget when the last real request was already close to the
    /// window: shrink the history budget by the observed overshoot (halved so
    /// one hot step does not over-prune) so the next request compacts
    /// proactively and still leaves room for the completion.
    pub fn with_last_prompt_usage(self, last_prompt_tokens: Option<u64>) -> Self {
        let Some(used) = last_prompt_tokens else {
            return self;
        };
        let target_tokens = (self.window_tokens * 3 / 4)
            .min(self.window_tokens.saturating_sub(COMPLETION_RESERVE_TOKENS));
        let overshoot_tokens = used.saturating_sub(target_tokens);
        if overshoot_tokens == 0 {
            return self;
        }
        let extra = (overshoot_tokens.saturating_mul(4) as usize).min(self.max_chars);
        Self {
            max_chars: self.max_chars.saturating_sub(extra).max(1),
            auto_compact_chars: self.auto_compact_chars.saturating_sub(extra).max(1),
            window_tokens: self.window_tokens,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_budget_scales_with_window() {
        let default = HistoryBudget::from_window(None);
        assert_eq!(default.max_chars, 384_000);
        assert_eq!(default.auto_compact_chars, 320_000);
        assert_eq!(default.window_tokens, 128_000);

        let small = HistoryBudget::from_window(Some(32_000));
        assert_eq!(small.max_chars, 96_000);
        assert_eq!(small.auto_compact_chars, 80_000);

        let large = HistoryBudget::from_window(Some(1_000_000));
        assert!(large.max_chars > default.max_chars);
        assert_eq!(HistoryBudget::from_window(Some(0)).window_tokens, 1);
    }

    #[test]
    fn last_prompt_usage_below_threshold_is_ignored() {
        let base = HistoryBudget::from_window(None);
        let tightened = base.with_last_prompt_usage(Some(20_000));
        assert_eq!(tightened.max_chars, base.max_chars);
        assert_eq!(tightened.auto_compact_chars, base.auto_compact_chars);
    }

    #[test]
    fn real_prompt_overshoot_tightens_budget() {
        let base = HistoryBudget::from_window(None);
        // A real 120k-token prompt against a 128k window leaves less than the
        // 16k completion reserve free: the budget must shrink to force
        // compaction before the next request overflows.
        let tightened = base.with_last_prompt_usage(Some(120_000));
        assert!(tightened.max_chars < base.max_chars);
        assert!(tightened.auto_compact_chars < base.auto_compact_chars);
        // It never collapses to zero — the recent window must stay usable.
        assert!(tightened.max_chars >= 1);
        assert!(tightened.auto_compact_chars >= 1);
    }
}
