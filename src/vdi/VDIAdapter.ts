// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * A virtual desktop platform that runs media on the user's device instead of in
 * the browser. Supply one through `MeetingSessionConfiguration.vdiAdapter` and the
 * `vdiAdapter` option of `DefaultDeviceController`; without one the SDK uses the
 * browser. Every member but `name` is optional, and the SDK uses the browser for
 * what an adapter does not supply.
 */
export default interface VDIAdapter {
  /** Identifies the platform in logs, for example when the peer connection is created. */
  readonly name: string;

  /** Creates the meeting's peer connection. Without it, `new RTCPeerConnection(configuration)`. */
  createPeerConnection?(configuration: RTCConfiguration): RTCPeerConnection;

  /** Opens and lists devices. Without it, `navigator.mediaDevices`. */
  readonly mediaDevices?: Pick<MediaDevices, 'getUserMedia' | 'enumerateDevices'>;

  /**
   * Called when the application binds a video element to a tile or starts the
   * video preview on it, before the SDK sets its `srcObject`, for a platform that
   * renders video itself. The SDK may call it again for an element it already bound.
   */
  bindVideoElement?(element: HTMLVideoElement): void;

  /**
   * Called after the SDK clears a video element's `srcObject` and stops using the
   * element. The SDK may call it for an element it never bound. Binding a tile to
   * another element does not unbind the previous one, as in a browser, where that
   * element keeps showing the stream.
   */
  unbindVideoElement?(element: HTMLVideoElement): void;

  /**
   * Called when the application binds the meeting audio element, before the SDK
   * sets its `srcObject`, for a platform that plays audio itself. The SDK may call
   * it again for an element it already bound.
   */
  bindAudioElement?(element: HTMLAudioElement): void;

  /**
   * Called after the SDK clears an audio element's `srcObject` and stops using the
   * element. The SDK may call it for an element it never bound.
   */
  unbindAudioElement?(element: HTMLAudioElement): void;

  /** Returns the sink ID of the default audio output device. Without it, the empty string. */
  getDefaultSinkId?(): string;
}
