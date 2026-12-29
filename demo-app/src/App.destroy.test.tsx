import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import {
  AvayaInfinityAgentSdk as SDK,
  MediaDevicePermissionState,
  OAuthMode,
  ReasonType,
  QueueType,
  SdkEventType,
  SdkState,
  UserEventType,
  WebRtcRegistrationState,
  WebSocketConnectionState,
  type User,
} from '@avaya/infinity-agent-sdk';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';
import SdkManager from './sdk-manager';
import { strings } from './locales/en';

const userHandlers = new Set<string>();
const queueHandlers = new Set<string>();
const cleanupStates: SdkState[] = [];
let handlersAtDestroy: { user: number; queue: number; dialogs: number; scrollLocked: boolean; pointerEvents: string };
const handlers = new Map<string, { type: string; notify: (payload?: object) => void }>();
let sdkState: SdkState;
let user: User;
let finishDestroy: () => void;
let failDestroy: (error: Error) => void;

function emit(type: string, payload?: object) {
  for (const subscription of [...handlers.values()]) if (subscription.type === type) subscription.notify(payload);
}

beforeEach(() => {
  SdkManager.reset();
  handlers.clear();
  userHandlers.clear();
  queueHandlers.clear();
  cleanupStates.length = 0;
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  sdkState = SdkState.UNINITIALIZED;
  let nextScopedId = 0;
  const queue = {
    queueId: 'queue-1', queueName: 'Test queue', queueType: QueueType.GENERAL, isLoggedIn: false,
    subscribe: vi.fn(() => { const id = `queue-${nextScopedId++}`; queueHandlers.add(id); return id; }),
    unsubscribe: vi.fn((_type, id) => {
      // Match current QueuesManager: late unsubscribe is a no-op, not successful cleanup.
      if (sdkState === SdkState.UNINITIALIZED) return;
      cleanupStates.push(sdkState);
      queueHandlers.delete(id);
    }),
  };
  user = {
    userId: 'agent-1', userFullName: 'Test Agent', userEmail: 'agent@test.com', isLoggedInToCx: false,
    currentStatus: { type: ReasonType.AVAILABLE, reason: 'Available' },
    canCreateOutboundVoiceInteraction: true,
    getAssignedQueues: () => {
      if (sdkState === SdkState.UNINITIALIZED) throw new Error('User service already destroyed');
      return [queue];
    },
    getAudioDevicePermissionState: () => MediaDevicePermissionState.GRANTED,
    getAssignedInteractions: () => [],
    getAvailableAudioDevices: vi.fn().mockResolvedValue({ inputDevices: [], outputDevices: [] }),
    getSelectedAudioDevices: () => ({ inputDevice: undefined, outputDevice: undefined }),
    getWebRtcRegistrationState: () => WebRtcRegistrationState.UNREGISTERED,
    getAssignableReasonCodes: vi.fn().mockResolvedValue([]),
    refreshStatus: vi.fn().mockResolvedValue({ type: ReasonType.AVAILABLE, reason: 'Available' }),
    subscribe: vi.fn(() => { const id = `user-${nextScopedId++}`; userHandlers.add(id); return id; }),
    unsubscribe: vi.fn((_type, id) => {
      if (sdkState === SdkState.UNINITIALIZED) throw new Error('User service already destroyed');
      cleanupStates.push(sdkState);
      userHandlers.delete(id);
    }),
  } as unknown as User;
  let nextId = 0;
  vi.spyOn(SDK, 'sdkState', 'get').mockImplementation(() => sdkState);
  vi.spyOn(SDK, 'webSocketConnectionState', 'get').mockReturnValue(WebSocketConnectionState.CONNECTED);
  vi.spyOn(SDK, 'subscribe').mockImplementation((type, handler) => {
    const id = `handler-${nextId++}`;
    handlers.set(id, { type, notify: (payload = { userId: 'agent-1' }) => handler({ type, occurredAt: new Date(), payload } as never) });
    return id;
  });
  vi.spyOn(SDK, 'unsubscribe').mockImplementation((_type, id) => { handlers.delete(id); });
  vi.spyOn(SDK, 'init').mockImplementation(async () => { sdkState = SdkState.INITIALIZED; return user; });
  vi.spyOn(SDK, 'destroy').mockImplementation(() => {
    handlersAtDestroy = {
      user: userHandlers.size, queue: queueHandlers.size,
      dialogs: screen.queryAllByRole('dialog').length,
      scrollLocked: document.body.hasAttribute('data-scroll-locked'),
      pointerEvents: document.body.style.pointerEvents,
    };
    sdkState = SdkState.DESTROYING;
    return new Promise<void>((resolve, reject) => { finishDestroy = resolve; failDestroy = reject; });
  });
  sessionStorage.setItem('sdkConfig', JSON.stringify({
    avayaInfinityHost: 'https://test.avaya.com', clientId: 'demo', redirectUri: 'http://localhost:3000',
    oAuthMode: OAuthMode.REDIRECT,
  }));
});

afterEach(() => {
  SdkManager.reset();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  ['/interactions', 'resolve'], ['/interactions', 'reject'], ['/interactions', 'remote'],
  ['/queues', 'resolve'], ['/queues', 'reject'], ['/queues', 'remote'],
])('preserves the whole demo root on %s after %s logout', async (route, outcome) => {
  window.history.replaceState({}, '', route);
  render(<StrictMode><App /></StrictMode>);
  const audioNotice = await screen.findByRole('dialog', { name: 'Audio devices unavailable' });
  fireEvent.click(within(audioNotice).getAllByRole('button', { name: 'Close' })[0]);
  fireEvent.click(screen.getByRole('button', { name: /open profile menu/i }));
  await screen.findByText('Select microphone');
  if (outcome !== 'remote') {
    expect(userHandlers.size).toBeGreaterThan(0);
    expect(queueHandlers.size).toBeGreaterThan(0);
    cleanupStates.length = 0;
    const signOut = screen.getByRole('button', { name: 'Sign out' });
    act(() => { fireEvent.click(signOut); fireEvent.click(signOut); });
    expect(handlersAtDestroy).toEqual({ user: 0, queue: 0, dialogs: 0, scrollLocked: false, pointerEvents: '' });
    expect(cleanupStates.length).toBeGreaterThan(0);
    expect(cleanupStates.every(state => state === SdkState.INITIALIZED)).toBe(true);
    expect(SDK.destroy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('heading', { name: strings.settings.title })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(strings.signOut.pending);
    expect(screen.queryByRole('button', { name: strings.signOut.retry })).not.toBeInTheDocument();
  }

  if (outcome === 'remote') {
    cleanupStates.length = 0;
    // Existing USER_LOGOUT client delivery precedes internal platform teardown.
    act(() => { emit(UserEventType.USER_LOGOUT); });
    expect(userHandlers.size).toBe(0);
    expect(queueHandlers.size).toBe(0);
    expect(cleanupStates.length).toBeGreaterThan(0);
    expect(cleanupStates.every(state => state === SdkState.INITIALIZED)).toBe(true);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(strings.signOut.pending);
    expect(document.body.style.pointerEvents).not.toBe('none');
    expect(document.body).not.toHaveAttribute('data-scroll-locked');
  }
  act(() => { sdkState = SdkState.DESTROYING; });
  expect(screen.queryByRole('heading', { name: strings.settings.title })).not.toBeInTheDocument();
  await act(async () => {
    // SDK teardown invalidates the User before publishing its cleanup-complete event.
    sdkState = SdkState.UNINITIALIZED;
    await Promise.resolve();
    emit(SdkEventType.SDK_DESTROYED);
  });
  expect(screen.getByRole('heading', { name: strings.settings.title })).toBeVisible();
  expect(screen.getByRole('button', { name: strings.settings.submitButton })).toBeEnabled();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(document.body).not.toHaveAttribute('data-scroll-locked');
  expect(document.body.style.pointerEvents).not.toBe('none');
  expect(sessionStorage.getItem('sdkConfig')).toBeNull();
  expect(SdkManager.getIsInitialized()).toBe(false);

  await act(async () => {
    if (outcome === 'resolve') finishDestroy();
    else if (outcome === 'reject') failDestroy(new DOMException('signal is aborted without reason', 'AbortError'));
  });
  expect(screen.getByRole('heading', { name: strings.settings.title })).toBeVisible();
  expect(screen.getByRole('button', { name: strings.settings.submitButton })).toBeEnabled();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(SDK.init).toHaveBeenCalledTimes(1);
  expect(SDK.destroy).toHaveBeenCalledTimes(outcome === 'remote' ? 0 : 1);
});


it('keeps a detached failure shell until deliberate retry or cleanup', async () => {
  render(<StrictMode><App /></StrictMode>);
  const notice = await screen.findByRole('dialog', { name: 'Audio devices unavailable' });
  fireEvent.click(within(notice).getAllByRole('button', { name: 'Close' })[0]);
  fireEvent.click(screen.getByRole('button', { name: /open profile menu/i }));
  await screen.findByText('Select microphone');
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  // An early platform acknowledgement must not release the manual attempt token.
  act(() => { emit(UserEventType.USER_LOGOUT); });
  await act(async () => { failDestroy(new Error('SDK is already destroying')); });
  expect(screen.getByRole('alert')).toHaveTextContent('remote session may already have ended');
  expect(screen.getByRole('button', { name: strings.signOut.retry })).toBeEnabled();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /open profile menu/i })).not.toBeInTheDocument();
  expect(sessionStorage.getItem('sdkConfig')).not.toBeNull();
  expect(SDK.destroy).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: strings.signOut.retry }));
  expect(SDK.destroy).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('status')).toHaveTextContent(strings.signOut.pending);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  await act(async () => { sdkState = SdkState.UNINITIALIZED; emit(SdkEventType.SDK_DESTROYED); finishDestroy(); });
  expect(screen.getByRole('heading', { name: strings.settings.title })).toBeVisible();
});

it.each(['before cleanup', 'after cleanup'])('preserves authentication expiry messaging %s', async order => {
  render(<StrictMode><App /></StrictMode>);
  await screen.findByRole('dialog', { name: 'Audio devices unavailable' });
  await screen.findByText(strings.interactions.myInteractions, { selector: 'h2' });
  const expiry = () => emit(SdkEventType.TOKEN_REFRESH_FAILED, { errorMessage: 'Refresh denied' });
  await act(async () => {
    sdkState = SdkState.DESTROYING;
    if (order === 'before cleanup') expiry();
    sdkState = SdkState.UNINITIALIZED;
    emit(SdkEventType.SDK_DESTROYED);
    if (order === 'after cleanup') expiry();
  });
  expect(screen.getByRole('heading', { name: strings.settings.title })).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('session has expired');
  expect(screen.getByRole('alert')).toHaveTextContent('Refresh denied');
  expect(SDK.destroy).not.toHaveBeenCalled();
});

it.each(['resolve', 'reject'])('keeps a fresh App initialization when old destroy %ss late', async outcome => {
  render(<StrictMode><App /></StrictMode>);
  const notice = await screen.findByRole('dialog', { name: 'Audio devices unavailable' });
  fireEvent.click(within(notice).getAllByRole('button', { name: 'Close' })[0]);
  fireEvent.click(screen.getByRole('button', { name: /open profile menu/i }));
  await screen.findByText('Select microphone');
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  await act(async () => { sdkState = SdkState.UNINITIALIZED; emit(SdkEventType.SDK_DESTROYED); });
  for (const [label, value] of [
    [strings.settings.hostLabel, 'https://test.avaya.com'],
    [strings.settings.clientIdLabel, 'new-demo'],
    [strings.settings.redirectUriLabel, 'http://localhost:3000'],
  ]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  let finishInit!: () => void;
  vi.mocked(SDK.init).mockImplementationOnce(() => {
    sdkState = SdkState.INITIALIZING;
    return new Promise<User>(resolve => {
      finishInit = () => { sdkState = SdkState.INITIALIZED; resolve(user); };
    });
  });
  fireEvent.click(screen.getByRole('button', { name: strings.settings.submitButton }));
  expect(screen.getByRole('status')).toHaveTextContent(strings.common.authenticating);
  await act(async () => {
    if (outcome === 'resolve') finishDestroy();
    else failDestroy(new Error('Old destroy failed'));
  });
  expect(SdkManager.getIsInitialized()).toBe(false);
  expect(screen.getByRole('status')).toHaveTextContent(strings.common.authenticating);
  await act(async () => { finishInit(); });
  await screen.findByRole('dialog', { name: 'Audio devices unavailable' });
  expect(SdkManager.getIsInitialized()).toBe(true);
  expect(SDK.init).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('heading', { name: strings.settings.title })).not.toBeInTheDocument();
  expect(sessionStorage.getItem('sdkConfig')).toContain('new-demo');
});

it('releases terminal subscriptions when the App unmounts', async () => {
  const view = render(<StrictMode><App /></StrictMode>);
  await screen.findByRole('dialog', { name: 'Audio devices unavailable' });
  view.unmount();
  sessionStorage.setItem('sdkConfig', 'configuration owned by a new app');
  await act(async () => { emit(SdkEventType.SDK_DESTROYED); });
  expect(sessionStorage.getItem('sdkConfig')).toBe('configuration owned by a new app');
});

it('preserves the newer sign-out failure feedback when an older request settles', async () => {
  render(<StrictMode><App /></StrictMode>);
  const openProfile = async () => {
    const notice = await screen.findByRole('dialog', { name: 'Audio devices unavailable' });
    fireEvent.click(within(notice).getAllByRole('button', { name: 'Close' })[0]);
    fireEvent.click(screen.getByRole('button', { name: /open profile menu/i }));
    await screen.findByText('Select microphone');
  };
  await openProfile();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  const finishPrevious = finishDestroy;
  await act(async () => { sdkState = SdkState.UNINITIALIZED; emit(SdkEventType.SDK_DESTROYED); });
  for (const [label, value] of [
    [strings.settings.hostLabel, 'https://test.avaya.com'],
    [strings.settings.clientIdLabel, 'new-demo'],
    [strings.settings.redirectUriLabel, 'http://localhost:3000'],
  ]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: strings.settings.submitButton }));
  await openProfile();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  await act(async () => { finishPrevious(); });
  expect(screen.getByRole('status')).toHaveTextContent(strings.signOut.pending);
  expect(SDK.destroy).toHaveBeenCalledTimes(2);
  await act(async () => { failDestroy(new Error('Current sign out failed')); });
  expect(screen.getByRole('alert')).toHaveTextContent('remote session may already have ended');
  expect(screen.getByRole('button', { name: strings.signOut.retry })).toBeEnabled();
});

it.each(['success', 'failure'])('ignores user logout during initialization before %s', async outcome => {
  let settle!: () => void;
  vi.mocked(SDK.init).mockImplementationOnce(() => {
    sdkState = SdkState.INITIALIZING;
    return new Promise<User>((resolve, reject) => {
      settle = () => {
        if (outcome === 'success') {
          sdkState = SdkState.INITIALIZED;
          resolve(user);
        } else {
          sdkState = SdkState.UNINITIALIZED;
          const error = new Error('Initialization rejected');
          emit(SdkEventType.INITIALIZATION_FAILED, { error });
          reject(error);
        }
      };
    });
  });
  render(<StrictMode><App /></StrictMode>);
  act(() => { emit(UserEventType.USER_LOGOUT); });
  expect(screen.getByRole('status')).toHaveTextContent(strings.common.authenticating);
  await act(async () => { settle(); });
  if (outcome === 'success') {
    expect(await screen.findByRole('dialog', { name: 'Audio devices unavailable' })).toBeVisible();
  } else {
    expect(screen.getByRole('heading', { name: strings.settings.title })).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('Initialization rejected');
  }
  expect(SDK.init).toHaveBeenCalledTimes(1);
  expect(SDK.destroy).not.toHaveBeenCalled();
});

it('keeps idle Settings usable after a stale user logout event', () => {
  sessionStorage.clear();
  render(<StrictMode><App /></StrictMode>);
  act(() => { emit(UserEventType.USER_LOGOUT); });
  expect(screen.getByRole('heading', { name: strings.settings.title })).toBeVisible();
  expect(screen.getByRole('button', { name: strings.settings.submitButton })).toBeEnabled();
  expect(SDK.init).not.toHaveBeenCalled();
  expect(SDK.destroy).not.toHaveBeenCalled();
});

it.each([SdkState.FAILED, SdkState.DESTROYING])('still detaches the active workspace on user logout while %s', async state => {
  render(<StrictMode><App /></StrictMode>);
  await screen.findByRole('dialog', { name: 'Audio devices unavailable' });
  act(() => { sdkState = state; emit(UserEventType.USER_LOGOUT); });
  expect(screen.getByRole('status')).toHaveTextContent(strings.signOut.pending);
  expect(userHandlers.size).toBe(0);
  expect(queueHandlers.size).toBe(0);
  expect(SDK.destroy).not.toHaveBeenCalled();
  await act(async () => { sdkState = SdkState.UNINITIALIZED; emit(SdkEventType.SDK_DESTROYED); });
  expect(screen.getByRole('heading', { name: strings.settings.title })).toBeVisible();
});
