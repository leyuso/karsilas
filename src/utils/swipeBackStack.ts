export interface HistoryBackEntry {
  id: number;
  screen: string;
  onBack: () => void;
}

export type PopStateResolution = 'suppressed' | 'popped_entry' | 'fallback' | 'noop';

/**
 * Pure LIFO navigation stack & single `popstate` coordinator.
 * Ensures only one `popstate` dispatcher governs in-app sub-views, modals, active chats,
 * and deep-link fallback handling — preventing duplicate listeners and stray tab jumps.
 */
export class SwipeBackCoordinator {
  private stack: HistoryBackEntry[] = [];
  private nextId = 1;
  private suppressNextPopCount = 0;
  private fallbackHandler: (() => void) | null = null;

  pushEntry(screen: string, onBack: () => void): number {
    const id = this.nextId++;
    this.stack.push({ id, screen, onBack });
    return id;
  }

  removeEntry(id: number): boolean {
    const idx = this.stack.findIndex((item) => item.id === id);
    if (idx === -1) return false;
    this.stack.splice(idx, 1);
    return true;
  }

  isTopEntry(id: number): boolean {
    return this.stack.length > 0 && this.stack[this.stack.length - 1].id === id;
  }

  peekTopScreen(): string | null {
    return this.stack.length > 0 ? this.stack[this.stack.length - 1].screen : null;
  }

  getStackScreens(): string[] {
    return this.stack.map((item) => item.screen);
  }

  suppressNextPop(): void {
    this.suppressNextPopCount += 1;
  }

  rollbackSuppressedPop(): void {
    this.suppressNextPopCount = Math.max(0, this.suppressNextPopCount - 1);
  }

  setFallbackHandler(handler: (() => void) | null): void {
    this.fallbackHandler = handler;
  }

  handlePopState(): PopStateResolution {
    if (this.suppressNextPopCount > 0) {
      this.suppressNextPopCount -= 1;
      return 'suppressed';
    }

    const top = this.stack.pop();
    if (top) {
      top.onBack();
      return 'popped_entry';
    }

    if (this.fallbackHandler) {
      this.fallbackHandler();
      return 'fallback';
    }

    return 'noop';
  }

  reset(): void {
    this.stack = [];
    this.nextId = 1;
    this.suppressNextPopCount = 0;
    this.fallbackHandler = null;
  }
}

export const swipeBackCoordinator = new SwipeBackCoordinator();
