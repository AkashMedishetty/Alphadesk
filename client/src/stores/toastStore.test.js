import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useToastStore } from './toastStore';

describe('toastStore', () => {
  beforeEach(() => {
    // Reset store state between tests
    useToastStore.setState({ toasts: [] });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('addToast adds a toast with correct fields', () => {
    const { addToast } = useToastStore.getState();
    addToast('Signal generated', 'success');

    const { toasts } = useToastStore.getState();
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({
      message: 'Signal generated',
      type: 'success',
    });
    expect(toasts[0].id).toBeDefined();
  });

  it('addToast defaults type to info', () => {
    const { addToast } = useToastStore.getState();
    addToast('Something happened');

    const { toasts } = useToastStore.getState();
    expect(toasts[0].type).toBe('info');
  });

  it('removeToast removes a toast by id', () => {
    const { addToast } = useToastStore.getState();
    const id = addToast('Test toast', 'error', 0);

    expect(useToastStore.getState().toasts).toHaveLength(1);

    useToastStore.getState().removeToast(id);
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it('auto-dismisses after 5 seconds by default', () => {
    const { addToast } = useToastStore.getState();
    addToast('Auto dismiss', 'warning');

    expect(useToastStore.getState().toasts).toHaveLength(1);

    vi.advanceTimersByTime(5000);
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it('supports custom duration', () => {
    const { addToast } = useToastStore.getState();
    addToast('Quick toast', 'info', 2000);

    expect(useToastStore.getState().toasts).toHaveLength(1);

    vi.advanceTimersByTime(2000);
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it('manages multiple toasts independently', () => {
    const { addToast } = useToastStore.getState();
    const id1 = addToast('First', 'success', 0);
    const id2 = addToast('Second', 'error', 0);
    addToast('Third', 'warning', 0);

    expect(useToastStore.getState().toasts).toHaveLength(3);

    useToastStore.getState().removeToast(id2);
    const remaining = useToastStore.getState().toasts;
    expect(remaining).toHaveLength(2);
    expect(remaining.map((t) => t.message)).toEqual(['First', 'Third']);
  });

  it('each toast gets a unique id', () => {
    const { addToast } = useToastStore.getState();
    const id1 = addToast('A', 'info', 0);
    const id2 = addToast('B', 'info', 0);
    const id3 = addToast('C', 'info', 0);

    expect(id1).not.toBe(id2);
    expect(id2).not.toBe(id3);
  });
});
