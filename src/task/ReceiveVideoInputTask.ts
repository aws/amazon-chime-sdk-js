// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import AudioVideoControllerState from '../audiovideocontroller/AudioVideoControllerState';
import Logger from '../logger/Logger';
import MeetingSessionConfiguration from '../meetingsession/MeetingSessionConfiguration';
import DefaultModality from '../modality/DefaultModality';
import { SdkStreamServiceType } from '../signalingprotocol/SignalingProtocol.js';
import BaseTask from './BaseTask';

/**
 * Caps a local video track to the meeting's maximum video or content share resolution and frame rate.
 */
export async function checkAndApplyVideoConstraint(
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

/**
 * [[ReceiveVideoInputTask]] acquires a video input from [[DeviceController]].
 */
export default class ReceiveVideoInputTask extends BaseTask {
  protected taskName = 'ReceiveVideoInputTask';

  constructor(private context: AudioVideoControllerState) {
    super(context.logger);
  }

  async run(): Promise<void> {
    const receiveEnabled =
      this.context.videoDuplexMode === SdkStreamServiceType.RX ||
      this.context.videoDuplexMode === SdkStreamServiceType.DUPLEX;
    if (this.context.videoTileController.hasStartedLocalVideoTile()) {
      this.context.videoDuplexMode = receiveEnabled
        ? SdkStreamServiceType.DUPLEX
        : SdkStreamServiceType.TX;
    } else {
      this.context.videoDuplexMode = SdkStreamServiceType.RX;
    }
    this.context.videoCaptureAndEncodeParameter =
      this.context.videoUplinkBandwidthPolicy.chooseCaptureAndEncodeParameters();

    if (!this.context.videoTileController.hasStartedLocalVideoTile()) {
      this.context.logger.info('has not started local video tile');
      if (this.context.activeVideoInput) {
        this.context.activeVideoInput = undefined;
        // Indicate to the stream index that we are no longer sending video.  We will
        // no longer be tracking irrelevant local sending bitrates sent via received Bitrate message, nor will
        // we track any spurious allocated stream IDs from the backend.
        this.context.videoStreamIndex.integrateUplinkPolicyDecision([]);
        this.context.meetingSessionTimingManager?.onLocalVideoRemoved();
      }
      return;
    }

    // TODO: bind after ICE connection started in case of a failure to resubscribe
    //       or perform error handling to unbind video stream.
    const localTile = this.context.videoTileController.getLocalVideoTile();
    let videoInput: MediaStream | undefined = undefined;
    try {
      videoInput = await this.context.mediaStreamBroker.acquireVideoInputStream();
    } catch (error) {
      this.context.logger.warn('could not acquire video input from current device');
      this.context.videoTileController.stopLocalVideoTile();
    }
    if (this.context.enableSimulcast) {
      const encodingParams = this.context.videoUplinkBandwidthPolicy.chooseEncodingParameters();
      this.context.videoStreamIndex.integrateUplinkPolicyDecision(
        Array.from(encodingParams.values())
      );
    }

    this.context.activeVideoInput = videoInput;
    if (videoInput) {
      const videoTracks = videoInput.getVideoTracks();
      // There can be a race condition when there are several audioVideo.update calls (e.g., calling
      // startLocalVideoTile and stopLocalVideoTile at the same time)
      // that causes the video stream to not contain any video track.
      // This should recovers in the next update call.
      if (!videoTracks || videoTracks.length === 0) {
        return;
      }
      const attendeeId = this.context.meetingSessionConfiguration.credentials.attendeeId;
      const trackSettings = videoTracks[0].getSettings();

      await checkAndApplyVideoConstraint(
        videoTracks[0],
        this.context.meetingSessionConfiguration,
        this.context.logger
      );

      const externalUserId =
        this.context.audioVideoController.configuration.credentials.externalUserId;
      localTile.bindVideoStream(
        attendeeId,
        true,
        videoInput,
        trackSettings.width,
        trackSettings.height,
        null,
        externalUserId
      );

      for (const track of videoTracks) {
        this.logger.info(`Using video device label=${track.label} id=${track.id}`);
        this.context.videoDeviceInformation['current_camera_name'] = track.label;
        this.context.videoDeviceInformation['current_camera_id'] = track.id;
      }

      this.context.meetingSessionTimingManager?.onLocalVideoAdded();
    }
  }
}
