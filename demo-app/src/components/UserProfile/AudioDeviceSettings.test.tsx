import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  MediaDeviceKind,
  UserEventType,
  type AudioDevicesChangedEvent,
  type AudioInputDevice,
  type AudioOutputDevice,
  type AvailableAudioDevices,
  type SelectedAudioDevices,
  type User,
} from '@avaya/infinity-agent-sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationProvider, useNotifications } from '@/components/notifications/NotificationProvider';
import { safeUnsubscribeUser } from '@/utils/safe-unsubscribe';
import { AudioDeviceSettings } from './AudioDeviceSettings';

vi.mock('@/utils/safe-unsubscribe', () => ({ safeUnsubscribeUser: vi.fn() }));

const input = (deviceId: string, label = 'Mic one'): AudioInputDevice => ({ deviceId, label, groupId: '', kind: MediaDeviceKind.AUDIO_INPUT });
const output = (deviceId: string, label = 'Speaker one'): AudioOutputDevice => ({ deviceId, label, groupId: '', kind: MediaDeviceKind.AUDIO_OUTPUT });
const mic1 = input('mic-1');
const mic2 = input(' mic:opaque/2?x= + ', 'Mic two');
const speaker1 = output('speaker-1');
const speaker2 = output(' speaker:opaque/2?x= + ', 'Speaker two');
const inventory: AvailableAudioDevices = { inputDevices: [mic1, mic2], outputDevices: [speaker1, speaker2] };
const empty: AvailableAudioDevices = { inputDevices: [], outputDevices: [] };
const unselected: SelectedAudioDevices = { inputDevice: undefined, outputDevice: undefined };
const selected: SelectedAudioDevices = { inputDevice: mic1, outputDevice: speaker1 };
// Deliberately cross the typed boundary with malformed runtime IDs, without altering valid opaque IDs.
const unusableIds = ['', ' \t ', undefined, null, 7] as unknown as string[];
const unusable: AvailableAudioDevices = {
  inputDevices: unusableIds.map(id => input(id, 'Unidentified microphone')),
  outputDevices: unusableIds.map(id => output(id, 'Unidentified speaker')),
};

beforeAll(() => {
  // Real Radix keyboard interaction uses this browser method, which jsdom does not implement.
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterAll(() => { Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView'); });
beforeEach(() => vi.clearAllMocks());

function makeUser(available = inventory, current = selected) {
  let handler: ((event: AudioDevicesChangedEvent) => void) | undefined;
  const api = {
    getAvailableAudioDevices: vi.fn<() => Promise<AvailableAudioDevices>>().mockResolvedValue(available),
    getSelectedAudioDevices: vi.fn(() => current),
    setAudioInputDevice: vi.fn(),
    setAudioOutputDevice: vi.fn(),
    subscribe: vi.fn((eventType, callback) => {
      if (eventType === UserEventType.AUDIO_DEVICES_CHANGED) handler = callback;
      return 'audio-handler';
    }),
  };
  return {
    api, user: api as unknown as User,
    emit(next: AvailableAudioDevices, selection = unselected) {
      handler?.({ type: UserEventType.AUDIO_DEVICES_CHANGED, occurredAt: new Date(), payload: { available: next, selected: selection } });
    },
  };
}

function Notifications() {
  const { notifications } = useNotifications();
  return <div role="status">{notifications.map(notification => notification.title).join('; ')}</div>;
}

function renderSettings(user: User) {
  return render(<NotificationProvider><AudioDeviceSettings user={user} /><Notifications /></NotificationProvider>);
}

function saveButton() { return screen.getByRole('button', { name: 'Save Audio Settings' }); }

function deferredDevices() {
  let resolve!: (devices: AvailableAudioDevices) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<AvailableAudioDevices>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}

async function chooseDevice(index: number, label: string) {
  fireEvent.keyDown(screen.getAllByRole('combobox')[index], { key: 'ArrowDown' });
  fireEvent.keyDown(await screen.findByRole('option', { name: label }), { key: 'Enter' });
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
}

async function loadFrom(source: string, available: AvailableAudioDevices, current: SelectedAudioDevices) {
  const fixture = makeUser(source === 'getter' ? available : empty, current);
  renderSettings(fixture.user);
  await screen.findAllByRole('combobox');
  if (source === 'event') act(() => fixture.emit(available, current));
  return fixture;
}

describe('AudioDeviceSettings', () => {
  it('keeps the real Radix selectors mounted when a device event contains blank IDs', async () => {
    const fixture = makeUser(empty, unselected);
    renderSettings(fixture.user);
    expect(await screen.findByText('Select microphone')).toBeInTheDocument();
    act(() => fixture.emit({ inputDevices: [], outputDevices: [output('')] }));
    expect(screen.getByText('Select speaker')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it('recovers from a getter error using the device-change payload', async () => {
    const fixture = makeUser();
    fixture.api.getAvailableAudioDevices.mockRejectedValue({ name: 'AvayaInfinityAgentSdkError', code: 'ASE_4001', message: 'Enumeration failed' });
    renderSettings(fixture.user);
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to retrieve available audio devices');
    act(() => fixture.emit(inventory));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByRole('combobox')[0]).toHaveTextContent('Mic one');
    expect(fixture.api.getAvailableAudioDevices).toHaveBeenCalledTimes(1);
  });

  it('renders successful empty inventories as missing picker options', async () => {
    const { user } = makeUser(empty, unselected);
    renderSettings(user);
    expect(await screen.findByText('Select microphone')).toBeInTheDocument();
    expect(screen.getByText('Select speaker')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it('renders microphone permission errors distinctly', async () => {
    const { user, api } = makeUser();
    api.getAvailableAudioDevices.mockRejectedValue({ name: 'AvayaInfinityAgentSdkError', code: 'ASE_4002', message: 'Permission denied' });
    renderSettings(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('Microphone permission is blocked in the browser');
  });

  it('invalidates the initial device request when unmounted and unsubscribes', async () => {
    const { user, api } = makeUser();
    const deferred = deferredDevices();
    api.getAvailableAudioDevices.mockReturnValue(deferred.promise);
    const { unmount } = renderSettings(user);
    unmount();
    await act(async () => deferred.resolve(empty));
    expect(api.getSelectedAudioDevices).not.toHaveBeenCalled();
    expect(safeUnsubscribeUser).toHaveBeenCalledWith(user, UserEventType.AUDIO_DEVICES_CHANGED, 'audio-handler');
  });

  it.each(['getter', 'event'])('filters mixed %s inventory and retains valid selected opaque IDs verbatim', async source => {
    const mixed = {
      inputDevices: [...unusable.inputDevices, ...inventory.inputDevices],
      outputDevices: [...unusable.outputDevices, ...inventory.outputDevices],
    };
    const fixture = await loadFrom(source, mixed, { inputDevice: mic2, outputDevice: speaker2 });
    expect(screen.getAllByRole('combobox')[0]).toHaveTextContent('Mic two');
    expect(screen.getAllByRole('combobox')[1]).toHaveTextContent('Speaker two');
    for (const [index, labels] of [[0, ['Mic one', 'Mic two']], [1, ['Speaker one', 'Speaker two']]] as const) {
      fireEvent.keyDown(screen.getAllByRole('combobox')[index], { key: 'ArrowDown' });
      expect((await screen.findAllByRole('option')).map(option => option.textContent)).toEqual(labels);
      fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    }
    expect(saveButton()).toBeDisabled();
    expect(fixture.api.setAudioInputDevice).not.toHaveBeenCalled();
    expect(fixture.api.setAudioOutputDevice).not.toHaveBeenCalled();
  });

  it.each(['getter', 'event'])('treats an all-unusable %s inventory as empty rather than selectable IDs', async source => {
    const fixture = await loadFrom(source, unusable, { inputDevice: input(''), outputDevice: output(' \t ') });
    expect(screen.getAllByRole('combobox')[0]).toHaveTextContent('Select microphone');
    expect(screen.getAllByRole('combobox')[1]).toHaveTextContent('Select speaker');
    for (const [index, label] of [[0, 'No microphones found'], [1, 'No speakers found']] as const) {
      fireEvent.keyDown(screen.getAllByRole('combobox')[index], { key: 'ArrowDown' });
      expect(await screen.findByRole('option', { name: label })).toHaveAttribute('aria-disabled', 'true');
      fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    }
    expect(saveButton()).toBeDisabled();
    fireEvent.click(saveButton());
    expect(fixture.api.setAudioInputDevice).not.toHaveBeenCalled();
    expect(fixture.api.setAudioOutputDevice).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it.each(['getter', 'event'])('reconciles stale selected IDs from %s to the first usable devices', async source => {
    await loadFrom(source, inventory, { inputDevice: input('removed'), outputDevice: output('removed') });
    expect(screen.getAllByRole('combobox')[0]).toHaveTextContent('Mic one');
    expect(screen.getAllByRole('combobox')[1]).toHaveTextContent('Speaker one');
    expect(saveButton()).toBeDisabled();
  });

  it('preserves pending choices on events, then falls back to valid selected devices when choices disappear', async () => {
    const fixture = await loadFrom('getter', inventory, selected);
    await chooseDevice(0, 'Mic two');
    await chooseDevice(1, 'Speaker two');
    act(() => fixture.emit(inventory, selected));
    expect(screen.getAllByRole('combobox')[0]).toHaveTextContent('Mic two');
    expect(screen.getAllByRole('combobox')[1]).toHaveTextContent('Speaker two');
    expect(saveButton()).toBeEnabled();
    act(() => fixture.emit({ inputDevices: [input('fallback', 'Fallback mic'), mic1], outputDevices: [output('fallback', 'Fallback speaker'), speaker1] }, selected));
    expect(screen.getAllByRole('combobox')[0]).toHaveTextContent('Mic one');
    expect(screen.getAllByRole('combobox')[1]).toHaveTextContent('Speaker one');
    expect(saveButton()).toBeDisabled();
    expect(fixture.api.setAudioInputDevice).not.toHaveBeenCalled();
    expect(fixture.api.setAudioOutputDevice).not.toHaveBeenCalled();
  });

  it('saves changed usable IDs exactly once without trimming their opaque values', async () => {
    const { api } = await loadFrom('getter', inventory, selected);
    await chooseDevice(0, 'Mic two');
    await chooseDevice(1, 'Speaker two');
    fireEvent.click(saveButton());
    expect(api.setAudioInputDevice).toHaveBeenCalledExactlyOnceWith(mic2.deviceId);
    expect(api.setAudioOutputDevice).toHaveBeenCalledExactlyOnceWith(speaker2.deviceId);
    expect(screen.getByRole('status')).toHaveTextContent('Audio settings saved');
    expect(saveButton()).toBeDisabled();
  });

  it.each([0, 1])('preserves a failed selection for retry when setter %i throws', async index => {
    const { api } = await loadFrom('getter', inventory, selected);
    const setter = index === 0 ? api.setAudioInputDevice : api.setAudioOutputDevice;
    setter.mockImplementationOnce(() => { throw new Error('Device update rejected'); });
    await chooseDevice(index, index === 0 ? 'Mic two' : 'Speaker two');
    fireEvent.click(saveButton());
    expect(screen.getByRole('status')).toHaveTextContent('Some audio settings could not be applied');
    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton());
    expect(setter).toHaveBeenCalledTimes(2);
    expect(index === 0 ? api.setAudioOutputDevice : api.setAudioInputDevice).not.toHaveBeenCalled();
    expect(saveButton()).toBeDisabled();
  });

  it.each([0, 1])('does not submit stale pending device %i when an event arrives before React rerenders', async index => {
    const fixture = await loadFrom('getter', inventory, selected);
    await chooseDevice(index, index === 0 ? 'Mic two' : 'Speaker two');
    const button = saveButton();
    act(() => {
      fixture.emit(empty);
      fireEvent.click(button);
    });
    expect(fixture.api.setAudioInputDevice).not.toHaveBeenCalled();
    expect(fixture.api.setAudioOutputDevice).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(saveButton()).toBeDisabled();
  });

  it.each([0, 1])('keeps a device event authoritative when setter %i emits it synchronously', async index => {
    const fixture = await loadFrom('getter', inventory, selected);
    await chooseDevice(0, 'Mic two');
    await chooseDevice(1, 'Speaker two');
    const setter = index === 0 ? fixture.api.setAudioInputDevice : fixture.api.setAudioOutputDevice;
    setter.mockImplementationOnce(() => fixture.emit(index === 0 ? { ...inventory, outputDevices: [] } : inventory, selected));
    fireEvent.click(saveButton());
    if (index === 0) {
      expect(fixture.api.setAudioOutputDevice).not.toHaveBeenCalled();
      expect(screen.getAllByRole('combobox')[1]).toHaveTextContent('Select speaker');
    }
    // The authoritative event still reports device one; device two remains an unapplied pending choice.
    expect(saveButton()).toBeEnabled();
    await chooseDevice(0, 'Mic one');
    if (index === 1) await chooseDevice(1, 'Speaker one');
    expect(saveButton()).toBeDisabled();
  });

  it.each(['resolve', 'reject'])('ignores a late initial getter %s after a current device event', async outcome => {
    const fixture = makeUser();
    const deferred = deferredDevices();
    fixture.api.getAvailableAudioDevices.mockReturnValue(deferred.promise);
    renderSettings(fixture.user);
    expect(screen.getByText('Loading audio devices...')).toBeInTheDocument();
    act(() => fixture.emit(inventory, { inputDevice: mic2, outputDevice: speaker2 }));
    await act(async () => {
      if (outcome === 'resolve') deferred.resolve(unusable);
      else deferred.reject(new Error('Outdated failure'));
    });
    expect(screen.getAllByRole('combobox')[0]).toHaveTextContent('Mic two');
    expect(screen.getAllByRole('combobox')[1]).toHaveTextContent('Speaker two');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(fixture.api.getSelectedAudioDevices).not.toHaveBeenCalled();
  });

  it.each(['getter', 'event'])('does not let old inventory replace a newer user %s inventory', async source => {
    const previous = makeUser();
    const deferred = deferredDevices();
    previous.api.getAvailableAudioDevices.mockReturnValue(deferred.promise);
    const { rerender } = renderSettings(previous.user);
    if (source === 'event') act(() => previous.emit(inventory, selected));
    const currentMic = input('current-user-mic', 'Current mic');
    const currentSpeaker = output('current-user-speaker', 'Current speaker');
    const currentInventory = { inputDevices: [currentMic], outputDevices: [currentSpeaker] };
    const current = makeUser(currentInventory);
    rerender(<NotificationProvider><AudioDeviceSettings user={current.user} /><Notifications /></NotificationProvider>);
    if (source === 'event') act(() => current.emit(currentInventory, { inputDevice: currentMic, outputDevice: currentSpeaker }));
    await screen.findByText('Current mic');
    await act(async () => deferred.resolve({ inputDevices: [input('old-user', 'Old mic')], outputDevices: [] }));
    expect(screen.getAllByRole('combobox')[0]).toHaveTextContent('Current mic');
    expect(screen.getAllByRole('combobox')[1]).toHaveTextContent('Current speaker');
    expect(previous.api.getSelectedAudioDevices).not.toHaveBeenCalled();
  });
});
