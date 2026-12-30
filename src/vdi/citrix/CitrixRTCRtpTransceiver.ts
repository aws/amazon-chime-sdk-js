// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import type CitrixRTCPeerConnection from './CitrixRTCPeerConnection';

/**
 * @internal
 * The browser `RTCRtpTransceiver` API over a UCSDK transceiver.
 */
export default class CitrixRTCRtpTransceiver implements RTCRtpTransceiver {
  constructor(
    public readonly inner: RTCRtpTransceiver,
    private readonly peer: CitrixRTCPeerConnection
  ) {}

  get mid(): string | null {
    return this.inner.mid;
  }

  get sender(): RTCRtpSender {
    return this.peer.wrapSender(this.inner.sender);
  }

  get receiver(): RTCRtpReceiver {
    return this.inner.receiver;
  }

  get direction(): RTCRtpTransceiverDirection {
    return this.inner.direction;
  }

  // Expected (WebRTC): a transceiver on a closed connection no longer negotiates anything.
  // Actual (UCSDK): a retired connection is not closed, because close() would reach the new
  // endpoint, so without this check its transceivers would still reach it. See
  // CitrixRTCPeerConnection and CitrixVDIAdapter.
  set direction(direction: RTCRtpTransceiverDirection) {
    if (this.peer.retired) {
      return;
    }
    this.inner.direction = direction;
  }

  get currentDirection(): RTCRtpTransceiverDirection | null {
    return this.inner.currentDirection;
  }

  setCodecPreferences(codecs: RTCRtpCodec[]): void {
    if (this.peer.retired) {
      return;
    }
    this.inner.setCodecPreferences(codecs);
  }

  stop(): void {
    if (this.peer.retired) {
      return;
    }
    this.inner.stop();
  }
}
