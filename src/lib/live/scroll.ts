/**
 * Auto-scroll decision for a live transcript/log container.
 *
 * The log should follow new turns only while the reader is already at (or
 * near) the bottom; if they scrolled up to re-read, new turns must not yank
 * the view back down. Metrics are the plain scroll fields of the container,
 * so this stays testable without a DOM.
 */
export interface ScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

/** Distance from the bottom (px) that still counts as "following" the log. */
export const NEAR_BOTTOM_PX = 80;

export function isNearBottom(metrics: ScrollMetrics, thresholdPx: number = NEAR_BOTTOM_PX): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= thresholdPx;
}
