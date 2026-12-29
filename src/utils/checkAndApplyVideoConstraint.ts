// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import Logger from '../logger/Logger';
import MeetingSessionConfiguration from '../meetingsession/MeetingSessionConfiguration';
import DefaultModality from '../modality/DefaultModality';

/**
 * Caps a local video track to the meeting's maximum video or content share resolution and frame rate.
 */
export default async function checkAndApplyVideoConstraint(
  mediaStreamTrack: MediaStreamTrack,
  meetingSessionConfiguration: MeetingSessionConfiguration,
  logger: Logger
): Promise<void> {
  const isContentAttendee = new DefaultModality(
    meetingSessionConfiguration.credentials.attendeeId
  ).hasModality(DefaultModality.MODALITY_CONTENT);
  const videoQualitySettings = isContentAttendee
    ? meetingSessionConfiguration.meetingFeatures.contentMaxResolution
    : meetingSessionConfiguration.meetingFeatures.videoMaxResolution;
  const { width, height, frameRate } = mediaStreamTrack.getSettings();

  if (
    !isContentAttendee &&
    width <= videoQualitySettings.videoWidth &&
    height <= videoQualitySettings.videoHeight &&
    frameRate <= videoQualitySettings.videoFrameRate
  ) {
    // Skip applying constraints if the current video track settings are already
    // lower than the limit except for content share. Always apply constraint for
    // content attendees because content share resolution may change.
    return;
  }

  const constraint: MediaTrackConstraints = {
    // Chrome may scale content share to the maximum possible resolution within
    // max width and height even if input resolution is already under the limits.
    // Adding ideal resizeMode as none to use the original resoluion when possible
    // and avoid unexpected scaling.
    // @ts-ignore - resizeMode is valid but not in all TS lib versions
    resizeMode: { ideal: 'none' },
    width: { max: videoQualitySettings.videoWidth },
    height: { max: videoQualitySettings.videoHeight },
    frameRate: { ideal: frameRate, max: videoQualitySettings.videoFrameRate },
  };

  try {
    await mediaStreamTrack.applyConstraints(constraint);
  } catch (error) {
    logger.warn(`Could not apply constraint for video track (content = ${isContentAttendee})`);
  }
}
