import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { InteractionStatus, type Interaction, type User } from '@avaya/infinity-agent-sdk';
import { InteractionListPanel } from './InteractionListPanel';

vi.mock('./IncomingCallAlert', () => ({
  IncomingCallAlert: () => <div data-testid="incoming-call-alert" />,
}));

vi.mock('./AcceptingInteractionCard', () => ({
  AcceptingInteractionCard: () => <div data-testid="accepting-interaction-card" />,
}));

vi.mock('./InteractionCard', () => ({
  InteractionCard: () => <div data-testid="interaction-card" />,
}));

vi.mock('./OutboundDialPanel', () => ({
  OutboundDialPanel: () => null,
}));

function makeInteraction(isConsultTarget: boolean): Interaction {
  return {
    interactionId: 'interaction-1',
    currentStatus: InteractionStatus.ATTENDED_TRANSFER,
    isConsultTarget,
    isOwner: false,
    transferDetails: { isAnswered: false },
    isViewer: () => !isConsultTarget,
    canAccept: () => true,
  } as unknown as Interaction;
}

function renderPanel(interaction: Interaction): void {
  render(
    <InteractionListPanel
      user={{ canCreateOutboundVoiceInteraction: false } as User}
      interactions={[interaction]}
      disableAcceptIncoming={false}
      isDiscoverActive={false}
      onSelectInteraction={vi.fn()}
      onAcceptIncoming={vi.fn()}
      onRejectIncoming={vi.fn()}
      onDiscoverClick={vi.fn()}
    />,
  );
}

describe('InteractionListPanel', () => {
  it('shows the incoming accept card for an unanswered attended-transfer consult target', () => {
    renderPanel(makeInteraction(true));

    expect(screen.getByTestId('incoming-call-alert')).toBeInTheDocument();
    expect(screen.queryByTestId('interaction-card')).not.toBeInTheDocument();
  });

  it('does not show the incoming accept card to an unrelated viewer', () => {
    renderPanel(makeInteraction(false));

    expect(screen.getByTestId('interaction-card')).toBeInTheDocument();
    expect(screen.queryByTestId('incoming-call-alert')).not.toBeInTheDocument();
  });
});
