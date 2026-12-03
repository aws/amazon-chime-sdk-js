// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import Logger from '../../logger/Logger';
import VDIAdapter from '../VDIAdapter';
import CitrixMediaDevices from './CitrixMediaDevices';
import CitrixRTCPeerConnection from './CitrixRTCPeerConnection';
import CitrixStreamConstraints from './CitrixStreamConstraints';
import CitrixUCSDK from './CitrixUCSDK';
import CitrixVDIAdapterConnectOptions from './CitrixVDIAdapterConnectOptions';
import CitrixVDIAdapterOptions from './CitrixVDIAdapterOptions';

/**
 * Citrix HDX media redirection. The SDK does not include the UCSDK; the
 * application passes in an initialized one.
 */
export default class CitrixVDIAdapter implements VDIAdapter {
  readonly name = 'CitrixVDIAdapter';
  // The endpoint encodes and decodes, so there are no frames in the browser to transform.
  readonly supportsEncodedTransforms = false;
  readonly ucsdk: CitrixUCSDK;
  readonly windowHandle: string;
  readonly logger?: Logger;
  readonly mediaDevices: CitrixMediaDevices;
  private silentAudioContext: ReturnType<CitrixUCSDK['createAudioContext']> = null;
  private constraints: CitrixStreamConstraints | null = null;

  constructor(options: CitrixVDIAdapterOptions) {
    this.ucsdk = options.ucsdk;
    this.windowHandle = options.windowHandle;
    this.logger = options.logger;
    this.mediaDevices = new CitrixMediaDevices(this);
  }

  /** The latest constraints the endpoint reported, or null before the first report. */
  get streamConstraints(): CitrixStreamConstraints | null {
    return this.constraints;
  }

  /**
   * Records the endpoint's constraints. `connect` calls this for each
   * `vdiStreamConstraintsChanged` event. When another component owns the UCSDK VM event
   * callback, it passes the event here.
   */
  setStreamConstraints(constraints: CitrixStreamConstraints): void {
    this.constraints = {
      maxParticipantResolutions: constraints.maxParticipantResolutions,
      maxIncomingStreams: constraints.maxIncomingStreams,
      maxOutgoingResolution: constraints.maxOutgoingResolution,
      maxSimulcastLayers: constraints.maxSimulcastLayers,
    };
    this.logger?.info(`CitrixVDIAdapter: stream constraints ${JSON.stringify(this.constraints)}`);
  }

  createPeerConnection(configuration: RTCConfiguration): RTCPeerConnection {
    this.logger?.info('CitrixVDIAdapter: peer connection is redirected');
    return new CitrixRTCPeerConnection(new this.ucsdk.CitrixPeerConnection(configuration), this);
  }

  // Expected (WebRTC): with no microphone, the SDK sends a silent track made with browser Web
  // Audio.
  // Actual (UCSDK): it only accepts its own tracks, so the browser track fails the join.
  // Patch: make the silent track with the endpoint's Web Audio instead.
  async createSilentAudioStream(): Promise<MediaStream | null> {
    this.silentAudioContext
      ?.close()
      .catch(e => this.logger?.warn(`CitrixVDIAdapter: closing Web Audio failed: ${e}`));
    this.silentAudioContext = this.ucsdk.createAudioContext();
    const stream = this.silentAudioContext?.createMediaStreamDestination().stream ?? null;
    // Expected (WebRTC): getSettings always returns an object; the SDK reads deviceId from it.
    // Actual (UCSDK): it returns undefined until the endpoint sends the settings.
    // Patch: return an empty object until then.
    stream?.getTracks().forEach(track => {
      const getSettings = track.getSettings.bind(track);
      track.getSettings = (): MediaTrackSettings => getSettings() ?? {};
    });
    if (!stream) {
      this.logger?.error(
        'CitrixVDIAdapter: the endpoint has no Web Audio (share system audio), so a meeting ' +
          'joined without a microphone fails'
      );
    }
    return stream;
  }

  // The endpoint draws redirected video over the browser window and plays
  // redirected audio itself, so the UCSDK maps the elements the application binds.
  // The UCSDK skips an element it already maps.
  bindVideoElement(element: HTMLVideoElement): void {
    this.ucsdk.mapVideoElement(element, this.windowHandle);
  }

  unbindVideoElement(element: HTMLVideoElement): void {
    this.ucsdk.disposeVideoElement(element, this.windowHandle);
  }

  bindAudioElement(element: HTMLAudioElement): void {
    this.ucsdk.mapAudioElement(element);
  }

  unbindAudioElement(element: HTMLAudioElement): void {
    this.ucsdk.disposeAudioElement(element);
  }

  // The UCSDK rejects the empty sink ID.
  getDefaultSinkId(): string {
    return 'default';
  }

  /**
   * Initializes the Bootstrap and the UCSDK, waits for the endpoint to connect, and returns
   * an adapter for it. Rejects if the window handle or the endpoint connection does not
   * arrive within `timeoutMs` each, or the endpoint cannot redirect WebRTC, so the
   * application can join without one instead.
   *
   * This registers the UCSDK VM event callback, which holds a single listener. When another
   * component on the page already initialized the UCSDK, such as a Citrix softphone,
   * construct the adapter with that component's window handle instead.
   */
  static async connect(options: CitrixVDIAdapterConnectOptions): Promise<CitrixVDIAdapter> {
    const { ucsdk, bootstrap, vendor, timeoutMs = 10000, logger } = options;
    // TODO: VDAs without Bootstrap support. connect-rtc-js checks
    // getRedirectionState() and initializes the UCSDK without the Bootstrap on -2.
    if (!bootstrap.isBootstrapInitialized()) {
      bootstrap.initBootstrap(vendor);
    }
    const windowHandle = await withTimeout(bootstrap.getWindowHandle(), timeoutMs, 'window handle');
    if (!windowHandle) {
      throw new Error('CitrixVDIAdapter: the Bootstrap returned no window handle');
    }
    // TODO: handle VDI disconnection and reconnection in a follow-up PR.
    const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle, logger });
    const connected = new Promise<void>((resolve, reject) => {
      ucsdk.setVMEventCallback(event => {
        if (event.event === 'vdiStreamConstraintsChanged') {
          adapter.setStreamConstraints(event as CitrixStreamConstraints);
          return;
        }
        if (event.event === 'vdiClientDisconnected') {
          logger?.warn(
            `CitrixVDIAdapter: endpoint disconnected, reason ${event.reason}, ${event.msg}`
          );
          return;
        }
        if (event.event !== 'vdiClientConnected') {
          logger?.info(`CitrixVDIAdapter: VM event ${event.event}`);
          return;
        }
        logger?.info(
          `CitrixVDIAdapter: endpoint connected, version ${JSON.stringify(event.version)}`
        );
        if (!ucsdk.isFeatureOn('webrtc1.0')) {
          reject(new Error('CitrixVDIAdapter: the endpoint does not support WebRTC redirection'));
        } else if (!ucsdk.isFeatureOn('smart_sync')) {
          reject(new Error('CitrixVDIAdapter: the endpoint does not support Smart Sync'));
        } else {
          resolve();
        }
      });
    });
    ucsdk.initUCSDK(vendor);
    await withTimeout(connected, timeoutMs, 'endpoint connection');
    return adapter;
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`CitrixVDIAdapter: timed out waiting for the ${what}`)),
      timeoutMs
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
