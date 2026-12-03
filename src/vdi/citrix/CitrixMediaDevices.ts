// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import CitrixVDIAdapter from './CitrixVDIAdapter';

/** Opens and lists the devices on the Citrix endpoint through the UCSDK. */
export default class CitrixMediaDevices implements Pick<
  MediaDevices,
  'getUserMedia' | 'enumerateDevices'
> {
  constructor(private adapter: CitrixVDIAdapter) {}

  /**
   * Video is limited to the requested size and to the endpoint's `maxOutgoingResolution`,
   * with the width at 16:9.
   */
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream> {
    this.adapter.logger?.info('CitrixVDIAdapter: media captured on the endpoint');
    if (constraints.video && typeof constraints.video === 'object') {
      const maxHeight = this.adapter.streamConstraints?.maxOutgoingResolution;
      constraints = { ...constraints, video: limitVideo(constraints.video, maxHeight) };
    }
    return this.adapter.ucsdk.getUserMedia(constraints);
  }

  enumerateDevices(): Promise<MediaDeviceInfo[]> {
    return this.adapter.ucsdk.enumerateDevices();
  }
}

// Expected (WebRTC): the browser captures at the size closest to `ideal` within `min` and `max`.
// Actual (UCSDK): the endpoint captures at `max`, which can be larger than the application
//   asked for and than the meeting allows.
// Patch: set `max` to the requested size (`max`, `exact` or `ideal`), capped at the endpoint's
//   `maxOutgoingResolution` once it reports one. The UCSDK reports only a height, so the width
//   is capped at 16:9.
function limitVideo(
  video: MediaTrackConstraints,
  maxHeight: number | undefined
): MediaTrackConstraints {
  let maxWidth: number | undefined;
  if (maxHeight !== undefined) {
    maxWidth = Math.round((maxHeight * 16) / 9);
  }
  const limited: MediaTrackConstraints = { ...video };
  const width = limit(video.width, maxWidth);
  if (width !== undefined) {
    limited.width = width;
  }
  const height = limit(video.height, maxHeight);
  if (height !== undefined) {
    limited.height = height;
  }
  return limited;
}

function limit(
  value: ConstrainULong | undefined,
  endpointMax: number | undefined
): ConstrainULong | undefined {
  if (value === undefined) {
    if (endpointMax === undefined) {
      return undefined;
    }
    return { max: endpointMax };
  }
  if (typeof value === 'number') {
    const size = cap(value, endpointMax);
    return { ideal: size, max: size };
  }
  const requested = value.max ?? value.exact ?? value.ideal ?? endpointMax;
  if (requested === undefined) {
    return value;
  }
  const max = cap(requested, endpointMax);
  const limited: ConstrainULongRange = { ...value, max };
  for (const key of ['ideal', 'exact', 'min'] as const) {
    if (value[key] !== undefined) {
      limited[key] = Math.min(value[key], max);
    }
  }
  return limited;
}

function cap(size: number, endpointMax: number | undefined): number {
  if (endpointMax === undefined) {
    return size;
  }
  return Math.min(size, endpointMax);
}
