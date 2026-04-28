import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ToastContainer from './ToastContainer';
import { useToastStore } from '../stores/toastStore';

describe('ToastContainer', () => {
  beforeEach(() => {
    useToastStore.setState({ toasts: [] });
  });

  it('renders nothing when there are no toasts', () => {
    const { container } = render(<ToastContainer />);
    expect(container.querySelector('.toast-container')).toBeNull();
  });

  it('renders toasts when present', () => {
    useToastStore.setState({
      toasts: [
        { id: 1, message: 'Trade opened', type: 'success' },
        { id: 2, message: 'API error', type: 'error' },
      ],
    });

    render(<ToastContainer />);
    expect(screen.getByText('Trade opened')).toBeInTheDocument();
    expect(screen.getByText('API error')).toBeInTheDocument();
  });

  it('applies correct CSS class for each toast type', () => {
    useToastStore.setState({
      toasts: [
        { id: 1, message: 'Success msg', type: 'success' },
        { id: 2, message: 'Warning msg', type: 'warning' },
        { id: 3, message: 'Info msg', type: 'info' },
        { id: 4, message: 'Error msg', type: 'error' },
      ],
    });

    const { container } = render(<ToastContainer />);
    expect(container.querySelector('.toast--success')).toBeInTheDocument();
    expect(container.querySelector('.toast--warning')).toBeInTheDocument();
    expect(container.querySelector('.toast--info')).toBeInTheDocument();
    expect(container.querySelector('.toast--error')).toBeInTheDocument();
  });

  it('removes a toast when dismiss button is clicked', async () => {
    const user = userEvent.setup();
    useToastStore.setState({
      toasts: [{ id: 1, message: 'Dismissable', type: 'info' }],
    });

    render(<ToastContainer />);
    expect(screen.getByText('Dismissable')).toBeInTheDocument();

    const dismissBtn = screen.getByLabelText('Dismiss notification');
    await user.click(dismissBtn);

    expect(screen.queryByText('Dismissable')).not.toBeInTheDocument();
  });

  it('has proper accessibility attributes', () => {
    useToastStore.setState({
      toasts: [{ id: 1, message: 'Accessible toast', type: 'success' }],
    });

    render(<ToastContainer />);
    const toast = screen.getByRole('alert');
    expect(toast).toBeInTheDocument();
  });
});
