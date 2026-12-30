// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import VideoCodecCapability from '../sdp/VideoCodecCapability';
import VDIAdapterObserver from './VDIAdapterObserver';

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

  /**
   * Creates the meeting's peer connection. Without it, `new RTCPeerConnection(configuration)`.
   * The SDK compares transceivers with `===`, so `addTransceiver` and `getTransceivers` must return
   * the same object for the same transceiver every time.
   */
  createPeerConnection?(configuration: RTCConfiguration): RTCPeerConnection;

  /**
   * Resolves once the transceivers of a peer connection from `createPeerConnection` have their
   * mid, for a platform that sets it after `setLocalDescription` resolves. The SDK awaits it
   * before it sends its video subscriptions. Without it, the SDK reads the mid right away.
   */
  getTransceiversAsync?(peer: RTCPeerConnection): Promise<void>;

  /** Opens and lists devices. Without it, `navigator.mediaDevices`. */
  readonly mediaDevices?: Pick<MediaDevices, 'getUserMedia' | 'enumerateDevices'>;

  /**
   * Creates the Web Audio context for the stream sent when no microphone is selected,
   * for a peer connection that refuses the SDK's browser Web Audio track. The SDK sends
   * the stream of a destination with no input, and closes the context when it stops the
   * stream. Without it, or when it returns null, the SDK uses browser Web Audio.
   */
  createAudioContext?(): Pick<AudioContext, 'createMediaStreamDestination' | 'close'> | null;

  /**
   * False when the platform encodes and decodes on its endpoint, so there are no
   * frames in the browser for encoded transforms. The SDK then starts no encoded
   * transform worker and does not prefer redundant audio. Without it, true.
   */
  readonly supportsEncodedTransforms?: boolean;

  /**
   * Returns the video send codec preferences for the endpoint. `DefaultMeetingSession` sets
   * them with `setVideoCodecSendPreferences`, which the application can call again to change
   * them. Without it, the SDK's browser default.
   */
  getVideoSendCodecPreferences?(): VideoCodecCapability[];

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

  /** Adds an observer of the endpoint, for a platform whose endpoint can disconnect. */
  addObserver?(observer: VDIAdapterObserver): void;

  /** Removes an observer added with `addObserver`. */
  removeObserver?(observer: VDIAdapterObserver): void;
}
