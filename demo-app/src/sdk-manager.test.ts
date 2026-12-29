import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AvayaInfinityAgentSdk as SDK, type User } from '@avaya/infinity-agent-sdk';
import SdkManager from './sdk-manager';

const params = { avayaInfinityHost: 'https://test.avaya.com', clientId: 'demo', oAuthRedirectUri: 'http://localhost:3000' };
const user = { userId: 'agent' } as User;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  SdkManager.reset();
  vi.spyOn(SDK, 'init').mockResolvedValue(user);
  vi.spyOn(SDK, 'destroy').mockResolvedValue(undefined);
});
afterEach(() => { SdkManager.reset(); vi.restoreAllMocks(); });

it('starts uninitialized before any lifecycle operation', async () => {
  vi.resetModules();
  const { default: freshManager } = await import('./sdk-manager');
  expect(freshManager.getIsInitialized()).toBe(false);
});

it('shares initialization in progress and after success', async () => {
  const pending = deferred<User>();
  vi.mocked(SDK.init).mockReturnValueOnce(pending.promise);
  const first = SdkManager.initialize(params);
  expect(SdkManager.initialize(params)).toBe(first);
  expect(SdkManager.getIsInitialized()).toBe(false);
  pending.resolve(user);
  expect(await first).toBe(user);
  expect(SdkManager.getIsInitialized()).toBe(true);
  expect(await SdkManager.initialize(params)).toBe(user);
  expect(SDK.init).toHaveBeenCalledExactlyOnceWith(params);
});

it('allows another initialization after failure', async () => {
  vi.mocked(SDK.init).mockRejectedValueOnce(new Error('Initialization failed'));
  await expect(SdkManager.initialize(params)).rejects.toThrow();
  expect(SdkManager.getIsInitialized()).toBe(false);
  expect(await SdkManager.initialize(params)).toBe(user);
  expect(SDK.init).toHaveBeenCalledTimes(2);
});

it('does not cache an initialization invalidated by a synchronous failure event', async () => {
  vi.mocked(SDK.init).mockImplementationOnce(() => {
    SdkManager.reset();
    return Promise.reject(new Error('Invalid configuration'));
  });
  const old = SdkManager.initialize(params);
  const current = SdkManager.initialize(params);
  await expect(old).rejects.toThrow();
  expect(await current).toBe(user);
  expect(await SdkManager.initialize(params)).toBe(user);
  expect(SDK.init).toHaveBeenCalledTimes(2);
});

it.each(['resolve', 'reject'])('ignores a stale initialization %s after reset', async outcome => {
  const old = deferred<User>();
  vi.mocked(SDK.init).mockReturnValueOnce(old.promise);
  const pending = SdkManager.initialize(params);
  const settled = Promise.allSettled([pending]);
  SdkManager.reset();
  const current = deferred<User>();
  vi.mocked(SDK.init).mockReturnValueOnce(current.promise);
  const next = SdkManager.initialize(params);
  if (outcome === 'resolve') old.resolve(user); else old.reject(new Error('Old initialization'));
  await settled;
  expect(SdkManager.getIsInitialized()).toBe(false);
  expect(SdkManager.initialize(params)).toBe(next);
  current.resolve(user);
  await next;
  expect(SdkManager.getIsInitialized()).toBe(true);
});

it('shares destroy requests, retains initialization on rejection, and allows deliberate retry', async () => {
  await SdkManager.initialize(params);
  const pending = deferred<void>();
  vi.mocked(SDK.destroy).mockReturnValueOnce(pending.promise);
  const first = SdkManager.destroy();
  expect(SdkManager.destroy()).toBe(first);
  pending.reject(new Error('Wrong SDK state'));
  await expect(first).rejects.toThrow();
  expect(SdkManager.getIsInitialized()).toBe(true);
  expect(await SdkManager.initialize(params)).toBe(user);
  expect(SDK.init).toHaveBeenCalledTimes(1);
  await SdkManager.destroy();
  expect(SDK.destroy).toHaveBeenCalledTimes(2);
  expect(SdkManager.getIsInitialized()).toBe(false);
  await SdkManager.initialize(params);
  expect(SDK.init).toHaveBeenCalledTimes(2);
});

it.each(['resolve', 'reject'])('keeps a new lifecycle and its destroy operation when old destroy %ss late', async outcome => {
  await SdkManager.initialize(params);
  const old = deferred<void>();
  vi.mocked(SDK.destroy).mockReturnValueOnce(old.promise);
  const first = SdkManager.destroy();
  const settled = Promise.allSettled([first]);
  // SDK_DESTROYED can notify App before destroy's Promise settles.
  SdkManager.reset();
  await SdkManager.initialize(params);
  const current = deferred<void>();
  vi.mocked(SDK.destroy).mockReturnValueOnce(current.promise);
  const next = SdkManager.destroy();
  if (outcome === 'resolve') old.resolve(); else old.reject(new Error('Old destruction'));
  await settled;
  expect(SdkManager.getIsInitialized()).toBe(true);
  expect(SdkManager.destroy()).toBe(next);
  expect(SDK.destroy).toHaveBeenCalledTimes(2);
  current.resolve();
  await next;
  expect(SdkManager.getIsInitialized()).toBe(false);
});
