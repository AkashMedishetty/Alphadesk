import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { create } from 'zustand';

// Mock the settingsStore to avoid persist middleware localStorage issues
const mockSettingsStore = create((set) => ({
  circuitBreakerActive: false,
  setCircuitBreakerActive: (val) => set({ circuitBreakerActive: val }),
}));

vi.mock('../stores/settingsStore', () => ({
  useSettingsStore: mockSettingsStore,
}));

// Import after mock is set up
const { default: CircuitBreakerBanner } = await import('./CircuitBreakerBanner');

describe('CircuitBreakerBanner', () => {
  beforeEach(() => {
    mockSettingsStore.setState({ circuitBreakerActive: false });
  });

  it('renders nothing when circuit breaker is not active', () => {
    const { container } = render(<CircuitBreakerBanner />);
    expect(container.querySelector('.circuit-breaker-banner')).toBeNull();
  });

  it('renders banner when circuit breaker is active', () => {
    mockSettingsStore.setState({ circuitBreakerActive: true });

    render(<CircuitBreakerBanner />);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText(/circuit breaker activated/i)).toBeInTheDocument();
  });

  it('mentions that no new trades will be approved', () => {
    mockSettingsStore.setState({ circuitBreakerActive: true });

    render(<CircuitBreakerBanner />);
    expect(screen.getByText(/no new trades will be approved/i)).toBeInTheDocument();
  });
});
