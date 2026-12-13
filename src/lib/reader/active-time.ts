/**
 * Counts ACTIVE reading seconds: the page must be visible, the window focused, and the
 * reader must have interacted (scroll, tap, key, pointer move) within IDLE_TIMEOUT.
 * Pure logic, independent of React, so it can be unit-tested with a fake clock.
 */

export const IDLE_TIMEOUT_MS = 60_000;

export interface ActivityState {
  visible: boolean;
  focused: boolean;
  lastInteraction: number;
}

export class ActiveTimeCounter {
  private accumulatedMs = 0;
  private lastTick: number;
  private state: ActivityState;

  constructor(now: number, state?: Partial<ActivityState>) {
    this.lastTick = now;
    this.state = { visible: true, focused: true, lastInteraction: now, ...state };
  }

  /** Advances the clock, crediting only active time. */
  tick(now: number) {
    const elapsed = Math.max(0, now - this.lastTick);
    if (this.state.visible && this.state.focused) {
      // Credit time only up to the idle cut-off after the last interaction.
      const activeUntil = this.state.lastInteraction + IDLE_TIMEOUT_MS;
      const creditable = Math.max(0, Math.min(now, activeUntil) - this.lastTick);
      this.accumulatedMs += Math.min(elapsed, creditable);
    }
    this.lastTick = now;
  }

  interact(now: number) {
    this.tick(now);
    this.state.lastInteraction = now;
  }

  setVisible(visible: boolean, now: number) {
    this.tick(now);
    this.state.visible = visible;
    if (visible) this.state.lastInteraction = now;
  }

  setFocused(focused: boolean, now: number) {
    this.tick(now);
    this.state.focused = focused;
  }

  /** Returns whole active seconds accumulated since the last drain, keeping the remainder. */
  drainSeconds(now: number): number {
    this.tick(now);
    const seconds = Math.floor(this.accumulatedMs / 1000);
    this.accumulatedMs -= seconds * 1000;
    return seconds;
  }

  isActive(now: number): boolean {
    return this.state.visible && this.state.focused && now - this.state.lastInteraction < IDLE_TIMEOUT_MS;
  }
}
