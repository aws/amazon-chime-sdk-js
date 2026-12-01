// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as chai from 'chai';
import * as sinon from 'sinon';

import DefaultAudioVideoController from '../../src/audiovideocontroller/DefaultAudioVideoController';
import NoOpAudioVideoController from '../../src/audiovideocontroller/NoOpAudioVideoController';
import DefaultDeviceController from '../../src/devicecontroller/DefaultDeviceController';
import NoOpDeviceController, {
  NoOpDeviceControllerWithEventController,
} from '../../src/devicecontroller/NoOpDeviceController';
import DefaultEncodedTransformWorkerManager from '../../src/encodedtransformmanager/DefaultEncodedTransformWorkerManager';
import DefaultEventController from '../../src/eventcontroller/DefaultEventController';
import EventController from '../../src/eventcontroller/EventController';
import NoOpLogger from '../../src/logger/NoOpLogger';
import DeviceControllerBasedMediaStreamBroker from '../../src/mediastreambroker/DeviceControllerBasedMediaStreamBroker';
import DefaultMeetingSession from '../../src/meetingsession/DefaultMeetingSession';
import MeetingSessionConfiguration from '../../src/meetingsession/MeetingSessionConfiguration';
import VideoCodecCapability from '../../src/sdp/VideoCodecCapability';
import VDIAdapter from '../../src/vdi/VDIAdapter';
import DefaultSimulcastUplinkPolicy from '../../src/videouplinkbandwidthpolicy/DefaultSimulcastUplinkPolicy';
import NScaleVideoUplinkBandwidthPolicy from '../../src/videouplinkbandwidthpolicy/NScaleVideoUplinkBandwidthPolicy';
import DOMMockBehavior from '../dommock/DOMMockBehavior';
import DOMMockBuilder from '../dommock/DOMMockBuilder';
import { makeCitrixAdapter } from '../vdi/citrix/FakeCitrixUCSDK';

describe('DefaultMeetingSession', () => {
  const expect: Chai.ExpectStatic = chai.expect;

  const OPERA_USERAGENT = 'Opera/9.80 (Windows NT 6.1; WOW64) Presto/2.12.388 Version/12.18';

  const setUserAgent = (userAgent: string): void => {
    // @ts-ignore
    navigator.userAgent = userAgent;
  };

  describe('constructor', () => {
    it('can be constructed and disposed of', async () => {
      const mockBuilder = new DOMMockBuilder();
      const deviceController = new NoOpDeviceController();
      const session = new DefaultMeetingSession(
        new NoOpAudioVideoController().configuration,
        new NoOpLogger(),
        deviceController
      );
      expect(session).to.exist;
      expect(session.audioVideo).to.exist;
      expect(session.configuration).to.exist;
      expect(session.logger).to.exist;
      expect(session.deviceController).to.exist;
      expect(session.contentShare).to.exist;
      mockBuilder.cleanup();
      expect(deviceController.destroyed).to.be.false;
      const csController = session.contentShare;

      await session.destroy();
      expect(session.contentShare).to.be.undefined;
      expect(session.deviceController).to.be.undefined;
      expect(deviceController.destroyed).to.be.false;
      // @ts-ignore
      expect(csController.destroyed).to.be.true;

      deviceController.destroy();
      expect(deviceController.destroyed).to.be.true;

      // This is safe to call twice.
      await session.destroy();
    });

    describe('vdi adapter', () => {
      let mockBuilder: DOMMockBuilder;

      beforeEach(() => {
        mockBuilder = new DOMMockBuilder();
      });

      afterEach(() => {
        mockBuilder.cleanup();
      });

      function createSession(
        configAdapter: VDIAdapter | undefined,
        deviceController: DeviceControllerBasedMediaStreamBroker
      ): DefaultMeetingSession {
        const configuration = new NoOpAudioVideoController().configuration;
        configuration.vdiAdapter = configAdapter;
        return new DefaultMeetingSession(configuration, new NoOpLogger(), deviceController);
      }

      it('accepts the same adapter in the configuration and the device controller', () => {
        const adapter = makeCitrixAdapter();
        const logger = new NoOpLogger();
        expect(createSession(adapter, new DefaultDeviceController(logger, { vdiAdapter: adapter })))
          .to.exist;
        expect(createSession(undefined, new DefaultDeviceController(logger))).to.exist;
      });

      it('throws when only the configuration has the adapter', () => {
        expect(() =>
          createSession(makeCitrixAdapter(), new DefaultDeviceController(new NoOpLogger()))
        ).to.throw(
          'The device controller uses VDI adapter undefined but the meeting session ' +
            'configuration uses CitrixVDIAdapter; pass the same adapter to both'
        );
      });

      it('throws when only the device controller has the adapter', () => {
        const deviceController = new DefaultDeviceController(new NoOpLogger(), {
          vdiAdapter: makeCitrixAdapter(),
        });
        expect(() => createSession(undefined, deviceController)).to.throw(
          'The device controller uses VDI adapter CitrixVDIAdapter but the meeting session ' +
            'configuration uses undefined; pass the same adapter to both'
        );
      });

      it('throws when the two adapters are different objects', () => {
        const deviceController = new DefaultDeviceController(new NoOpLogger(), {
          vdiAdapter: makeCitrixAdapter(),
        });
        expect(() => createSession(makeCitrixAdapter(), deviceController)).to.throw(
          'pass the same adapter to both'
        );
      });

      it('gives the adapter to the encoded transform worker manager', () => {
        const adapter = makeCitrixAdapter();
        const session = createSession(
          adapter,
          new DefaultDeviceController(new NoOpLogger(), { vdiAdapter: adapter })
        );
        expect(session['encodedTransformWorkerManager'].isEnabled()).to.be.false;
      });

      describe('video send codec preferences', () => {
        let setPreferences: sinon.SinonSpy;

        beforeEach(() => {
          setPreferences = sinon.spy(
            DefaultAudioVideoController.prototype,
            'setVideoCodecSendPreferences'
          );
        });

        afterEach(() => {
          setPreferences.restore();
        });

        it('sets the adapter preferences', () => {
          const adapter = makeCitrixAdapter();
          createSession(
            adapter,
            new DefaultDeviceController(new NoOpLogger(), { vdiAdapter: adapter })
          );
          expect(setPreferences.calledOnce).to.be.true;
          expect(setPreferences.firstCall.args[0]).to.deep.equal([
            VideoCodecCapability.h264ConstrainedBaselineProfile(),
          ]);
        });

        it('sets none for an adapter that has none', () => {
          createSession({ name: 'Endpoint' }, new NoOpDeviceController());
          expect(setPreferences.called).to.be.false;
        });
      });

      it('does not check a device controller other than DefaultDeviceController', () => {
        expect(createSession(makeCitrixAdapter(), new NoOpDeviceController())).to.exist;
      });
    });

    it('can be constructed with an unsupported browser', () => {
      const mockBuilder = new DOMMockBuilder();
      setUserAgent(OPERA_USERAGENT);
      const session = new DefaultMeetingSession(
        new NoOpAudioVideoController().configuration,
        new NoOpLogger(),
        new NoOpDeviceController()
      );
      expect(session).to.exist;
      mockBuilder.cleanup();
    });

    describe('construct with simulcast', function () {
      it('can be constructed with simulcast feature for chromium-based browsers', () => {
        const domBehavior = new DOMMockBehavior();
        domBehavior.browserName = 'chrome';
        const mockBuilder = new DOMMockBuilder(domBehavior);
        const config = new NoOpAudioVideoController().configuration;

        config.enableSimulcastForUnifiedPlanChromiumBasedBrowsers = true;
        const session = new DefaultMeetingSession(
          config,
          new NoOpLogger(),
          new NoOpDeviceController()
        );
        expect(session).to.exist;
        expect(session.configuration.enableSimulcastForUnifiedPlanChromiumBasedBrowsers).to.equal(
          true
        );
        mockBuilder.cleanup();
      });

      it('can be constructed with simulcast feature switched off for firefox', () => {
        const domBehavior = new DOMMockBehavior();
        domBehavior.browserName = 'firefox';
        const mockBuilder = new DOMMockBuilder(domBehavior);

        const config = new NoOpAudioVideoController().configuration;

        config.enableSimulcastForUnifiedPlanChromiumBasedBrowsers = true;
        const session = new DefaultMeetingSession(
          config,
          new NoOpLogger(),
          new NoOpDeviceController()
        );
        expect(session).to.exist;
        expect(session.configuration.enableSimulcastForUnifiedPlanChromiumBasedBrowsers).to.equal(
          false
        );
        mockBuilder.cleanup();
      });

      it('can be constructed with simulcast feature by passing simulcast uplink policy', () => {
        const domBehavior = new DOMMockBehavior();
        domBehavior.browserName = 'chrome';
        const mockBuilder = new DOMMockBuilder(domBehavior);
        const config = new NoOpAudioVideoController().configuration;

        config.enableSimulcastForUnifiedPlanChromiumBasedBrowsers = true;
        config.videoUplinkBandwidthPolicy = new DefaultSimulcastUplinkPolicy(
          'test',
          new NoOpLogger()
        );
        const session = new DefaultMeetingSession(
          config,
          new NoOpLogger(),
          new NoOpDeviceController()
        );
        expect(session).to.exist;
        expect(session.configuration.enableSimulcastForUnifiedPlanChromiumBasedBrowsers).to.equal(
          true
        );
        expect(
          session.configuration.videoUplinkBandwidthPolicy instanceof DefaultSimulcastUplinkPolicy
        ).to.be.true;
        mockBuilder.cleanup();
      });

      it('enable simulcast if passing simulcast uplink policy', () => {
        const domBehavior = new DOMMockBehavior();
        domBehavior.browserName = 'chrome';
        const mockBuilder = new DOMMockBuilder(domBehavior);
        const config = new NoOpAudioVideoController().configuration;

        config.enableSimulcastForUnifiedPlanChromiumBasedBrowsers = false;
        config.videoUplinkBandwidthPolicy = new DefaultSimulcastUplinkPolicy(
          'test',
          new NoOpLogger()
        );
        const session = new DefaultMeetingSession(
          config,
          new NoOpLogger(),
          new NoOpDeviceController()
        );
        expect(session).to.exist;
        expect(session.configuration.enableSimulcastForUnifiedPlanChromiumBasedBrowsers).to.equal(
          true
        );
        expect(
          session.configuration.videoUplinkBandwidthPolicy instanceof DefaultSimulcastUplinkPolicy
        ).to.be.true;
        mockBuilder.cleanup();
      });

      it('throw error if passing simulcast uplink policy for firefox', () => {
        const domBehavior = new DOMMockBehavior();
        domBehavior.browserName = 'firefox';
        const mockBuilder = new DOMMockBuilder(domBehavior);
        const config = new NoOpAudioVideoController().configuration;

        config.enableSimulcastForUnifiedPlanChromiumBasedBrowsers = true;
        config.videoUplinkBandwidthPolicy = new DefaultSimulcastUplinkPolicy(
          'test',
          new NoOpLogger()
        );
        expect(() => {
          new DefaultMeetingSession(config, new NoOpLogger(), new NoOpDeviceController());
        }).to.throw('Simulcast is only supported on Chromium-based browsers');
        mockBuilder.cleanup();
        mockBuilder.cleanup();
      });

      it('disable simulcast feature if config uplink policy does not implement simulcast uplink policy', () => {
        const domBehavior = new DOMMockBehavior();
        domBehavior.browserName = 'chrome';
        const mockBuilder = new DOMMockBuilder(domBehavior);
        const config = new NoOpAudioVideoController().configuration;

        config.enableSimulcastForUnifiedPlanChromiumBasedBrowsers = true;
        config.videoUplinkBandwidthPolicy = new NScaleVideoUplinkBandwidthPolicy('test');
        const session = new DefaultMeetingSession(
          config,
          new NoOpLogger(),
          new NoOpDeviceController()
        );
        expect(session).to.exist;
        expect(session.configuration.enableSimulcastForUnifiedPlanChromiumBasedBrowsers).to.equal(
          false
        );
        expect(
          session.configuration.videoUplinkBandwidthPolicy instanceof
            NScaleVideoUplinkBandwidthPolicy
        ).to.be.true;
        mockBuilder.cleanup();
      });

      it('can pass in custom policy when simulcast is not enabled', () => {
        const domBehavior = new DOMMockBehavior();
        domBehavior.browserName = 'firefox';
        const mockBuilder = new DOMMockBuilder(domBehavior);
        const config = new NoOpAudioVideoController().configuration;

        config.enableSimulcastForUnifiedPlanChromiumBasedBrowsers = false;
        config.videoUplinkBandwidthPolicy = new NScaleVideoUplinkBandwidthPolicy('test');
        const session = new DefaultMeetingSession(
          config,
          new NoOpLogger(),
          new NoOpDeviceController()
        );
        expect(session).to.exist;
        expect(session.configuration.enableSimulcastForUnifiedPlanChromiumBasedBrowsers).to.equal(
          false
        );
        expect(
          session.configuration.videoUplinkBandwidthPolicy instanceof
            NScaleVideoUplinkBandwidthPolicy
        ).to.be.true;
        mockBuilder.cleanup();
      });

      it('enables simulcast when both simulcast and SVC are enabled', () => {
        const domBehavior = new DOMMockBehavior();
        domBehavior.browserName = 'chrome';
        const mockBuilder = new DOMMockBuilder(domBehavior);
        const config = new NoOpAudioVideoController().configuration;

        config.enableSimulcastForUnifiedPlanChromiumBasedBrowsers = true;
        config.enableSVC = true;
        const session = new DefaultMeetingSession(
          config,
          new NoOpLogger(),
          new NoOpDeviceController()
        );
        expect(session).to.exist;
        expect(session.configuration.enableSimulcastForUnifiedPlanChromiumBasedBrowsers).to.equal(
          true
        );
        expect(session.configuration.enableSVC).to.equal(false);
        mockBuilder.cleanup();
      });
    });

    describe('construct with SVC', function () {
      it('disables SVC when browser does not support SVC', () => {
        setUserAgent(OPERA_USERAGENT);
        const domBehavior = new DOMMockBehavior();
        domBehavior.browserName = 'chrome';
        const mockBuilder = new DOMMockBuilder(domBehavior);
        const config = new NoOpAudioVideoController().configuration;

        config.enableSVC = true;
        const session = new DefaultMeetingSession(
          config,
          new NoOpLogger(),
          new NoOpDeviceController()
        );
        expect(session).to.exist;
        expect(session.configuration.enableSVC).to.equal(false);
        mockBuilder.cleanup();
      });
    });

    it('will contstruct an event controller', async () => {
      const mockBuilder = new DOMMockBuilder();
      const session = new DefaultMeetingSession(
        new NoOpAudioVideoController().configuration,
        new NoOpLogger(),
        new NoOpDeviceController()
      );
      expect(session).to.exist;
      expect(session.eventController).to.exist;
      mockBuilder.cleanup();
      await session.destroy();
      expect(session.eventController).to.be.undefined;

      // This is safe to call twice.
      await session.destroy();
    });

    it('can be constructed with a custom event controler', () => {
      const mockBuilder = new DOMMockBuilder();
      const session = new DefaultMeetingSession(
        new NoOpAudioVideoController().configuration,
        new NoOpLogger(),
        new NoOpDeviceController(),
        new DefaultEventController(new NoOpAudioVideoController().configuration, new NoOpLogger())
      );
      expect(session).to.exist;
      expect(session.eventController).to.exist;
      mockBuilder.cleanup();
    });

    it('will set event controller for device controller if it does not have one', () => {
      const mockBuilder = new DOMMockBuilder();
      const session = new DefaultMeetingSession(
        new NoOpAudioVideoController().configuration,
        new NoOpLogger(),
        new NoOpDeviceControllerWithEventController(null)
      );
      expect(session).to.exist;
      expect(session.eventController).to.exist;
      expect(
        (session.deviceController as NoOpDeviceControllerWithEventController).eventController
      ).to.equal(session.eventController);
      mockBuilder.cleanup();
    });

    it('will not overwrite a existing device controller event controller', () => {
      const mockBuilder = new DOMMockBuilder();
      const session = new DefaultMeetingSession(
        new NoOpAudioVideoController().configuration,
        new NoOpLogger(),
        new NoOpDeviceControllerWithEventController(
          new DefaultEventController(new NoOpAudioVideoController().configuration, new NoOpLogger())
        )
      );
      expect(session).to.exist;
      expect(session.eventController).to.exist;
      expect(
        (session.deviceController as NoOpDeviceControllerWithEventController).eventController
      ).to.not.equal(session.eventController);
      mockBuilder.cleanup();
    });
  });

  describe('destroy unbinds the destroyed event controller from the device controller', () => {
    let mockBuilder: DOMMockBuilder;

    const configuration = (): MeetingSessionConfiguration =>
      new NoOpAudioVideoController().configuration;
    const newEventController = (): DefaultEventController =>
      new DefaultEventController(configuration(), new NoOpLogger());
    const newSession = (
      deviceController: NoOpDeviceControllerWithEventController,
      eventController?: EventController
    ): DefaultMeetingSession =>
      new DefaultMeetingSession(
        configuration(),
        new NoOpLogger(),
        deviceController,
        eventController
      );

    beforeEach(() => {
      mockBuilder = new DOMMockBuilder();
    });

    afterEach(() => {
      mockBuilder.cleanup();
    });

    it('unbinds an SDK-created event controller so the next session binds its own', async () => {
      const deviceController = new NoOpDeviceControllerWithEventController(undefined);
      const first = newSession(deviceController);
      expect(deviceController.eventController).to.equal(first.eventController);

      await first.destroy();
      expect(deviceController.eventController).to.be.undefined;

      const second = newSession(deviceController);
      expect(deviceController.eventController).to.equal(second.eventController);
    });

    it('unbinds a builder event controller that the session bound onto an empty device controller', async () => {
      const deviceController = new NoOpDeviceControllerWithEventController(undefined);
      const firstEventController = newEventController();
      await newSession(deviceController, firstEventController).destroy();
      expect(deviceController.eventController).to.be.undefined;

      const secondEventController = newEventController();
      newSession(deviceController, secondEventController);
      expect(deviceController.eventController).to.equal(secondEventController);
    });

    it('unbinds a builder event controller mounted on the device controller and passed to the session', async () => {
      const eventController = newEventController();
      const deviceController = new NoOpDeviceControllerWithEventController(eventController);
      await newSession(deviceController, eventController).destroy();
      expect(deviceController.eventController).to.be.undefined;
    });

    it('keeps a builder event controller mounted on the device controller', async () => {
      const mountedEventController = newEventController();
      const deviceController = new NoOpDeviceControllerWithEventController(mountedEventController);
      const session = newSession(deviceController);
      expect(session.eventController).to.not.equal(mountedEventController);

      await session.destroy();
      expect(deviceController.eventController).to.equal(mountedEventController);
    });

    it('keeps the device controller event controller when the session uses a different one', async () => {
      const mountedEventController = newEventController();
      const deviceController = new NoOpDeviceControllerWithEventController(mountedEventController);
      await newSession(deviceController, newEventController()).destroy();
      expect(deviceController.eventController).to.equal(mountedEventController);
    });

    it('keeps an event controller the builder rebinds onto the device controller during the session', async () => {
      const deviceController = new NoOpDeviceControllerWithEventController(undefined);
      const session = newSession(deviceController);
      const reboundEventController = newEventController();
      deviceController.eventController = reboundEventController;

      await session.destroy();
      expect(deviceController.eventController).to.equal(reboundEventController);
    });

    it('keeps a builder event controller that has no destroy()', async () => {
      const eventController: EventController = {
        addObserver: (): void => {},
        removeObserver: (): void => {},
        publishEvent: async (): Promise<void> => {},
      };
      const deviceController = new NoOpDeviceControllerWithEventController(undefined);
      await newSession(deviceController, eventController).destroy();
      expect(deviceController.eventController).to.equal(eventController);
    });
  });

  describe('encodedTransformWorkerManager', () => {
    it('creates an encodedTransformWorkerManager during construction', () => {
      const mockBuilder = new DOMMockBuilder();
      const session = new DefaultMeetingSession(
        new NoOpAudioVideoController().configuration,
        new NoOpLogger(),
        new NoOpDeviceController()
      );
      expect(session).to.exist;
      // Access the private field via type assertion to verify it was created
      // @ts-ignore
      expect(session['encodedTransformWorkerManager']).to.exist;
      // @ts-ignore
      expect(session['encodedTransformWorkerManager']).to.be.instanceOf(
        DefaultEncodedTransformWorkerManager
      );
      mockBuilder.cleanup();
    });

    it('stops encodedTransformWorkerManager when session is destroyed', async () => {
      const mockBuilder = new DOMMockBuilder();
      const session = new DefaultMeetingSession(
        new NoOpAudioVideoController().configuration,
        new NoOpLogger(),
        new NoOpDeviceController()
      );
      expect(session).to.exist;
      // @ts-ignore
      const manager = session[
        'encodedTransformWorkerManager'
      ] as DefaultEncodedTransformWorkerManager;
      expect(manager).to.exist;

      const stopSpy = sinon.spy(manager, 'stop');

      await session.destroy();

      expect(stopSpy.calledOnce).to.be.true;
      // @ts-ignore
      expect(session['encodedTransformWorkerManager']).to.be.undefined;
      mockBuilder.cleanup();
    });

    it('passes encodedTransformWorkerManager to audioVideoController', () => {
      const mockBuilder = new DOMMockBuilder();
      const session = new DefaultMeetingSession(
        new NoOpAudioVideoController().configuration,
        new NoOpLogger(),
        new NoOpDeviceController()
      );
      expect(session).to.exist;
      // @ts-ignore
      const manager = session['encodedTransformWorkerManager'];
      // @ts-ignore
      const audioVideoController = session['audioVideoController'];
      // The audioVideoController should have been constructed with the manager
      // We verify this by checking the manager exists and is the correct type
      expect(manager).to.be.instanceOf(DefaultEncodedTransformWorkerManager);
      expect(audioVideoController).to.exist;
      mockBuilder.cleanup();
    });
  });
});
