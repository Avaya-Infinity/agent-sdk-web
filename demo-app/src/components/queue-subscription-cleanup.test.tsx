import { StrictMode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AvayaInfinityAgentSdk as SDK, QueueEventType, QueueType, SdkState, UserEventType,
  type User,
} from '@avaya/infinity-agent-sdk';
import { NotificationProvider } from './notifications/NotificationProvider';
import { OutboundDialPanel } from './interactions/OutboundDialPanel';
import { QueuesPage } from './queues/QueuesPage';

function makeQueue(queueId: string) {
  return {
    queueId, queueName: `Queue ${queueId}`, queueType: QueueType.GENERAL, isLoggedIn: false,
    subscribe: vi.fn().mockReturnValue(`handler-${queueId}`), unsubscribe: vi.fn(),
  };
}
function makeUser(queues = [makeQueue('one'), makeQueue('two')]) {
  let inventory = queues;
  let destroyed = false;
  const handlers = new Map<string, () => void>();
  const getAssignedQueues = vi.fn(() => {
    if (destroyed) throw new Error('User service already destroyed');
    return inventory;
  });
  const refreshAssignedQueues = vi.fn().mockResolvedValue(undefined);
  const user = {
    getAssignedQueues, refreshAssignedQueues, isLoggedInToCx: true, isEliteVoiceEnabled: false,
    subscribe: vi.fn((type: string, handler: () => void) => { handlers.set(type, handler); return type; }),
    unsubscribe: vi.fn((type: string) => { handlers.delete(type); }),
  } as unknown as User;
  return {
    user, queues, getAssignedQueues, refreshAssignedQueues,
    replace: (next: typeof queues) => { inventory = next; },
    destroy: () => { destroyed = true; },
    emit: (type: UserEventType) => { handlers.get(type)?.(); },
  };
}
function workArea(kind: string, user: User) {
  return <NotificationProvider>{kind === 'outbound'
    ? <OutboundDialPanel user={user} open={false} onOpenChange={() => {}} />
    : <QueuesPage user={user} />}</NotificationProvider>;
}
beforeEach(() => {
  vi.spyOn(SDK, 'sdkState', 'get').mockReturnValue(SdkState.INITIALIZED);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe.each(['outbound', 'queues'])('%s queue subscription ownership', kind => {
  it('releases captured subscriptions without reading the destroyed user on unmount', () => {
    const fixture = makeUser();
    const view = render(workArea(kind, fixture.user));
    const reads = fixture.getAssignedQueues.mock.calls.length;
    fixture.destroy();
    expect(() => view.unmount()).not.toThrow();
    expect(fixture.getAssignedQueues).toHaveBeenCalledTimes(reads);
    for (const queue of fixture.queues) {
      expect(queue.unsubscribe).toHaveBeenCalledExactlyOnceWith(QueueEventType.QUEUE_STATUS_CHANGED, `handler-${queue.queueId}`);
    }
  });

  it.each([UserEventType.USER_CX_LOGGED_IN, UserEventType.USER_CX_LOGGED_OUT])('releases removed and replaced original instances on %s', event => {
    const fixture = makeUser();
    const view = render(workArea(kind, fixture.user));
    const replacement = makeQueue('one');
    fixture.replace([replacement]);
    act(() => fixture.emit(event));
    for (const queue of fixture.queues) expect(queue.unsubscribe).toHaveBeenCalledTimes(1);
    expect(replacement.unsubscribe).not.toHaveBeenCalled();
    expect(replacement.subscribe).toHaveBeenCalledTimes(1);
    if (kind === 'queues') {
      if (event === UserEventType.USER_CX_LOGGED_IN) expect(screen.getByRole('switch')).toBeEnabled();
      else expect(screen.getByRole('switch')).toBeDisabled();
    }
    view.unmount();
    expect(replacement.unsubscribe).toHaveBeenCalledExactlyOnceWith(QueueEventType.QUEUE_STATUS_CHANGED, 'handler-one');
  });

  it('continues releasing after one unsubscribe fails and can subscribe afresh', () => {
    const fixture = makeUser();
    const view = render(workArea(kind, fixture.user));
    fixture.queues[0].unsubscribe.mockImplementationOnce(() => { throw new Error('Queue already destroyed'); });
    act(() => fixture.emit(UserEventType.USER_CX_LOGGED_IN));
    for (const queue of fixture.queues) {
      expect(queue.unsubscribe).toHaveBeenCalledTimes(1);
      expect(queue.subscribe).toHaveBeenCalledTimes(2);
    }
    view.unmount();
    for (const queue of fixture.queues) expect(queue.unsubscribe).toHaveBeenCalledTimes(2);
  });

  it('refreshes only the current user when its queue status changes after replacement', () => {
    const previous = makeUser();
    const current = makeUser([makeQueue('current')]);
    const view = render(workArea(kind, previous.user));
    view.rerender(workArea(kind, current.user));
    previous.destroy();
    const reads = current.getAssignedQueues.mock.calls.length;
    act(() => current.queues[0].subscribe.mock.calls.at(-1)?.[1]?.());
    expect(current.getAssignedQueues).toHaveBeenCalledTimes(reads + 1);
    view.unmount();
  });

  it('balances StrictMode cleanup/remount without duplicating subscriptions on status refresh', () => {
    const fixture = makeUser();
    const view = render(<StrictMode>{workArea(kind, fixture.user)}</StrictMode>);
    for (const queue of fixture.queues) {
      expect(queue.subscribe).toHaveBeenCalledTimes(2);
      expect(queue.unsubscribe).toHaveBeenCalledTimes(1);
    }
    const reads = fixture.getAssignedQueues.mock.calls.length;
    act(() => fixture.queues[0].subscribe.mock.calls.at(-1)?.[1]?.());
    expect(fixture.getAssignedQueues).toHaveBeenCalledTimes(reads + 1);
    expect(fixture.queues[0].subscribe).toHaveBeenCalledTimes(2);
    view.unmount();
    for (const queue of fixture.queues) expect(queue.unsubscribe).toHaveBeenCalledTimes(2);
  });
});

it('releases the original queue instances after explicit refresh replaces the inventory', async () => {
  const fixture = makeUser();
  const view = render(workArea('queues', fixture.user));
  const replacement = makeQueue('one');
  fixture.refreshAssignedQueues.mockImplementationOnce(async () => { fixture.replace([replacement]); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Refresh' })); });
  expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled();
  for (const queue of fixture.queues) expect(queue.unsubscribe).toHaveBeenCalledTimes(1);
  expect(replacement.unsubscribe).not.toHaveBeenCalled();
  expect(replacement.subscribe).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(replacement.unsubscribe).toHaveBeenCalledTimes(1);
});

it.each(['unmount', 'new user'])('does not attach subscriptions when a pending refresh finishes after %s', async transition => {
  const fixture = makeUser();
  let finishRefresh!: () => void;
  fixture.refreshAssignedQueues.mockImplementationOnce(() => new Promise<void>(resolve => { finishRefresh = resolve; }));
  const view = render(workArea('queues', fixture.user));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  const next = makeUser([makeQueue('next')]);
  if (transition === 'unmount') view.unmount();
  else view.rerender(workArea('queues', next.user));
  const late = makeQueue('late');
  fixture.replace([late]);
  const reads = fixture.getAssignedQueues.mock.calls.length;
  await act(async () => { finishRefresh(); });
  expect(late.subscribe).not.toHaveBeenCalled();
  expect(fixture.getAssignedQueues).toHaveBeenCalledTimes(reads);
  if (transition === 'new user') {
    expect(screen.getByText('Queue next')).toBeVisible();
    view.unmount();
    expect(next.queues[0].unsubscribe).toHaveBeenCalledTimes(1);
  }
});

it('keeps the new user refresh pending when an old user refresh finishes', async () => {
  const previous = makeUser();
  const current = makeUser([makeQueue('current')]);
  let finishPrevious!: () => void;
  let finishCurrent!: () => void;
  previous.refreshAssignedQueues.mockImplementationOnce(() => new Promise<void>(resolve => { finishPrevious = resolve; }));
  current.refreshAssignedQueues.mockImplementationOnce(() => new Promise<void>(resolve => { finishCurrent = resolve; }));
  const view = render(workArea('queues', previous.user));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  view.rerender(workArea('queues', current.user));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await act(async () => { finishPrevious(); });
  expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();
  expect(current.queues[0].unsubscribe).not.toHaveBeenCalled();
  await act(async () => { finishCurrent(); });
  expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled();
  view.unmount();
});
