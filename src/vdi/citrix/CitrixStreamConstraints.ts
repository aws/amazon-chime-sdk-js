// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * The limits the Citrix endpoint reports in the UCSDK `vdiStreamConstraintsChanged` event.
 * Resolutions are video heights in pixels: 180, 240, 360, 540, 720 or 1080.
 */
export default interface CitrixStreamConstraints {
  /** One resolution for every incoming stream, or one per number of active streams. */
  maxParticipantResolutions?: number | { [activeStreams: string]: number };
  maxIncomingStreams?: number;
  maxOutgoingResolution?: number;
  maxSimulcastLayers?: number;
}
