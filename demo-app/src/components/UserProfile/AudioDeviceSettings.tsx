import { useState, useEffect, useCallback, useRef } from 'react';
import {
  AvayaInfinityAgentSdkError,
  AvayaInfinityAgentSdkErrorCodes,
  UserEventType,
  type User,
  type AudioInputDevice,
  type AudioOutputDevice,
  type AvailableAudioDevices,
  type AudioDevicesChangedEvent,
} from '@avaya/infinity-agent-sdk';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue 
} from '@/components/ui/select';
import { Mic, Speaker } from 'lucide-react';
import { strings } from '@/locales/en';
import { safeUnsubscribeUser } from '@/utils/safe-unsubscribe';
import { useNotifications } from '@/components/notifications/NotificationProvider';
import { NotificationNames } from '@/components/notifications/notification-names';
import { createLogger, getErrorDetails } from '@/utils/logger';

const logger = createLogger('AudioDeviceSettings');

interface AudioDeviceSettingsProps {
  user: User;
}

type AudioDevice = AudioInputDevice | AudioOutputDevice;

function usableDevices(devices: AvailableAudioDevices): AvailableAudioDevices {
  const hasUsableId = (device: AudioDevice) =>
    typeof device.deviceId === 'string' && device.deviceId.trim().length > 0;
  return {
    inputDevices: devices.inputDevices.filter(hasUsableId),
    outputDevices: devices.outputDevices.filter(hasUsableId),
  };
}

function includesDevice(devices: AudioDevice[], id: string) {
  return devices.some(device => device.deviceId === id);
}

function selectedDeviceId(devices: AudioDevice[], selectedId: string | undefined): string {
  return devices.find(device => device.deviceId === selectedId)?.deviceId ?? devices[0]?.deviceId ?? '';
}

/**
 * AudioDeviceSettings Component
 *
 * Allows users to select input (microphone) and output (speaker) for calls.
 * Changes are applied when Save is clicked.
 */
export const AudioDeviceSettings = ({ user }: AudioDeviceSettingsProps) => {
  const { addNotification } = useNotifications();
  const [availableDevices, setAvailableDevices] = useState<AvailableAudioDevices>({ inputDevices: [], outputDevices: [] });
  // Device events can arrive before React rerenders a previously enabled Save button.
  const availableDevicesRef = useRef(availableDevices);

  const [appliedInput, setAppliedInput] = useState<string>('');
  const [appliedOutput, setAppliedOutput] = useState<string>('');
  const [pendingInput, setPendingInput] = useState<string>('');
  const [pendingOutput, setPendingOutput] = useState<string>('');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<'permissionDenied' | 'enumerationError' | 'unknown' | null>(null);
  const inventoryRevisionRef = useRef(0);

  const hasChanges =
    (pendingInput !== appliedInput && includesDevice(availableDevices.inputDevices, pendingInput)) ||
    (pendingOutput !== appliedOutput && includesDevice(availableDevices.outputDevices, pendingOutput));

  // Load available devices and current selections
  const loadDevices = useCallback(async () => {
    const requestRevision = ++inventoryRevisionRef.current;
    try {
      setLoading(true);
      setError(null);
      
      const inventory = await user.getAvailableAudioDevices();
      if (requestRevision !== inventoryRevisionRef.current) return;
      const devices = usableDevices(inventory);
      availableDevicesRef.current = devices;
      setAvailableDevices(devices);

      const selected = user.getSelectedAudioDevices();
      const inputId = selectedDeviceId(devices.inputDevices, selected?.inputDevice?.deviceId);
      const outputId = selectedDeviceId(devices.outputDevices, selected?.outputDevice?.deviceId);

      setAppliedInput(inputId);
      setAppliedOutput(outputId);
      setPendingInput(inputId);
      setPendingOutput(outputId);
    } catch (err) {
      if (requestRevision !== inventoryRevisionRef.current) return;
      const isPermissionDenied = AvayaInfinityAgentSdkError.is(err)
        && err.code === AvayaInfinityAgentSdkErrorCodes.ASE_4002;
      const isEnumerationError = AvayaInfinityAgentSdkError.is(err)
        && err.code === AvayaInfinityAgentSdkErrorCodes.ASE_4001;
      setError(isPermissionDenied ? 'permissionDenied' : isEnumerationError ? 'enumerationError' : 'unknown');
      logger.error('Audio device load failed', getErrorDetails(err));
    } finally {
      if (requestRevision === inventoryRevisionRef.current) setLoading(false);
    }
  }, [user]);

  // Subscribe to SDK device change events
  useEffect(() => {
    const handlerId = user.subscribe(UserEventType.AUDIO_DEVICES_CHANGED, (event: AudioDevicesChangedEvent) => {
      inventoryRevisionRef.current += 1;
      const devices = usableDevices(event.payload.available);
      availableDevicesRef.current = devices;
      setAvailableDevices(devices);
      setError(null);
      setLoading(false);

      const selected = event.payload.selected;
      const newAppliedInput = selectedDeviceId(devices.inputDevices, selected?.inputDevice?.deviceId);
      const newAppliedOutput = selectedDeviceId(devices.outputDevices, selected?.outputDevice?.deviceId);
      
      setAppliedInput(newAppliedInput);
      setAppliedOutput(newAppliedOutput);
      
      setPendingInput(prev => {
        return includesDevice(devices.inputDevices, prev) ? prev : newAppliedInput;
      });

      setPendingOutput(prev => {
        return includesDevice(devices.outputDevices, prev) ? prev : newAppliedOutput;
      });
    });

    return () => {
      safeUnsubscribeUser(user, UserEventType.AUDIO_DEVICES_CHANGED, handlerId);
    };
  }, [user]);

  // Load only after the device-change subscription is established.
  useEffect(() => {
    void loadDevices();
    return () => {
      // Invalidate the pending request before it can update an unmounted or
      // user-replaced picker.
      inventoryRevisionRef.current += 1;
    };
  }, [loadDevices]);

  // Handle save - apply all pending changes
  const handleSave = async () => {
    const canApplyInput = () => pendingInput !== appliedInput && includesDevice(availableDevicesRef.current.inputDevices, pendingInput);
    const canApplyOutput = () => pendingOutput !== appliedOutput && includesDevice(availableDevicesRef.current.outputDevices, pendingOutput);
    if (!canApplyInput() && !canApplyOutput()) return;

    setSaving(true);
    try {
      let allSuccess = true;

      if (canApplyInput()) {
        try {
          const revision = inventoryRevisionRef.current;
          user.setAudioInputDevice(pendingInput);
          if (revision === inventoryRevisionRef.current) setAppliedInput(pendingInput);
        } catch (error) {
          allSuccess = false;
          logger.error('Audio input device update failed', getErrorDetails(error));
        }
      }

      if (canApplyOutput()) {
        try {
          const revision = inventoryRevisionRef.current;
          user.setAudioOutputDevice(pendingOutput);
          if (revision === inventoryRevisionRef.current) setAppliedOutput(pendingOutput);
        } catch (error) {
          allSuccess = false;
          logger.error('Audio output device update failed', getErrorDetails(error));
        }
      }

      if (allSuccess) {
        addNotification({
          id: NotificationNames.AUDIO_DEVICE_SAVED,
          level: 'success',
          title: strings.userProfile.audioSettingsSaved,
        });
      } else {
        addNotification({
          id: NotificationNames.AUDIO_DEVICE_SAVE_FAILED,
          level: 'error',
          title: strings.userProfile.audioSettingsSomeFailed,
        });
      }
    } catch (err) {
      logger.error('Audio settings save failed', getErrorDetails(err));
      addNotification({
        id: NotificationNames.AUDIO_DEVICE_SAVE_FAILED,
        level: 'error',
        title: strings.userProfile.audioSettingsSaveFailed,
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  // Get device label for display
  const getDeviceLabel = (device: AudioInputDevice | AudioOutputDevice) => {
    // Remove "Default - " prefix if present for cleaner display
    if (device.label.startsWith('Default - ')) {
      return device.label.substring(10);
    }
    return device.label || `Unknown Device (${device.deviceId.substring(0, 8)}...)`;
  };

  if (loading) {
    return (
      <div className="text-sm text-gray-500">
        {strings.userProfile.loadingDevices}
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-sm text-destructive" role="alert">
        {error === 'permissionDenied' && strings.userProfile.microphonePermissionDenied}
        {error === 'enumerationError' && strings.userProfile.unableToRetrieveAudioDevices}
        {error === 'unknown' && strings.userProfile.failedToLoadDevices}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Microphone Selection */}
      <div className="space-y-2">
        <Label className="flex items-center gap-2 text-sm font-medium text-gray-700">
          <Mic className="h-4 w-4" />
          {strings.userProfile.microphone}
        </Label>
        <Select value={pendingInput} onValueChange={setPendingInput}>
          <SelectTrigger className="w-full">
            <SelectValue placeholder={strings.userProfile.selectMicrophone} />
          </SelectTrigger>
          <SelectContent>
            {availableDevices.inputDevices.map((device) => (
              <SelectItem key={device.deviceId} value={device.deviceId}>
                {getDeviceLabel(device)}
              </SelectItem>
            ))}
            {availableDevices.inputDevices.length === 0 && (
              <SelectItem value="none" disabled>
                {strings.userProfile.noMicrophonesFound}
              </SelectItem>
            )}
          </SelectContent>
        </Select>
      </div>

      {/* Speaker Selection */}
      <div className="space-y-2">
        <Label className="flex items-center gap-2 text-sm font-medium text-gray-700">
          <Speaker className="h-4 w-4" />
          {strings.userProfile.speaker}
        </Label>
        <Select value={pendingOutput} onValueChange={setPendingOutput}>
          <SelectTrigger className="w-full">
            <SelectValue placeholder={strings.userProfile.selectSpeaker} />
          </SelectTrigger>
          <SelectContent>
            {availableDevices.outputDevices.map((device) => (
              <SelectItem key={device.deviceId} value={device.deviceId}>
                {getDeviceLabel(device)}
              </SelectItem>
            ))}
            {availableDevices.outputDevices.length === 0 && (
              <SelectItem value="none" disabled>
                {strings.userProfile.noSpeakersFound}
              </SelectItem>
            )}
          </SelectContent>
        </Select>
      </div>

      {/* Save Button */}
      <Button 
        onClick={handleSave} 
        disabled={!hasChanges || saving}
        className="w-full mt-2"
      >
        {saving ? strings.userProfile.applying : strings.userProfile.saveAudioSettings}
      </Button>
    </div>
  );
};
