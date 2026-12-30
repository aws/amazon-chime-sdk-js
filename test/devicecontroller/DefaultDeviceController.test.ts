// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as chai from 'chai';
import chaiAsPromised from 'chai-as-promised';
import * as sinon from 'sinon';

import NoOpAudioVideoController from '../../src/audiovideocontroller/NoOpAudioVideoController';
import DeviceChangeObserver from '../../src/devicechangeobserver/DeviceChangeObserver';
import AudioInputDevice from '../../src/devicecontroller/AudioInputDevice';
import AudioTransformDevice from '../../src/devicecontroller/AudioTransformDevice';
import DefaultDeviceController from '../../src/devicecontroller/DefaultDeviceController';
import Device from '../../src/devicecontroller/Device';
import GetUserMediaError from '../../src/devicecontroller/GetUserMediaError';
import NotFoundError from '../../src/devicecontroller/NotFoundError';
import NotReadableError from '../../src/devicecontroller/NotReadableError';
import OverconstrainedError from '../../src/devicecontroller/OverconstrainedError';
import PermissionDeniedError from '../../src/devicecontroller/PermissionDeniedError';
import TypeError from '../../src/devicecontroller/TypeError';
import VideoInputDevice from '../../src/devicecontroller/VideoInputDevice';
import EventAttributes from '../../src/eventcontroller/EventAttributes';
import EventController from '../../src/eventcontroller/EventController';
import EventName from '../../src/eventcontroller/EventName';
import NoOpLogger from '../../src/logger/NoOpLogger';
import MediaDeviceProxyHandler from '../../src/mediadevicefactory/MediaDeviceProxyHandler';
import CitrixUCSDK from '../../src/vdi/citrix/CitrixUCSDK';
import CitrixVDIAdapter from '../../src/vdi/citrix/CitrixVDIAdapter';
import VDIAdapterObserver from '../../src/vdi/VDIAdapterObserver';
import NoOpVideoElementFactory from '../../src/videoelementfactory/NoOpVideoElementFactory';
import DefaultVideoTransformDevice from '../../src/videoframeprocessor/DefaultVideoTransformDevice';
import NoOpVideoFrameProcessor from '../../src/videoframeprocessor/NoOpVideoFrameProcessor';
import DefaultVideoTile from '../../src/videotile/DefaultVideoTile';
import DOMMockBehavior from '../dommock/DOMMockBehavior';
import DOMMockBuilder, {
  MockMediaStream,
  StoppableMediaStreamTrack,
} from '../dommock/DOMMockBuilder';
import MockError from '../dommock/MockError';
import UserMediaState from '../dommock/UserMediaState';
import {
  MockNodeTransformDevice,
  MockPassthroughTransformDevice,
  MockThrowingTransformDevice,
  MutingTransformDevice,
} from '../transformdevicemock/MockTransformDevice';
import { tick } from '../utils/fakeTimerHelper';
import { makeCitrixAdapter, makeUcsdk } from '../vdi/citrix/FakeCitrixUCSDK';

// Create fake timers with Date to ensure consistent timing
function createFakeTimersWithDate(): sinon.SinonFakeTimers {
  return sinon.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    shouldClearNativeTimers: true,
  });
}
import WatchingLogger from './WatchingLogger';

chai.use(chaiAsPromised);
chai.should();

describe('DefaultDeviceController', () => {
  const CHROME_MAC_USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_12_6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/78.0.3865.75 Safari/537.36';
  const CHROMIUM_EDGE_WINDOWS_USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3729.48 Safari/537.36 Edg/79.1.96.24';
  const CHROME_IOS_USER_AGENT =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 15_1 like Mac OS X) AppleWebKit/605.1.50 (KHTML, like Gecko) CriOS/95.0.4638.50 Mobile/14E5239e Safari/604.1';

  const setUserAgent = (userAgent: string): void => {
    // @ts-ignore
    navigator.userAgent = userAgent;
  };

  const assert: Chai.AssertStatic = chai.assert;
  const expect: Chai.ExpectStatic = chai.expect;
  const logger = new NoOpLogger();
  const stringDeviceId = 'string-device-id';

  let deviceController: DefaultDeviceController;
  let audioVideoController: NoOpAudioVideoController;
  let domMockBuilder: DOMMockBuilder;
  let domMockBehavior: DOMMockBehavior;
  let eventController: EventController;
  let clock: sinon.SinonFakeTimers;

  function enableWebAudio(enabled = true): void {
    deviceController = new DefaultDeviceController(logger, { enableWebAudio: enabled });
  }

  function getMediaStreamDevice(id: string): MediaStream {
    const device = new MediaStream();
    device.addTrack(new MediaStreamTrack());
    // @ts-ignore
    device.id = id;
    // @ts-ignore
    device.active = true;
    return device;
  }

  function getMediaDeviceInfo(
    deviceId: string,
    kind: MediaDeviceKind,
    label: string,
    groupId?: string
  ): MediaDeviceInfo {
    // @ts-ignore
    return {
      deviceId,
      kind,
      label,
      groupId,
    };
  }

  function anyDevicesAreUnlabeled(devices: MediaDeviceInfo[]): boolean {
    return devices.some(device => !device.label);
  }

  function anyDeviceHasId(devices: MediaDeviceInfo[], deviceId: string): boolean {
    return devices.some(device => device.deviceId === deviceId);
  }

  function setupMockCaptureStream(): void {
    const mediaStream = new MediaStream();
    mediaStream.addTrack(new MediaStreamTrack());
    domMockBehavior.createElementCaptureStream = mediaStream;
  }

  // The `DefaultDeviceController` invokes media stream broker observers asynchronously.
  // Use this one-time observer to retrieve the stream from the observer method.
  async function addVideoStreamObserver(): Promise<MediaStream> {
    return new Promise(resolve => {
      const observer = {
        videoInputDidChange(videoStream: MediaStream | undefined): void {
          deviceController.removeMediaStreamBrokerObserver(observer);
          resolve(videoStream);
        },
      };
      deviceController.addMediaStreamBrokerObserver(observer);
    });
  }

  async function addAudioStreamObserver(): Promise<MediaStream> {
    return new Promise(resolve => {
      const observer = {
        audioInputDidChange(audioStream: MediaStream | undefined): void {
          deviceController.removeMediaStreamBrokerObserver(observer);
          resolve(audioStream);
        },
      };
      deviceController.addMediaStreamBrokerObserver(observer);
    });
  }

  async function addAudioOutputObserver(): Promise<MediaDeviceInfo> {
    return new Promise(resolve => {
      const observer = {
        audioOutputDidChange(device: MediaDeviceInfo | null): void {
          deviceController.removeMediaStreamBrokerObserver(observer);
          resolve(device);
        },
      };
      deviceController.addMediaStreamBrokerObserver(observer);
    });
  }

  beforeEach(() => {
    clock = createFakeTimersWithDate();
    domMockBehavior = new DOMMockBehavior();
    domMockBehavior.asyncWaitMs = 0; // Most tests expect instant resolution with fake timers
    domMockBuilder = new DOMMockBuilder(domMockBehavior);
    deviceController = new DefaultDeviceController(logger, { enableWebAudio: false });
    audioVideoController = new NoOpAudioVideoController();
    deviceController.eventController = audioVideoController.eventController;
    eventController = deviceController.eventController;
  });

  afterEach(() => {
    clock.restore();
    DefaultDeviceController.closeAudioContext();
    if (domMockBuilder) {
      domMockBuilder.cleanup();
    }
  });

  describe('broken', () => {
    it('does not break things when failing to init.', async () => {
      domMockBehavior = new DOMMockBehavior();
      domMockBehavior.mediaDevicesSupported = false;
      domMockBuilder = new DOMMockBuilder(domMockBehavior);

      const ddc = new DefaultDeviceController(logger);

      const obs: DeviceChangeObserver = {};
      ddc.addDeviceChangeObserver(obs);
      ddc.removeDeviceChangeObserver(obs);

      await ddc.destroy();
    });
  });

  describe('constructor', () => {
    it('can be constructed without navigator.mediaDevices', () => {
      domMockBehavior = new DOMMockBehavior();
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      const mediaDeviceWrapper = new Proxy<MediaDevices>(
        navigator.mediaDevices,
        new MediaDeviceProxyHandler()
      );
      expect(mediaDeviceWrapper.getSupportedConstraints).to.exist;
      domMockBehavior.mediaDevicesSupported = false;
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      deviceController = new DefaultDeviceController(logger);
      expect(deviceController).to.exist;
    });
  });

  describe('disposal', () => {
    it('unsubscribes from streams and global when disposed', async () => {
      const gUM = sinon.spy(navigator.mediaDevices, 'getUserMedia');

      await deviceController.listAudioInputDevices();
      await deviceController.startAudioInput('abcdef');

      const device = await gUM.returnValues.pop();
      expect(device.getAudioTracks().length).to.equal(1);

      // @ts-ignore
      expect(device.getAudioTracks()[0].listeners['ended'].length).to.equal(1);

      await deviceController.startVideoInput('vabcdef');

      await deviceController.destroy();

      await tick(clock, 1);

      // @ts-ignore
      expect(device.getAudioTracks()[0].listeners['ended'].length).to.equal(0);

      // Calling it again is safe.
      await deviceController.destroy();
    });

    it('unsubscribes from transform devices and global when disposed', async () => {
      enableWebAudio(true);

      const gUM = sinon.spy(navigator.mediaDevices, 'getUserMedia');

      const tf = new MockNodeTransformDevice('abdef', 1);
      const startPromise = deviceController.startAudioInput(tf);
      await clock.tickAsync(1); // Advance clock for MockNodeTransformDevice delay
      await startPromise;
      await tick(clock, 0);

      // @ts-ignore
      expect(deviceController.audioInputSourceNode).to.not.be.undefined;

      const device = await gUM.returnValues.pop();
      expect(device.getAudioTracks().length).to.equal(1);

      // @ts-ignore
      expect(device.getAudioTracks()[0].listeners['ended'].length).to.equal(1);

      await deviceController.destroy();

      await tick(clock, 1);

      // @ts-ignore
      expect(deviceController.audioInputSourceNode).to.be.undefined;

      // @ts-ignore
      expect(device.getAudioTracks()[0].listeners['ended'].length).to.equal(0);

      // Calling it again is safe.
      await deviceController.destroy();
    });
  });

  describe('list devices', () => {
    it('lists audio input devices', async () => {
      const devices: MediaDeviceInfo[] = await deviceController.listAudioInputDevices();
      expect(devices.length).to.equal(2);
      for (const device of devices) {
        expect(device.kind).to.equal('audioinput');
      }
    });

    it('lists devices after observers exist', async () => {
      const obs: DeviceChangeObserver = {};
      await deviceController.addDeviceChangeObserver(obs);

      // @ts-ignore
      const spy = sinon.spy(deviceController, 'updateDeviceInfoCacheFromBrowser');

      expect(spy.called).to.be.false;

      // This will establish the cache.
      await deviceController.listVideoInputDevices();

      // @ts-ignore
      expect(deviceController.deviceInfoCache).to.not.be.null;
      expect(spy.calledOnce).to.be.true;

      // This will use it.
      const devices = await deviceController.listAudioInputDevices();
      expect(spy.calledOnce).to.be.true;

      expect(devices.length).to.equal(2);
      for (const device of devices) {
        expect(device.kind).to.equal('audioinput');
      }
    });

    it('updates cache after cache established only with forceUpdate set to true', async () => {
      deviceController.setDeviceLabelTrigger(async () => {
        called = true;
        return new MediaStream();
      });

      domMockBehavior.enumerateDeviceList = [
        getMediaDeviceInfo('deviceId1', 'audioinput', '', 'group-id-1'),
      ];

      // This will establish the cache with empty label.
      let devices: MediaDeviceInfo[] = await deviceController.listAudioInputDevices();

      // @ts-ignore
      expect(deviceController.deviceInfoCache).to.not.be.null;
      expect(anyDevicesAreUnlabeled(devices)).to.be.true;

      // @ts-ignore
      expect(deviceController.isWatchingForDeviceChanges()).to.be.false;

      // This will set `isWatchingForDeviceChanges` to be true to avoid undesired `deviceLabelTrigger` call.
      const device: AudioInputDevice = { deviceId: 'deviceId1' };
      await deviceController.startAudioInput(device);

      let called = false;

      // @ts-ignore
      expect(deviceController.isWatchingForDeviceChanges()).to.be.true;

      // Update the mocked list to check the `enumerateDevices` call later.
      domMockBehavior.enumerateDeviceList = [
        getMediaDeviceInfo('deviceId2', 'audioinput', '', 'group-id-2'),
      ];

      devices = await deviceController.listAudioInputDevices(false);
      expect(anyDeviceHasId(devices, 'deviceId2')).to.be.false;
      expect(called).to.be.equal(false);

      devices = await deviceController.listAudioInputDevices(true);
      expect(anyDeviceHasId(devices, 'deviceId2')).to.be.true;
      expect(called).to.be.equal(true);
    });

    it('lists video input devices', async () => {
      const devices: MediaDeviceInfo[] = await deviceController.listVideoInputDevices();
      expect(devices.length).to.equal(2);
      for (const device of devices) {
        expect(device.kind).to.equal('videoinput');
      }
    });

    it('lists audio output devices', async () => {
      const devices: MediaDeviceInfo[] = await deviceController.listAudioOutputDevices();
      expect(devices.length).to.equal(1);
      for (const device of devices) {
        expect(device.kind).to.equal('audiooutput');
      }
    });

    it('returns an empty list if MediaDeviceInfo API does not exist', async () => {
      MediaDeviceInfo = undefined;
      const devices: MediaDeviceInfo[] = await deviceController.listAudioInputDevices();
      expect(devices.length).to.equal(0);
    });

    it('does not fail even when the custom label device trigger throws an error', async () => {
      let called = false;
      deviceController.setDeviceLabelTrigger(async () => {
        called = true;
        throw new Error('Something went wrong');
      });
      const handleEventSpy = sinon.spy(deviceController.eventController, 'publishEvent');
      // Simulate the device list when no permission is granted.
      domMockBehavior.enumerateDeviceList = [getMediaDeviceInfo('', 'audioinput', '', '')];
      try {
        await deviceController.listAudioInputDevices();
        expect(called).to.be.true;
        expect(handleEventSpy.calledWith('deviceLabelTriggerFailed')).to.be.true;
      } catch (error) {
        throw new Error('This line should not be reached.');
      }
    });

    it('does not fail even when the custom label device trigger throws an error without event controller', async () => {
      let called = false;
      deviceController = new DefaultDeviceController(logger);
      deviceController.setDeviceLabelTrigger(async () => {
        called = true;
        throw new Error('Something went wrong');
      });
      // Simulate the device list when no permission is granted.
      domMockBehavior.enumerateDeviceList = [getMediaDeviceInfo('', 'audioinput', '', '')];
      try {
        await deviceController.listAudioInputDevices();
        expect(called).to.be.true;
      } catch (error) {
        throw new Error('This line should not be reached.');
      }
    });
  });

  describe('chooseVideoInputQuality', () => {
    it('chooses video input quality', async () => {
      const width = 640;
      const height = 360;
      const frameRate = 15;
      deviceController.chooseVideoInputQuality(width, height, frameRate);

      const settings = deviceController.getVideoInputQualitySettings();

      expect(settings.videoWidth).to.equal(width);
      expect(settings.videoHeight).to.equal(height);
      expect(settings.videoFrameRate).to.equal(frameRate);
    });

    it('adjusts width and height if required', async () => {
      setUserAgent('android pixel 3');
      deviceController = new DefaultDeviceController(logger);

      const width = 540;
      const height = 540;
      deviceController.chooseVideoInputQuality(width, height, 15);

      const settings = deviceController.getVideoInputQualitySettings();

      expect(settings.videoWidth).to.equal(576);
      expect(settings.videoHeight).to.equal(576);
      expect(settings.videoFrameRate).to.equal(15);
    });
  });

  describe('getVideoInputQuality', () => {
    it('get video input quality settings', async () => {
      const width = 640;
      const height = 360;
      const frameRate = 15;
      deviceController.chooseVideoInputQuality(width, height, frameRate);

      const videoInputQualitySettings = deviceController.getVideoInputQualitySettings();
      expect(videoInputQualitySettings.videoWidth).to.equal(width);
      expect(videoInputQualitySettings.videoHeight).to.equal(height);
      expect(videoInputQualitySettings.videoFrameRate).to.equal(frameRate);
    });

    it('get default video input quality settings', async () => {
      const videoInputQualitySettings = deviceController.getVideoInputQualitySettings();
      expect(videoInputQualitySettings.videoWidth).to.equal(960);
      expect(videoInputQualitySettings.videoHeight).to.equal(540);
      expect(videoInputQualitySettings.videoFrameRate).to.equal(15);
    });
  });

  describe('mute/unmute local audio', () => {
    it('No error if no audio selected', async () => {
      deviceController.muteLocalAudioInputStream();
      deviceController.muteLocalAudioInputStream();
      deviceController.unmuteLocalAudioInputStream();
    });

    it('No error if audio transform device is undefined', async () => {
      enableWebAudio(true);
      await deviceController.startAudioInput('foobar');

      deviceController.muteLocalAudioInputStream();
      deviceController.muteLocalAudioInputStream();
      deviceController.unmuteLocalAudioInputStream();
    });

    it('subscribes to mute', async () => {
      enableWebAudio(true);
      const device = new MutingTransformDevice('foo');
      await deviceController.startAudioInput(device);

      deviceController.muteLocalAudioInputStream();
      deviceController.muteLocalAudioInputStream();
      deviceController.unmuteLocalAudioInputStream();
      deviceController.unmuteLocalAudioInputStream();
      deviceController.muteLocalAudioInputStream();
      deviceController.muteLocalAudioInputStream();

      expect(device.muted).to.deep.equal([false, true, false, true]);
    });

    it('does not carry the mute state over a stopAudioInput into a transform started later', async () => {
      enableWebAudio(true);
      await deviceController.startAudioInput('foo');
      deviceController.muteLocalAudioInputStream();
      await deviceController.stopAudioInput();

      // The same controller is reused, for example by a new meeting session that starts unmuted.
      await deviceController.startAudioInput('foo');
      const device = new MutingTransformDevice('foo');
      await deviceController.startAudioInput(device);
      expect(device.muted).to.deep.equal([false]);

      deviceController.muteLocalAudioInputStream();
      deviceController.unmuteLocalAudioInputStream();
      expect(device.muted).to.deep.equal([false, true, false]);
    });

    it('keeps the mute state when a transform is chosen without stopping audio input', async () => {
      enableWebAudio(true);
      await deviceController.startAudioInput('foo');
      deviceController.muteLocalAudioInputStream();

      const device = new MutingTransformDevice('foo');
      await deviceController.startAudioInput(device);
      expect(device.muted).to.deep.equal([true]);

      deviceController.unmuteLocalAudioInputStream();
      expect(device.muted).to.deep.equal([true, false]);
    });

    it('resets the mute state on stopAudioInput without Web Audio', async () => {
      enableWebAudio(false);
      await deviceController.startAudioInput('foo');
      deviceController.muteLocalAudioInputStream();
      // @ts-ignore
      expect(deviceController.muted).to.be.true;

      await deviceController.stopAudioInput();
      // @ts-ignore
      expect(deviceController.muted).to.be.false;

      const stream = await deviceController.startAudioInput('foo');
      expect(stream.getAudioTracks()[0].enabled).to.be.true;
      deviceController.muteLocalAudioInputStream();
      expect(stream.getAudioTracks()[0].enabled).to.be.false;
    });
  });

  describe('startAudioInput transform device permissions', () => {
    it('handles user permission errors', async () => {
      enableWebAudio(true);

      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.PermissionDeniedError;
      domMockBehavior.asyncWaitMs = 1500;
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      const device = new MockNodeTransformDevice('user-permission-id-foo');

      const createAudioNodeSpy = sinon.spy(device, 'createAudioNode');
      const intrinsicDeviceSpy = sinon.spy(device, 'intrinsicDevice');
      const stopSpy = sinon.spy(device, 'stop');

      try {
        const promise = deviceController.startAudioInput(device);
        await clock.tickAsync(1500);
        await promise;
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e.message).to.include('Permission denied by user');
        expect(deviceController.hasAppliedTransform()).to.be.false;
      }

      expect(createAudioNodeSpy.calledOnce).to.be.true;
      expect(intrinsicDeviceSpy.calledOnce).to.be.true;
      expect(stopSpy.notCalled).to.be.true;
    });

    it('handles browser permission errors', async () => {
      enableWebAudio(true);

      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.PermissionDeniedError;
      domMockBehavior.asyncWaitMs = 100; // < 500ms threshold = browser denial
      domMockBuilder.cleanup();
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      const device = new MockNodeTransformDevice('user-permission-id-bar');

      const createAudioNodeSpy = sinon.spy(device, 'createAudioNode');
      const intrinsicDeviceSpy = sinon.spy(device, 'intrinsicDevice');
      const stopSpy = sinon.spy(device, 'stop');

      try {
        const promise = deviceController.startAudioInput(device);
        await clock.tickAsync(100);
        await promise;
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e.message).to.include('Permission denied by browser');
        expect(deviceController.hasAppliedTransform()).to.be.false;
      }
      expect(createAudioNodeSpy.calledOnce).to.be.true;
      expect(intrinsicDeviceSpy.calledOnce).to.be.true;
      expect(stopSpy.notCalled).to.be.true;
    });
  });

  describe('handling broken audio contexts', async () => {
    afterEach(() => {
      // @ts-ignore
      // Singletons are painful.
      DefaultDeviceController.audioContext = undefined;
    });

    it('throws for stopped contexts', async () => {
      enableWebAudio(true);
      const device: AudioTransformDevice = new MockNodeTransformDevice(null);

      const context = DefaultDeviceController.getAudioContext();
      context.close();

      const choose = deviceController.startAudioInput(device);
      expect(choose).to.eventually.be.rejectedWith(
        'Cannot choose a transform device with a closed audio context.'
      );
    });

    it('resumes suspended contexts', async () => {
      enableWebAudio(true);
      const device: AudioTransformDevice = new MockNodeTransformDevice(null);

      const context = DefaultDeviceController.getAudioContext();
      context.suspend();

      await deviceController.startAudioInput(device);
      expect(context.state).to.equal('running');
    });

    it('does nothing for suspended offline contexts', async () => {
      enableWebAudio(true);
      const device: AudioTransformDevice = new MockNodeTransformDevice(null);

      // @ts-ignore
      const offline = new OfflineAudioContext();

      // @ts-ignore
      DefaultDeviceController.audioContext = offline;

      const choose = deviceController.startAudioInput(device);
      expect(choose).to.eventually.be.rejectedWith('Error fetching device.');
    });
  });

  describe('startAudioInput handling an OverconstrainedError', () => {
    it('logs appropriately', async () => {
      const watcher = new WatchingLogger('Over-constrained by constraint: testconstraint');
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.OverconstrainedError;
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      deviceController = new DefaultDeviceController(watcher);

      try {
        await deviceController.startAudioInput('whatever');
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e.message).to.not.equal('This line should not be reached');
      }
      expect(watcher.matches.length).to.equal(1);
    });
  });

  describe('startAudioInput with transform', () => {
    it('rejects a transform device with Web Audio disabled', async () => {
      enableWebAudio(false);
      const device: AudioTransformDevice = new MockPassthroughTransformDevice(null);
      try {
        await deviceController.startAudioInput(device);
        assert.fail();
      } catch (e) {
        expect(e.message).to.equal('Cannot apply transform device without enabling Web Audio.');
        expect(deviceController.hasAppliedTransform()).to.be.false;
      }
    });

    it('passes through the thrown exception if the transform device cannot instantiate a node', async () => {
      enableWebAudio(true);
      const device: AudioTransformDevice = new MockThrowingTransformDevice(null);
      const createAudioNodeSpy = sinon.spy(device, 'createAudioNode');
      const intrinsicDeviceSpy = sinon.spy(device, 'intrinsicDevice');
      const stopSpy = sinon.spy(device, 'stop');

      try {
        await deviceController.startAudioInput(device);
        assert.fail();
      } catch (e) {
        expect(e.message).to.equal('Cannot create audio node.');
      }
      expect(deviceController.hasAppliedTransform()).to.be.false;
      expect(createAudioNodeSpy.calledOnce).to.be.true;
      expect(intrinsicDeviceSpy.notCalled).to.be.true;
      expect(stopSpy.notCalled).to.be.true;
    });

    it('chooses a transform device that does not return a node', async () => {
      enableWebAudio(true);
      const device: AudioTransformDevice = new MockPassthroughTransformDevice(null);
      try {
        await deviceController.startAudioInput(device);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(deviceController.hasAppliedTransform()).to.be.true;
    });

    it('chooses a transform device that does return a node', async () => {
      enableWebAudio(true);
      const device: AudioTransformDevice = new MockNodeTransformDevice(null);
      try {
        await deviceController.startAudioInput(device);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(deviceController.hasAppliedTransform()).to.be.true;
    });

    it('does nothing on re-selection', async () => {
      enableWebAudio(true);
      const device: AudioTransformDevice = new MockNodeTransformDevice(null);
      const createAudioNodeSpy = sinon.spy(device, 'createAudioNode');
      const intrinsicDeviceSpy = sinon.spy(device, 'intrinsicDevice');
      const stopSpy = sinon.spy(device, 'stop');

      try {
        await deviceController.startAudioInput(device);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      try {
        await deviceController.startAudioInput(device);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(deviceController.hasAppliedTransform()).to.be.true;

      expect(createAudioNodeSpy.calledOnce).to.be.true;
      expect(intrinsicDeviceSpy.calledOnce).to.be.true;
      expect(stopSpy.notCalled).to.be.true;
    });
  });

  describe('startAudioInput twice', () => {
    it('allows replacement no-node -> node', async () => {
      enableWebAudio(true);

      expect(deviceController.hasAppliedTransform()).to.be.false;
      const passthrough: AudioTransformDevice = new MockPassthroughTransformDevice('passthrough');
      const stopSpy = sinon.spy(passthrough, 'stop');

      try {
        await deviceController.startAudioInput(passthrough);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(stopSpy.notCalled).to.be.true;
      expect(deviceController.hasAppliedTransform()).to.be.true;

      const noded: AudioTransformDevice = new MockNodeTransformDevice('noded');
      try {
        await deviceController.startAudioInput(noded);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(stopSpy.notCalled).to.be.true;
      expect(deviceController.hasAppliedTransform()).to.be.true;
    });

    it('allows replacement node -> node', async () => {
      enableWebAudio(true);

      expect(deviceController.hasAppliedTransform()).to.be.false;
      const device: AudioTransformDevice = new MockNodeTransformDevice('foo');
      const stopSpy = sinon.spy(device, 'stop');

      try {
        await deviceController.startAudioInput(device);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(stopSpy.notCalled).to.be.true;
      expect(deviceController.hasAppliedTransform()).to.be.true;

      const noded: AudioTransformDevice = new MockNodeTransformDevice('noded');
      try {
        deviceController.startAudioInput(noded);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(stopSpy.notCalled).to.be.true;
      expect(deviceController.hasAppliedTransform()).to.be.true;
    });

    it('allows replacement no-node -> non-transform', async () => {
      enableWebAudio(true);

      expect(deviceController.hasAppliedTransform()).to.be.false;
      const device: AudioTransformDevice = new MockPassthroughTransformDevice('foo');
      const stopSpy = sinon.spy(device, 'stop');

      try {
        await deviceController.startAudioInput(device);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(stopSpy.notCalled).to.be.true;
      expect(deviceController.hasAppliedTransform()).to.be.true;

      try {
        await deviceController.startAudioInput('simple');
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(stopSpy.notCalled).to.be.true;
      expect(deviceController.hasAppliedTransform()).to.be.false;
    });

    it('allows replacement node -> non-transform', async () => {
      enableWebAudio(true);

      expect(deviceController.hasAppliedTransform()).to.be.false;
      const device: AudioTransformDevice = new MockNodeTransformDevice('foo');
      const stopSpy = sinon.spy(device, 'stop');

      try {
        await deviceController.startAudioInput(device);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(stopSpy.notCalled).to.be.true;
      expect(deviceController.hasAppliedTransform()).to.be.true;

      try {
        await deviceController.startAudioInput('simple');
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(stopSpy.notCalled).to.be.true;
      expect(deviceController.hasAppliedTransform()).to.be.false;
    });
  });

  describe('startAudioInput', () => {
    it('chooses no device', async () => {
      const device: AudioInputDevice = null;
      try {
        await deviceController.startAudioInput(device);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
    });

    it('pass undefined device', async () => {
      try {
        const logSpy = sinon.spy(logger, 'error');
        await deviceController.startAudioInput(undefined);
        expect(logSpy.calledOnce);
        logSpy.restore();
      } catch (e) {
        throw new Error('This line should not be reached');
      }
    });

    it('chooses an audio device', async () => {
      const device: AudioInputDevice = { deviceId: 'string-device-id' };
      try {
        await deviceController.startAudioInput(device);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
    });

    it('when denied permission by browser, it defaults to null device', async () => {
      let device: AudioInputDevice = { deviceId: 'string-device-id-1' };
      try {
        await deviceController.startAudioInput(device);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      const audioStream1 = await deviceController.acquireAudioInputStream();
      expect(audioStream1.id).to.not.equal('destination-stream-id');

      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.PermissionDeniedError;
      device = { deviceId: 'string-device-id-2' };
      try {
        await deviceController.startAudioInput(device);
      } catch (e) {
        expect(e).to.be.instanceOf(PermissionDeniedError);
      }
      const audioStream2 = await deviceController.acquireAudioInputStream();
      expect(audioStream2.id).to.equal('destination-stream-id');
    });

    it('Send audio input changed event', async () => {
      try {
        const audioStreamPromise = addAudioStreamObserver();
        const audioStream = await deviceController.startAudioInput(stringDeviceId);
        expect(audioStreamPromise).to.eventually.deep.equal(audioStream);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
    });

    it('Does not send audio input change event if not implemented', async () => {
      const observer = {
        videoInputDidChange(_videoStream: MediaStream | undefined): void {},
      };

      deviceController.addMediaStreamBrokerObserver(observer);
      try {
        const audioStream = await deviceController.startAudioInput(stringDeviceId);
        await tick(clock, 100);
        expect(audioStream).to.not.be.undefined;
      } catch (e) {
        throw new Error('This line should not be reached.');
      } finally {
        deviceController.removeMediaStreamBrokerObserver(observer);
      }
    });

    it('attaches the audio input stream to the audio context', async () => {
      enableWebAudio(true);
      try {
        await deviceController.startAudioInput(stringDeviceId);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }

      // The previous audio source node will be disconneted.
      try {
        await deviceController.startAudioInput('another-device-id');
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
    });

    it('Do not log error if choose null device with no device cache', async () => {
      const e = sinon.spy(logger, 'error');
      const i = sinon.spy(logger, 'info');
      const w = sinon.spy(logger, 'warn');

      await deviceController.startAudioInput(null);

      expect(e.notCalled).to.be.true;
      expect(i.called).to.be.true;
      expect(w.notCalled).to.be.true;

      e.restore();
      i.restore();
      w.restore();
    });

    it('Do not log error if choose a media stream without device Id with no device cache', async () => {
      const e = sinon.spy(logger, 'error');
      const i = sinon.spy(logger, 'info');
      const w = sinon.spy(logger, 'warn');

      await deviceController.startAudioInput(new MediaStream());

      expect(e.notCalled).to.be.true;
      expect(i.called).to.be.true;
      expect(w.notCalled).to.be.true;

      e.restore();
      i.restore();
      w.restore();
    });

    it('Use groupdId from device cache', async () => {
      // In rare case (e.g., Edge browser), the media stream setting can return different groupId than enumerateDevices
      // Thus, we will try to set groupId from the device cache using the deviceId from the media stream.
      domMockBehavior.mediaStreamTrackSettings = {
        deviceId: 'device-Id',
        groupId: 'group-Id2',
      };

      const mediaDeviceInfo = Object.create(
        getMediaDeviceInfo('device-Id', 'audioinput', 'label', 'group-Id1')
      );
      domMockBehavior.enumerateDeviceList = [mediaDeviceInfo];
      domMockBuilder = new DOMMockBuilder(domMockBehavior);

      // @ts-ignore
      const spy = sinon.spy(deviceController, 'chooseInputIntrinsicDevice');
      const gUM = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      try {
        await deviceController.listAudioInputDevices();
        await deviceController.startAudioInput(mediaDeviceInfo);
        // This should reselect the previous selected audio
        await deviceController.startAudioInput(mediaDeviceInfo);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(gUM.calledOnce).to.be.true;
      expect(spy.calledTwice).to.be.true;
      gUM.restore();
      spy.restore();
    });

    it('releases audio media stream when requesting default device and default is already active in chromium based browser', async () => {
      enableWebAudio(true);
      domMockBehavior.browserName = 'chrome';
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      deviceController = new DefaultDeviceController(logger);
      domMockBehavior.enumerateDeviceList = [
        getMediaDeviceInfo('default', 'audioinput', 'label', 'group-id-1'),
      ];
      domMockBehavior.mediaStreamTrackSettings = {
        deviceId: 'default',
        groupId: 'group-id-1',
      };
      await deviceController.listAudioInputDevices();
      try {
        await deviceController.startAudioInput('default');
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      domMockBehavior.enumerateDeviceList.pop();
      // add external default device
      domMockBehavior.enumerateDeviceList.push(
        getMediaDeviceInfo('default', 'audioinput', 'default - label2', 'group-id-2')
      );
      domMockBehavior.mediaStreamTrackSettings = {
        deviceId: 'default',
        groupId: 'group-id-2',
      };
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      try {
        await deviceController.startAudioInput('default');
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
    });

    it('Can startAudioInput if pass in MediaDeviceInfo', async () => {
      domMockBehavior.mediaStreamTrackSettings = {
        deviceId: 'device-Id',
        groupId: 'group-Id',
      };
      const mediaDeviceInfo = Object.create(
        getMediaDeviceInfo('device-Id', 'audioinput', 'label', 'group-Id')
      );
      domMockBehavior.enumerateDeviceList = [mediaDeviceInfo];
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      // @ts-ignore
      const spy = sinon.spy(deviceController, 'chooseInputIntrinsicDevice');
      try {
        await deviceController.listAudioInputDevices();
        await deviceController.startAudioInput(mediaDeviceInfo);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(spy.calledOnce).to.be.true;
    });

    it('Can startAudioInput if pass in media stream', async () => {
      const mockAudioStream = getMediaStreamDevice('sample');
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      // @ts-ignore
      const spy = sinon.spy(deviceController, 'chooseInputIntrinsicDevice');
      try {
        await deviceController.startAudioInput(mockAudioStream);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(spy.calledOnce).to.be.true;
    });

    it('Can startAudioInput if pass in media stream with no track', async () => {
      // We should not throw errors or bind any event listeners as there is no track
      try {
        await deviceController.startAudioInput(new MediaStream());
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
    });

    it('sets to null device when an external device disconnects', async () => {
      enableWebAudio(true);
      try {
        await deviceController.startAudioInput(stringDeviceId);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }

      // The previous audio source node will be disconnected.
      try {
        await deviceController.startAudioInput(null);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
    });

    it('releases all previously-acquired audio streams', async () => {
      const stringDeviceIds: AudioInputDevice[] = [
        'device-id-1',
        'device-id-2',
        'device-id-3',
        'device-id-4',
      ];

      // @ts-ignore
      const spy = sinon.spy(deviceController, 'stopTracksAndRemoveCallbacks');
      await deviceController.startAudioInput(stringDeviceIds[0]);
      await deviceController.startAudioInput(stringDeviceIds[1]);
      await deviceController.startAudioInput(stringDeviceIds[2]);
      await deviceController.startAudioInput(stringDeviceIds[3]);

      expect(spy.callCount).to.equal(3);
    });

    it('reuse existing device if passing in the same device id', async () => {
      domMockBehavior.enumerateDeviceList = [
        getMediaDeviceInfo('deviceId1', 'audioinput', 'label', 'group-id-1'),
        getMediaDeviceInfo('deviceId2', 'audioinput', 'label', 'group-id-2'),
      ];
      domMockBehavior.mediaStreamTrackSettings = {
        deviceId: 'deviceId1',
        groupId: 'group-id-1',
      };
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      deviceController = new DefaultDeviceController(logger);
      await deviceController.listAudioInputDevices();
      const spy = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      try {
        await deviceController.startAudioInput('deviceId1');
        await deviceController.startAudioInput('deviceId1');
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(spy.calledOnce).to.be.true;
    });

    it('do not reuse existing device if passing in the same device constraint', async () => {
      domMockBehavior.enumerateDeviceList = [
        getMediaDeviceInfo('deviceId1', 'audioinput', 'label', 'group-id-1'),
        getMediaDeviceInfo('deviceId12', 'audioinput', 'label', 'group-id-2'),
      ];
      domMockBehavior.mediaStreamTrackSettings = {
        deviceId: 'deviceId1',
        groupId: 'group-id-1',
      };
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      deviceController = new DefaultDeviceController(logger);
      await deviceController.listAudioInputDevices();
      const spy = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      const constraints: MediaTrackConstraints = {
        deviceId: ['deviceId1', 'deviceId2'],
        sampleRate: 44100,
      };
      try {
        await deviceController.startAudioInput(constraints);
        await deviceController.startAudioInput(constraints);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(spy.calledTwice).to.be.true;
    });

    it('reuse existing device if groupId is not available', async () => {
      domMockBehavior.browserName = 'samsung';
      domMockBehavior.enumerateDeviceList = [
        getMediaDeviceInfo('deviceId1', 'audioinput', 'label', ''),
        getMediaDeviceInfo('deviceId12', 'audioinput', 'label', ''),
      ];
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      deviceController = new DefaultDeviceController(logger);
      await deviceController.listAudioInputDevices();
      const spy = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      try {
        await deviceController.startAudioInput('deviceId1');
        await deviceController.startAudioInput('deviceId1');
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(spy.calledOnce).to.be.true;
    });
  });

  describe('startVideoInput', () => {
    it('chooses no device', async () => {
      const device: VideoInputDevice = null;
      try {
        await deviceController.startVideoInput(device);
      } catch (e) {
        throw new Error('This line should not be reached');
      }
    });

    it('pass undefined device', async () => {
      try {
        const logSpy = sinon.spy(logger, 'error');
        await deviceController.startVideoInput(undefined);
        expect(logSpy.calledOnce);
        logSpy.restore();
      } catch (e) {
        throw new Error('This line should not be reached');
      }
    });

    it('chooses the device by browser', async () => {
      try {
        await deviceController.startVideoInput(stringDeviceId);
      } catch (e) {
        throw new Error('This line should not be reached');
      }
    });

    it('chooses the device by user', async () => {
      domMockBehavior.asyncWaitMs = 1500;
      try {
        const promise = deviceController.startVideoInput(stringDeviceId);
        await clock.tickAsync(1500);
        await promise;
      } catch (e) {
        throw new Error('This line should not be reached');
      }
    });

    it('chooses the device as a media stream', async () => {
      const spy = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      const device: VideoInputDevice = getMediaStreamDevice('device-id');
      await deviceController.startVideoInput(device);
      const stream = await deviceController.acquireVideoInputStream();
      expect(stream).to.equal(device);
      expect(spy.notCalled).to.be.true;
    });

    it('releases an old stream video tracks', async () => {
      const firstStream = await deviceController.startVideoInput(stringDeviceId);
      await deviceController.startVideoInput('new-device-id');
      expect(firstStream.getVideoTracks()[0].readyState).to.equal('ended');
    });

    it('Send selected video input change event', async () => {
      let videoStreamPromise = addVideoStreamObserver();
      const stream1 = await deviceController.startVideoInput(stringDeviceId);
      await tick(clock, 0);
      const obsreverStream1 = await videoStreamPromise;
      expect(obsreverStream1).to.deep.equal(stream1);

      videoStreamPromise = addVideoStreamObserver();
      const stream2 = await deviceController.startVideoInput('new-device-id');
      await tick(clock, 0);
      const observerStream2 = await videoStreamPromise;
      expect(observerStream2).to.not.deep.equal(stream1);
      expect(observerStream2).to.deep.equal(stream2);
    });

    it('Does not send video input change event if not implemented', async () => {
      const observer = {
        audioInputDidChange(_audioStream: MediaStream | undefined): void {},
      };

      deviceController.addMediaStreamBrokerObserver(observer);
      try {
        const videoStream = await deviceController.startVideoInput(stringDeviceId);
        await tick(clock, 100);
        expect(videoStream).to.not.be.undefined;
      } catch (e) {
        throw new Error('This line should not be reached.');
      } finally {
        deviceController.removeMediaStreamBrokerObserver(observer);
      }
    });

    it('denies the permission by browser', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.PermissionDeniedError;
      domMockBehavior.asyncWaitMs = 100; // < 500ms = browser denial
      const handleEventSpy = sinon.spy(deviceController.eventController, 'publishEvent');
      try {
        const promise = deviceController.startVideoInput(stringDeviceId);
        await clock.tickAsync(100);
        await promise;
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e.message).to.include('Permission denied by browser');
      }
      expect(handleEventSpy.called).to.be.true;
    });

    it('denies the permission by user', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.PermissionDeniedError;
      domMockBehavior.asyncWaitMs = 1500;
      const handleEventSpy = sinon.spy(deviceController.eventController, 'publishEvent');
      try {
        const promise = deviceController.startVideoInput(stringDeviceId);
        await clock.tickAsync(1500);
        await promise;
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e.message).to.include('Permission denied by user');
      }
      expect(handleEventSpy.called).to.be.true;
    });

    it('can fail to choose VideoTransformDevice when permission is denied', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.PermissionDeniedError;
      domMockBehavior.asyncWaitMs = 1500;
      const processor = new NoOpVideoFrameProcessor();
      const device = new DefaultVideoTransformDevice(logger, stringDeviceId, [processor]);
      try {
        const promise = deviceController.startVideoInput(device);
        await clock.tickAsync(1500);
        await promise;
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e.message).to.include('Permission denied by user');
      }
    });

    it('can choose same VideoTransformDevice twice', async () => {
      domMockBehavior.getUserMediaSucceeds = true;
      const mockVideoStream = new MediaStream();
      // @ts-ignore
      mockVideoStream.id = 'sample';
      // @ts-ignore
      const mockVideoTrack = new MediaStreamTrack('test', 'video');
      mockVideoStream.addTrack(mockVideoTrack);
      domMockBehavior.createElementCaptureStream = mockVideoStream;
      domMockBehavior.mediaStreamTrackSettings = {
        width: 0,
        height: 0,
        deviceId: 'test-same-device',
        facingMode: 'user',
      };
      const processor = new NoOpVideoFrameProcessor();

      let videoStreamPromise = addVideoStreamObserver();

      const stream1 = await deviceController.startVideoInput('test-same-device');
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream1);

      videoStreamPromise = addVideoStreamObserver();
      const device = new DefaultVideoTransformDevice(logger, 'test-same-device', [processor]);
      const stream2 = await deviceController.startVideoInput(device);
      await tick(clock, 0);

      expect(await videoStreamPromise).to.deep.equal(stream2);
      expect(stream1).to.not.deep.equal(stream2);
      // @ts-ignore
      expect(deviceController.chosenVideoTransformDevice).to.eq(device);

      // choose the same device
      videoStreamPromise = addVideoStreamObserver();
      const stream3 = await deviceController.startVideoInput(device);
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream3);
      expect(stream2).to.deep.equal(stream3);
      // @ts-ignore
      expect(deviceController.chosenVideoTransformDevice).to.eq(device);

      videoStreamPromise = addVideoStreamObserver();
      await deviceController.stopVideoInput();
      await tick(clock, 0);
      expect(await videoStreamPromise).to.be.undefined;
      await device.stop();
    });

    it('does not reuse existing stream if two video streams without IDs are selected within a video transform', async () => {
      const t1 = new MediaStreamTrack() as StoppableMediaStreamTrack;
      const t2 = new MediaStreamTrack() as StoppableMediaStreamTrack;

      // Make them synthetic streams with no device ID.
      t1.setStreamDeviceID(undefined);
      t2.setStreamDeviceID(undefined);

      const s1 = new MockMediaStream([t1]);
      const s2 = new MockMediaStream([t2]);

      // Otherwise the media stream will be ignored.
      s1.active = true;
      s2.active = true;

      const processor1 = new NoOpVideoFrameProcessor();
      const processor2 = new NoOpVideoFrameProcessor();
      const transform1 = new DefaultVideoTransformDevice(logger, s1 as unknown as MediaStream, [
        processor1,
      ]);
      const transform2 = new DefaultVideoTransformDevice(logger, 'default', [processor2]);

      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      deviceController = new DefaultDeviceController(logger);
      const spy = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      try {
        await deviceController.startVideoInput(transform1);
        await deviceController.startVideoInput(transform2);
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
      expect(spy.calledOnce).to.be.true;
      expect(s1.getTracks()[0].readyState).to.equal('ended');
      expect(s2.getTracks()[0].readyState).to.equal('live');

      await transform1.stop();
      await transform2.stop();
    });

    it('can replace the local video for VideoTransformDevice', async () => {
      setupMockCaptureStream();

      let videoStreamPromise = addVideoStreamObserver();
      const stream1 = await deviceController.startVideoInput(stringDeviceId);
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream1);

      const processor = new NoOpVideoFrameProcessor();
      const device = new DefaultVideoTransformDevice(logger, stringDeviceId, [processor]);

      videoStreamPromise = addVideoStreamObserver();
      const stream2 = await deviceController.startVideoInput(device);
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream2);
      expect(stream2).to.not.be.undefined;
      expect(stream2).to.not.deep.equal(stream1);

      await deviceController.stopVideoInput();
      await device.stop();
    });

    it('can choose media stream as device then choose VideoTransformDevice without audio video controller', async () => {
      domMockBehavior.getUserMediaSucceeds = true;
      const mockVideoStream = new MediaStream();
      // @ts-ignore
      mockVideoStream.active = true;
      // @ts-ignore
      mockVideoStream.id = 'sample';
      // @ts-ignore
      const mockVideoTrack = new MediaStreamTrack('test', 'video');
      mockVideoStream.addTrack(mockVideoTrack);
      domMockBehavior.createElementCaptureStream = mockVideoStream;
      await deviceController.startVideoInput(mockVideoStream);
      const processor = new NoOpVideoFrameProcessor();
      const device = new DefaultVideoTransformDevice(logger, mockVideoStream, [processor]);
      await deviceController.startVideoInput(device);

      await deviceController.stopVideoInput();
      await device.stop();
    });

    it('can switch between VideoTransformDevice', async () => {
      domMockBehavior.mediaStreamTrackSettings = {
        width: 0,
        height: 0,
        deviceId: 'test-same-device',
        facingMode: 'user',
      };
      setupMockCaptureStream();

      let videoStreamPromise = addVideoStreamObserver();
      const stream1 = await deviceController.startVideoInput('test');
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream1);

      const processor = new NoOpVideoFrameProcessor();
      const device = new DefaultVideoTransformDevice(logger, 'test-different-device', [processor]);
      videoStreamPromise = addVideoStreamObserver();
      const stream2 = await deviceController.startVideoInput(device);
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream2);
      expect(stream2).to.not.be.undefined;
      expect(stream2).to.not.deep.equal(stream1);

      await device.stop();
    });

    it('can reuse the same stream for VideoTransformDevice', async () => {
      domMockBehavior.mediaStreamTrackSettings = {
        width: 0,
        height: 0,
        deviceId: 'test-same-device',
        facingMode: 'user',
      };
      setupMockCaptureStream();
      const spy = sinon.spy(navigator.mediaDevices, 'getUserMedia');

      let videoStreamPromise = addVideoStreamObserver();
      const stream1 = await deviceController.startVideoInput('test-same-device');
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream1);

      const processor = new NoOpVideoFrameProcessor();
      const device = new DefaultVideoTransformDevice(logger, 'test-same-device', [processor]);
      videoStreamPromise = addVideoStreamObserver();
      const stream2 = await deviceController.startVideoInput(device);
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream2);
      expect(stream2).to.not.be.undefined;
      expect(stream2).to.not.deep.equal(stream1);

      await device.stop();
      expect(spy.calledOnce).to.equal(true);
    });

    it('fail to reuse the same stream for VideoTransformDevice if deviceId is not available ', async () => {
      domMockBehavior.mediaStreamTrackSettings = {
        width: 0,
        height: 0,
        deviceId: '',
        facingMode: 'user',
      };
      setupMockCaptureStream();
      const spy = sinon.spy(navigator.mediaDevices, 'getUserMedia');

      let videoStreamPromise = addVideoStreamObserver();
      const stream1 = await deviceController.startVideoInput('test-same-device');
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream1);

      const processor = new NoOpVideoFrameProcessor();
      const device = new DefaultVideoTransformDevice(logger, 'test-same-device', [processor]);
      videoStreamPromise = addVideoStreamObserver();
      const stream2 = await deviceController.startVideoInput(device);
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream2);
      expect(stream2).to.not.be.undefined;
      expect(stream2).to.not.deep.equal(stream1);

      await device.stop();
      expect(spy.calledTwice).to.equal(true);
    });

    it('do not reuse the same stream for VideoTransformDevice if multiple device constraints', async () => {
      domMockBehavior.mediaStreamTrackSettings = {
        width: 0,
        height: 0,
        deviceId: 'device-id-1',
        facingMode: 'user',
      };
      setupMockCaptureStream();
      const spy = sinon.spy(navigator.mediaDevices, 'getUserMedia');

      const constraints: MediaTrackConstraints = {
        deviceId: ['device-id-1', 'device-id-2'],
        sampleRate: 44100,
      };
      let videoStreamPromise = addVideoStreamObserver();
      const stream1 = await deviceController.startVideoInput(constraints);
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream1);

      const processor = new NoOpVideoFrameProcessor();
      const device = new DefaultVideoTransformDevice(logger, constraints, [processor]);
      videoStreamPromise = addVideoStreamObserver();
      const stream2 = await deviceController.startVideoInput(device);
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream2);
      expect(stream2).to.not.be.undefined;
      expect(stream2).to.not.deep.equal(stream1);

      await device.stop();
      expect(spy.calledTwice).to.equal(true);
    });

    it('Can switch to non-transform device from transform device', async () => {
      domMockBehavior.mediaStreamTrackSettings = {
        width: 0,
        height: 0,
        deviceId: 'test-same-device',
        facingMode: 'user',
      };
      setupMockCaptureStream();

      const processor = new NoOpVideoFrameProcessor();
      const device = new DefaultVideoTransformDevice(logger, 'test-different-device', [processor]);
      let videoStreamPromise = addVideoStreamObserver();
      const spy = sinon.spy(device, 'onOutputStreamDisconnect');
      const stream1 = await deviceController.startVideoInput(device);
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream1);
      expect(stream1).to.not.be.undefined;

      videoStreamPromise = addVideoStreamObserver();
      const stream2 = await deviceController.startVideoInput('test');
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream2);
      expect(stream2).to.not.be.undefined;
      expect(stream2).to.not.deep.equal(stream1);
      expect(spy.calledOnce).to.be.true;

      await device.stop();
    });

    it('republishes the output of the chosen video transform device when its track changes', async () => {
      domMockBehavior.getUserMediaSucceeds = true;
      setupMockCaptureStream();
      const device = new DefaultVideoTransformDevice(logger, 'test-device', [
        new NoOpVideoFrameProcessor(),
      ]);
      let videoStreamPromise = addVideoStreamObserver();
      await deviceController.startVideoInput(device);
      await tick(clock, 0);
      await videoStreamPromise;

      videoStreamPromise = addVideoStreamObserver();
      // @ts-ignore
      device.pipe.outputTrackDidChange();
      await tick(clock, 0);
      expect(await videoStreamPromise).to.equal(device.outputMediaStream);

      await deviceController.startVideoInput('test');
      await tick(clock, 0);
      const observer = { videoInputDidChange: sinon.stub() };
      deviceController.addMediaStreamBrokerObserver(observer);
      // @ts-ignore
      device.pipe.outputTrackDidChange();
      await tick(clock, 0);
      expect(observer.videoInputDidChange.called).to.be.false;
      await device.stop();
    });

    it('sets the output track callback of a video transform device when it is chosen, not when it is reselected', async () => {
      domMockBehavior.getUserMediaSucceeds = true;
      setupMockCaptureStream();
      const device = new DefaultVideoTransformDevice(logger, 'test-device', [
        new NoOpVideoFrameProcessor(),
      ]);
      const passEventController = sinon.spy(device, 'passEventControllerToProcessors');
      const setCallback = sinon.spy(device, 'setOutputTrackDidChangeCallback');
      await deviceController.startVideoInput(device);
      await tick(clock, 0);
      await deviceController.startVideoInput(device);
      await tick(clock, 0);

      expect(passEventController.calledTwice).to.be.true;
      expect(setCallback.calledOnce).to.be.true;
      const videoStreamPromise = addVideoStreamObserver();
      // @ts-ignore
      device.pipe.outputTrackDidChange();
      await tick(clock, 0);
      expect(await videoStreamPromise).to.equal(device.outputMediaStream);
      await device.stop();
    });
  });

  describe('handleGetUserMediaError', () => {
    it('NotReadableError', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.NotReadableError;

      try {
        await deviceController.startVideoInput(stringDeviceId);
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e).to.be.instanceof(NotReadableError);
        expect(e.name).to.be.equal('NotReadableError');
      }
    });

    it('TrackStartError', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.TrackStartError;

      try {
        await deviceController.startVideoInput(stringDeviceId);
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e).to.be.instanceof(NotReadableError);
        expect(e.name).to.be.equal('NotReadableError');
      }
    });

    it('NotFoundError', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.NotFoundError;

      try {
        await deviceController.startVideoInput(stringDeviceId);
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e).to.be.instanceof(NotFoundError);
        expect(e.name).to.be.equal('NotFoundError');
        expect(e.message).to.not.equal('This line should not be reached');
      }
    });

    it('DevicesNotFoundError', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.DevicesNotFoundError;

      try {
        await deviceController.startVideoInput(stringDeviceId);
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e).to.be.instanceof(NotFoundError);
        expect(e.name).to.be.equal('NotFoundError');
        expect(e.message).to.not.equal('This line should not be reached');
      }
    });

    it('NotAllowedError', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.TrackStartError;

      try {
        await deviceController.startVideoInput(stringDeviceId);
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e).to.be.instanceof(NotReadableError);
        expect(e.name).to.be.equal('NotReadableError');
        expect(e.message).to.not.equal('This line should not be reached');
      }
    });

    it('OverconstrainedError', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.OverconstrainedError;
      try {
        await deviceController.startVideoInput(stringDeviceId);
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e).to.be.instanceof(OverconstrainedError);
        expect(e.name).to.be.equal('OverconstrainedError');
        expect(e.message).to.not.equal('This line should not be reached');
      }
    });

    it('ConstraintNotSatisfiedError', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.ConstraintNotSatisfiedError;

      try {
        await deviceController.startVideoInput(stringDeviceId);
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e).to.be.instanceof(OverconstrainedError);
        expect(e.name).to.be.equal('OverconstrainedError');
        expect(e.message).to.not.equal('This line should not be reached');
      }
    });

    it('TypeError', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.TypeError;

      try {
        await deviceController.startVideoInput(stringDeviceId);
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e).to.be.instanceof(TypeError);
        expect(e.name).to.be.equal('TypeError');
        expect(e.message).to.not.equal('This line should not be reached');
      }
    });

    it('AbortError', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.AbortError;

      try {
        await deviceController.startVideoInput(stringDeviceId);
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e).to.be.instanceof(GetUserMediaError);
        expect(e.name).to.be.equal('GetUserMediaError');
        expect(e.message).to.not.equal('This line should not be reached');
      }
    });

    it('SomeOtherError', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.Failure;
      try {
        await deviceController.startVideoInput(stringDeviceId);
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e).to.be.instanceof(GetUserMediaError);
        expect(e.name).to.be.equal('GetUserMediaError');
        expect(e.message).to.not.equal('This line should not be reached');
      }
    });

    it('GetUserMediaError', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaSucceedsOnlyWithConstraints = {};
      domMockBehavior.getUserMediaResult = UserMediaState.GetUserMediaError;
      try {
        await deviceController.startVideoInput(stringDeviceId);
        throw new Error('This line should not be reached');
      } catch (e) {
        expect(e).to.be.instanceof(GetUserMediaError);
        expect(e.name).to.be.equal('GetUserMediaError');
        expect(e.message).to.include('Error fetching device.');
      }
    });
  });

  describe('getUserMedia failures', () => {
    it('receives the unknown error message if the error does not exist', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaError = null;
      eventController.addObserver({
        eventDidReceive(name: EventName, attributes: EventAttributes): void {
          expect(name).to.equal('audioInputFailed');
          expect(attributes.audioInputErrorMessage).includes('UnknownError');
        },
      });
      await expect(deviceController.startAudioInput(stringDeviceId)).to.be.rejectedWith(
        'Error fetching device.'
      );
    });

    it('receives the error name and the message', async () => {
      const errorMessage = 'Permission denied';
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaError = new MockError('NotAllowedError', errorMessage);
      domMockBehavior.asyncWaitMs = 100; // < 500ms = browser denial
      eventController.addObserver({
        eventDidReceive(name: EventName, attributes: EventAttributes): void {
          expect(name).to.equal('audioInputFailed');
          expect(attributes.audioInputErrorMessage).includes(errorMessage);
          expect(attributes.audioInputErrorMessage).includes('NotAllowedError');
        },
      });
      const promise = deviceController.startAudioInput(stringDeviceId);
      await clock.tickAsync(100);
      await expect(promise).to.be.rejectedWith('Permission denied by browser');
    });

    it('receives the error name only if the message is empty', async () => {
      const errorMessage = '';
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaError = new MockError('NotAllowedError', errorMessage);
      domMockBehavior.asyncWaitMs = 100; // < 500ms = browser denial
      eventController.addObserver({
        eventDidReceive(name: EventName, attributes: EventAttributes): void {
          expect(name).to.equal('audioInputFailed');
          expect(attributes.audioInputErrorMessage).to.equal('NotAllowedError');
        },
      });
      const promise = deviceController.startAudioInput(stringDeviceId);
      await clock.tickAsync(100);
      await expect(promise).to.be.rejectedWith('Permission denied by browser');
    });

    it('receives the error message only if the error name is empty', async () => {
      const errorMessage = 'Permission denied';
      const error = new MockError('NotAllowedError', errorMessage);
      error.name = '';
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaError = error;
      eventController.addObserver({
        eventDidReceive(name: EventName, attributes: EventAttributes): void {
          expect(name).to.equal('audioInputFailed');
          expect(attributes.audioInputErrorMessage).includes(errorMessage);
        },
      });
      await expect(deviceController.startAudioInput(stringDeviceId)).to.be.rejectedWith(
        'Error fetching device.'
      );
    });

    it('receives the unknown error message if the error does not have name or message', async () => {
      domMockBehavior.getUserMediaSucceeds = false;
      const error = new Error();
      error.name = '';
      domMockBehavior.getUserMediaError = error;
      eventController.addObserver({
        eventDidReceive(name: EventName, attributes: EventAttributes): void {
          expect(name).to.equal('audioInputFailed');
          expect(attributes.audioInputErrorMessage).includes('UnknownError');
        },
      });
      await expect(deviceController.startAudioInput(stringDeviceId)).to.be.rejectedWith(
        'Error fetching device.'
      );
    });
  });

  describe('Fallback with minimal constraints', () => {
    it('retry successfully with OverconstrainedError when there are more than one device', async () => {
      const logSpy = sinon.spy(logger, 'error');
      const gUM = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      const constraints = { video: { deviceId: { exact: stringDeviceId } } };
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaSucceedsOnlyWithConstraints = constraints;
      domMockBehavior.getUserMediaResult = UserMediaState.OverconstrainedError;
      const stream = await deviceController.startVideoInput(stringDeviceId);
      expect(stream).to.not.be.undefined;
      expect(gUM.args.length).to.equal(2);
      expect(gUM.args[1][0]).to.deep.equal(constraints);
      expect(logSpy.args.length).to.equal(2);
      expect(logSpy.args[0][0]).to.contain('failed to get video device for constraints');
      expect(logSpy.args[1][0]).to.contain('Over-constrained by constraint');
      logSpy.restore();
      gUM.restore();
    });

    it('retry successfully with OverconstrainedError when there is one device', async () => {
      domMockBehavior.enumerateDeviceList = [
        getMediaDeviceInfo('deviceId1', 'videoinput', '', 'group-id-1'),
      ];
      const logSpy = sinon.spy(logger, 'error');
      const gUM = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      const constraints = { video: true };
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaSucceedsOnlyWithConstraints = constraints;
      domMockBehavior.getUserMediaResult = UserMediaState.OverconstrainedError;
      await deviceController.listVideoInputDevices();
      const stream = await deviceController.startVideoInput(stringDeviceId);
      expect(stream).to.not.be.undefined;
      expect(gUM.args.length).to.equal(3); // The first GetUserMedia call is device label trigger
      expect(gUM.args[2][0]).to.deep.equal(constraints);
      expect(logSpy.args.length).to.equal(2);
      expect(logSpy.args[0][0]).to.contain('failed to get video device for constraints');
      expect(logSpy.args[1][0]).to.contain('Over-constrained by constraint');
      logSpy.restore();
      gUM.restore();
    });

    it('Can failed twice', async () => {
      const logSpy = sinon.spy(logger, 'error');
      const gUM = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      let error;
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.OverconstrainedError;
      try {
        await deviceController.startVideoInput(stringDeviceId);
      } catch (e) {
        error = e;
      }
      expect(gUM.args.length).to.equal(2);
      expect(gUM.args[1][0]).to.deep.equal({ video: { deviceId: { exact: stringDeviceId } } });
      expect(logSpy.args.length).to.equal(3);
      expect(logSpy.args[0][0]).to.contain('failed to get video device for constraints');
      expect(logSpy.args[1][0]).to.contain('Over-constrained by constraint');
      expect(logSpy.args[2][0]).to.contain('failed to get video device for constraints');
      expect(error).to.be.instanceof(OverconstrainedError);
      expect(error.name).to.be.equal('OverconstrainedError');
      logSpy.restore();
      gUM.restore();
    });

    it('Do not fallback if the original constraint is already minimal', async () => {
      const logSpy = sinon.spy(logger, 'error');
      const gUM = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      let error;
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.OverconstrainedError;
      try {
        await deviceController.startVideoInput({ deviceId: { exact: stringDeviceId } });
      } catch (e) {
        error = e;
      }
      expect(gUM.args.length).to.equal(1);
      expect(logSpy.args.length).to.equal(2);
      expect(logSpy.args[0][0]).to.contain('failed to get video device for constraints');
      expect(logSpy.args[1][0]).to.contain('Over-constrained by constraint');
      expect(error).to.be.instanceof(OverconstrainedError);
      expect(error.name).to.be.equal('OverconstrainedError');
      logSpy.restore();
      gUM.restore();
    });

    it('Do not fallback if not enabled in constructor', async () => {
      deviceController = new DefaultDeviceController(logger, {
        useMediaConstraintsFallback: false,
      });
      const logSpy = sinon.spy(logger, 'error');
      const gUM = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      let error;
      domMockBehavior.getUserMediaSucceeds = false;
      domMockBehavior.getUserMediaResult = UserMediaState.OverconstrainedError;
      try {
        await deviceController.startVideoInput(stringDeviceId);
      } catch (e) {
        error = e;
      }
      expect(gUM.args.length).to.equal(1);
      expect(logSpy.args.length).to.equal(2);
      expect(logSpy.args[0][0]).to.contain('failed to get video device for constraints');
      expect(logSpy.args[1][0]).to.contain('Over-constrained by constraint');
      expect(error).to.be.instanceof(OverconstrainedError);
      expect(error.name).to.be.equal('OverconstrainedError');
      logSpy.restore();
      gUM.restore();
    });
  });

  describe('Samsung Internet browser', () => {
    it('chooses audio and video devices without error', async () => {
      domMockBehavior.browserName = 'samsung';
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      deviceController = new DefaultDeviceController(logger);
      domMockBehavior.enumerateDeviceList = [
        getMediaDeviceInfo('1234', 'videoinput', 'label', 'group-id-1'),
        getMediaDeviceInfo('1234', 'audioinput', 'label', 'group-id-2'),
      ];
      try {
        await deviceController.startAudioInput('1234');
        await deviceController.startVideoInput('1234');
      } catch (e) {
        throw new Error('This line should not be reached.');
      }
    });
  });

  describe('stopAudioInput', () => {
    it('stop current audio device', async () => {
      let audioStreamPromise = addAudioStreamObserver();
      const stream = await deviceController.startAudioInput('abcdef');
      await tick(clock, 0);
      expect(stream.getAudioTracks().length).to.equal(1);
      expect(await audioStreamPromise).to.deep.equal(stream);
      const track = stream.getAudioTracks()[0];
      const spyStopTrack = sinon.spy(track, 'stop');
      const spyRemoveListener = sinon.spy(track, 'removeEventListener');
      audioStreamPromise = addAudioStreamObserver();
      await deviceController.stopAudioInput();
      await tick(clock, 0);
      expect(await audioStreamPromise).to.be.undefined;
      expect(spyStopTrack.calledOnce).to.be.true;
      expect(spyRemoveListener.calledWith('ended')).to.be.true;
      expect(spyRemoveListener.calledWith('mute')).to.be.true;
      expect(spyRemoveListener.calledWith('unmute')).to.be.true;
      // @ts-ignore
      expect(track.listeners['ended'].length).to.equal(0);
    });

    it('stop current audio transform device', async () => {
      enableWebAudio(true);
      const gUM = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      const tf = new MockNodeTransformDevice('abdef', 1);
      const startPromise = deviceController.startAudioInput(tf);
      await clock.tickAsync(1); // Advance clock for MockNodeTransformDevice delay
      const stream = await startPromise;
      await tick(clock, 0);
      expect(stream).to.not.be.undefined;
      const innerStream = await gUM.returnValues.pop();
      const track = innerStream.getAudioTracks()[0];
      // @ts-ignore
      expect(deviceController.audioInputSourceNode).to.not.be.undefined;
      expect(innerStream.getAudioTracks().length).to.equal(1);
      // @ts-ignore
      expect(track.listeners['ended'].length).to.equal(1);

      const spyStopTrack = sinon.spy(track, 'stop');
      const spyRemoveListener = sinon.spy(track, 'removeEventListener');

      const audioStreamPromise = addAudioStreamObserver();
      await deviceController.stopAudioInput();
      await tick(clock, 0);
      expect(await audioStreamPromise).to.be.undefined;
      expect(spyStopTrack.calledOnce).to.be.true;
      expect(spyRemoveListener.calledWith('ended')).to.be.true;
      expect(spyRemoveListener.calledWith('mute')).to.be.true;
      expect(spyRemoveListener.calledWith('unmute')).to.be.true;

      // @ts-ignore
      expect(deviceController.audioInputSourceNode).to.be.undefined;
      // @ts-ignore
      expect(track.listeners['ended'].length).to.equal(0);
    });

    it("disconnects the audio input source node, not the given stream's tracks", async () => {
      enableWebAudio(true);
      const stream = await deviceController.startAudioInput(stringDeviceId);

      // If the web audio is disabled, it stops only the input tracks --
      // the output comes from a MediaStreamDestinationNode.

      // @ts-ignore
      const getInputTracks = sinon.spy(deviceController.activeDevices['audio'].stream, 'getTracks');
      const getOutputTracks = sinon.spy(stream, 'getTracks');

      await deviceController.stopAudioInput();
      expect(getOutputTracks.called).to.be.false;
      expect(getInputTracks.called).to.be.true;
    });

    it('idempotently releases transform devices', async () => {
      deviceController = new DefaultDeviceController(logger, { enableWebAudio: true });

      const transform = new MockNodeTransformDevice('default');
      await deviceController.startAudioInput(transform);

      deviceController.stopAudioInput();
      deviceController.stopAudioInput();
    });
  });

  describe('stopVideoInput', () => {
    it('stop current video device', async () => {
      let videoStreamPromise = addVideoStreamObserver();
      const stream = await deviceController.startVideoInput('abcdef');
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream);
      expect(stream.getVideoTracks().length).to.equal(1);
      const track = stream.getVideoTracks()[0];
      const spyStopTrack = sinon.spy(track, 'stop');
      const spyRemoveListener = sinon.spy(track, 'removeEventListener');
      videoStreamPromise = addVideoStreamObserver();
      await deviceController.stopVideoInput();
      await tick(clock, 0);
      expect(await videoStreamPromise).to.be.undefined;
      expect(spyStopTrack.calledOnce).to.be.true;
      expect(spyRemoveListener.calledWith('ended')).to.be.true;
      expect(spyRemoveListener.calledWith('mute')).to.be.false;
      expect(spyRemoveListener.calledWith('unmute')).to.be.false;
      // @ts-ignore
      expect(track.listeners['ended'].length).to.equal(0);
    });

    it('stop current video transform device', async () => {
      setupMockCaptureStream();
      const gUM = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      const device = new DefaultVideoTransformDevice(logger, stringDeviceId, [
        new NoOpVideoFrameProcessor(),
      ]);
      let videoStreamPromise = addVideoStreamObserver();
      const stream = await deviceController.startVideoInput(device);
      await tick(clock, 0);
      expect(stream).to.not.be.undefined;
      expect(await videoStreamPromise).to.deep.equal(stream);
      const innerStream = await gUM.returnValues.pop();
      const track = innerStream.getVideoTracks()[0];
      expect(innerStream.getAudioTracks().length).to.equal(1);
      // @ts-ignore
      expect(track.listeners['ended'].length).to.equal(1);

      const spyStopTrack = sinon.spy(track, 'stop');
      const spyRemoveListener = sinon.spy(track, 'removeEventListener');

      videoStreamPromise = addVideoStreamObserver();
      await deviceController.stopVideoInput();
      await tick(clock, 0);
      expect(await videoStreamPromise).to.be.undefined;
      expect(spyStopTrack.called).to.be.true;
      expect(spyRemoveListener.calledWith('ended')).to.be.true;
      expect(spyRemoveListener.calledWith('mute')).to.be.false;
      expect(spyRemoveListener.calledWith('unmute')).to.be.false;
      // @ts-ignore
      expect(track.listeners['ended'].length).to.equal(0);
    });

    it('Sending videoInputDidChange with undefined if calling stopVideoInput', async () => {
      const videoStreamPromise = addVideoStreamObserver();
      await deviceController.stopVideoInput();
      await tick(clock, 0);
      expect(await videoStreamPromise).to.be.undefined;
    });
  });

  describe('Handling of multiple input calls', () => {
    it('calling stop after start will stop the video input stream', async () => {
      const callbackVideoStreams: Array<MediaStream | undefined> = [];
      const observer = {
        videoInputDidChange(videoStream: MediaStream | undefined): void {
          callbackVideoStreams.push(videoStream);
        },
      };
      deviceController.addMediaStreamBrokerObserver(observer);
      deviceController.startVideoInput(stringDeviceId);
      deviceController.stopVideoInput();
      await tick(clock, 100);
      expect(callbackVideoStreams.length).to.eq(2);
      expect(callbackVideoStreams[0]).to.not.be.undefined;
      expect(callbackVideoStreams[1]).to.be.undefined;
      deviceController.removeMediaStreamBrokerObserver(observer);
    });

    it('calling start video input multiple times will result in multiple different streams', async () => {
      const callbackVideoStreams: Array<MediaStream | undefined> = [];
      const observer = {
        videoInputDidChange(videoStream: MediaStream | undefined): void {
          callbackVideoStreams.push(videoStream);
        },
      };
      deviceController.addMediaStreamBrokerObserver(observer);
      const stringDeviceIds: Device[] = [
        'device-id-1',
        'device-id-2',
        'device-id-3',
        'device-id-4',
      ];
      deviceController.startVideoInput(stringDeviceIds[0]);
      deviceController.startVideoInput(stringDeviceIds[1]);
      deviceController.startVideoInput(stringDeviceIds[2]);
      deviceController.startVideoInput(stringDeviceIds[3]);
      await tick(clock, 100);
      expect(callbackVideoStreams.length).to.eq(4);
      // @ts-ignore
      expect(callbackVideoStreams[0].constraints.video.deviceId.exact).to.eq(stringDeviceIds[0]);
      // @ts-ignore
      expect(callbackVideoStreams[1].constraints.video.deviceId.exact).to.eq(stringDeviceIds[1]);
      // @ts-ignore
      expect(callbackVideoStreams[2].constraints.video.deviceId.exact).to.eq(stringDeviceIds[2]);
      // @ts-ignore
      expect(callbackVideoStreams[3].constraints.video.deviceId.exact).to.eq(stringDeviceIds[3]);
      deviceController.removeMediaStreamBrokerObserver(observer);
    });
  });

  describe('chooseAudioOutputDevice', () => {
    it('does not bind the audio device if no audio-video is bound', async () => {
      const spy = sinon.spy(audioVideoController.audioMixController, 'bindAudioDevice');
      await deviceController.chooseAudioOutput(stringDeviceId);
      expect(spy.called).to.be.false;
    });

    it('publish audioOutputDidChange', async () => {
      domMockBehavior.enumerateDeviceList = [
        getMediaDeviceInfo(stringDeviceId, null, 'label'),
        getMediaDeviceInfo(stringDeviceId, 'audiooutput', 'label'),
      ];
      const audioOutputPromise = addAudioOutputObserver();
      await deviceController.listAudioOutputDevices();
      await deviceController.chooseAudioOutput(stringDeviceId);
      await tick(clock, 0);

      const device = await audioOutputPromise;
      // @ts-ignore
      expect(device.deviceId).to.equal(stringDeviceId);
    });

    it('publish audioOutputDidChange for null device', async () => {
      const audioOutputPromise = addAudioOutputObserver();
      await deviceController.listAudioOutputDevices();
      await deviceController.chooseAudioOutput(null);
      await tick(clock, 0);
      expect(await audioOutputPromise).to.be.null;
    });

    it('Does not publish audioOutputDidChange if not implemented', async () => {
      const observer = {
        audioInputDidChange(_audioStream: MediaStream | undefined): void {},
      };

      deviceController.addMediaStreamBrokerObserver(observer);
      await deviceController.chooseAudioOutput(null);
    });
  });

  describe('acquire input streams', () => {
    it('acquires a stream if no active audio input exists', async () => {
      // Creates an empty audio device with null constraints
      const stream = await deviceController.acquireAudioInputStream();
      expect(stream).to.exist;
    });

    it('acquires the existing audio input stream', async () => {
      const device: AudioInputDevice = getMediaStreamDevice('device-id');
      await deviceController.startAudioInput(device);
      const stream = await deviceController.acquireAudioInputStream();
      expect(stream).to.equal(device);
    });

    it('acquires an non-empty stream when the web audio is enabled', async () => {
      enableWebAudio(true);
      const stream = await deviceController.acquireAudioInputStream();
      expect(stream).to.exist;
    });

    it('cannot acquire a video input stream if no video input chosen yet', async () => {
      try {
        await deviceController.acquireVideoInputStream();
        throw new Error('This line should not be reached.');
      } catch (e) {
        expect(e.message).includes(`No video device chosen`);
      }
    });

    it('acquires existing video stream', async () => {
      const stream = await deviceController.startVideoInput(stringDeviceId);
      expect(stream).to.not.be.undefined;
      const acquiredStream = await deviceController.acquireVideoInputStream();
      expect(acquiredStream).to.deep.equal(stream);
    });

    it('acquires existing video transform stream', async () => {
      setupMockCaptureStream();
      const device = new DefaultVideoTransformDevice(logger, stringDeviceId, [
        new NoOpVideoFrameProcessor(),
      ]);
      const stream = await deviceController.startVideoInput(device);
      expect(stream).to.not.be.undefined;
      const acquiredStream = await deviceController.acquireVideoInputStream();
      expect(acquiredStream).to.deep.equal(stream);
      await deviceController.stopVideoInput();
      await device.stop();
    });

    it('throw error if trying to acquire a display input stream', () => {
      return expect(
        deviceController.acquireDisplayInputStream({ video: true })
      ).to.be.eventually.rejectedWith('unsupported');
    });
  });

  describe('device changes', () => {
    it('listens to device changes', async () => {
      await deviceController.listAudioInputDevices();
      await deviceController.listVideoInputDevices();
      await deviceController.listAudioOutputDevices();

      let audioInputsChangedCallCount = 0;
      let audioOutputsChangedCallCount = 0;
      let videoInputsChangedCallCount = 0;
      const observer: DeviceChangeObserver = {
        audioInputsChanged: (_freshAudioInputDeviceList?: MediaDeviceInfo[]): void => {
          audioInputsChangedCallCount += 1;
        },
        audioOutputsChanged: (_freshAudioOutputDeviceList?: MediaDeviceInfo[]): void => {
          audioOutputsChangedCallCount += 1;
        },
        videoInputsChanged: (_freshVideoInputDeviceList?: MediaDeviceInfo[]): void => {
          videoInputsChangedCallCount += 1;
        },
      };
      deviceController.addDeviceChangeObserver(observer);

      expect(audioInputsChangedCallCount).to.equal(0);

      navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
      await navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
      await tick(clock, 100);

      deviceController.removeDeviceChangeObserver(observer);
      await navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
      await tick(clock, 100);

      // Dispatched "devicechange" three times before removing observers.
      expect(audioInputsChangedCallCount).to.equal(2);
      expect(audioOutputsChangedCallCount).to.equal(2);
      expect(videoInputsChangedCallCount).to.equal(2);
    });

    it('does not receive observer methods if the enumerateDevices API returns the same device list', async () => {
      domMockBehavior.deviceCounter = 1;
      domMockBehavior.enumerateDeviceList = [
        getMediaDeviceInfo('1', 'audioinput', 'label'),
        getMediaDeviceInfo('2', 'videoinput', 'label'),
        getMediaDeviceInfo('3', 'audiooutput', 'label'),
      ];

      await deviceController.listAudioInputDevices();
      await deviceController.listVideoInputDevices();
      await deviceController.listAudioOutputDevices();

      let audioInputsChangedCallCount = 0;
      let audioOutputsChangedCallCount = 0;
      let videoInputsChangedCallCount = 0;
      const observer: DeviceChangeObserver = {
        audioInputsChanged: (_freshAudioInputDeviceList?: MediaDeviceInfo[]): void => {
          audioInputsChangedCallCount += 1;
        },
        audioOutputsChanged: (_freshAudioOutputDeviceList?: MediaDeviceInfo[]): void => {
          audioOutputsChangedCallCount += 1;
        },
        videoInputsChanged: (_freshVideoInputDeviceList?: MediaDeviceInfo[]): void => {
          videoInputsChangedCallCount += 1;
        },
      };
      deviceController.addDeviceChangeObserver(observer);

      await navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
      await tick(clock, 100);

      expect(audioInputsChangedCallCount).to.equal(0);
      expect(audioOutputsChangedCallCount).to.equal(0);
      expect(videoInputsChangedCallCount).to.equal(0);
    });

    it('does not throw an error even when the observer is removed during execution', async () => {
      let callCount = 0;
      await deviceController.listAudioInputDevices();
      const observer: DeviceChangeObserver = {
        audioInputsChanged: (_freshAudioInputDeviceList?: MediaDeviceInfo[]): void => {
          callCount += 1;
        },
      };
      deviceController.addDeviceChangeObserver(observer);
      // The device controller calls observer methods in the next event cycle.
      await navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
      // Right before calling observer methods, remove observers.
      deviceController.removeDeviceChangeObserver(observer);
      await tick(clock, 100);
      expect(callCount).to.equal(0);
    });

    it('still handles a later device change after enumerateDevices throws', async () => {
      await deviceController.listAudioInputDevices();
      const changes = { audioInputsChanged: sinon.stub() };
      deviceController.addDeviceChangeObserver(changes);
      domMockBehavior.enumerateDevicesSucceeds = false;
      // @ts-ignore
      await expect(deviceController.handleDeviceChange()).to.be.rejectedWith(
        'failed to enumerate devices'
      );
      domMockBehavior.enumerateDevicesSucceeds = true;
      domMockBehavior.enumerateDeviceList = [
        getMediaDeviceInfo('other-mic', 'audioinput', 'Other Mic', 'group'),
      ];
      // @ts-ignore
      await deviceController.handleDeviceChange();
      await tick(clock, 100);
      expect(changes.audioInputsChanged.calledOnce).to.be.true;
    });

    it('gets a non-mute callback when a device is chosen', async () => {
      const output = new Promise((resolve, _reject) => {
        const observer: DeviceChangeObserver = {
          audioInputMuteStateChanged: (device, muted): void => {
            resolve([device, muted]);
          },
        };

        deviceController.addDeviceChangeObserver(observer);
        deviceController.startAudioInput('default').then(() => tick(clock, 0));
      });

      await tick(clock, 0);
      // In real code, `test` will actually be `default` -- our mocks aren't great.
      expect(await output).to.deep.equal(['test', false]);
    });

    it('has working mocks', () => {
      const fakeStream = new MediaStream();
      const track = new MediaStreamTrack() as StoppableMediaStreamTrack;
      track.setStreamDeviceID('foobar');
      track.externalMute();
      expect(track.muted).to.be.true;
      expect(track.getSettings().deviceId).to.equal('foobar');

      fakeStream.addTrack(track);
      expect(fakeStream.getAudioTracks()[0].muted).to.be.true;
      expect(fakeStream.getAudioTracks()[0].getSettings().deviceId).to.equal('foobar');
    });

    it('gets a mute callback when the stream is muted', async () => {
      const fakeStream = new MediaStream();
      const track = new MediaStreamTrack() as StoppableMediaStreamTrack;
      track.setStreamDeviceID('foobar');
      track.externalMute();
      fakeStream.addTrack(track);
      expect(!!fakeStream.id).to.be.true;

      const output = new Promise((resolve, _reject) => {
        const observer: DeviceChangeObserver = {
          audioInputMuteStateChanged: (device, muted): void => {
            resolve([device, muted]);
          },
        };

        deviceController.addDeviceChangeObserver(observer);
        deviceController.startAudioInput(fakeStream);
      });

      // If only choosing returned a promise!
      await tick(clock, 100);
      expect(await output).to.deep.equal(['foobar', true]);
    });

    it('gets a mute callback when the stream is muted after selection', async () => {
      const track = new MediaStreamTrack() as StoppableMediaStreamTrack;

      // Make it a synthetic stream with no device ID.
      track.setStreamDeviceID(undefined);
      const fakeStream = new MediaStream([track]);
      track.externalMute();

      const output = new Promise((resolve, _reject) => {
        const observer: DeviceChangeObserver = {
          audioInputMuteStateChanged: (device, muted): void => {
            if (!muted) {
              resolve([device, muted]);
            }
          },
        };

        deviceController.addDeviceChangeObserver(observer);
        deviceController.startAudioInput(fakeStream);
      });

      // If only choosing returned a promise!
      await tick(clock, 100);
      track.externalUnmute();
      await tick(clock, 0);

      // This will return the whole stream, because there's no device ID.
      expect(await output).to.deep.equal([fakeStream, false]);

      // Deselect so we release the stream.
      deviceController.startAudioInput('default');
      await tick(clock, 100);
    });

    it('Does not do anything if there is no device cache', async () => {
      let callCount = 0;
      const observer: DeviceChangeObserver = {
        audioInputsChanged: (_freshAudioInputDeviceList?: MediaDeviceInfo[]): void => {
          callCount += 1;
        },
      };
      deviceController.addDeviceChangeObserver(observer);
      // The device controller calls observer methods in the next event cycle.
      await navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
      expect(callCount).to.equal(0);
      deviceController.removeDeviceChangeObserver(observer);
    });
  });

  describe('audio context and web audio', () => {
    it('cannot create the analyser node if no active audio exists', async () => {
      expect(deviceController.createAnalyserNodeForAudioInput()).to.equal(null);
    });

    it('cannot create the raw input analyser node if no active audio exists', async () => {
      expect(deviceController.createAnalyserNodeForRawAudioInput()).to.equal(null);
    });

    it('can create the analyser node if active audio exists', async () => {
      await deviceController.startAudioInput(stringDeviceId);
      const node = deviceController.createAnalyserNodeForAudioInput();
      expect(node).to.exist;

      // We would like to do this, but we can't, because our audio nodes aren't real.
      // expect(node.numberOfInputs).to.eq(1);

      // Now clean up.
      node.removeOriginalInputs();

      // Similarly.
      // expect(node.numberOfInputs).to.eq(0);
    });

    it('can create the analyser node for raw input if Web Audio is enabled', async () => {
      enableWebAudio(true);
      await deviceController.startAudioInput(stringDeviceId);
      const node = deviceController.createAnalyserNodeForRawAudioInput();
      expect(node).to.exist;

      // Now clean up.
      node.removeOriginalInputs();
    });

    it('can create the analyser node if Web Audio is enabled', async () => {
      enableWebAudio(true);
      await deviceController.startAudioInput(stringDeviceId);
      const node = deviceController.createAnalyserNodeForAudioInput();
      expect(node).to.exist;

      // Now clean up.
      node.removeOriginalInputs();
    });

    it('can create the analyser node for the end of a transform', async () => {
      enableWebAudio(true);
      const transform = new MockNodeTransformDevice(stringDeviceId, 1);
      const startPromise = deviceController.startAudioInput(transform);
      await clock.tickAsync(1); // Advance clock for MockNodeTransformDevice delay
      await startPromise;
      await tick(clock, 0);
      const node = deviceController.createAnalyserNodeForAudioInput();
      expect(node).to.exist;

      // Now clean up.
      node.removeOriginalInputs();
    });

    it('can create an audio context without sampleRate', async () => {
      await deviceController.startAudioInput(stringDeviceId);
      domMockBehavior.mediaDeviceHasSupportedConstraints = false;
      expect(deviceController.createAnalyserNodeForAudioInput()).to.exist;
    });

    it('can create an audio stream using webkitAudioContext', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const GlobalAny = global as any;
      GlobalAny['window']['webkitAudioContext'] = GlobalAny['window']['AudioContext'];
      delete GlobalAny['window']['AudioContext'];
      await deviceController.startAudioInput(stringDeviceId);
      expect(deviceController.createAnalyserNodeForAudioInput()).to.exist;
    });

    it('mixes the audio stream into the audio input when the web audio is enabled', async () => {
      enableWebAudio(true);
      let stream = new MediaStream();
      let node = deviceController.mixIntoAudioInput(stream);
      expect(node.mediaStream).to.equal(stream);

      stream = new MediaStream();
      node = deviceController.mixIntoAudioInput(stream);
      expect(node.mediaStream).to.equal(stream);
    });

    it('does not create an audio source node if the web audio is disabled', async () => {
      enableWebAudio(false);
      const stream = new MediaStream();
      const node = deviceController.mixIntoAudioInput(stream);
      expect(node).to.equal(null);
    });

    it('uses a single instance of AudioContext', () => {
      const audioContext = DefaultDeviceController.getAudioContext();
      const audioContext2 = DefaultDeviceController.getAudioContext();
      expect(audioContext).to.equal(audioContext2);
    });

    it('closes an AudioContext instance and creates a new object', () => {
      const audioContext = DefaultDeviceController.getAudioContext();
      DefaultDeviceController.closeAudioContext();
      const audioContext2 = DefaultDeviceController.getAudioContext();
      expect(audioContext).to.not.equal(audioContext2);
    });

    it('can pause and resume an AudioContext instance', async () => {
      const audioContext = DefaultDeviceController.getAudioContext();
      await DefaultDeviceController.suspendAudioContext();
      expect(audioContext.state).to.eq('suspended');
      await DefaultDeviceController.resumeAudioContext();
      expect(audioContext.state).to.eq('running');
    });

    it('no-ops resume or suspend before initial get', async () => {
      await DefaultDeviceController.resumeAudioContext();
      await DefaultDeviceController.suspendAudioContext();

      const audioContext = DefaultDeviceController.getAudioContext();
      expect(audioContext.state).to.eq('running');
    });

    it('uses "playback" latency hint on Windows platform', () => {
      setUserAgent(CHROMIUM_EDGE_WINDOWS_USER_AGENT);
      let usedContextOptions: AudioContextOptions;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const GlobalAny = global as any;
      GlobalAny['window'].AudioContext = class MockAudioContext {
        constructor(contextOptions: AudioContextOptions = {}) {
          usedContextOptions = contextOptions;
        }
      };

      DefaultDeviceController.getAudioContext();
      expect(usedContextOptions.latencyHint).to.equal('playback');
    });

    it('uses default latency hint on non-Windows platform', () => {
      setUserAgent(CHROME_MAC_USER_AGENT);
      let usedContextOptions: AudioContextOptions;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const GlobalAny = global as any;
      GlobalAny['window'].AudioContext = class MockAudioContext {
        constructor(contextOptions: AudioContextOptions = {}) {
          usedContextOptions = contextOptions;
        }
      };

      DefaultDeviceController.getAudioContext();
      expect(usedContextOptions.latencyHint).to.be.undefined;
    });

    it('uses the specified latency hint override', () => {
      let usedContextOptions: AudioContextOptions;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const GlobalAny = global as any;
      GlobalAny['window'].AudioContext = class MockAudioContext {
        constructor(contextOptions: AudioContextOptions = {}) {
          usedContextOptions = contextOptions;
        }
      };

      const latencyHint: AudioContextLatencyCategory = 'balanced';
      DefaultDeviceController.setDefaultLatencyHint(latencyHint);
      DefaultDeviceController.getAudioContext();
      expect(usedContextOptions.latencyHint).to.equal(latencyHint);
    });
  });

  describe('preview', () => {
    let element: HTMLVideoElement;
    let disconnectVideoStreamSpy: sinon.SinonSpy;
    let connectVideoStreamSpy: sinon.SinonSpy;

    beforeEach(() => {
      const videoElementFactory = new NoOpVideoElementFactory();
      element = videoElementFactory.create();
      disconnectVideoStreamSpy = sinon.spy(
        DefaultVideoTile,
        'disconnectVideoStreamFromVideoElement'
      );
      connectVideoStreamSpy = sinon.spy(DefaultVideoTile, 'connectVideoStreamToVideoElement');
    });

    afterEach(() => {
      disconnectVideoStreamSpy.restore();
      connectVideoStreamSpy.restore();
    });

    it('noop if no active video input', () => {
      const watcher = new WatchingLogger(
        'cannot bind video preview since video input device has not been chosen'
      );
      deviceController = new DefaultDeviceController(watcher);
      deviceController.startVideoPreviewForVideoInput(element);

      expect(disconnectVideoStreamSpy.called).to.be.false;
      expect(connectVideoStreamSpy.called).to.be.false;
      expect(watcher.matches.length).to.equal(1);
    });

    it('connects the video intrinsic device with the video element', async () => {
      await deviceController.startVideoInput(stringDeviceId);
      deviceController.startVideoPreviewForVideoInput(element);
      expect(disconnectVideoStreamSpy.called).to.be.false;
      expect(connectVideoStreamSpy.calledOnce).to.be.true;
    });

    it('connects the transform video stream to the video element', async () => {
      // It is important that the domMockBehavior setup is before the original video stream generation to mock browser behavior.
      setupMockCaptureStream();
      domMockBehavior.mediaStreamTrackSettings.deviceId = stringDeviceId;
      const processor = new NoOpVideoFrameProcessor();
      const device = new DefaultVideoTransformDevice(logger, stringDeviceId, [processor]);
      // Connect the transform video stream
      await deviceController.startVideoInput(device);
      deviceController.startVideoPreviewForVideoInput(element);

      expect(device.getInnerDevice() === stringDeviceId);
      expect(disconnectVideoStreamSpy.called).to.be.false;
      expect(connectVideoStreamSpy.calledOnce).to.be.true;
      await device.stop();
    });

    it('disconnects the video stream from the video element', async () => {
      await deviceController.startVideoInput(stringDeviceId);
      deviceController.startVideoPreviewForVideoInput(element);
      deviceController.stopVideoPreviewForVideoInput(element);

      expect(connectVideoStreamSpy.calledOnce).to.be.true;
      expect(disconnectVideoStreamSpy.calledOnce).to.be.true;
    });

    it('maps and disposes the preview element with the Citrix adapter', async () => {
      const ucsdk = makeUcsdk();
      const stream = new MediaStream();
      stream.addTrack(new MediaStreamTrack());
      (ucsdk.getUserMedia as sinon.SinonStub).resolves(stream);
      deviceController = new DefaultDeviceController(logger, {
        vdiAdapter: makeCitrixAdapter(ucsdk),
      });
      await deviceController.startVideoInput(stringDeviceId);

      deviceController.startVideoPreviewForVideoInput(element);
      expect((ucsdk.mapVideoElement as sinon.SinonSpy).calledOnceWith(element, '0x1f')).to.be.true;

      deviceController.stopVideoPreviewForVideoInput(element);
      expect((ucsdk.disposeVideoElement as sinon.SinonSpy).calledOnceWith(element, '0x1f')).to.be
        .true;
    });
  });

  describe('device trigger', () => {
    it('sets the device trigger', async () => {
      let called = false;
      deviceController.setDeviceLabelTrigger(async () => {
        called = true;
        return new MediaStream();
      });
      await deviceController.listAudioInputDevices();
      await tick(clock, 100);
      expect(called).to.be.true;
    });

    it('clears the cache if it has empty label when setting new device trigger', async () => {
      deviceController.setDeviceLabelTrigger(async () => new MediaStream());

      // This will establish the cache
      const devices: MediaDeviceInfo[] = await deviceController.listAudioInputDevices();

      // @ts-ignore
      expect(deviceController.deviceInfoCache).to.not.be.null;
      expect(anyDevicesAreUnlabeled(devices)).to.be.true;

      deviceController.setDeviceLabelTrigger(async () => new MediaStream());

      // @ts-ignore
      expect(deviceController.deviceInfoCache).to.be.null;
    });

    it('keeps current cache if it has no empty label when setting new device trigger', async () => {
      // This will establish the cache.
      const devices: MediaDeviceInfo[] = await deviceController.listAudioInputDevices();

      // @ts-ignore
      expect(deviceController.deviceInfoCache).to.not.be.null;
      expect(anyDevicesAreUnlabeled(devices)).to.be.false;

      deviceController.setDeviceLabelTrigger(async () => new MediaStream());

      // @ts-ignore
      expect(deviceController.deviceInfoCache).to.not.be.null;
    });
  });

  describe('synthesize devices', () => {
    it('synthesizes the audio device', async () => {
      DefaultDeviceController.synthesizeAudioDevice(100);
      await tick(clock, 100);
    });

    it('succeeds even when using the sample rate outside the supported range', async () => {
      domMockBehavior.mediaDeviceHasSupportedConstraints = false;
      domMockBehavior.audioContextDefaultSampleRate = Infinity;
      try {
        DefaultDeviceController.synthesizeAudioDevice(0);
      } catch (error) {
        throw new Error('This line should not be reached.');
      }
    });

    it('fails if the create buffer throws a non-NotSupportedError error', async () => {
      domMockBehavior.audioContextCreateBufferSucceeds = false;
      try {
        DefaultDeviceController.synthesizeAudioDevice(0);
        throw new Error('This line should not be reached.');
      } catch (error) {
        expect(error.name).to.not.equal('NotSupportedError');
      }
    });
  });

  describe('input stream ended event', () => {
    it('calls ended for string device ID', async () => {
      let audioInputStreamEndedCallCount = 0;
      const observer1: DeviceChangeObserver = {
        audioInputStreamEnded: (_deviceId: string): void => {
          audioInputStreamEndedCallCount += 1;
        },
      };
      deviceController.addDeviceChangeObserver(observer1);
      let audioStreamPromise = addAudioStreamObserver();
      const stream = await deviceController.startAudioInput(stringDeviceId);
      await tick(clock, 0);
      expect(await audioStreamPromise).to.deep.equal(stream);

      audioStreamPromise = addAudioStreamObserver();
      (stream.getAudioTracks()[0] as StoppableMediaStreamTrack).externalStop();
      await tick(clock, 100);
      expect(audioInputStreamEndedCallCount).to.equal(1);
      expect(await audioStreamPromise).to.not.deep.equal(stream);
      deviceController.removeDeviceChangeObserver(observer1);
    });

    it('calls ended for string device ID and suspends audio context for iOS', async () => {
      setUserAgent(CHROME_IOS_USER_AGENT);
      enableWebAudio(true);

      const suspendAudioContextSpy = sinon.spy(DefaultDeviceController, 'suspendAudioContext');
      const resumeAudioContextSpy = sinon.spy(DefaultDeviceController, 'resumeAudioContext');

      let audioInputStreamEndedCallCount = 0;
      const observer: DeviceChangeObserver = {
        audioInputStreamEnded: (_deviceId: string): void => {
          audioInputStreamEndedCallCount += 1;
        },
      };
      deviceController.addDeviceChangeObserver(observer);

      const mockAudioStream = getMediaStreamDevice('sample');
      domMockBuilder = new DOMMockBuilder(domMockBehavior);
      await deviceController.startAudioInput(mockAudioStream);

      (mockAudioStream.getTracks()[0] as StoppableMediaStreamTrack).externalStop();
      await tick(clock, 100);
      expect(audioInputStreamEndedCallCount).to.equal(1);
      expect(suspendAudioContextSpy.calledOnce).to.be.true;
      expect(resumeAudioContextSpy.calledOnce).to.be.true;

      suspendAudioContextSpy.restore();
      resumeAudioContextSpy.restore();
    });

    it('calls ended for constraints', async () => {
      let audioInputStreamEndedCallCount = 0;
      const observer: DeviceChangeObserver = {
        audioInputStreamEnded: (_deviceId: string): void => {
          audioInputStreamEndedCallCount += 1;
        },
      };
      deviceController.addDeviceChangeObserver(observer);
      await deviceController.startAudioInput({ deviceId: stringDeviceId });
      const stream = await deviceController.acquireAudioInputStream();
      (stream.getAudioTracks()[0] as StoppableMediaStreamTrack).externalStop();
      await tick(clock, 100);
      expect(audioInputStreamEndedCallCount).to.equal(1);
    });

    it('video input stream ended and stop local video if it started', async () => {
      let videoInputStreamEndedCallCount = 0;
      const observer1: DeviceChangeObserver = {
        videoInputStreamEnded: (_deviceId: string): void => {
          videoInputStreamEndedCallCount += 1;
        },
      };
      deviceController.addDeviceChangeObserver(observer1);
      let videoStreamPromise = addVideoStreamObserver();
      const stream = await deviceController.startVideoInput(stringDeviceId);
      await tick(clock, 0);
      expect(await videoStreamPromise).to.deep.equal(stream);
      videoStreamPromise = addVideoStreamObserver();
      (stream.getVideoTracks()[0] as StoppableMediaStreamTrack).externalStop();
      await tick(clock, 100);
      expect(videoInputStreamEndedCallCount).to.equal(1);
      expect(await videoStreamPromise).to.be.undefined;
    });
  });

  describe('getIntrinsicDeviceId', () => {
    it('Return undefined if the input device is undefined', () => {
      expect(DefaultDeviceController.getIntrinsicDeviceId(undefined)).to.be.undefined;
    });

    it('Return undefined if the input device is null', () => {
      expect(DefaultDeviceController.getIntrinsicDeviceId(null)).to.be.undefined;
    });

    it('Return undefined if the input device is an empty string', () => {
      expect(DefaultDeviceController.getIntrinsicDeviceId('')).to.be.undefined;
    });

    it('Return default if the input device is default string', () => {
      expect(DefaultDeviceController.getIntrinsicDeviceId('default')).to.equal('default');
    });

    it('Return device id if the input device is string deviceId', () => {
      expect(DefaultDeviceController.getIntrinsicDeviceId('deviceId')).to.equal('deviceId');
    });

    it('Return stream id if the input device is a media stream', () => {
      expect(
        DefaultDeviceController.getIntrinsicDeviceId(getMediaStreamDevice('deviceId'))
      ).to.equal('deviceId');
    });

    it('Return undefined if the input constraint deviceId is undefined', () => {
      const constraints: MediaTrackConstraints = {};
      expect(DefaultDeviceController.getIntrinsicDeviceId(constraints)).to.be.undefined;
    });

    it('Return undefined if the input constraint deviceId is null', () => {
      const constraints: MediaTrackConstraints = { deviceId: null };
      expect(DefaultDeviceController.getIntrinsicDeviceId(constraints)).to.be.undefined;
    });

    it('Return string if the input constraint deviceId is of type string', () => {
      const constraints: MediaTrackConstraints = { deviceId: 'deviceId' };
      expect(DefaultDeviceController.getIntrinsicDeviceId(constraints)).to.equal('deviceId');
    });

    it('Return a string array if the input constraint deviceId is of type string array', () => {
      const constraints: MediaTrackConstraints = {
        deviceId: ['deviceId1', 'deviceId2'],
        sampleRate: 44100,
      };
      expect(DefaultDeviceController.getIntrinsicDeviceId(constraints)).to.eql([
        'deviceId1',
        'deviceId2',
      ]);
    });

    it('Return string if the input constraint deviceId is of type ConstrainDOMStringParameters', () => {
      const constraints: MediaTrackConstraints = { deviceId: { exact: 'device1' } };
      expect(DefaultDeviceController.getIntrinsicDeviceId(constraints)).to.equal('device1');
    });

    it(
      'Return a string array if the input constraint deviceId is of type ConstrainDOMStringParameters with string' +
        ' array',
      () => {
        const constraints: MediaTrackConstraints = {
          deviceId: { exact: ['deviceId1', 'deviceId2'] },
          sampleRate: 44100,
        };
        expect(DefaultDeviceController.getIntrinsicDeviceId(constraints)).to.eql([
          'deviceId1',
          'deviceId2',
        ]);
      }
    );

    it('Return undefined if the input constraint deviceId is of ideal', () => {
      const constraints: MediaTrackConstraints = { deviceId: { ideal: 'device1' } };
      expect(DefaultDeviceController.getIntrinsicDeviceId(constraints)).to.be.undefined;
    });
  });

  describe('vdi adapter', () => {
    let ucsdk: CitrixUCSDK;

    function adapterWith(devices: MediaDeviceInfo[] = []): CitrixVDIAdapter {
      ucsdk = makeUcsdk(devices);
      const stream = new MediaStream();
      stream.addTrack(new MediaStreamTrack());
      (ucsdk.getUserMedia as sinon.SinonStub).resolves(stream);
      (ucsdk.createAudioContext as sinon.SinonStub).returns({
        createMediaStreamDestination: () => ({ stream }),
        close: sinon.stub().resolves(),
      });
      return makeCitrixAdapter(ucsdk);
    }

    it('acquires an audio stream on the endpoint', async () => {
      deviceController = new DefaultDeviceController(logger, { vdiAdapter: adapterWith() });
      await deviceController.startAudioInput(stringDeviceId);
      expect((ucsdk.getUserMedia as sinon.SinonStub).calledOnce).to.be.true;
    });

    it('acquires a video stream on the endpoint', async () => {
      deviceController = new DefaultDeviceController(logger, { vdiAdapter: adapterWith() });
      await deviceController.startVideoInput(stringDeviceId);
      expect((ucsdk.getUserMedia as sinon.SinonStub).calledOnce).to.be.true;
    });

    it('lists the endpoint devices', async () => {
      deviceController = new DefaultDeviceController(logger, {
        vdiAdapter: adapterWith([
          getMediaDeviceInfo('endpoint-mic', 'audioinput', 'Endpoint Mic', 'group'),
        ]),
      });
      const devices = await deviceController.listAudioInputDevices();
      expect(devices.map(device => device.deviceId)).to.deep.equal(['endpoint-mic']);
    });

    it('triggers device labels on the endpoint', async () => {
      deviceController = new DefaultDeviceController(logger, {
        vdiAdapter: adapterWith([getMediaDeviceInfo('endpoint-mic', 'audioinput', '', 'group')]),
      });
      await deviceController.listAudioInputDevices();
      expect((ucsdk.getUserMedia as sinon.SinonStub).calledOnceWith({ audio: true, video: true }))
        .to.be.true;
      expect((ucsdk.enumerateDevices as sinon.SinonStub).calledTwice).to.be.true;
    });

    it('retries an over-constrained request on the endpoint', async () => {
      deviceController = new DefaultDeviceController(logger, { vdiAdapter: adapterWith() });
      const browser = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      const gum = ucsdk.getUserMedia as sinon.SinonStub;
      gum.onFirstCall().rejects({ name: 'OverconstrainedError', constraint: 'width' });
      try {
        await deviceController.startVideoInput(stringDeviceId);
        expect(gum.calledTwice).to.be.true;
        expect(browser.called).to.be.false;
      } finally {
        browser.restore();
      }
    });

    it('lists no devices when the endpoint has none', async () => {
      deviceController = new DefaultDeviceController(logger, { vdiAdapter: adapterWith([]) });
      const browser = sinon.spy(navigator.mediaDevices, 'enumerateDevices');
      try {
        expect(await deviceController.listAudioInputDevices()).to.deep.equal([]);
        expect(browser.called).to.be.false;
      } finally {
        browser.restore();
      }
    });

    it('uses the endpoint Web Audio when no device is selected', async () => {
      deviceController = new DefaultDeviceController(logger, { vdiAdapter: adapterWith() });
      await deviceController.startAudioInput(null);
      expect((ucsdk.createAudioContext as sinon.SinonStub).calledOnce).to.be.true;
      expect((ucsdk.getUserMedia as sinon.SinonStub).called).to.be.false;
    });

    it('closes the endpoint Web Audio when the silent stream stops', async () => {
      const warn = sinon.spy(logger, 'warn');
      deviceController = new DefaultDeviceController(logger, { vdiAdapter: adapterWith() });
      await deviceController.startAudioInput(null);
      const context = (ucsdk.createAudioContext as sinon.SinonStub).firstCall.returnValue;
      expect(context.close.called).to.be.false;
      context.close.rejects(new Error('gone'));
      await deviceController.stopAudioInput();
      expect(context.close.calledOnce).to.be.true;
      await context.close.firstCall.returnValue.catch((): void => {});
      expect(warn.calledWith('failed to close the silent audio context: Error: gone')).to.be.true;
      warn.restore();
    });

    it('falls back to browser Web Audio when the endpoint has none', async () => {
      const adapter = adapterWith();
      (ucsdk.createAudioContext as sinon.SinonStub).returns(null);
      deviceController = new DefaultDeviceController(logger, { vdiAdapter: adapter });
      const stream = await deviceController.startAudioInput(null);
      expect(stream).to.exist;
    });

    it('uses browser Web Audio when the adapter supplies none', async () => {
      deviceController = new DefaultDeviceController(logger, { vdiAdapter: { name: 'Other' } });
      const stream = await deviceController.startAudioInput(null);
      expect(stream).to.exist;
    });

    it('uses the browser when the adapter supplies no devices', async () => {
      deviceController = new DefaultDeviceController(logger, { vdiAdapter: { name: 'Other' } });
      const spy = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      await deviceController.startAudioInput(stringDeviceId);
      expect(spy.called).to.be.true;
      spy.restore();
    });

    it('uses the browser without an adapter', async () => {
      deviceController = new DefaultDeviceController(logger);
      const spy = sinon.spy(navigator.mediaDevices, 'getUserMedia');
      await deviceController.startAudioInput(stringDeviceId);
      expect(spy.called).to.be.true;
      spy.restore();
    });

    describe('when the endpoint connects again', () => {
      let observer: VDIAdapterObserver;
      let adapter: CitrixVDIAdapter;
      let gum: sinon.SinonStub;

      function newStream(): MediaStream {
        const stream = new MediaStream();
        stream.addTrack(new MediaStreamTrack());
        return stream;
      }

      beforeEach(() => {
        adapter = adapterWith();
        sinon.stub(adapter, 'addObserver').callsFake((added: VDIAdapterObserver) => {
          observer = added;
        });
        sinon.spy(adapter, 'removeObserver');
        gum = ucsdk.getUserMedia as sinon.SinonStub;
        deviceController = new DefaultDeviceController(logger, { vdiAdapter: adapter });
      });

      async function endpointConnects(): Promise<void> {
        observer.endpointDidConnect();
        await clock.tickAsync(100);
      }

      it('opens the same inputs again, microphone first, and publishes them', async () => {
        await deviceController.startVideoInput(stringDeviceId);
        await deviceController.startAudioInput(stringDeviceId);
        const video = newStream();
        const audio = newStream();
        gum.withArgs(gum.firstCall.args[0]).resolves(video);
        gum.withArgs(gum.secondCall.args[0]).resolves(audio);
        const broker = {
          videoInputDidChange: sinon.stub(),
          audioInputDidChange: sinon.stub(),
        };
        deviceController.addMediaStreamBrokerObserver(broker);
        await endpointConnects();
        expect(gum.callCount).to.equal(4);
        expect(broker.audioInputDidChange.calledOnceWithExactly(audio)).to.be.true;
        expect(broker.videoInputDidChange.calledOnceWithExactly(video)).to.be.true;
        expect(broker.audioInputDidChange.calledBefore(broker.videoInputDidChange)).to.be.true;
        expect(await deviceController.acquireVideoInputStream()).to.equal(video);
        expect(await deviceController.acquireAudioInputStream()).to.equal(audio);
      });

      it('keeps a video device chosen while the camera is still reopening', async () => {
        await deviceController.startVideoInput(stringDeviceId);
        await deviceController.startAudioInput(stringDeviceId);
        const oldVideoStream = await deviceController.acquireVideoInputStream();
        gum.onCall(2).resolves(newStream()); // the audio reopen, which runs first
        let resolveVideo: (stream: MediaStream) => void;
        gum.onCall(3).returns(
          new Promise<MediaStream>(resolve => {
            resolveVideo = resolve;
          })
        );
        observer.endpointDidConnect();
        await clock.tickAsync(0);
        // The meeting's own reconnect reads activeDevices directly while this is still awaiting
        // the camera; it must find the old stream, not nothing, or it stops the local tile for
        // good (see DefaultAudioVideoController's reconnect, which only resumes a tile that is
        // still started).
        expect(await deviceController.acquireVideoInputStream()).to.equal(oldVideoStream);
        resolveVideo(newStream());
        await clock.tickAsync(100);
      });

      it('points the video previews at the new stream', async () => {
        await deviceController.startVideoInput(stringDeviceId);
        const preview = document.createElement('video');
        const stopped = document.createElement('video');
        deviceController.startVideoPreviewForVideoInput(preview);
        deviceController.startVideoPreviewForVideoInput(stopped);
        deviceController.stopVideoPreviewForVideoInput(stopped);
        const video = newStream();
        gum.resolves(video);
        await endpointConnects();
        expect(preview.srcObject).to.equal(video);
        expect(stopped.srcObject).to.not.equal(video);
      });

      it('keeps a muted microphone muted', async () => {
        await deviceController.startAudioInput(stringDeviceId);
        deviceController.muteLocalAudioInputStream();
        const audio = newStream();
        gum.resolves(audio);
        await endpointConnects();
        expect(audio.getAudioTracks()[0].enabled).to.be.false;
      });

      it('leaves an unmuted microphone unmuted', async () => {
        await deviceController.startAudioInput(stringDeviceId);
        const audio = newStream();
        gum.resolves(audio);
        await endpointConnects();
        expect(audio.getAudioTracks()[0].enabled).to.be.true;
      });

      it('opens nothing when no input is active', async () => {
        await endpointConnects();
        expect(gum.called).to.be.false;
      });

      it('makes the silent audio input again on the endpoint', async () => {
        await deviceController.startAudioInput(null);
        const broker = { audioInputDidChange: sinon.stub() };
        deviceController.addMediaStreamBrokerObserver(broker);
        await endpointConnects();
        expect((ucsdk.createAudioContext as sinon.SinonStub).calledTwice).to.be.true;
        expect(broker.audioInputDidChange.calledOnce).to.be.true;
        expect(gum.called).to.be.false;
      });

      it('keeps the silent audio context open after reopening it, closing only the retired one', async () => {
        // The shared `adapterWith` stub returns the SAME mock object from every
        // `createAudioContext()` call, so it cannot tell "closed the old one" apart from
        // "closed the one we just made" -- give each call its own object.
        const contextA = {
          createMediaStreamDestination: () => ({ stream: newStream() }),
          close: sinon.stub().resolves(),
        };
        const contextB = {
          createMediaStreamDestination: () => ({ stream: newStream() }),
          close: sinon.stub().resolves(),
        };
        const createAudioContext = ucsdk.createAudioContext as sinon.SinonStub;
        createAudioContext.onCall(0).returns(contextA);
        createAudioContext.onCall(1).returns(contextB);
        await deviceController.startAudioInput(null);
        expect(contextA.close.called).to.be.false;
        await endpointConnects();
        expect(createAudioContext.calledTwice).to.be.true;
        // The retired (first) context must be closed...
        expect(contextA.close.calledOnce).to.be.true;
        // ...but the replacement just created for the reopened silent input must stay open: it
        // is the stream now installed as the active device, not something being torn down.
        expect(contextB.close.called).to.be.false;
      });

      it('switches to silence when the microphone cannot be opened again', async () => {
        await deviceController.startAudioInput(stringDeviceId);
        const changes = { audioInputStreamEnded: sinon.stub() };
        deviceController.addDeviceChangeObserver(changes);
        gum.rejects(new Error('NotFoundError'));
        await endpointConnects();
        expect((ucsdk.createAudioContext as sinon.SinonStub).calledOnce).to.be.true;
        expect(changes.audioInputStreamEnded.calledOnce).to.be.true;
      });

      it('still reopens the camera when something unexpected fails reopening the microphone', async () => {
        await deviceController.startVideoInput(stringDeviceId);
        await deviceController.startAudioInput(stringDeviceId);
        const video = newStream();
        gum.onCall(2).resolves(newStream()); // the audio reopen's own getUserMedia succeeds
        gum.onCall(3).resolves(video); // the video reopen
        // Something downstream of a successful getUserMedia throws for audio only -- this is not
        // the getUserMedia failure path above, which is already caught and handled per kind.
        // @ts-ignore
        const original = deviceController.handleNewInputDevice.bind(deviceController);
        // @ts-ignore
        const stub: sinon.SinonStub = sinon.stub(deviceController, 'handleNewInputDevice');
        stub.callsFake((kind: 'audio' | 'video', newDevice: unknown) => {
          if (kind === 'audio') {
            return Promise.reject(new Error('boom'));
          }
          return original(kind, newDevice);
        });
        await endpointConnects();
        expect(await deviceController.acquireVideoInputStream()).to.equal(video);
      });

      it('reports no device id when the old stream had no track to read one from', async () => {
        gum.onFirstCall().resolves(new MediaStream());
        await deviceController.startAudioInput(stringDeviceId);
        const changes = { audioInputStreamEnded: sinon.stub() };
        deviceController.addDeviceChangeObserver(changes);
        gum.onSecondCall().rejects(new Error('NotFoundError'));
        await endpointConnects();
        expect(changes.audioInputStreamEnded.calledOnceWithExactly(undefined)).to.be.true;
      });

      it('tells the application its input is gone instead of reopening an application-supplied stream on a different device', async () => {
        await deviceController.startAudioInput(new MediaStream());
        const changes = { audioInputStreamEnded: sinon.stub() };
        deviceController.addDeviceChangeObserver(changes);
        await endpointConnects();
        expect(gum.called).to.be.false;
        expect(changes.audioInputStreamEnded.calledOnce).to.be.true;
      });

      it('stops video when the camera cannot be opened again, and still reopens audio', async () => {
        await deviceController.startVideoInput(stringDeviceId);
        await deviceController.startAudioInput(stringDeviceId);
        const audio = newStream();
        gum.withArgs(gum.firstCall.args[0]).rejects(new Error('NotFoundError'));
        gum.withArgs(gum.secondCall.args[0]).resolves(audio);
        const broker = { videoInputDidChange: sinon.stub(), audioInputDidChange: sinon.stub() };
        deviceController.addMediaStreamBrokerObserver(broker);
        const changes = { videoInputStreamEnded: sinon.stub() };
        deviceController.addDeviceChangeObserver(changes);
        await endpointConnects();
        expect(changes.videoInputStreamEnded.calledOnce).to.be.true;
        expect(broker.videoInputDidChange.calledOnceWithExactly(undefined)).to.be.true;
        expect(broker.audioInputDidChange.calledOnceWithExactly(audio)).to.be.true;
      });

      it('attaches the new microphone to Web Audio', async () => {
        deviceController = new DefaultDeviceController(logger, {
          vdiAdapter: adapter,
          enableWebAudio: true,
        });
        await deviceController.startAudioInput(stringDeviceId);
        // @ts-ignore
        const attach = sinon.spy(deviceController, 'attachAudioInputStreamToAudioContext');
        const audio = newStream();
        gum.resolves(audio);
        await endpointConnects();
        expect(attach.calledOnceWithExactly(audio)).to.be.true;
      });

      it('reports no device changes while the endpoint is away, and reports them after', async () => {
        await deviceController.listAudioInputDevices();
        const changes = { audioInputsChanged: sinon.stub() };
        deviceController.addDeviceChangeObserver(changes);
        observer.endpointDidDisconnect();
        (ucsdk.enumerateDevices as sinon.SinonStub).resolves([
          getMediaDeviceInfo('other-mic', 'audioinput', 'Other Mic', 'group'),
        ]);
        navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
        await clock.tickAsync(100);
        expect(changes.audioInputsChanged.called).to.be.false;
        await endpointConnects();
        expect(changes.audioInputsChanged.calledOnce).to.be.true;
      });

      it('reports device changes again after the endpoint cannot redirect', async () => {
        await deviceController.listAudioInputDevices();
        const changes = { audioInputsChanged: sinon.stub() };
        deviceController.addDeviceChangeObserver(changes);
        observer.endpointDidDisconnect();
        observer.endpointDidConnectWithoutRedirection();
        (ucsdk.enumerateDevices as sinon.SinonStub).resolves([
          getMediaDeviceInfo('other-mic', 'audioinput', 'Other Mic', 'group'),
        ]);
        navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
        await clock.tickAsync(100);
        expect(changes.audioInputsChanged.calledOnce).to.be.true;
      });

      it('keeps suppressing device changes when a newer disconnect arrives before an older reopen settles', async () => {
        await deviceController.listAudioInputDevices();
        await deviceController.startAudioInput(stringDeviceId);
        const changes = { audioInputsChanged: sinon.stub() };
        deviceController.addDeviceChangeObserver(changes);
        let resolveStaleReopen: (stream: MediaStream) => void;
        // The first call is startAudioInput's own; the second is the reopen's, kept pending.
        gum.onSecondCall().returns(
          new Promise<MediaStream>(resolve => {
            resolveStaleReopen = resolve;
          })
        );
        observer.endpointDidDisconnect();
        observer.endpointDidConnect(); // starts a reopen stuck on the microphone
        await clock.tickAsync(0);
        observer.endpointDidDisconnect(); // a second, later disconnect
        resolveStaleReopen(newStream()); // the stale reopen settles after it
        await clock.tickAsync(100);
        (ucsdk.enumerateDevices as sinon.SinonStub).resolves([
          getMediaDeviceInfo('other-mic', 'audioinput', 'Other Mic', 'group'),
        ]);
        navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
        await clock.tickAsync(100);
        expect(changes.audioInputsChanged.called).to.be.false;
        gum.resolves(newStream());
        await endpointConnects(); // the reopen for the second disconnect
        navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
        await clock.tickAsync(100);
        expect(changes.audioInputsChanged.calledOnce).to.be.true;
      });

      it('logs when the microphone cannot be opened again for something other than getUserMedia', async () => {
        const error = sinon.spy(logger, 'error');
        await deviceController.startAudioInput(stringDeviceId);
        // @ts-ignore
        sinon.stub(deviceController, 'handleNewInputDevice').rejects(new Error('broken'));
        await endpointConnects();
        expect(
          error.calledWith(
            'could not open the audio input again on the VDI endpoint: Error: broken'
          )
        ).to.be.true;
        error.restore();
      });

      it('logs when the camera cannot be opened again for something other than getUserMedia', async () => {
        const error = sinon.spy(logger, 'error');
        await deviceController.startVideoInput(stringDeviceId);
        // @ts-ignore
        sinon.stub(deviceController, 'handleNewInputDevice').rejects(new Error('broken'));
        await endpointConnects();
        // Nothing runs after the camera, so this still goes through the generic handler.
        expect(
          error.calledWith('could not open the devices again on the VDI endpoint: Error: broken')
        ).to.be.true;
        error.restore();
      });

      it('stops observing the endpoint when destroyed', async () => {
        await deviceController.destroy();
        expect((adapter.removeObserver as sinon.SinonSpy).calledOnceWithExactly(observer)).to.be
          .true;
      });
    });
  });
});
