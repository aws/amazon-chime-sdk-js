// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import type CitrixRTCPeerConnection from './CitrixRTCPeerConnection';

/** @internal Tracks from an endpoint that has disconnected since; see `CitrixVDIAdapter`. */
export const retiredTracks = new WeakSet<MediaStreamTrack>();

/**
 * @internal
 * The browser `RTCRtpSender` API over a UCSDK sender.
 */
export default class CitrixRTCRtpSender implements RTCRtpSender {
  private pending: { track: MediaStreamTrack | null; done: Promise<void> } | null = null;

  constructor(
    public readonly inner: RTCRtpSender,
    private readonly peer: CitrixRTCPeerConnection
  ) {}

  // Expected (WebRTC): replacing a track with the one already there, or with null when there is
  // no track, does nothing. The SDK makes these calls on every session update.
  // Actual (UCSDK): every call goes to the endpoint, which removes and re-adds the track; this can
  // take longer than the SDK's update timeout. A sender with no track may still report a
  // placeholder track with no id.
  // Patch: skip calls that change nothing. While a replacement is still running, compare with the
  // track we last asked for, because the sender still reports the old one.
  replaceTrack(track: MediaStreamTrack | null): Promise<void> {
    if (this.peer.retired) {
      return Promise.resolve();
    }
    // The new endpoint knows a track from before the disconnect as some other object.
    if (track && retiredTracks.has(track)) {
      track = null;
    }
    const pending = this.pending;
    const current = pending ? pending.track?.id : this.inner.track?.id;
    if (track ? !!current && track.id === current : !current) {
      return pending ? pending.done : Promise.resolve();
    }
    const done = this.inner.replaceTrack(track);
    const request = { track, done };
    this.pending = request;
    const settle = (): void => {
      if (this.pending === request) {
        this.pending = null;
      }
    };
    done.then(settle, settle);
    return done;
  }

  get dtmf(): RTCDTMFSender | null {
    return this.inner.dtmf;
  }

  get track(): MediaStreamTrack | null {
    return this.inner.track;
  }

  get transform(): RTCRtpTransform | null {
    return this.inner.transform;
  }

  set transform(transform: RTCRtpTransform | null) {
    if (this.peer.retired) {
      return;
    }
    this.inner.transform = transform;
  }

  get transport(): RTCDtlsTransport | null {
    return this.inner.transport;
  }

  getParameters(): RTCRtpSendParameters {
    return this.inner.getParameters();
  }

  getStats(): Promise<RTCStatsReport> {
    return this.inner.getStats();
  }

  setParameters(parameters: RTCRtpSendParameters, options?: RTCSetParameterOptions): Promise<void> {
    if (this.peer.retired) {
      return Promise.resolve();
    }
    return this.inner.setParameters(parameters, options);
  }

  setStreams(...streams: MediaStream[]): void {
    if (this.peer.retired) {
      return;
    }
    this.inner.setStreams(...streams);
  }
}
