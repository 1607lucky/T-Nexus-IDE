import { SessionMode } from './types';
import { I18nKey } from './i18n';

export function composerPlaceholderKey(opts: {
  mode: SessionMode;
  hasHistory: boolean;
  busy?: boolean;
  pendingReview?: boolean;
}): I18nKey {
  if (opts.busy) {
    return 'placeholderBusy';
  }
  if (opts.hasHistory) {
    return 'placeholderFollowUp';
  }
  if (opts.mode === 'plan') {
    return 'placeholderPlan';
  }
  if (opts.mode === 'ask' || opts.mode === 'chat') {
    return 'placeholderAsk';
  }
  if (opts.mode === 'manual') {
    return 'placeholderManual';
  }
  return 'placeholder';
}
