// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import Logger from '../../logger/Logger';
import VideoCodecCapability from '../../sdp/VideoCodecCapability';
import VDIAdapter from '../VDIAdapter';
import VDIAdapterObserver from '../VDIAdapterObserver';
import CitrixBackgroundEffect from './CitrixBackgroundEffect';
import CitrixMediaDevices from './CitrixMediaDevices';
import CitrixRTCPeerConnection from './CitrixRTCPeerConnection';
import CitrixStreamConstraints from './CitrixStreamConstraints';
import CitrixUCSDK from './CitrixUCSDK';
import CitrixVDIAdapterBootstrapOptions from './CitrixVDIAdapterBootstrapOptions';
import CitrixVDIAdapterConnectOptions from './CitrixVDIAdapterConnectOptions';
import CitrixVDIAdapterOptions from './CitrixVDIAdapterOptions';
import CitrixVDIAdapterWindowHandleOptions from './CitrixVDIAdapterWindowHandleOptions';
import CitrixVMEvent from './CitrixVMEvent';

const DEFAULT_TIMEOUT_MS = 10000;

/**
 * Citrix HDX media redirection. The SDK does not include the UCSDK: the application passes it to
 * `connectWithBootstrap` or `connectWithWindowHandle`, which initialize it.
 */
export default class CitrixVDIAdapter implements VDIAdapter {
  readonly name = 'CitrixVDIAdapter';
  // The endpoint encodes and decodes, so there are no frames in the browser to transform.
  readonly supportsEncodedTransforms = false;
  readonly ucsdk: CitrixUCSDK;
  readonly windowHandle: string;
  readonly logger?: Logger;
  readonly mediaDevices: CitrixMediaDevices;
  private constraints: CitrixStreamConstraints | null = null;
  private readonly stopScrollForwarding = new Map<HTMLVideoElement, () => void>();
  private readonly observers = new Set<VDIAdapterObserver>();
  private readonly boundVideoElements = new Set<HTMLVideoElement>();
  private clientAreaOffset: { x: number; y: number } | null;
  private stopListeningForVMEvents: (() => void) | null = null;
  private stopListeningForPageHide: (() => void) | null = null;
  private released = false;

  private constructor(options: CitrixVDIAdapterOptions) {
    this.ucsdk = options.ucsdk;
    this.windowHandle = options.windowHandle;
    this.clientAreaOffset = options.clientAreaOffset ?? null;
    this.logger = options.logger;
    this.mediaDevices = new CitrixMediaDevices(this);
  }

  /** The latest constraints the endpoint reported, or null before the first report. */
  get streamConstraints(): CitrixStreamConstraints | null {
    return this.constraints;
  }

  private setStreamConstraints(constraints: CitrixStreamConstraints): void {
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
  // Patch: give the SDK the endpoint's Web Audio instead.
  createAudioContext(): Pick<AudioContext, 'createMediaStreamDestination' | 'close'> | null {
    const context = this.ucsdk.createAudioContext() ?? null;
    if (context === null) {
      this.logger?.error(
        'CitrixVDIAdapter: the endpoint has no Web Audio (share system audio), so a meeting ' +
          'joined without a microphone fails'
      );
      return null;
    }
    return {
      createMediaStreamDestination: (): MediaStreamAudioDestinationNode => {
        const destination = context.createMediaStreamDestination();
        // Expected (WebRTC): getSettings always returns an object; the SDK reads deviceId from it.
        // Actual (UCSDK): it returns undefined until the endpoint sends the settings.
        // Patch: return an empty object until then.
        destination.stream.getTracks().forEach(track => {
          const getSettings = track.getSettings.bind(track);
          track.getSettings = (): MediaTrackSettings => getSettings() ?? {};
        });
        return destination;
      },
      close: (): Promise<void> => context.close(),
    };
  }

  // The endpoint draws redirected video over the browser window and plays
  // redirected audio itself, so the UCSDK maps the elements the application binds.
  // The UCSDK skips an element it already maps.
  bindVideoElement(element: HTMLVideoElement): void {
    this.applyClientAreaOffset();
    this.ucsdk.mapVideoElement(element, this.windowHandle);
    this.boundVideoElements.add(element);
    this.forwardScrolls(element);
  }

  unbindVideoElement(element: HTMLVideoElement): void {
    this.ucsdk.disposeVideoElement(element, this.windowHandle);
    this.boundVideoElements.delete(element);
    this.stopForwardingScrolls(element);
    this.removePageHideListenerOnceReleased();
  }

  /**
   * Moves the page's viewport in the window, for example when the top-level page scrolls an
   * iframe from another origin. See `CitrixVDIAdapterWindowHandleOptions.clientAreaOffset`.
   * Call it only on an adapter connected with a `clientAreaOffset`: on others the UCSDK keeps the
   * title bar height it added and adds this offset on top.
   */
  setClientAreaOffset(x: number, y: number): void {
    this.clientAreaOffset = { x, y };
    if (this.boundVideoElements.size === 0) {
      return;
    }
    this.applyClientAreaOffset();
    // The UCSDK places video again on window scroll, not when the offset changes.
    const view = this.boundVideoElements.values().next().value.ownerDocument?.defaultView ?? null;
    view?.dispatchEvent(new Event('scroll'));
  }

  // TODO: the UCSDK replaces a negative offset with 0, so video in an iframe scrolled above the
  // top of the window is drawn too low.
  // TODO: after the UCSDK added the title bar height itself, it keeps that height and adds a
  // later offset on top of it.
  private applyClientAreaOffset(): void {
    if (this.clientAreaOffset === null) {
      this.ucsdk.setClientAreaOffset(0, 0, this.windowHandle, true);
      return;
    }
    const { x, y } = this.clientAreaOffset;
    this.ucsdk.setClientAreaOffset(x, y, this.windowHandle, false);
  }

  // Expected: the endpoint moves the video when anything that contains it scrolls.
  // Actual (UCSDK): it updates positions on window scroll, wheel, navigation keys, resize and
  //   DOM changes. An element scrolled by its scroll bar or by code triggers none of these, and a
  //   wheel scroll updates before the scroll ends, so the endpoint draws at the old position and
  //   the video looks black.
  // Patch: pass scrolls of elements that contain the video on to the window.
  // TODO: remove once the UCSDK listens for element scrolls.
  // TODO: forward once per scroll when several videos share a scrolling container.
  private forwardScrolls(element: HTMLVideoElement): void {
    const doc = element.ownerDocument;
    const view = doc?.defaultView ?? null;
    if (view === null || this.stopScrollForwarding.has(element)) {
      return;
    }
    const forward = (event: Event): void => {
      if (event.target !== doc && (event.target as Node).contains(element)) {
        view.dispatchEvent(new Event('scroll'));
      }
    };
    doc.addEventListener('scroll', forward, true);
    this.stopScrollForwarding.set(element, () => doc.removeEventListener('scroll', forward, true));
  }

  private stopForwardingScrolls(element: HTMLVideoElement): void {
    const stop = this.stopScrollForwarding.get(element);
    if (stop === undefined) {
      return;
    }
    stop();
    this.stopScrollForwarding.delete(element);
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

  getVideoSendCodecPreferences(): VideoCodecCapability[] {
    return [VideoCodecCapability.h264ConstrainedBaselineProfile()];
  }

  /**
   * Add observers as soon as the connect call resolves: an observer added later is not told
   * about a disconnect that came before it. The endpoint redirects media while it has WebRTC
   * redirection and Smart Sync; when it comes back without them, call `release`.
   */
  addObserver(observer: VDIAdapterObserver): void {
    this.observers.add(observer);
  }

  removeObserver(observer: VDIAdapterObserver): void {
    this.observers.delete(observer);
  }

  /**
   * Stops the listeners the connect call added. The UCSDK stays initialized and the window keeps
   * its overlays, because other components on the page, such as a Citrix softphone, share them.
   * While video is still bound, hiding the page still removes the overlays, until that video is
   * unbound.
   */
  release(): void {
    if (this.released) {
      return;
    }
    this.released = true;
    if (this.stopListeningForVMEvents !== null) {
      this.stopListeningForVMEvents();
      this.stopListeningForVMEvents = null;
    }
    this.removePageHideListenerOnceReleased();
  }

  private removePageHideListenerOnceReleased(): void {
    if (
      !this.released ||
      this.boundVideoElements.size > 0 ||
      this.stopListeningForPageHide === null
    ) {
      return;
    }
    this.stopListeningForPageHide();
    this.stopListeningForPageHide = null;
  }

  private notifyObservers(
    event: 'endpointDidConnect' | 'endpointDidConnectWithoutRedirection' | 'endpointDidDisconnect'
  ): void {
    for (const observer of this.observers) {
      try {
        observer[event]?.();
      } catch (error) {
        this.logger?.error(`CitrixVDIAdapter: ${event} observer threw: ${error}`);
      }
    }
  }

  /**
   * True when the UCSDK has the background effect calls of UCSDK 5.1 and the endpoint turns on
   * its `backgroundeffects` feature.
   */
  get supportsBackgroundEffects(): boolean {
    return this.backgroundEffectCalls() !== null;
  }

  /**
   * Applies a background effect on the endpoint camera; null turns effects off. Rejects when
   * `supportsBackgroundEffects` is false.
   */
  async setBackgroundEffect(effect: CitrixBackgroundEffect | null): Promise<void> {
    const backgroundEffectCalls = this.backgroundEffectCalls();
    if (backgroundEffectCalls === null) {
      throw new Error('CitrixVDIAdapter: the endpoint has no background effects');
    }
    if (effect === null) {
      await backgroundEffectCalls.disableVideoBackgroundEffect();
    } else if (effect.type === 'blur') {
      await backgroundEffectCalls.blurVideoBackground();
    } else if (effect.type === 'colorReplacement') {
      await backgroundEffectCalls.replaceVideoBackgroundWithColor(effect.color);
    } else {
      await backgroundEffectCalls.replaceVideoBackgroundWithImage(effect.url);
    }
  }

  private backgroundEffectCalls(): Required<
    Pick<
      CitrixUCSDK,
      | 'blurVideoBackground'
      | 'replaceVideoBackgroundWithColor'
      | 'replaceVideoBackgroundWithImage'
      | 'disableVideoBackgroundEffect'
    >
  > | null {
    const ucsdk = this.ucsdk;
    const blurVideoBackground = ucsdk.blurVideoBackground;
    const replaceVideoBackgroundWithColor = ucsdk.replaceVideoBackgroundWithColor;
    const replaceVideoBackgroundWithImage = ucsdk.replaceVideoBackgroundWithImage;
    const disableVideoBackgroundEffect = ucsdk.disableVideoBackgroundEffect;
    if (
      blurVideoBackground === undefined ||
      replaceVideoBackgroundWithColor === undefined ||
      replaceVideoBackgroundWithImage === undefined ||
      disableVideoBackgroundEffect === undefined ||
      !ucsdk.isFeatureOn('backgroundeffects')
    ) {
      return null;
    }
    return {
      blurVideoBackground: () => blurVideoBackground.call(ucsdk),
      replaceVideoBackgroundWithColor: (color: string) =>
        replaceVideoBackgroundWithColor.call(ucsdk, color),
      replaceVideoBackgroundWithImage: (url: string) =>
        replaceVideoBackgroundWithImage.call(ucsdk, url),
      disableVideoBackgroundEffect: () => disableVideoBackgroundEffect.call(ucsdk),
    };
  }

  /**
   * Gets the window handle from the Citrix Bootstrap, initializes the UCSDK, waits for the
   * endpoint to connect, and returns an adapter for it. Rejects if the window handle or the
   * endpoint connection does not arrive within `timeoutMs` each, or the endpoint cannot redirect
   * WebRTC, so the application can join without one instead. When the page is hidden, it removes
   * the window's video overlays and deinitializes the UCSDK.
   *
   * When another component on the page already connected the endpoint, such as a Citrix
   * softphone, the UCSDK sends `vdiClientConnected` again to the callback it adds.
   */
  static async connectWithBootstrap(
    options: CitrixVDIAdapterBootstrapOptions
  ): Promise<CitrixVDIAdapter> {
    const { bootstrap, vendor, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
    if (!bootstrap.isBootstrapInitialized()) {
      bootstrap.initBootstrap(vendor);
    }
    const windowHandle = await withTimeout(bootstrap.getWindowHandle(), timeoutMs, 'window handle');
    return CitrixVDIAdapter.connectEndpoint(options, windowHandle, undefined);
  }

  /**
   * Like `connectWithBootstrap`, for a page whose Bootstrap cannot get the window handle, such as
   * an iframe from another origin: the top-level page gets the handle and passes it down, with
   * where the iframe sits in the window.
   */
  static async connectWithWindowHandle(
    options: CitrixVDIAdapterWindowHandleOptions
  ): Promise<CitrixVDIAdapter> {
    return CitrixVDIAdapter.connectEndpoint(
      options,
      options.windowHandle,
      options.clientAreaOffset
    );
  }

  private static async connectEndpoint(
    options: CitrixVDIAdapterConnectOptions,
    windowHandle: string,
    clientAreaOffset: { x: number; y: number } | undefined
  ): Promise<CitrixVDIAdapter> {
    const { ucsdk, vendor, timeoutMs = DEFAULT_TIMEOUT_MS, logger } = options;
    if (!windowHandle) {
      throw new Error('CitrixVDIAdapter: no window handle');
    }
    // TODO: keep a call's video across an endpoint disconnect and reconnect.
    const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle, logger, clientAreaOffset });
    // Assigned in the Promise executor below, which runs before the UCSDK can send an event.
    let onEndpointConnected: () => void;
    const onVMEvent = (event: CitrixVMEvent): void => {
      if (event.event === 'vdiStreamConstraintsChanged') {
        adapter.setStreamConstraints(event as CitrixStreamConstraints);
        return;
      }
      if (event.event === 'vdiClientDisconnected') {
        logger?.warn(
          `CitrixVDIAdapter: endpoint disconnected, reason ${event.reason}, ${event.msg}`
        );
        adapter.notifyObservers('endpointDidDisconnect');
        return;
      }
      if (event.event !== 'vdiClientConnected') {
        logger?.info(`CitrixVDIAdapter: VM event ${event.event}`);
        return;
      }
      logger?.info(
        `CitrixVDIAdapter: endpoint connected, version ${JSON.stringify(event.version)}`
      );
      onEndpointConnected();
    };
    const endpointConnectedPromise = new Promise<void>((resolve, reject) => {
      onEndpointConnected = () => {
        if (!ucsdk.isFeatureOn('webrtc1.0')) {
          reject(new Error('CitrixVDIAdapter: the endpoint does not support WebRTC redirection'));
        } else if (!ucsdk.isFeatureOn('smart_sync')) {
          reject(new Error('CitrixVDIAdapter: the endpoint does not support Smart Sync'));
        } else {
          resolve();
        }
      };
      ucsdk.addVMEventCallback(onVMEvent);
      // A second initUCSDK only logs that the UCSDK is already initialized.
      // TODO: the stream constraints the endpoint sent before this listener are not known.
      ucsdk.initUCSDK(vendor);
    });
    try {
      await withTimeout(endpointConnectedPromise, timeoutMs, 'endpoint connection');
    } catch (error) {
      ucsdk.removeVMEventCallback(onVMEvent);
      throw error;
    }
    onEndpointConnected = () => {
      if (!ucsdk.isFeatureOn('webrtc1.0') || !ucsdk.isFeatureOn('smart_sync')) {
        logger?.warn(
          'CitrixVDIAdapter: the endpoint reconnected without WebRTC redirection or Smart Sync'
        );
        adapter.notifyObservers('endpointDidConnectWithoutRedirection');
        return;
      }
      adapter.notifyObservers('endpointDidConnect');
    };
    // Expected (WebRTC): leaving the page releases its media.
    // Actual (UCSDK): the endpoint keeps drawing the page's video over the next page.
    // Patch: remove the window's overlays and deinitialize the UCSDK when the page is hidden.
    // TODO: a page restored from the back/forward cache needs to connect again.
    const onPageHide = (): void => {
      logger?.info('CitrixVDIAdapter: page hidden, releasing the endpoint');
      ucsdk.onWindowClose(windowHandle);
      ucsdk.deinitUCSDK();
    };
    window.addEventListener('pagehide', onPageHide, { once: true });
    adapter.stopListeningForVMEvents = () => ucsdk.removeVMEventCallback(onVMEvent);
    adapter.stopListeningForPageHide = () => window.removeEventListener('pagehide', onPageHide);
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
