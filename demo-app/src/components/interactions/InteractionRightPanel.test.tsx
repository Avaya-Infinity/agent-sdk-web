import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { InteractionCommType, InteractionStatus, type Interaction } from '@avaya/infinity-agent-sdk';
import { NotificationProvider } from '@/components/notifications/NotificationProvider';
import { CallControlsBar } from './CallControlsBar';
import { InteractionRightPanel } from './InteractionRightPanel';

function makeInteraction(isElite = false, completed = false) {
  const mutations = {
    blindTransfer: vi.fn(), attendedTransfer: vi.fn(), cancelTransfer: vi.fn(), completeTransfer: vi.fn(),
    conference: vi.fn(), cancelConference: vi.fn(), completeConference: vi.fn(),
    leaveConference: vi.fn(), removeViewer: vi.fn(),
  };
  return {
    ...mutations, interactionId: 'call-1', isElite, currentStatus: InteractionStatus.CONNECTED,
    communicationType: InteractionCommType.PHONE, customer: { name: 'Customer', phone: '18005550101' },
    queueDetails: { name: 'Support' },
    transferDetails: { isAnswered: false, isConference: false, isConferenceCompleted: completed, transferType: 'attended' },
    getViewers: () => completed ? [{ id: 'viewer-1', fullName: 'Agent Two', email: 'agent@example.com' }] : [],
    canExternalBlindTransfer: () => true, canExternalAttendedTransfer: () => true,
    canBlindTransfer: () => true, canAttendedTransfer: () => true, canTransfer: () => true,
    canCancelTransfer: () => true, canCompleteTransfer: () => true, canConference: () => true,
    canCancelConference: () => true, canCompleteConference: () => true, canSendMessage: () => true,
    canWrapUp: () => false, isViewer: () => false, canHold: () => false, canResume: () => false,
    canMute: () => false, canUnmute: () => false, canSendDtmf: () => false,
    canDisconnectCall: () => false, canResolve: () => false, canUnresolve: () => false,
    getTransferableUsers: vi.fn().mockResolvedValue({ users: [] }),
    getTransferableQueues: vi.fn().mockResolvedValue({ queues: [] }),
    subscribe: vi.fn(), unsubscribe: vi.fn(), mutations,
  };
}

function setup(interaction = makeInteraction(), initiallyOpen = false) {
  const onClose = vi.fn();
  const noop = () => {};
  function TestPage({ current, available }: { current: Interaction; available: boolean }) {
    const [requestedOpen, setRequestedOpen] = useState(initiallyOpen);
    return (
      <NotificationProvider>
        <CallControlsBar interaction={current} onTransfer={() => setRequestedOpen(open => !open)}
          onHold={noop} onMute={noop} onEndCall={noop} onClosedResolved={noop}
          onClosedUnresolved={noop} onWrapUp={noop} onExtendWrapUp={noop} />
        <InteractionRightPanel key={current.interactionId} interaction={current} messages={[]}
          currentUserId="agent-1" onSendMessage={noop} historyLoading={false} hasMoreHistory={false}
          onLoadOlderHistory={noop} transfersTabAvailable={available} transferUserRequestedOpen={requestedOpen}
          onTransferClose={() => { onClose(); setRequestedOpen(false); }} />
      </NotificationProvider>
    );
  }
  const view = (current = interaction, available = true) => (
    <TestPage current={current as unknown as Interaction} available={available} />
  );
  const rendered = render(view());
  return { interaction, onClose, rerender: (current = interaction, available = true) => rendered.rerender(view(current, available)) };
}

function expectActiveTab(name: 'Messages' | 'Transfers') {
  expect(screen.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
  // Tailwind's stylesheet is not loaded in jsdom; check the actual visibility classes.
  expect(screen.getByRole('tabpanel', { name })).not.toHaveClass('hidden');
  expect(screen.getByRole('tabpanel', { name: name === 'Messages' ? 'Transfers' : 'Messages' })).toHaveClass('hidden');
}

function expectNoMutations(interaction: ReturnType<typeof makeInteraction>) {
  for (const action of Object.values(interaction.mutations)) expect(action).not.toHaveBeenCalled();
}

const clickTab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const toggleTransfer = () => fireEvent.click(screen.getByRole('button', { name: 'Transfer' }));

describe('InteractionRightPanel transfer visibility', () => {
  it.each([false, true])('restores a completed conference roster without historical events (Elite=%s)', (isElite) => {
    const { interaction, rerender } = setup(makeInteraction(isElite, true));
    expectActiveTab('Transfers');
    expect(within(screen.getByRole('tabpanel', { name: 'Transfers' })).getByText('Agent Two')).toBeInTheDocument();
    clickTab('Messages');
    rerender();
    expectActiveTab('Messages');
    clickTab('Transfers');
    expectActiveTab('Transfers');
    expect(screen.getByText('Agent Two')).toBeInTheDocument();
    expectNoMutations(interaction);
  });

  it('renders connected transfer selection even without explicit button intent', () => {
    setup();
    expectActiveTab('Transfers');
    expect(screen.getByRole('combobox', { name: 'Transfer target type' })).toBeInTheDocument();
  });

  it('honors actual call-control toggle edges while availability stays true', () => {
    const { interaction } = setup(makeInteraction(true, true));
    clickTab('Messages');
    toggleTransfer();
    expectActiveTab('Transfers');
    expect(screen.getByRole('textbox', { name: /phone number/i })).toBeInTheDocument();
    expect(screen.queryByText('Agent Two')).not.toBeInTheDocument();
    toggleTransfer();
    expectActiveTab('Messages');
    toggleTransfer();
    expectActiveTab('Transfers');
    expectNoMutations(interaction);
  });

  it.each(['close', 'Escape'])('closes selection via %s, clears intent, and allows reopening', (method) => {
    const { onClose, rerender } = setup(makeInteraction(), true);
    if (method === 'close') fireEvent.click(screen.getByRole('button', { name: 'Close transfer panel' }));
    else fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    expectActiveTab('Messages');
    rerender();
    expectActiveTab('Messages');
    toggleTransfer();
    expectActiveTab('Transfers');
    expect(screen.getByRole('combobox')).toBeInTheDocument();
  });

  it.each([
    { method: 'close', isElite: false },
    { method: 'Escape', isElite: false },
    { method: 'close', isElite: true },
    { method: 'Escape', isElite: true },
  ])('reopens destination selection after closing the roster via $method (Elite=$isElite)', ({ method, isElite }) => {
    const { onClose, interaction, rerender } = setup(makeInteraction(isElite, true));
    expect(screen.getByRole('heading', { name: 'Conference Completed' })).toBeInTheDocument();
    if (method === 'close') fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    else fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    expectActiveTab('Messages');
    rerender();
    expectActiveTab('Messages');
    clickTab('Transfers');
    expectActiveTab('Transfers');
    expect(screen.getByRole('combobox', { name: 'Transfer target type' })).toHaveValue(isElite ? 'external' : 'users');
    expect(screen.queryByRole('heading', { name: 'Conference Completed' })).not.toBeInTheDocument();
    expectNoMutations(interaction);
  });

  it.each([false, true])('does not let hidden transfer content react to Escape in Messages (completed=%s)', (completed) => {
    const { onClose } = setup(makeInteraction(false, completed));
    clickTab('Messages');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expectActiveTab('Messages');
    clickTab('Transfers');
    expect(screen.getByRole('heading', { name: completed ? 'Conference Completed' : 'Transfer Call' })).toBeInTheDocument();
  });

  it('preserves destination and message drafts across tab switches without SDK mutations', () => {
    const { interaction, rerender } = setup(makeInteraction(true), true);
    fireEvent.change(screen.getByRole('textbox', { name: /phone number/i }), { target: { value: '18005550202' } });
    clickTab('Messages');
    fireEvent.change(screen.getByRole('textbox', { name: /type your message/i }), { target: { value: 'Draft' } });
    rerender();
    expectActiveTab('Messages');
    clickTab('Transfers');
    expect(screen.getByRole('textbox', { name: /phone number/i })).toHaveValue('18005550202');
    clickTab('Messages');
    expect(screen.getByRole('textbox', { name: /type your message/i })).toHaveValue('Draft');
    expectNoMutations(interaction);
  });

  it.each([false, true])('retains consultation controls and Escape guards across tabs (Elite=%s)', (isElite) => {
    const interaction = makeInteraction(isElite);
    interaction.currentStatus = InteractionStatus.ATTENDED_TRANSFER;
    interaction.transferDetails.isAnswered = true;
    const { onClose } = setup(interaction);
    clickTab('Messages');
    clickTab('Transfers');
    expectActiveTab('Transfers');
    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Complete Transfer' })).toHaveAttribute('aria-disabled', 'false');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expectActiveTab('Transfers');
    expectNoMutations(interaction);
  });

  it('returns to Messages when availability is lost, and selects Transfers when it returns', () => {
    const { interaction, rerender } = setup();
    rerender(interaction, false);
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.getByRole('tabpanel', { name: 'Messages' })).not.toHaveClass('hidden');
    rerender();
    expectActiveTab('Transfers');
    expect(screen.getByRole('combobox')).toBeInTheDocument();
  });

  it('resets the mounted workflow for a different interaction key', () => {
    const { rerender } = setup(makeInteraction(true));
    fireEvent.change(screen.getByRole('textbox', { name: /phone number/i }), { target: { value: '18005550202' } });
    clickTab('Messages');
    const next = makeInteraction(true, true);
    next.interactionId = 'call-2';
    rerender(next);
    expectActiveTab('Transfers');
    expect(screen.getByText('Agent Two')).toBeInTheDocument();
    toggleTransfer();
    expect(screen.getByRole('textbox', { name: /phone number/i })).toHaveValue('');
  });
});
