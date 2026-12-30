// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import Logger from '../../logger/Logger';
import AsyncScheduler from '../../scheduler/AsyncScheduler';
import VideoCodecCapability from '../../sdp/VideoCodecCapability';
import VDIAdapter from '../VDIAdapter';
import VDIAdapterObserver from '../VDIAdapterObserver';
import CitrixBackgroundEffect from './CitrixBackgroundEffect';
import CitrixMediaDevices from './CitrixMediaDevices';
import CitrixRTCPeerConnection from './CitrixRTCPeerConnection';
import { retiredTracks } from './CitrixRTCRtpSender';
import CitrixStreamConstraints from './CitrixStreamConstraints';
import CitrixUCSDK from './CitrixUCSDK';
import CitrixVDIAdapterConnectOptions from './CitrixVDIAdapterConnectOptions';
import CitrixVDIAdapterOptions from './CitrixVDIAdapterOptions';
import CitrixVMEvent from './CitrixVMEvent';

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
  private constraints: CitrixStreamConstraints | null = null;
  private readonly stopScrollForwarding = new Map<HTMLVideoElement, () => void>();
  private readonly observers = new Set<VDIAdapterObserver>();
  private readonly boundVideoElements = new Set<HTMLVideoElement>();
  private readonly boundAudioElements = new Set<HTMLAudioElement>();
  // Undefined until the application sets one, so a reconnect sets nothing it did not ask for.
  private backgroundEffect: CitrixBackgroundEffect | null | undefined = undefined;
  // Retires, when the endpoint disconnects, everything handed out from it.
  private retireOnDisconnect: (() => void)[] = [];

  // TODO: an adapter constructed without connect() does not remove its video overlays on
  // pagehide, and gets none of the endpoint-reconnect handling either: nothing calls
  // retireEndpointObjects for it, so the objects it hands out are never retired and
  // retireOnDisconnect only grows.
  constructor(options: CitrixVDIAdapterOptions) {
    this.ucsdk = options.ucsdk;
    this.windowHandle = options.windowHandle;
    this.logger = options.logger;
    this.mediaDevices = new CitrixMediaDevices(this, stream =>
      this.retireTracksOnDisconnect(stream)
    );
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
    const peer = new CitrixRTCPeerConnection(
      new this.ucsdk.CitrixPeerConnection(configuration),
      this
    );
    this.retireOnDisconnect.push(() => peer.retire());
    return peer;
  }

  // `peer` is always the `CitrixRTCPeerConnection` this adapter's own `createPeerConnection`
  // returned, so its `transceiversSynced` already has the promise to wait on.
  getTransceiversAsync(peer: RTCPeerConnection): Promise<void> {
    return (peer as CitrixRTCPeerConnection).transceiversSynced();
  }

  // Expected (WebRTC): stop() and close() on something already gone do nothing.
  // Actual (UCSDK): an endpoint that connects again numbers its objects from the start, so a call
  // on an object from before acts on the new one with the same number, such as stopping the new
  // microphone.
  // Patch: once the endpoint disconnects, keep calls on the objects from before away from it.
  private retireEndpointObjects(): void {
    this.retireOnDisconnect.splice(0).forEach(retire => retire());
  }

  private retireTracksOnDisconnect(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      this.retireOnDisconnect.push(() => {
        track.stop = (): void => {};
        // Expected (WebRTC): a track that stopped ignores a later mute.
        // Actual (UCSDK): nothing stops it, so toggleLocalAudioInputStream's `enabled = ...`
        // during the outage, or before the reopen replaces this selection, would otherwise write
        // to a UCSDK object a later getUserMedia can reuse the number of.
        const enabled = track.enabled;
        Object.defineProperty(track, 'enabled', {
          configurable: true,
          get: () => enabled,
          set: () => {},
        });
        retiredTracks.add(track);
      });
    }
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
    let retired = false;
    this.retireOnDisconnect.push(() => (retired = true));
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
        this.retireTracksOnDisconnect(destination.stream);
        return destination;
      },
      close: (): Promise<void> => {
        if (retired) {
          return Promise.resolve();
        }
        return context.close();
      },
    };
  }

  // The endpoint draws redirected video over the browser window and plays
  // redirected audio itself, so the UCSDK maps the elements the application binds.
  // The UCSDK skips an element it already maps.
  bindVideoElement(element: HTMLVideoElement): void {
    this.ucsdk.setClientAreaOffset(0, 0, this.windowHandle, true);
    this.ucsdk.mapVideoElement(element, this.windowHandle);
    this.boundVideoElements.add(element);
    this.forwardScrolls(element);
  }

  unbindVideoElement(element: HTMLVideoElement): void {
    this.ucsdk.disposeVideoElement(element, this.windowHandle);
    this.boundVideoElements.delete(element);
    this.stopForwardingScrolls(element);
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
    this.boundAudioElements.add(element);
  }

  unbindAudioElement(element: HTMLAudioElement): void {
    this.ucsdk.disposeAudioElement(element);
    this.boundAudioElements.delete(element);
  }

  // Expected: the elements and the effect the application set stay in use.
  // Actual (UCSDK): a reconnected endpoint draws nothing for elements mapped before, and its
  // camera has no background effect.
  // Patch: map the bound elements again and set the last effect again. Binding a tile to another
  // element does not unbind the previous one (see VDIAdapter), so an element no longer in the
  // page is unbound here instead of mapped again, or every reconnect would redo more work.
  private restoreEndpointState(): void {
    for (const element of [...this.boundVideoElements]) {
      if (!element.isConnected) {
        // Unbound, not just forgotten: unbindVideoElement disposes its old, dead mapping too and
        // stops forwarding its scrolls, so a later unbindVideoElement call from the application
        // on this same, stale element does not reach whatever the new engine has since given the
        // same number.
        this.unbindVideoElement(element);
        continue;
      }
      this.ucsdk.disposeVideoElement(element, this.windowHandle);
      this.bindVideoElement(element);
    }
    for (const element of [...this.boundAudioElements]) {
      if (!element.isConnected) {
        this.unbindAudioElement(element);
        continue;
      }
      // The UCSDK gives the re-mapped element a new remote object with autoplay off, and only
      // then reads the element's own autoplay (by then already proxied to that new object) to
      // seed it, so the application's own setting must be read and restored around the re-map.
      const { autoplay } = element;
      this.ucsdk.disposeAudioElement(element);
      this.bindAudioElement(element);
      element.autoplay = autoplay;
    }
    if (this.backgroundEffect !== undefined && this.supportsBackgroundEffects) {
      this.setBackgroundEffect(this.backgroundEffect).catch(error =>
        this.logger?.error(`CitrixVDIAdapter: could not set the background effect again: ${error}`)
      );
    }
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
   * redirection and Smart Sync.
   */
  addObserver(observer: VDIAdapterObserver): void {
    this.observers.add(observer);
  }

  removeObserver(observer: VDIAdapterObserver): void {
    this.observers.delete(observer);
  }

  private forEachObserver(observerFunc: (observer: VDIAdapterObserver) => void): void {
    for (const observer of this.observers) {
      AsyncScheduler.nextTick(() => {
        if (this.observers.has(observer)) {
          observerFunc(observer);
        }
      });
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
   * `supportsBackgroundEffects` is false. The adapter sets it again when the endpoint reconnects.
   */
  async setBackgroundEffect(effect: CitrixBackgroundEffect | null): Promise<void> {
    const backgroundEffectCalls = this.backgroundEffectCalls();
    if (backgroundEffectCalls === null) {
      throw new Error('CitrixVDIAdapter: the endpoint has no background effects');
    }
    this.backgroundEffect = effect;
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
   * Initializes the Bootstrap and the UCSDK, waits for the endpoint to connect, and returns
   * an adapter for it. Rejects if the window handle or the endpoint connection does not
   * arrive within `timeoutMs` each, or the endpoint cannot redirect WebRTC, so the
   * application can join without one instead. When the page is hidden, it removes the
   * window's video overlays and deinitializes the UCSDK.
   *
   * When another component on the page already connected the endpoint, such as a Citrix
   * softphone, the UCSDK sends `vdiClientConnected` again to the callback it adds.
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
    const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle, logger });
    // Assigned in the Promise executor below, which runs before the UCSDK can send an event.
    let onEndpointConnected: () => void;
    let endpointDisconnected = false;
    const onVMEvent = (event: CitrixVMEvent): void => {
      if (event.event === 'vdiStreamConstraintsChanged') {
        adapter.setStreamConstraints(event as CitrixStreamConstraints);
        return;
      }
      if (event.event === 'vdiClientDisconnected') {
        logger?.warn(
          `CitrixVDIAdapter: endpoint disconnected, reason ${event.reason}, ${event.msg}`
        );
        endpointDisconnected = true;
        adapter.retireEndpointObjects();
        adapter.forEachObserver(observer => observer.endpointDidDisconnect?.());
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
      if (!endpointDisconnected) {
        return;
      }
      endpointDisconnected = false;
      // Also what was made while the endpoint was away.
      adapter.retireEndpointObjects();
      if (!ucsdk.isFeatureOn('webrtc1.0') || !ucsdk.isFeatureOn('smart_sync')) {
        logger?.warn(
          'CitrixVDIAdapter: the endpoint reconnected without WebRTC redirection or Smart Sync'
        );
        adapter.forEachObserver(observer => observer.endpointDidConnectWithoutRedirection?.());
        return;
      }
      // A failure remapping one element must not stop observers from hearing that the endpoint
      // reconnected: they reopen the microphone and camera and resume the meeting, independent
      // of whether this adapter's own bound tile elements could be restored.
      try {
        adapter.restoreEndpointState();
      } catch (error) {
        logger?.error(`CitrixVDIAdapter: could not restore the endpoint state: ${error}`);
      }
      adapter.forEachObserver(observer => observer.endpointDidConnect?.());
    };
    // Expected (WebRTC): leaving the page releases its media.
    // Actual (UCSDK): the endpoint keeps drawing the page's video over the next page.
    // Patch: remove the window's overlays and deinitialize the UCSDK when the page is hidden.
    // TODO: a page restored from the back/forward cache needs connect() again.
    window.addEventListener(
      'pagehide',
      () => {
        logger?.info('CitrixVDIAdapter: page hidden, releasing the endpoint');
        ucsdk.onWindowClose(windowHandle);
        ucsdk.deinitUCSDK();
      },
      { once: true }
    );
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
