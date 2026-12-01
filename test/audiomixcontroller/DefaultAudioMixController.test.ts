// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as chai from 'chai';
import * as sinon from 'sinon';

import { DefaultBrowserBehavior } from '../../src';
import DefaultAudioMixController from '../../src/audiomixcontroller/DefaultAudioMixController';
import AudioMixObserver from '../../src/audiomixobserver/AudioMixObserver';
import NoOpLogger from '../../src/logger/NoOpLogger';
import NoOpMediaStreamBroker from '../../src/mediastreambroker/NoOpMediaStreamBroker';
import MediaStreamBrokerObserver from '../../src/mediastreambrokerobserver/MediaStreamBrokerObserver';
import DOMMockBehavior from '../dommock/DOMMockBehavior';
import DOMMockBuilder from '../dommock/DOMMockBuilder';
import { createFakeTimers } from '../utils/fakeTimerHelper';
import { citrixStream, makeCitrixAdapter, makeUcsdk } from '../vdi/citrix/FakeCitrixUCSDK';
import MockVDIAdapter from '../vdi/MockVDIAdapter';

describe('DefaultAudioMixController', () => {
  const expect: Chai.ExpectStatic = chai.expect;
  const logger = new NoOpLogger();
  let domMockBuilder: DOMMockBuilder;
  let behavior: DOMMockBehavior;
  let defaultAudioMixController: DefaultAudioMixController;
  let element: HTMLAudioElement;
  let device: MediaDeviceInfo;
  let stream: MediaStream;
  let clock: sinon.SinonFakeTimers;

  beforeEach(() => {
    clock = createFakeTimers();
    behavior = new DOMMockBehavior();
    domMockBuilder = new DOMMockBuilder(behavior);
    defaultAudioMixController = new DefaultAudioMixController(logger);
    element = new HTMLAudioElement();
    device = new MediaDeviceInfo();
    // @ts-ignore
    device.deviceId = 'device-id';
    stream = new MediaStream();
  });

  afterEach(() => {
    clock.restore();
    domMockBuilder.cleanup();
  });

  it('can be constructed', () => {
    expect(defaultAudioMixController).to.not.equal(null);
  });

  it('can bind an audio element, but not yet sink', async () => {
    // expect(await defaultAudioMixController.bindAudioElement(element)).to.equal(true);
    element.autoplay = false;
    try {
      await defaultAudioMixController.bindAudioElement(element);
    } catch (e) {
      throw new Error('This line should not be reached.');
    }
    expect(element.autoplay).to.equal(true);
  });

  it('can fail to bind an audio element when element does not exist', async () => {
    try {
      await defaultAudioMixController.bindAudioElement(null);
      throw new Error('This line should not be reached.');
    } catch (e) {
      expect(e.message).include('Cannot bind audio element');
    }
  });

  it('can unbind an audio element when element does not exist', async () => {
    await defaultAudioMixController.bindAudioDevice(device);
    await defaultAudioMixController.bindAudioStream(stream);
    defaultAudioMixController.unbindAudioElement();
    try {
      await defaultAudioMixController.bindAudioElement(element);
    } catch (e) {
      throw new Error('This line should not be reached.');
    }
    defaultAudioMixController.unbindAudioElement();
    try {
      await defaultAudioMixController.bindAudioStream(stream);
    } catch (e) {
      expect(e.messaage).to.include('bla');
    }
  });

  it('can successfully bind and sink an audio element', async () => {
    //@ts-ignore
    await element.setSinkId('anything');
    //@ts-ignore
    expect(element.sinkId).to.equal('anything');
    await defaultAudioMixController.bindAudioDevice(device);
    await defaultAudioMixController.bindAudioStream(stream);
    element.autoplay = false;
    try {
      await defaultAudioMixController.bindAudioElement(element);
    } catch (e) {
      throw new Error('This line should not be reached.');
    }
    expect(element.autoplay).to.equal(true);
    // @ts-ignore
    expect(element.sinkId).to.equal('device-id');
  });

  it('Does not throw error on failure to bindAudioStream. Just logs error. (with logger)', async () => {
    behavior.setSinkIdSupported = false;
    domMockBuilder = new DOMMockBuilder(behavior);
    defaultAudioMixController = new DefaultAudioMixController(logger);
    await defaultAudioMixController.bindAudioElement(element);
    //@ts-ignore
    await element.setSinkId(undefined);
    try {
      await defaultAudioMixController.bindAudioStream(stream);
    } catch (e) {
      throw new Error('This line should not be reached.');
    }

    defaultAudioMixController = new DefaultAudioMixController(logger);
    try {
      await defaultAudioMixController.bindAudioStream(stream);
    } catch (e) {
      throw new Error('This line should not be reached.');
    }

    defaultAudioMixController = new DefaultAudioMixController();
    //@ts-ignore
    await element.setSinkId('sink-id');
    await defaultAudioMixController.bindAudioElement(element);
    //@ts-ignore
    await element.setSinkId(undefined);
    try {
      await defaultAudioMixController.bindAudioStream(stream);
    } catch (e) {
      throw new Error('This line should not be reached.');
    }
  });

  it('does nothing when trying to bind an audio stream and the stream does not exist', async () => {
    try {
      await defaultAudioMixController.bindAudioStream(null);
    } catch (e) {
      throw new Error('This line should not be reached.');
    }
  });

  it('can successfully bind and sink an audio stream', async () => {
    try {
      await defaultAudioMixController.bindAudioDevice(device);
      await defaultAudioMixController.bindAudioElement(element);
      await defaultAudioMixController.bindAudioStream(stream);
    } catch (e) {
      throw new Error('This line should not be reached.');
    }
  });

  it('throws an error if browser does not support setSinkId', async () => {
    behavior.setSinkIdSupported = false;
    domMockBuilder = new DOMMockBuilder(behavior);

    expect(new DefaultBrowserBehavior().supportsSetSinkId()).to.be.false;

    defaultAudioMixController = new DefaultAudioMixController(logger);

    // First we need an element to bind to.
    await defaultAudioMixController.bindAudioElement(element);
    try {
      await defaultAudioMixController.bindAudioDevice(device);
      throw new Error('This line should not be reached.');
    } catch (e) {
      expect(e.message).include(
        'Cannot select audio output device. This browser does not support setSinkId.'
      );
    }
  });

  it('can successfully bind and sink an audio stream in Chromium based browser', async () => {
    behavior.browserName = 'chrome';
    domMockBuilder = new DOMMockBuilder(behavior);
    defaultAudioMixController = new DefaultAudioMixController(logger);
    try {
      await defaultAudioMixController.bindAudioDevice(device);
      await defaultAudioMixController.bindAudioElement(element);
      await defaultAudioMixController.bindAudioStream(stream);
    } catch (e) {
      throw new Error('This line should not be reached.');
    }
    expect(element.srcObject).to.equal(stream);
  });

  it('can bind an audio device, but not yet sink', async () => {
    // @ts-ignore
    await element.setSinkId('random-id');
    await defaultAudioMixController.bindAudioElement(element);
    await defaultAudioMixController.bindAudioDevice(device);
    // @ts-ignore
    expect(element.sinkId).to.equal('device-id');

    // @ts-ignore
    await element.setSinkId('random-id');
    behavior.setSinkIdSucceeds = false;
    domMockBuilder = new DOMMockBuilder(behavior);
    defaultAudioMixController = new DefaultAudioMixController(logger);
    try {
      await defaultAudioMixController.bindAudioDevice(device);
    } catch (e) {
      throw new Error('This line should not be reached.');
    }
    // @ts-ignore
    expect(element.sinkId).to.not.equal('device-id');
    // @ts-ignore
    expect(element.sinkId).to.equal('random-id');
  });

  it('does nothing if we try to bind an audio device when device does not exist', async () => {
    try {
      await defaultAudioMixController.bindAudioDevice(null);
    } catch (e) {
      throw new Error('This line should not be reached.');
    }
  });

  it('can successfully bind and sink an audio device', async () => {
    try {
      await defaultAudioMixController.bindAudioStream(stream);
      await defaultAudioMixController.bindAudioElement(element);
      await defaultAudioMixController.bindAudioDevice(device);
    } catch (e) {
      throw new Error('This line should not be reached.');
    }
  });

  it('can successfully set audio element and unbind element', async () => {
    behavior.browserName = 'chrome';
    domMockBuilder = new DOMMockBuilder(behavior);
    defaultAudioMixController = new DefaultAudioMixController(logger);
    await defaultAudioMixController.bindAudioElement(element);
    defaultAudioMixController.unbindAudioElement();
    expect(element.srcObject).to.equal(null);
  });

  it('can switch between audio elements and streams', async () => {
    behavior.browserName = 'chrome';
    domMockBuilder = new DOMMockBuilder(behavior);
    defaultAudioMixController = new DefaultAudioMixController(logger);
    const element2 = new HTMLAudioElement();
    const stream2 = new MediaStream();
    await defaultAudioMixController.bindAudioElement(element);
    await defaultAudioMixController.bindAudioStream(stream);
    await defaultAudioMixController.bindAudioElement(element2);
    await defaultAudioMixController.bindAudioStream(stream2);
    expect(element.srcObject).to.equal(stream);
    expect(element2.srcObject).to.equal(stream2);
  });

  it('can bind and unbind between various audio elements and streams', async () => {
    behavior.browserName = 'chrome';
    domMockBuilder = new DOMMockBuilder(behavior);
    defaultAudioMixController = new DefaultAudioMixController(logger);
    const element2 = new HTMLAudioElement();
    const stream2 = new MediaStream();
    await defaultAudioMixController.bindAudioElement(element);
    await defaultAudioMixController.bindAudioStream(stream);
    defaultAudioMixController.unbindAudioElement();
    await defaultAudioMixController.bindAudioElement(element2);
    await defaultAudioMixController.bindAudioStream(stream2);
    expect(element.srcObject).to.equal(null);
    expect(element2.srcObject).to.equal(stream2);
  });

  it('can execute calls to the 3 bind methods consecutively in Chromium based browser', async () => {
    behavior.browserName = 'chrome';
    domMockBuilder = new DOMMockBuilder(behavior);
    defaultAudioMixController = new DefaultAudioMixController(logger);
    await defaultAudioMixController.bindAudioDevice(device);
    await defaultAudioMixController.bindAudioElement(element);
    await defaultAudioMixController.bindAudioStream(stream);
    expect(element.srcObject).to.equal(stream);
    expect(await defaultAudioMixController.getCurrentMeetingAudioStream()).to.equal(stream);
  });

  it('can execute 3 bind and unbind methods consecutively in Chromium based browser', async () => {
    behavior.browserName = 'chrome';
    domMockBuilder = new DOMMockBuilder(behavior);
    defaultAudioMixController = new DefaultAudioMixController(logger);
    await defaultAudioMixController.bindAudioDevice(device);
    await defaultAudioMixController.bindAudioElement(element);
    await defaultAudioMixController.bindAudioStream(stream);
    defaultAudioMixController.unbindAudioElement();
    expect(element.srcObject).to.equal(null);
  });

  it('unbind null audio stream', async () => {
    behavior.browserName = 'chrome';
    domMockBuilder = new DOMMockBuilder(behavior);
    defaultAudioMixController = new DefaultAudioMixController(logger);
    let audioMixCount = 0;
    const observer: AudioMixObserver = {
      meetingAudioStreamBecameActive: (_streamToAdd: MediaStream): void => {
        audioMixCount += 1;
      },
      meetingAudioStreamBecameInactive: (_streamToRemove: MediaStream): void => {
        audioMixCount -= 1;
      },
    };
    await defaultAudioMixController.bindAudioDevice(device);
    await defaultAudioMixController.addAudioMixObserver(observer);
    await defaultAudioMixController.bindAudioElement(element);
    defaultAudioMixController.unbindAudioElement();
    // Advance fake timers to process async observer callbacks scheduled via setTimeout(callback, 0)
    await clock.tickAsync(10);
    expect(audioMixCount).to.equal(0);
  });

  it('listens to bind unbind audio stream', async () => {
    behavior.browserName = 'chrome';
    domMockBuilder = new DOMMockBuilder(behavior);
    defaultAudioMixController = new DefaultAudioMixController(logger);
    await defaultAudioMixController.bindAudioDevice(device);
    await defaultAudioMixController.bindAudioElement(element);

    let audioMixCount = 0;
    const observer: AudioMixObserver = {
      meetingAudioStreamBecameActive: (_streamToAdd: MediaStream): void => {
        audioMixCount += 1;
      },
      meetingAudioStreamBecameInactive: (_streamToRemove: MediaStream): void => {
        audioMixCount -= 1;
      },
    };
    expect(audioMixCount).to.equal(0);
    await defaultAudioMixController.addAudioMixObserver(observer);
    await defaultAudioMixController.bindAudioStream(stream);
    // Advance fake timers to process async observer callbacks scheduled via setTimeout(callback, 0)
    await clock.tickAsync(10);
    expect(audioMixCount).to.equal(1);

    const stream2 = new MediaStream();
    await defaultAudioMixController.bindAudioStream(stream2);
    await clock.tickAsync(10);
    expect(audioMixCount).to.equal(1);

    defaultAudioMixController.unbindAudioElement();
    await clock.tickAsync(10);
    expect(audioMixCount).to.equal(0);

    defaultAudioMixController.removeAudioMixObserver(observer);
  });

  it('can bind an audio element when sinkId does not exist but we do not try to set one', async () => {
    // @ts-ignore
    await element.setSinkId(undefined);
    await defaultAudioMixController.bindAudioElement(element);
  });

  it('can fail to bind an audio element when sinkId does not exist but our device has an ID', async () => {
    // @ts-ignore
    await element.setSinkId(undefined);
    await defaultAudioMixController.bindAudioDevice(device);
    try {
      await defaultAudioMixController.bindAudioElement(element);
      throw new Error('This line should not be reached.');
    } catch (e) {
      expect(e.message).to.include(
        'Cannot select audio output device. This browser does not support setSinkId.'
      );
    }
  });

  it('throws an error when setSinkId call errors out existingAudioElement', async () => {
    behavior.setSinkIdSucceeds = false;
    behavior.browserName = 'chrome';
    domMockBuilder = new DOMMockBuilder(behavior);
    defaultAudioMixController = new DefaultAudioMixController(logger);
    try {
      await defaultAudioMixController.bindAudioElement(element);
      throw new Error('This line should not be reached.');
    } catch (e) {
      expect(e.message).to.include('Failed to set sinkId');
    }

    defaultAudioMixController = new DefaultAudioMixController();
    try {
      await defaultAudioMixController.bindAudioElement(element);
      throw new Error('This line should not be reached.');
    } catch (e) {
      expect(e.message).to.include('Failed to set sinkId');
    }
  });

  it('throws an error when setSinkId call errors out for current audioElement', async () => {
    behavior.setSinkIdSucceeds = false;
    behavior.browserName = 'firefox';
    domMockBuilder = new DOMMockBuilder(behavior);
    defaultAudioMixController = new DefaultAudioMixController(logger);
    try {
      await defaultAudioMixController.bindAudioElement(element);
      throw new Error('This line should not be reached.');
    } catch (e) {
      expect(e.message).to.include('Failed to set sinkId');
    }

    defaultAudioMixController = new DefaultAudioMixController();
    try {
      await defaultAudioMixController.bindAudioElement(element);
      throw new Error('This line should not be reached.');
    } catch (e) {
      expect(e.message).to.include('Failed to set sinkId');
    }
  });

  describe('audioOutputDidChange', () => {
    it('Handle audio output change event', () => {
      class ObserverMediaStreamBroker extends NoOpMediaStreamBroker {
        private mediaStreamBrokerObservers: Set<MediaStreamBrokerObserver> =
          new Set<MediaStreamBrokerObserver>();
        addMediaStreamBrokerObserver(observer: MediaStreamBrokerObserver): void {
          this.mediaStreamBrokerObservers.add(observer);
        }
        removeMediaStreamBrokerObserver(observer: MediaStreamBrokerObserver): void {
          this.mediaStreamBrokerObservers.delete(observer);
        }
        triggerAudioOutputChangeEvent(device: MediaDeviceInfo | null): void {
          for (const observer of this.mediaStreamBrokerObservers) {
            observer.audioOutputDidChange(device);
          }
        }
      }
      const mediaStreamBroker = new ObserverMediaStreamBroker();
      mediaStreamBroker.addMediaStreamBrokerObserver(defaultAudioMixController);
      const spy = sinon.spy(defaultAudioMixController, 'bindAudioDevice');
      mediaStreamBroker.triggerAudioOutputChangeEvent(null);
      expect(spy.calledOnceWith(null)).to.be.true;
      mediaStreamBroker.removeMediaStreamBrokerObserver(defaultAudioMixController);
      spy.restore();
    });
  });

  describe('VDI adapter', () => {
    it('binds the element when the application binds it, before the stream', async () => {
      const adapter = new MockVDIAdapter();
      const controller = new DefaultAudioMixController(logger, adapter);
      await controller.bindAudioElement(element);
      const calls = adapter.callsOf('bindAudioElement');
      expect(calls.length).to.equal(1);
      expect(calls[0][0]).to.equal(element);
      expect(calls[0][2]).to.not.be.ok;

      await controller.bindAudioStream(stream);
      expect(adapter.callsOf('bindAudioElement').length).to.equal(1);
      expect(element.srcObject).to.equal(stream);
    });

    it('unbinds the element after clearing the stream', async () => {
      const adapter = new MockVDIAdapter();
      const controller = new DefaultAudioMixController(logger, adapter);
      await controller.bindAudioElement(element);
      await controller.bindAudioStream(stream);
      controller.unbindAudioElement();

      expect(adapter.callsOf('unbindAudioElement')).to.deep.equal([[element, null, null]]);
    });

    it('keeps the element bound across a Chromium sink change', async () => {
      behavior.browserName = 'chrome';
      domMockBuilder = new DOMMockBuilder(behavior);
      const adapter = new MockVDIAdapter();
      const controller = new DefaultAudioMixController(logger, adapter);
      await controller.bindAudioElement(element);
      await controller.bindAudioStream(stream);

      await controller.bindAudioDevice(device);

      expect(adapter.calls.map(call => call[0])).to.deep.equal(['bindAudioElement']);
      expect(element.srcObject).to.equal(stream);
    });

    it('changes the sink and unbinds an element mapped by the Citrix UCSDK', async () => {
      behavior.browserName = 'chrome';
      domMockBuilder = new DOMMockBuilder(behavior);
      const ucsdk = makeUcsdk();
      const controller = new DefaultAudioMixController(logger, makeCitrixAdapter(ucsdk));
      const citrix = citrixStream();
      await controller.bindAudioElement(element);
      await controller.bindAudioStream(citrix);

      await controller.bindAudioDevice(device);
      expect(element.sinkId).to.equal('device-id');
      await controller.bindAudioDevice(null);
      expect(element.sinkId).to.equal('default');
      expect(element.srcObject).to.equal(citrix);

      controller.unbindAudioElement();
      expect((ucsdk.disposeAudioElement as sinon.SinonSpy).calledOnceWith(element)).to.be.true;
    });

    describe('binds an element the Citrix UCSDK disposed again before its stream', () => {
      let ucsdk: ReturnType<typeof makeUcsdk>;
      let first: DefaultAudioMixController;

      beforeEach(async () => {
        behavior.browserName = 'chrome';
        domMockBuilder = new DOMMockBuilder(behavior);
        ucsdk = makeUcsdk();
        first = new DefaultAudioMixController(logger, makeCitrixAdapter(ucsdk));
        await first.bindAudioElement(element);
        await first.bindAudioStream(citrixStream());
        first.unbindAudioElement();
      });

      it('without an output device', async () => {
        const second = new DefaultAudioMixController(logger, makeCitrixAdapter(ucsdk));
        await second.bindAudioElement(element);
        const citrix = citrixStream();
        await second.bindAudioStream(citrix);
        expect(element.srcObject).to.equal(citrix);
        expect((ucsdk.mapAudioElement as sinon.SinonSpy).calledTwice).to.be.true;
      });

      it('with an output device chosen first', async () => {
        const second = new DefaultAudioMixController(logger, makeCitrixAdapter(ucsdk));
        await second.bindAudioDevice(device);
        await second.bindAudioElement(element);
        expect(element.sinkId).to.equal('device-id');
      });
    });

    it('only assigns srcObject without an adapter', async () => {
      behavior.browserName = 'chrome';
      domMockBuilder = new DOMMockBuilder(behavior);
      const controller = new DefaultAudioMixController(logger);
      await controller.bindAudioElement(element);
      await controller.bindAudioStream(stream);
      expect(element.srcObject).to.equal(stream);

      await controller.bindAudioDevice(device);
      controller.unbindAudioElement();
      expect(element.srcObject).to.equal(null);
    });
  });
});
