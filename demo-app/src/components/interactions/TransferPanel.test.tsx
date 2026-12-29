import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { InteractionEventType as E, InteractionStatus, type Interaction } from '@avaya/infinity-agent-sdk';
import { NotificationProvider } from '@/components/notifications/NotificationProvider';
import { TransferPanel } from './TransferPanel';

function setup(isElite = false) {
  const handlers = new Map<E, () => void>();
  const onClose = vi.fn();
  const interaction = {
    interactionId: 'consultation', isElite, currentStatus: InteractionStatus.CONNECTED,
    transferDetails: { isAnswered: false, isConference: false, isConferenceCompleted: false, transferType: 'attended' },
    customer: { name: 'Customer', phone: '18005550101' },
    canExternalBlindTransfer: vi.fn(() => true), canExternalAttendedTransfer: vi.fn(() => true),
    canBlindTransfer: vi.fn(() => true), canAttendedTransfer: vi.fn(() => true),
    canCancelTransfer: () => true, canCompleteTransfer: () => true, canConference: () => true,
    canCancelConference: () => true, canCompleteConference: () => true,
    attendedTransfer: vi.fn().mockResolvedValue(undefined), blindTransfer: vi.fn().mockResolvedValue(undefined),
    cancelTransfer: vi.fn().mockResolvedValue(undefined), completeTransfer: vi.fn().mockResolvedValue(undefined),
    completeConference: vi.fn().mockResolvedValue(undefined),
    getViewers: (): { id: string; fullName: string; email: string }[] => [],
    getTransferableUsers: vi.fn().mockResolvedValue({ users: [{ userId: 'agent-2', fullName: 'Agent Two', status: 'Available', statusType: 'available' }], currentPage: 1, totalPages: 2, hasNextPage: true }),
    getTransferableQueues: vi.fn().mockResolvedValue({ queues: [{ queueId: 'queue-2', name: 'Queue Two' }], currentPage: 1, totalPages: 2, hasNextPage: true }),
    subscribe: (type: E, handler: () => void) => { handlers.set(type, handler); return type; },
    unsubscribe: (type: E) => { handlers.delete(type); },
  };
  const panel = (userRequestedOpen: boolean) => (
    <NotificationProvider>
      <TransferPanel interaction={interaction as unknown as Interaction} userRequestedOpen={userRequestedOpen} isVisible onClose={onClose} />
    </NotificationProvider>
  );
  const renderPanel = (userRequestedOpen = true) => {
    const rendered = render(panel(userRequestedOpen));
    return { ...rendered, rerenderPanel: () => rendered.rerender(panel(userRequestedOpen)) };
  };
  const emit = (type: E) => act(() => { handlers.get(type)?.(); });
  return { interaction, renderPanel, emit, onClose };
}

function enterExternalNumber(isElite: boolean, number = '18005550202') {
  if (!isElite) fireEvent.change(screen.getByRole('combobox'), { target: { value: 'external' } });
  const input = screen.getByRole('textbox', { name: /phone number/i });
  fireEvent.change(input, { target: { value: number } });
  return input;
}

describe('TransferPanel', () => {
  it.each([false, true])('starts another attended transfer on Enter after conference completion (Elite=%s)', async (isElite) => {
    const { interaction, renderPanel, emit } = setup(isElite);
    renderPanel();
    enterExternalNumber(isElite);
    interaction.transferDetails.isConferenceCompleted = true;
    interaction.canExternalBlindTransfer.mockReturnValue(false);
    emit(E.INTERACTION_CONFERENCE_COMPLETE);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.queryByRole('button', { name: 'Transfer and Complete' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Attended Transfer' })).toBeEnabled();
    fireEvent.keyDown(screen.getByRole('textbox', { name: /phone number/i }), { key: 'Enter' });

    await waitFor(() => expect(interaction.attendedTransfer).toHaveBeenCalledExactlyOnceWith({ type: 'external', externalNumber: '18005550202' }));
    expect(interaction.blindTransfer).not.toHaveBeenCalled();
    expect(screen.getByText(/connecting/i)).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /phone number/i })).not.toBeInTheDocument();
  });

  it.each([
    { blind: true, attended: true, action: 'blindTransfer', other: 'attendedTransfer' },
    { blind: true, attended: false, action: 'blindTransfer', other: 'attendedTransfer' },
    { blind: false, attended: true, action: 'attendedTransfer', other: 'blindTransfer' },
  ] as const)('uses current capabilities on Enter (blind=$blind, attended=$attended)', async ({ blind, attended, action, other }) => {
    const { interaction, renderPanel } = setup();
    renderPanel();
    const input = enterExternalNumber(false, ' 18005550202 ');
    interaction.canExternalBlindTransfer.mockReturnValue(blind);
    interaction.canExternalAttendedTransfer.mockReturnValue(attended);
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(interaction[action]).toHaveBeenCalledExactlyOnceWith({ type: 'external', externalNumber: '18005550202' }));
    expect(interaction[other]).not.toHaveBeenCalled();
  });

  it.each([
    { number: '   ', key: 'Enter' },
    { number: '18005550202', key: 'Tab' },
  ])('does not submit external transfer for number="$number", key=$key', ({ number, key }) => {
    const { interaction, renderPanel } = setup();
    renderPanel();
    const input = enterExternalNumber(false, number);
    fireEvent.keyDown(input, { key });
    expect(interaction.blindTransfer).not.toHaveBeenCalled();
    expect(interaction.attendedTransfer).not.toHaveBeenCalled();
    expect(input).toHaveValue(number);
  });

  it('replaces unavailable Elite destinations with a neutral status and keeps Close and Escape', () => {
    const { interaction, renderPanel, onClose } = setup(true);
    interaction.canExternalBlindTransfer.mockReturnValue(false);
    interaction.canExternalAttendedTransfer.mockReturnValue(false);
    renderPanel();

    expect(screen.getByRole('status')).toHaveTextContent('External transfer is currently unavailable.');
    expect(screen.getByRole('heading', { name: 'Transfer Call' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Attended Transfer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Transfer and Complete' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close transfer panel' }));
    expect(onClose).toHaveBeenCalledOnce();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it.each(['blind', 'attended'] as const)('preserves the Elite destination through capability loss and %s recovery without SDK actions', (capability) => {
    const { interaction, renderPanel } = setup(true);
    const { rerenderPanel } = renderPanel();
    enterExternalNumber(true);
    interaction.canExternalBlindTransfer.mockReturnValue(false);
    interaction.canExternalAttendedTransfer.mockReturnValue(false);
    rerenderPanel();
    expect(screen.getByRole('status')).toHaveTextContent('External transfer is currently unavailable.');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    interaction.canExternalBlindTransfer.mockReturnValue(capability === 'blind');
    interaction.canExternalAttendedTransfer.mockReturnValue(capability === 'attended');
    rerenderPanel();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox')).toHaveValue('external');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: /phone number/i })).toHaveValue('18005550202');
    const allowed = capability === 'blind' ? 'Transfer and Complete' : 'Attended Transfer';
    const unavailable = capability === 'blind' ? 'Attended Transfer' : 'Transfer and Complete';
    expect(screen.getByRole('button', { name: allowed })).toBeEnabled();
    expect(screen.queryByRole('button', { name: unavailable })).not.toBeInTheDocument();
    expect(interaction.attendedTransfer).not.toHaveBeenCalled();
    expect(interaction.blindTransfer).not.toHaveBeenCalled();
    expect(interaction.getTransferableUsers).not.toHaveBeenCalled();
    expect(interaction.getTransferableQueues).not.toHaveBeenCalled();
  });

  it('keeps native Users and Queues available when external transfer is unavailable', () => {
    const { interaction, renderPanel } = setup();
    interaction.canExternalBlindTransfer.mockReturnValue(false);
    interaction.canExternalAttendedTransfer.mockReturnValue(false);
    renderPanel();

    expect(screen.queryByText('External transfer is currently unavailable.')).not.toBeInTheDocument();
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['Users', 'Queues']);
    expect(screen.getByRole('combobox')).toHaveValue('users');
    expect(screen.getByPlaceholderText('Search users by name...')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'queues' } });
    expect(screen.getByPlaceholderText('Search queues by name...')).toBeInTheDocument();
  });

  it('keeps the completed Elite conference roster without the unavailable status', () => {
    const { interaction, renderPanel } = setup(true);
    interaction.transferDetails.isConferenceCompleted = true;
    interaction.getViewers = () => [{ id: 'viewer-1', fullName: 'Agent Two', email: 'agent@example.com' }];
    interaction.canExternalBlindTransfer.mockReturnValue(false);
    interaction.canExternalAttendedTransfer.mockReturnValue(false);
    renderPanel(false);

    expect(screen.getByRole('heading', { name: 'Conference Completed' })).toBeInTheDocument();
    expect(screen.getByText('Agent Two')).toBeInTheDocument();
    expect(screen.queryByText('External transfer is currently unavailable.')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled();
  });

  it('keeps answered Elite consultation controls without misreporting queue permissions', () => {
    const { interaction, renderPanel } = setup(true);
    interaction.currentStatus = InteractionStatus.ATTENDED_TRANSFER;
    interaction.transferDetails.isAnswered = true;
    interaction.canExternalBlindTransfer.mockReturnValue(false);
    interaction.canExternalAttendedTransfer.mockReturnValue(false);
    renderPanel(false);

    expect(screen.queryByText(/external transfer not enabled for this queue/i)).not.toBeInTheDocument();
    expect(screen.getByText('Connected')).toBeInTheDocument();
    for (const name of ['Cancel Transfer', 'Complete Transfer', 'Conference']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'false');
    }
  });

  describe.each([false, true])('pending consultation (Elite=%s)', (isElite) => {
    it.each(['connecting', 'answered', 'conference'] as const)('hides new destinations during %s but keeps permitted consultation actions usable', async (phase) => {
      const { interaction, renderPanel, emit } = setup(isElite);
      renderPanel();
      enterExternalNumber(isElite);
      interaction.currentStatus = InteractionStatus.ATTENDED_TRANSFER;
      interaction.transferDetails.isAnswered = phase !== 'connecting';
      interaction.transferDetails.isConference = phase === 'conference';
      interaction.canExternalBlindTransfer.mockReturnValue(false);
      interaction.canExternalAttendedTransfer.mockReturnValue(false);
      emit(phase === 'connecting' ? E.INTERACTION_TRANSFER : phase === 'answered' ? E.INTERACTION_TRANSFER_ANSWER : E.INTERACTION_CONFERENCE);

      expect(screen.queryByText('External transfer is currently unavailable.')).not.toBeInTheDocument();
      expect(screen.queryByRole('combobox', { hidden: true })).not.toBeInTheDocument();
      expect(screen.queryByPlaceholderText('Enter phone number')).not.toBeInTheDocument();
      for (const name of ['Attended Transfer', 'Transfer and Complete']) {
        expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      }
      expect(interaction.attendedTransfer).not.toHaveBeenCalled();
      expect(interaction.blindTransfer).not.toHaveBeenCalled();
      if (phase === 'conference') {
        expect(screen.getByRole('button', { name: 'Close transfer panel' }).hasAttribute('disabled')).toBe(isElite);
      } else {
        expect(screen.queryByRole('button', { name: 'Close transfer panel' })).not.toBeInTheDocument();
      }

      const name = phase === 'connecting' ? 'Cancel Transfer' : phase === 'answered' ? 'Complete Transfer' : 'Complete Conference';
      const action = phase === 'connecting' ? interaction.cancelTransfer : phase === 'answered' ? interaction.completeTransfer : interaction.completeConference;
      const button = screen.getByRole('button', { name });
      expect(button).not.toBeDisabled();
      fireEvent.click(button);
      await waitFor(() => expect(action).toHaveBeenCalledOnce());
    });

    it('rechecks external capabilities on clicks and Enter before changing the panel', () => {
      const { interaction, renderPanel } = setup(isElite);
      renderPanel();
      const input = enterExternalNumber(isElite);
      interaction.canExternalBlindTransfer.mockReturnValue(false);
      interaction.canExternalAttendedTransfer.mockReturnValue(false);
      fireEvent.click(screen.getByRole('button', { name: 'Attended Transfer' }));
      fireEvent.click(screen.getByRole('button', { name: 'Transfer and Complete' }));
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(interaction.attendedTransfer).not.toHaveBeenCalled();
      expect(interaction.blindTransfer).not.toHaveBeenCalled();
      expect(input).toHaveValue('18005550202');
      expect(screen.getByRole('combobox')).toBeEnabled();
      expect(screen.queryByText(/connecting/i)).not.toBeInTheDocument();
    });
  });

  it.each(['completion', 'cancellation'] as const)('restores the stored native external destination after %s', async (outcome) => {
    const { interaction, renderPanel, emit } = setup();
    renderPanel();
    enterExternalNumber(false);
    interaction.currentStatus = InteractionStatus.ATTENDED_TRANSFER;
    interaction.transferDetails.isAnswered = true;
    interaction.transferDetails.isConference = true;
    interaction.canExternalBlindTransfer.mockReturnValue(false);
    interaction.canExternalAttendedTransfer.mockReturnValue(false);
    emit(E.INTERACTION_CONFERENCE);
    expect(screen.queryByRole('combobox', { hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Enter phone number')).not.toBeInTheDocument();

    interaction.currentStatus = InteractionStatus.CONNECTED;
    interaction.transferDetails.isAnswered = false;
    interaction.transferDetails.isConference = false;
    interaction.transferDetails.isConferenceCompleted = outcome === 'completion';
    interaction.canExternalAttendedTransfer.mockReturnValue(true);
    emit(outcome === 'completion' ? E.INTERACTION_CONFERENCE_COMPLETE : E.INTERACTION_TRANSFER_CANCEL);
    if (outcome === 'completion') fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('combobox')).toHaveValue('external');
    expect(screen.getByRole('textbox', { name: /phone number/i })).toHaveValue('18005550202');
    expect(screen.getByRole('button', { name: 'Attended Transfer' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Transfer and Complete' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Attended Transfer' }));
    await waitFor(() => expect(interaction.attendedTransfer).toHaveBeenCalledExactlyOnceWith({ type: 'external', externalNumber: '18005550202' }));
  });

  describe.each(['users', 'queues'])('native %s selection', (targetType) => {
    it.each([E.INTERACTION_TRANSFER, E.INTERACTION_TRANSFER_ANSWER, E.INTERACTION_CONFERENCE])('hides search, list and pagination during %s', async (eventType) => {
      const { renderPanel, emit } = setup();
      renderPanel();
      fireEvent.change(screen.getByRole('combobox'), { target: { value: targetType } });
      expect(await screen.findByRole('button', { name: /Transfer to (Agent Two|queue Queue Two)/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Next page' })).toBeInTheDocument();

      emit(eventType);

      expect(screen.queryByRole('combobox', { hidden: true })).not.toBeInTheDocument();
      expect(screen.queryByRole('textbox', { hidden: true })).not.toBeInTheDocument();
      expect(screen.queryByRole('list', { hidden: true })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Transfer to (Agent Two|queue Queue Two)/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Previous page' })).not.toBeInTheDocument();
    });
  });

  it.each(['users', 'queues'])('rechecks %s capabilities before changing the step or calling the SDK', async (targetType) => {
    const { interaction, renderPanel } = setup();
    renderPanel();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: targetType } });
    fireEvent.click(await screen.findByRole('button', { name: /Transfer to (Agent Two|queue Queue Two)/ }));
    interaction.canBlindTransfer.mockReturnValue(false);
    interaction.canAttendedTransfer.mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'Consult First' }));
    fireEvent.click(screen.getByRole('button', { name: 'Transfer and Complete' }));
    expect(interaction.attendedTransfer).not.toHaveBeenCalled();
    expect(interaction.blindTransfer).not.toHaveBeenCalled();
    expect(screen.getByRole('combobox')).toBeEnabled();
    expect(screen.queryByText(/connecting/i)).not.toBeInTheDocument();
  });
});
