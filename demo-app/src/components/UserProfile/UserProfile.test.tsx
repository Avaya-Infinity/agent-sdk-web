import { act, fireEvent, render, screen } from '@testing-library/react';
import { MediaDeviceKind, UserEventType, type AudioDevicesChangedEvent, type User } from '@avaya/infinity-agent-sdk';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { NotificationProvider, useNotifications } from '@/components/notifications/NotificationProvider';
import UserProfile from './UserProfile';
vi.mock('@/hooks/useUserStatus', () => ({ useUserStatus: () => ({}) }));
vi.mock('@/hooks/useCxLogin', () => ({ useCxLogin: () => ({}) }));
vi.mock('@/components/shared/CxMenu', () => ({ CxMenu: () => null }));
let audioHandler: ((event: AudioDevicesChangedEvent) => void) | undefined;
const getUserMedia = vi.fn();
const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
beforeAll(() => {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
});
afterAll(() => {
  if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
  else Reflect.deleteProperty(navigator, 'mediaDevices');
});
const user = {
  userFullName: 'Agent', userEmail: 'agent@test.com',
  getAvailableAudioDevices: vi.fn().mockResolvedValue({ inputDevices: [], outputDevices: [] }),
  getSelectedAudioDevices: vi.fn(() => ({ inputDevice: undefined, outputDevice: undefined })),
  setAudioInputDevice: vi.fn(), setAudioOutputDevice: vi.fn(),
  subscribe: vi.fn((type, handler) => {
    if (type === UserEventType.AUDIO_DEVICES_CHANGED) audioHandler = handler;
    return 'audio-handler';
  }),
  unsubscribe: vi.fn(),
} as unknown as User;
function setup(onSignOut: () => Promise<void>) {
  render(<NotificationProvider><UserProfile user={user} onSignOut={onSignOut} /><FailureCount /></NotificationProvider>);
  fireEvent.click(screen.getByRole('button', { name: /open profile menu/i }));
}
beforeEach(() => {
  vi.clearAllMocks();
  audioHandler = undefined;
});
it('disables duplicate logout while pending and exposes a failure without unmounting the profile', async () => {
  let reject!: (error: Error) => void;
  const onSignOut = vi.fn(() => new Promise<void>((_, r) => { reject = r; }));
  setup(onSignOut);
  const button = screen.getByRole('button', { name: 'Sign out' });
  act(() => { fireEvent.click(button); fireEvent.click(button); });
  expect(onSignOut).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Signing out…' })).toBeDisabled();
  await act(async () => { reject(new Error('rejected')); });
  expect(screen.getByRole('alert')).toHaveTextContent('remote session may already have ended');
  expect(screen.getByText('Failure notifications: 1')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(onSignOut).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  await act(async () => { reject(new Error('Deliberate retry failed')); });
});
it('keeps explicit logout available when the real avatar audio getter returns a blank device ID', async () => {
  vi.mocked(user.getAvailableAudioDevices).mockResolvedValueOnce({
    inputDevices: [{ deviceId: '', groupId: '', label: 'Unidentified microphone', kind: MediaDeviceKind.AUDIO_INPUT }],
    outputDevices: [],
  });
  const onSignOut = vi.fn().mockResolvedValue(undefined);
  setup(onSignOut);
  expect(await screen.findByText('Select microphone')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Save Audio Settings' })).toBeDisabled();
  expect(onSignOut).not.toHaveBeenCalled();
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(user.setAudioInputDevice).not.toHaveBeenCalled();
  expect(user.setAudioOutputDevice).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign out' })); });
  expect(onSignOut).toHaveBeenCalledTimes(1);
});
it('keeps explicit logout available when an audio event replaces the avatar inventory with blank IDs', async () => {
  const onSignOut = vi.fn().mockResolvedValue(undefined);
  setup(onSignOut);
  await screen.findByText('Select microphone');
  act(() => audioHandler?.({
    type: UserEventType.AUDIO_DEVICES_CHANGED,
    occurredAt: new Date(),
    payload: {
      available: {
        inputDevices: [{ deviceId: '', groupId: '', label: '', kind: MediaDeviceKind.AUDIO_INPUT }],
        outputDevices: [{ deviceId: ' \t ', groupId: '', label: '', kind: MediaDeviceKind.AUDIO_OUTPUT }],
      },
      selected: { inputDevice: undefined, outputDevice: undefined },
    },
  }));
  expect(screen.getByText('Select microphone')).toBeVisible();
  expect(screen.getByText('Select speaker')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Save Audio Settings' })).toBeDisabled();
  expect(onSignOut).not.toHaveBeenCalled();
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(user.setAudioInputDevice).not.toHaveBeenCalled();
  expect(user.setAudioOutputDevice).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign out' })); });
  expect(onSignOut).toHaveBeenCalledTimes(1);
});
it.each(['ASE_4001', 'ASE_4002'])('keeps audio error %s local and leaves logout available', async code => {
  vi.mocked(user.getAvailableAudioDevices).mockRejectedValueOnce({ name: 'AvayaInfinityAgentSdkError', code, message: 'Audio unavailable' });
  const onSignOut = vi.fn().mockResolvedValue(undefined);
  setup(onSignOut);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(onSignOut).not.toHaveBeenCalled();
  expect(getUserMedia).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign out' })); });
  expect(onSignOut).toHaveBeenCalledTimes(1);
});

function FailureCount() {
  const { notifications } = useNotifications();
  return <p>Failure notifications: {notifications.filter(item => item.level === 'error').length}</p>;
}

it('does not report a stale sign-out failure after the profile has unmounted', async () => {
  let reject!: (error: Error) => void;
  const onSignOut = vi.fn(() => new Promise<void>((_, no) => { reject = no; }));
  const view = render(<NotificationProvider><UserProfile user={user} onSignOut={onSignOut} /><FailureCount /></NotificationProvider>);
  fireEvent.click(screen.getByRole('button', { name: /open profile menu/i }));
  await screen.findByText('Select microphone');
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  view.rerender(<NotificationProvider><FailureCount /></NotificationProvider>);
  await act(async () => { reject(new Error('Old operation failed')); });
  expect(screen.getByText('Failure notifications: 0')).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
