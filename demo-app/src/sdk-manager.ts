import { AvayaInfinityAgentSdk, type AvayaInfinityAgentSdkInitParams, type User } from '@avaya/infinity-agent-sdk';
import { createLogger } from '@/utils/logger';

const logger = createLogger('SdkManager');

/** Shares SDK initialization and destruction across React lifecycle calls. */
class SdkManager {
  private static initPromise: Promise<User> | null = null;
  private static destroyPromise: Promise<void> | null = null;
  private static isInitialized = false;
  private static generation = 0;

  /** Initialize once, including concurrent StrictMode callers. */
  static initialize(config: AvayaInfinityAgentSdkInitParams): Promise<User> {
    if (this.initPromise) {
      logger.debug('SDK initialization promise reused');
      return this.initPromise;
    }

    const generation = this.generation;
    const promise = AvayaInfinityAgentSdk.init(config)
      .then((user: User) => {
        if (generation === this.generation) this.isInitialized = true;
        return user;
      })
      .catch((error: unknown) => {
        if (this.initPromise === promise) this.initPromise = null;
        throw error;
      });

    // init can publish INITIALIZATION_FAILED synchronously before returning.
    if (generation === this.generation) this.initPromise = promise;
    return promise;
  }

  static getIsInitialized(): boolean {
    return this.isInitialized;
  }

  /** Release the completed lifecycle so a new initialization can begin. */
  static reset(): void {
    logger.debug('SDK manager state reset');
    this.generation++;
    this.initPromise = null;
    this.destroyPromise = null;
    this.isInitialized = false;
  }

  static destroy(): Promise<void> {
    if (this.destroyPromise) return this.destroyPromise;
    const generation = this.generation;
    const promise = AvayaInfinityAgentSdk.destroy()
      .then(() => {
        // SDK_DESTROYED can reset the manager and start a new lifecycle first.
        if (generation === this.generation) this.reset();
      })
      .finally(() => {
        if (this.destroyPromise === promise) this.destroyPromise = null;
      });
    this.destroyPromise = promise;
    return promise;
  }
}

export default SdkManager;
