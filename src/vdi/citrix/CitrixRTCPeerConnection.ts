// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import { withTimeout } from '../../utils/Utils';
import CitrixRTCRtpSender from './CitrixRTCRtpSender';
import CitrixRTCRtpTransceiver from './CitrixRTCRtpTransceiver';
import { CitrixPeerConnection } from './CitrixUCSDK';
import CitrixVDIAdapter from './CitrixVDIAdapter';

type Listener = EventListenerOrEventListenerObject;
type Handler<E extends Event> = ((this: RTCPeerConnection, ev: E) => unknown) | null;

const TRANSCEIVER_SYNC_TIMEOUT_MS = 15000;

/** Returns the UCSDK object behind a wrapper, or the object itself. */
export function unwrap<T>(x: T): T {
  return (x as { inner?: T }).inner ?? x;
}

/**
 * @internal
 * The browser `RTCPeerConnection` API over the UCSDK peer connection. The transceivers and
 * senders it hands out are wrappers too, one per UCSDK object.
 */
export default class CitrixRTCPeerConnection implements RTCPeerConnection {
  private readonly wrappers = new WeakMap<object, object>();
  private onsignalingstatechangeHandler: Handler<Event> = null;
  private readonly remoteStreams = new Set<MediaStream>();
  private isRetired = false;
  // Resolves once the UCSDK has synced this connection's transceivers after the most recent
  // `setLocalDescription`. Set by `setLocalDescription` itself; read by `transceiversSynced`.
  private transceiverSync: Promise<void> = Promise.resolve();

  constructor(
    public readonly inner: CitrixPeerConnection,
    public readonly adapter: CitrixVDIAdapter
  ) {
    inner.addEventListener('track', (event: RTCTrackEvent) =>
      event.streams.forEach(stream => this.remoteStreams.add(stream))
    );
  }

  /** True once the endpoint that ran this connection has disconnected. */
  get retired(): boolean {
    return this.isRetired;
  }

  retire(): void {
    this.isRetired = true;
  }

  addEventListener(
    type: string,
    listener: Listener,
    options?: boolean | AddEventListenerOptions
  ): void {
    this.inner.addEventListener(type, listener, options);
  }

  removeEventListener(
    type: string,
    listener: Listener,
    options?: boolean | EventListenerOptions
  ): void {
    this.inner.removeEventListener(type, listener, options);
  }

  // Expected (WebRTC): a closed connection throws on a call that would negotiate or add media.
  // Actual (UCSDK): a retired connection is not closed, because close() would reach the new
  // endpoint; its negotiating and media-adding calls would reach the new endpoint instead.
  // Patch: throw the same way a closed connection does. See CitrixVDIAdapter.
  addTransceiver(
    trackOrKind: MediaStreamTrack | string,
    init?: RTCRtpTransceiverInit
  ): RTCRtpTransceiver {
    if (this.isRetired) {
      throw this.retiredError();
    }
    return this.wrapTransceiver(this.inner.addTransceiver(trackOrKind, init));
  }

  getTransceivers(): RTCRtpTransceiver[] {
    return this.inner.getTransceivers().map(t => this.wrapTransceiver(t));
  }

  getSenders(): RTCRtpSender[] {
    return this.inner.getSenders().map(s => this.wrapSender(s));
  }

  getReceivers(): RTCRtpReceiver[] {
    return this.inner.getReceivers();
  }

  addTrack(track: MediaStreamTrack, ...streams: MediaStream[]): RTCRtpSender {
    if (this.isRetired) {
      throw this.retiredError();
    }
    return this.wrapSender(this.inner.addTrack(track, ...streams));
  }

  removeTrack(sender: RTCRtpSender): void {
    if (this.isRetired) {
      return;
    }
    this.inner.removeTrack(unwrap(sender));
  }

  get ontrack(): Handler<RTCTrackEvent> {
    return this.inner.ontrack;
  }

  set ontrack(handler: Handler<RTCTrackEvent>) {
    this.inner.ontrack = handler;
  }

  get canTrickleIceCandidates(): boolean | null {
    return this.inner.canTrickleIceCandidates;
  }

  get connectionState(): RTCPeerConnectionState {
    return this.inner.connectionState;
  }

  get currentLocalDescription(): RTCSessionDescription | null {
    return this.inner.currentLocalDescription;
  }

  get currentRemoteDescription(): RTCSessionDescription | null {
    return this.inner.currentRemoteDescription;
  }

  get iceConnectionState(): RTCIceConnectionState {
    return this.inner.iceConnectionState;
  }

  get iceGatheringState(): RTCIceGatheringState {
    return this.inner.iceGatheringState;
  }

  get localDescription(): RTCSessionDescription | null {
    return this.inner.localDescription;
  }

  get pendingLocalDescription(): RTCSessionDescription | null {
    return this.inner.pendingLocalDescription;
  }

  get pendingRemoteDescription(): RTCSessionDescription | null {
    return this.inner.pendingRemoteDescription;
  }

  get remoteDescription(): RTCSessionDescription | null {
    return this.inner.remoteDescription;
  }

  get sctp(): RTCSctpTransport | null {
    return this.inner.sctp;
  }

  get signalingState(): RTCSignalingState {
    return this.inner.signalingState;
  }

  get onconnectionstatechange(): Handler<Event> {
    return this.inner.onconnectionstatechange;
  }

  set onconnectionstatechange(handler: Handler<Event>) {
    this.inner.onconnectionstatechange = handler;
  }

  get ondatachannel(): Handler<RTCDataChannelEvent> {
    return this.inner.ondatachannel;
  }

  set ondatachannel(handler: Handler<RTCDataChannelEvent>) {
    this.inner.ondatachannel = handler;
  }

  get onicecandidate(): Handler<RTCPeerConnectionIceEvent> {
    return this.inner.onicecandidate;
  }

  set onicecandidate(handler: Handler<RTCPeerConnectionIceEvent>) {
    this.inner.onicecandidate = handler;
  }

  get onicecandidateerror(): Handler<RTCPeerConnectionIceErrorEvent> {
    return this.inner.onicecandidateerror;
  }

  set onicecandidateerror(handler: Handler<RTCPeerConnectionIceErrorEvent>) {
    this.inner.onicecandidateerror = handler;
  }

  get oniceconnectionstatechange(): Handler<Event> {
    return this.inner.oniceconnectionstatechange;
  }

  set oniceconnectionstatechange(handler: Handler<Event>) {
    this.inner.oniceconnectionstatechange = handler;
  }

  get onicegatheringstatechange(): Handler<Event> {
    return this.inner.onicegatheringstatechange;
  }

  set onicegatheringstatechange(handler: Handler<Event>) {
    this.inner.onicegatheringstatechange = handler;
  }

  get onnegotiationneeded(): Handler<Event> {
    return this.inner.onnegotiationneeded;
  }

  set onnegotiationneeded(handler: Handler<Event>) {
    this.inner.onnegotiationneeded = handler;
  }

  // Expected (WebRTC): reading onsignalingstatechange gives back the handler that was set.
  // Actual (UCSDK): the getter is spelled onsignalingstatechanged, so this one reads undefined.
  // Patch: keep our own copy of the handler and return it.
  get onsignalingstatechange(): Handler<Event> {
    return this.onsignalingstatechangeHandler;
  }

  set onsignalingstatechange(handler: Handler<Event>) {
    this.onsignalingstatechangeHandler = handler;
    this.inner.onsignalingstatechange = handler;
  }

  // Expected (WebRTC): closing a connection ends its remote tracks, and Chrome fires `ended` on
  // them; the SDK removes their video tiles on it.
  // Actual (UCSDK): close() fires nothing itself, and an endpoint that has gone sends nothing, so
  // the tiles keep the old video and the SDK skips the new one.
  // Patch: fire `ended` ourselves, on every track of every remote stream, matching what Chrome
  // does for a closed connection. A retired connection's close() would reach the new endpoint;
  // see CitrixVDIAdapter.
  close(): void {
    if (!this.isRetired) {
      this.inner.close();
    }
    this.remoteStreams.forEach(stream =>
      stream.getTracks().forEach(track => track.dispatchEvent(new Event('ended')))
    );
    this.remoteStreams.clear();
  }

  createDataChannel(label: string, init?: RTCDataChannelInit): RTCDataChannel {
    if (this.isRetired) {
      throw this.retiredError();
    }
    return this.inner.createDataChannel(label, init);
  }

  dispatchEvent(event: Event): boolean {
    return this.inner.dispatchEvent(event);
  }

  getConfiguration(): RTCConfiguration {
    return this.inner.getConfiguration();
  }

  getStats(selector?: MediaStreamTrack | null): Promise<RTCStatsReport> {
    return this.inner.getStats(selector);
  }

  // Expected (WebRTC): restartIce and setConfiguration return nothing and throw if they fail.
  // Actual (UCSDK): they return a Promise that rejects if they fail, and nobody catches it.
  // Patch: return nothing and log the failure.
  restartIce(): void {
    if (this.isRetired) {
      return;
    }
    this.logRejection('restartIce', this.inner.restartIce());
  }

  setConfiguration(configuration?: RTCConfiguration): void {
    if (this.isRetired) {
      return;
    }
    this.logRejection('setConfiguration', this.inner.setConfiguration(configuration));
  }

  // These keep lib.dom's legacy callback overloads, so they forward their arguments unchanged.
  addIceCandidate(...args: unknown[]): Promise<void> {
    if (this.isRetired) {
      return Promise.reject(this.retiredError());
    }
    return (this.inner.addIceCandidate as Forward<void>).apply(this.inner, args);
  }

  createAnswer(options?: RTCAnswerOptions): Promise<RTCSessionDescriptionInit>;
  createAnswer(
    successCallback: RTCSessionDescriptionCallback,
    failureCallback: RTCPeerConnectionErrorCallback
  ): Promise<void>;
  createAnswer(...args: unknown[]): Promise<RTCSessionDescriptionInit | void> {
    if (this.isRetired) {
      return Promise.reject(this.retiredError());
    }
    return (this.inner.createAnswer as Forward<RTCSessionDescriptionInit | void>).apply(
      this.inner,
      args
    );
  }

  createOffer(options?: RTCOfferOptions): Promise<RTCSessionDescriptionInit>;
  createOffer(
    successCallback: RTCSessionDescriptionCallback,
    failureCallback: RTCPeerConnectionErrorCallback,
    options?: RTCOfferOptions
  ): Promise<void>;
  createOffer(...args: unknown[]): Promise<RTCSessionDescriptionInit | void> {
    if (this.isRetired) {
      return Promise.reject(this.retiredError());
    }
    return (this.inner.createOffer as Forward<RTCSessionDescriptionInit | void>).apply(
      this.inner,
      args
    );
  }

  // Expected (WebRTC): every transceiver has its mid once setLocalDescription resolves. The SDK
  // reads it right away to know which transceiver carries which video.
  // Actual (UCSDK): the mid shows up a bit later, after the UCSDK syncs with the endpoint.
  // Patch: setLocalDescription itself no longer waits for that sync, so it does not delay
  // whoever else is waiting on the connection, such as ICE gathering. Instead it starts the sync
  // and remembers it, for `transceiversSynced` to wait on only where the mid is actually read.
  async setLocalDescription(...args: unknown[]): Promise<void> {
    if (this.isRetired) {
      throw this.retiredError();
    }
    await (this.inner.setLocalDescription as Forward<void>).apply(this.inner, args);
    this.transceiverSync = withTimeout(
      this.inner.getTransceiversAsync().then(() => {}),
      TRANSCEIVER_SYNC_TIMEOUT_MS,
      'CitrixVDIAdapter: syncing transceivers'
    );
  }

  /**
   * Resolves once the UCSDK has synced the transceivers of the most recent
   * `setLocalDescription`, or rejects after {@link TRANSCEIVER_SYNC_TIMEOUT_MS} if the endpoint
   * never answers, such as while it is disconnected. Called by `CitrixVDIAdapter`'s
   * `getTransceiversAsync`.
   */
  transceiversSynced(): Promise<void> {
    if (this.isRetired) {
      return Promise.reject(this.retiredError());
    }
    return this.transceiverSync;
  }

  setRemoteDescription(...args: unknown[]): Promise<void> {
    if (this.isRetired) {
      return Promise.reject(this.retiredError());
    }
    return (this.inner.setRemoteDescription as Forward<void>).apply(this.inner, args);
  }

  // Expected (WebRTC): the same transceiver is always the same object; the SDK compares them
  // with `===` and uses them as Map values.
  // Actual (UCSDK): its objects lack our mid and replaceTrack fixes, so we wrap them.
  // Patch: keep one wrapper per UCSDK object, so the wrapper is also always the same object.
  wrapTransceiver(transceiver: RTCRtpTransceiver): RTCRtpTransceiver {
    return this.cached(transceiver, () => new CitrixRTCRtpTransceiver(transceiver, this));
  }

  wrapSender(sender: RTCRtpSender): RTCRtpSender {
    return this.cached(sender, () => new CitrixRTCRtpSender(sender, this));
  }

  private cached<T extends object>(inner: T, make: () => T): T {
    if (!inner) {
      return inner;
    }
    let wrapper = this.wrappers.get(inner) as T | undefined;
    if (!wrapper) {
      wrapper = make();
      this.wrappers.set(inner, wrapper);
    }
    return wrapper;
  }

  private logRejection(method: string, result: unknown): void {
    if (result instanceof Promise) {
      result.catch(error =>
        this.adapter.logger?.warn(`CitrixVDIAdapter: ${method} failed: ${error}`)
      );
    }
  }

  private retiredError(): Error {
    return new Error('CitrixVDIAdapter: the connection was retired');
  }
}

type Forward<R> = (...args: unknown[]) => Promise<R>;
