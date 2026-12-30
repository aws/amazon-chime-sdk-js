// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import { withTimeout } from '../../utils/Utils';
import CitrixVDIAdapter from './CitrixVDIAdapter';

// Bounds a call to the UCSDK, an RPC to the endpoint rather than a native browser API, which can
// otherwise stay pending indefinitely, such as reopening a device right as the endpoint
// disconnects again.
const GET_USER_MEDIA_TIMEOUT_MS = 15000;
const ENUMERATE_DEVICES_TIMEOUT_MS = 15000;

/** Opens and lists the devices on the Citrix endpoint through the UCSDK. */
export default class CitrixMediaDevices implements Pick<
  MediaDevices,
  'getUserMedia' | 'enumerateDevices'
> {
  constructor(
    private adapter: CitrixVDIAdapter,
    private onStream?: (stream: MediaStream) => void
  ) {}

  /**
   * Video is limited to the requested size and to the endpoint's `maxOutgoingResolution`.
   */
  async getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream> {
    this.adapter.logger?.info('CitrixVDIAdapter: media captured on the endpoint');
    const video = convertVideoConstraints(
      constraints.video,
      this.adapter.streamConstraints?.maxOutgoingResolution
    );
    if (video !== undefined) {
      constraints = { ...constraints, video };
    }
    const stream = await withTimeout(
      this.adapter.ucsdk.getUserMedia(constraints),
      GET_USER_MEDIA_TIMEOUT_MS,
      'CitrixVDIAdapter: getUserMedia'
    );
    this.onStream?.(stream);
    return stream;
  }

  enumerateDevices(): Promise<MediaDeviceInfo[]> {
    return withTimeout(
      this.adapter.ucsdk.enumerateDevices(),
      ENUMERATE_DEVICES_TIMEOUT_MS,
      'CitrixVDIAdapter: enumerateDevices'
    );
  }
}

// Expected (WebRTC): the browser captures at `exact`, or the size closest to `ideal` within `max`.
// Actual (UCSDK): the endpoint captures at `max`, which can be larger than the application
//   asked for and than the meeting allows.
// Patch: set `max` to the requested size (`exact` or `ideal`, within `max`).
//
// Expected (WebRTC): the browser captures at the requested size.
// Actual (UCSDK): the endpoint reports the largest height it can send, `maxOutgoingResolution`,
//   which can be smaller than the requested size.
// Patch: scale a taller requested size down to that height, keeping its aspect ratio.
// Returns undefined when the video constraints are passed through unchanged: no video, `false`,
// or `true` with no endpoint limit.
function convertVideoConstraints(
  video: boolean | MediaTrackConstraints | undefined,
  maxOutgoingResolution: number | undefined
): MediaTrackConstraints | undefined {
  const endpointHeight = maxOutgoingResolution ?? Infinity;
  // TODO: the SDK retries an over-constrained request with `video: true`, which only the endpoint
  // limit caps, not the meeting's.
  if (video === true && endpointHeight !== Infinity) {
    video = {};
  }
  if (typeof video !== 'object') {
    return undefined;
  }
  let width = requested(video.width);
  let height = requested(video.height);
  if (height > endpointHeight) {
    if (width !== Infinity && height !== Infinity) {
      width = Math.round((width * endpointHeight) / height);
    }
    height = endpointHeight;
  }
  const converted: MediaTrackConstraints = { ...video };
  if (width !== Infinity) {
    converted.width = { max: width };
  }
  if (height !== Infinity) {
    converted.height = { max: height };
  }
  return converted;
}

function requested(size: ConstrainULong | undefined): number {
  if (typeof size === 'number') {
    return size;
  }
  return Math.min(size?.exact ?? size?.ideal ?? Infinity, size?.max ?? Infinity);
}
