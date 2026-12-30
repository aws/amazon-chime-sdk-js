// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as chai from 'chai';
import chaiAsPromised from 'chai-as-promised';
import * as sinon from 'sinon';

import NoOpLogger from '../../../src/logger/NoOpLogger';
import VideoCodecCapability from '../../../src/sdp/VideoCodecCapability';
import CitrixBootstrap from '../../../src/vdi/citrix/CitrixBootstrap';
import CitrixMediaDevices from '../../../src/vdi/citrix/CitrixMediaDevices';
import CitrixRTCPeerConnection from '../../../src/vdi/citrix/CitrixRTCPeerConnection';
import CitrixStreamConstraints from '../../../src/vdi/citrix/CitrixStreamConstraints';
import CitrixUCSDK from '../../../src/vdi/citrix/CitrixUCSDK';
import CitrixVDIAdapter from '../../../src/vdi/citrix/CitrixVDIAdapter';
import CitrixVMEvent from '../../../src/vdi/citrix/CitrixVMEvent';
import DOMMockBehavior from '../../dommock/DOMMockBehavior';
import DOMMockBuilder from '../../dommock/DOMMockBuilder';
import { FakePeerConnection, makeUcsdk } from './FakeCitrixUCSDK';

describe('CitrixVDIAdapter', () => {
  const expect: Chai.ExpectStatic = chai.expect;
  chai.use(chaiAsPromised);
  const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));
  let domMockBuilder: DOMMockBuilder;
  let ucsdk: CitrixUCSDK;

  beforeEach(() => {
    domMockBuilder = new DOMMockBuilder(new DOMMockBehavior());
    ucsdk = makeUcsdk();
  });

  afterEach(() => {
    domMockBuilder.cleanup();
  });

  it('holds the UCSDK and window handle it was given', () => {
    const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
    expect(adapter.name).to.equal('CitrixVDIAdapter');
    expect(adapter.ucsdk).to.equal(ucsdk);
    expect(adapter.windowHandle).to.equal('0x1f');
    expect(adapter.supportsEncodedTransforms).to.be.false;
  });

  it('opens and lists devices with CitrixMediaDevices', () => {
    const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
    expect(adapter.mediaDevices).to.be.instanceOf(CitrixMediaDevices);
  });

  it('creates the UCSDK peer connection, wrapped', () => {
    const configuration = { iceServers: [] as RTCIceServer[] };
    const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f', logger: new NoOpLogger() });
    const peer = adapter.createPeerConnection(configuration) as CitrixRTCPeerConnection;
    expect(peer).to.be.instanceOf(CitrixRTCPeerConnection);
    expect(peer.inner).to.be.instanceOf(FakePeerConnection);
    expect((peer.inner as unknown as FakePeerConnection).configuration).to.equal(configuration);
    expect(
      (
        new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' }).createPeerConnection(
          {}
        ) as CitrixRTCPeerConnection
      ).inner
    ).to.be.instanceOf(FakePeerConnection);
  });

  describe('getTransceiversAsync', () => {
    it('defers to the transceiver sync of the peer connection it created', () => {
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
      const peer = adapter.createPeerConnection({}) as CitrixRTCPeerConnection;
      const synced = Promise.resolve();
      const transceiversSynced = sinon.stub(peer, 'transceiversSynced').returns(synced);
      expect(adapter.getTransceiversAsync(peer)).to.equal(synced);
      expect(transceiversSynced.calledOnce).to.be.true;
    });
  });

  describe('createAudioContext', () => {
    it('makes destinations on the endpoint Web Audio', () => {
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
      expect(adapter.createAudioContext().createMediaStreamDestination().stream).to.exist;
      expect((ucsdk.createAudioContext as sinon.SinonStub).calledOnce).to.be.true;
      expect((ucsdk.getUserMedia as sinon.SinonStub).called).to.be.false;
    });

    it('reports empty track settings until the endpoint sends them', () => {
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
      const track = adapter
        .createAudioContext()
        .createMediaStreamDestination()
        .stream.getTracks()[0];
      expect(track.getSettings()).to.deep.equal({});
    });

    it('reports the track settings the endpoint sent', () => {
      const settings = { deviceId: 'web-audio' };
      (ucsdk.createAudioContext as sinon.SinonStub).returns({
        createMediaStreamDestination: () => ({
          stream: { getTracks: () => [{ getSettings: () => settings }] },
        }),
        close: sinon.stub().resolves(),
      });
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
      const track = adapter
        .createAudioContext()
        .createMediaStreamDestination()
        .stream.getTracks()[0];
      expect(track.getSettings()).to.equal(settings);
    });

    it('closes the endpoint Web Audio', async () => {
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
      await adapter.createAudioContext().close();
      const context = (ucsdk.createAudioContext as sinon.SinonStub).firstCall.returnValue;
      expect(context.close.calledOnce).to.be.true;
    });

    it('returns null when the endpoint is disconnected', () => {
      (ucsdk.createAudioContext as sinon.SinonStub).returns(undefined);
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
      expect(adapter.createAudioContext()).to.be.null;
    });

    it('logs an error and returns null when the endpoint has no Web Audio', () => {
      (ucsdk.createAudioContext as sinon.SinonStub).returns(null);
      const logger = new NoOpLogger();
      const error = sinon.spy(logger, 'error');
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f', logger });
      expect(adapter.createAudioContext()).to.be.null;
      expect(error.calledOnce).to.be.true;
    });
  });

  describe('stream constraints', () => {
    it('are null until the endpoint reports them', () => {
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
      expect(adapter.streamConstraints).to.be.null;
    });

    it('keep only the constraint fields', () => {
      const adapter = new CitrixVDIAdapter({
        ucsdk,
        windowHandle: '0x1f',
        logger: new NoOpLogger(),
      });
      // @ts-ignore
      adapter.setStreamConstraints({
        event: 'vdiStreamConstraintsChanged',
        maxParticipantResolutions: { 1: 720, more: 360 },
        maxIncomingStreams: 4,
        maxOutgoingResolution: 720,
        maxSimulcastLayers: 0,
      } as unknown as CitrixStreamConstraints);
      expect(adapter.streamConstraints).to.deep.equal({
        maxParticipantResolutions: { 1: 720, more: 360 },
        maxIncomingStreams: 4,
        maxOutgoingResolution: 720,
        maxSimulcastLayers: 0,
      });
    });
  });

  describe('elements', () => {
    let adapter: CitrixVDIAdapter;

    beforeEach(() => {
      adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
    });

    describe('video elements', () => {
      let element: HTMLVideoElement;

      beforeEach(() => {
        element = document.createElement('video');
      });

      it('maps an element with the window handle', () => {
        adapter.bindVideoElement(element);
        expect((ucsdk.mapVideoElement as sinon.SinonSpy).calledOnceWith(element, '0x1f')).to.be
          .true;
      });

      it('lets the UCSDK add the title bar height before it maps an element', () => {
        adapter.bindVideoElement(element);
        const setOffset = ucsdk.setClientAreaOffset as sinon.SinonSpy;
        expect(setOffset.calledOnceWith(0, 0, '0x1f', true)).to.be.true;
        expect(setOffset.calledBefore(ucsdk.mapVideoElement as sinon.SinonSpy)).to.be.true;
      });

      it('disposes an element with the window handle', () => {
        adapter.bindVideoElement(element);
        adapter.unbindVideoElement(element);
        expect((ucsdk.disposeVideoElement as sinon.SinonSpy).calledOnceWith(element, '0x1f')).to.be
          .true;
      });

      describe('scrolls', () => {
        let doc: {
          addEventListener: sinon.SinonSpy;
          removeEventListener: sinon.SinonSpy;
          defaultView: { dispatchEvent: sinon.SinonSpy };
        };
        const videoIn = (ownerDocument: unknown): HTMLVideoElement =>
          ({ ownerDocument }) as unknown as HTMLVideoElement;
        // A scroll target that contains only the given elements.
        const scrollOf = (...contained: unknown[]): Event =>
          ({
            target: { contains: (node: unknown) => contained.includes(node) },
          }) as unknown as Event;

        beforeEach(() => {
          doc = {
            addEventListener: sinon.spy(),
            removeEventListener: sinon.spy(),
            defaultView: { dispatchEvent: sinon.spy() },
          };
        });

        it('passes a scroll of an element that contains the video on to the window', () => {
          const video = videoIn(doc);
          adapter.bindVideoElement(video);
          expect(doc.addEventListener.calledOnce).to.be.true;
          const [type, forward, capture] = doc.addEventListener.firstCall.args;
          expect(type).to.equal('scroll');
          expect(capture).to.be.true;
          forward(scrollOf(video));
          expect(doc.defaultView.dispatchEvent.calledOnce).to.be.true;
          expect(doc.defaultView.dispatchEvent.firstCall.args[0].type).to.equal('scroll');
        });

        it('ignores a scroll of an element that does not contain the video', () => {
          adapter.bindVideoElement(videoIn(doc));
          doc.addEventListener.firstCall.args[1](scrollOf());
          expect(doc.defaultView.dispatchEvent.called).to.be.false;
        });

        it('does not repeat a document scroll, which already reaches the window', () => {
          adapter.bindVideoElement(videoIn(doc));
          doc.addEventListener.firstCall.args[1]({ target: doc } as unknown as Event);
          expect(doc.defaultView.dispatchEvent.called).to.be.false;
        });

        it('listens once per element and stops when it is disposed', () => {
          const video = videoIn(doc);
          adapter.bindVideoElement(video);
          adapter.bindVideoElement(video);
          expect(doc.addEventListener.calledOnce).to.be.true;
          adapter.unbindVideoElement(video);
          adapter.unbindVideoElement(video);
          expect(
            doc.removeEventListener.calledOnceWith(
              'scroll',
              doc.addEventListener.firstCall.args[1],
              true
            )
          ).to.be.true;
        });

        it('stops listening on the document it was bound in after the element moves', () => {
          const video = videoIn(doc);
          adapter.bindVideoElement(video);
          (video as unknown as { ownerDocument: unknown }).ownerDocument = { defaultView: null };
          adapter.unbindVideoElement(video);
          expect(doc.removeEventListener.calledOnce).to.be.true;
        });

        it('skips an element with no document or window', () => {
          const noWindow = { addEventListener: sinon.spy(), defaultView: null as null };
          adapter.bindVideoElement(videoIn(undefined));
          adapter.bindVideoElement(videoIn(noWindow));
          adapter.unbindVideoElement(videoIn(doc));
          expect(noWindow.addEventListener.called).to.be.false;
          expect(doc.removeEventListener.called).to.be.false;
        });
      });
    });

    describe('audio elements', () => {
      let element: HTMLAudioElement;

      beforeEach(() => {
        element = new HTMLAudioElement();
      });

      it('maps an element', () => {
        adapter.bindAudioElement(element);
        expect((ucsdk.mapAudioElement as sinon.SinonSpy).calledOnceWith(element)).to.be.true;
      });

      it('disposes an element', () => {
        adapter.bindAudioElement(element);
        adapter.unbindAudioElement(element);
        expect((ucsdk.disposeAudioElement as sinon.SinonSpy).calledOnceWith(element)).to.be.true;
      });

      it('uses the default sink ID', () => {
        expect(adapter.getDefaultSinkId()).to.equal('default');
      });
    });
  });

  it('sends H.264 Constrained Baseline', () => {
    const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
    expect(adapter.getVideoSendCodecPreferences()).to.deep.equal([
      VideoCodecCapability.h264ConstrainedBaselineProfile(),
    ]);
  });

  describe('connect', () => {
    let bootstrap: CitrixBootstrap;
    let addEventListener: sinon.SinonStub;
    let isEndpointConnected: boolean;

    beforeEach(() => {
      addEventListener = sinon.stub();
      window.addEventListener = addEventListener;
      // Like the UCSDK: isFeatureOn answers false while the endpoint is disconnected.
      isEndpointConnected = false;
      (ucsdk.isFeatureOn as sinon.SinonStub).callsFake(() => isEndpointConnected);
    });

    function emitVMEvent(callback: (event: CitrixVMEvent) => void, event: CitrixVMEvent): void {
      if (event.event === 'vdiClientConnected') {
        isEndpointConnected = true;
      } else if (event.event === 'vdiClientDisconnected') {
        isEndpointConnected = false;
      }
      callback(event);
    }

    afterEach(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (window as any).addEventListener;
    });

    function makeBootstrap(handle: Promise<string>, initialized = false): CitrixBootstrap {
      return {
        initBootstrap: sinon.stub(),
        isBootstrapInitialized: sinon.stub().returns(initialized),
        getWindowHandle: sinon.stub().returns(handle),
      };
    }

    // Sends `events` through the callback the adapter registered, once it registers one.
    function emitOnRegister(...events: CitrixVMEvent[]): void {
      (ucsdk.addVMEventCallback as sinon.SinonStub).callsFake(
        (callback: (event: CitrixVMEvent) => void) => {
          setTimeout(() => events.forEach(event => emitVMEvent(callback, event)), 0);
        }
      );
    }

    it('initializes the Bootstrap and the UCSDK and resolves once the endpoint connects', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      emitOnRegister({ event: 'vdiClientDisconnected' }, { event: 'vdiClientConnected' });
      const adapter = await CitrixVDIAdapter.connect({
        ucsdk,
        bootstrap,
        vendor: 'Vendor',
        logger: new NoOpLogger(),
      });
      expect((bootstrap.initBootstrap as sinon.SinonStub).calledOnceWith('Vendor')).to.be.true;
      expect((ucsdk.initUCSDK as sinon.SinonStub).calledOnceWith('Vendor')).to.be.true;
      expect(
        (ucsdk.initUCSDK as sinon.SinonStub).calledAfter(
          ucsdk.addVMEventCallback as sinon.SinonStub
        )
      ).to.be.true;
      expect(adapter.windowHandle).to.equal('0x2a');
      expect((ucsdk.removeVMEventCallback as sinon.SinonStub).called).to.be.false;
    });

    it('removes the overlays and deinitializes the UCSDK once the page is hidden', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      emitOnRegister({ event: 'vdiClientConnected' });
      await CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor' });
      expect(addEventListener.calledOnce).to.be.true;
      const [type, listener, options] = addEventListener.firstCall.args;
      expect(type).to.equal('pagehide');
      expect(options).to.deep.equal({ once: true });
      expect((ucsdk.onWindowClose as sinon.SinonStub).called).to.be.false;

      listener();
      expect((ucsdk.onWindowClose as sinon.SinonStub).calledOnceWith('0x2a')).to.be.true;
      expect((ucsdk.deinitUCSDK as sinon.SinonStub).calledOnce).to.be.true;
      expect(
        (ucsdk.deinitUCSDK as sinon.SinonStub).calledAfter(ucsdk.onWindowClose as sinon.SinonStub)
      ).to.be.true;
    });

    it('logs when the page is hidden', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      emitOnRegister({ event: 'vdiClientConnected' });
      const logger = new NoOpLogger();
      const info = sinon.spy(logger, 'info');
      await CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor', logger });
      addEventListener.firstCall.args[1]();
      expect(info.calledWith('CitrixVDIAdapter: page hidden, releasing the endpoint')).to.be.true;
    });

    it('does not listen for pagehide when the endpoint does not connect', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      (ucsdk.isFeatureOn as sinon.SinonStub).returns(false);
      emitOnRegister({ event: 'vdiClientConnected' });
      await expect(CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor' })).to.be.rejected;
      expect(addEventListener.called).to.be.false;
    });

    it('records the stream constraints sent before and after the endpoint connects', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      let callback: (event: CitrixVMEvent) => void;
      (ucsdk.addVMEventCallback as sinon.SinonStub).callsFake(
        (registered: (event: CitrixVMEvent) => void) => {
          callback = registered;
          setTimeout(() => {
            emitVMEvent(callback, {
              event: 'vdiStreamConstraintsChanged',
              maxOutgoingResolution: 720,
            });
            emitVMEvent(callback, { event: 'vdiClientConnected' });
          }, 0);
        }
      );
      const adapter = await CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor' });
      expect(adapter.streamConstraints.maxOutgoingResolution).to.equal(720);

      callback({ event: 'vdiStreamConstraintsChanged', maxOutgoingResolution: 360 });
      expect(adapter.streamConstraints.maxOutgoingResolution).to.equal(360);
    });

    it('has no stream constraints when the endpoint sent none', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      emitOnRegister({ event: 'vdiClientConnected' });
      const adapter = await CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor' });
      expect(adapter.streamConstraints).to.be.null;
    });

    it('does not initialize a Bootstrap that is already initialized', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'), true);
      emitOnRegister({ event: 'vdiClientConnected' });
      await CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor' });
      expect((bootstrap.initBootstrap as sinon.SinonStub).called).to.be.false;
    });

    it('rejects when the endpoint cannot redirect WebRTC', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      (ucsdk.isFeatureOn as sinon.SinonStub).returns(false);
      emitOnRegister({ event: 'vdiClientConnected' });
      await expect(
        CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor' })
      ).to.be.rejectedWith('does not support WebRTC redirection');
      expect((ucsdk.isFeatureOn as sinon.SinonStub).calledWith('smart_sync')).to.be.false;
    });

    it('rejects when the endpoint has no Smart Sync', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      (ucsdk.isFeatureOn as sinon.SinonStub).withArgs('smart_sync').returns(false);
      emitOnRegister({ event: 'vdiClientConnected' });
      await expect(
        CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor' })
      ).to.be.rejectedWith('does not support Smart Sync');
    });

    it('rejects when the Bootstrap returns no window handle', async () => {
      bootstrap = makeBootstrap(Promise.resolve(''));
      await expect(
        CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor' })
      ).to.be.rejectedWith('no window handle');
      expect((ucsdk.initUCSDK as sinon.SinonStub).called).to.be.false;
    });

    it('rejects when the window handle does not arrive in time', async () => {
      bootstrap = makeBootstrap(new Promise<string>(() => {}));
      await expect(
        CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 5 })
      ).to.be.rejectedWith('timed out waiting for the window handle');
    });

    it('logs the VM events it receives', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      const logger = new NoOpLogger();
      const info = sinon.spy(logger, 'info');
      const warn = sinon.spy(logger, 'warn');
      emitOnRegister(
        { event: 'vdiClientDisconnected', reason: 7, msg: 'channel closed' },
        { event: 'vdiClientOther' },
        { event: 'vdiClientConnected', version: { receiver: '24.11' } }
      );
      await CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor', logger });
      expect(warn.calledWith('CitrixVDIAdapter: endpoint disconnected, reason 7, channel closed'))
        .to.be.true;
      expect(info.calledWith('CitrixVDIAdapter: VM event vdiClientOther')).to.be.true;
      expect(info.calledWith('CitrixVDIAdapter: endpoint connected, version {"receiver":"24.11"}'))
        .to.be.true;
    });

    it('waits only for vdiClientConnected', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      emitOnRegister({ event: 'vdiClientDisconnected' }, { event: 'vdiClientOther' });
      await expect(
        CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 20 })
      ).to.be.rejectedWith('timed out waiting for the endpoint connection');
    });

    it('applies the timeout to each wait', async () => {
      bootstrap = makeBootstrap(new Promise(resolve => setTimeout(() => resolve('0x2a'), 30)));
      const start = Date.now();
      await expect(
        CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 50 })
      ).to.be.rejectedWith('timed out waiting for the endpoint connection');
      expect(Date.now() - start).to.be.at.least(75);
    });

    it('waits 10 s for each by default', async () => {
      const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        bootstrap = makeBootstrap(new Promise<string>(() => {}));
        let rejected = false;
        const result = CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor' });
        result.catch(() => (rejected = true));
        await clock.tickAsync(9999);
        expect(rejected).to.be.false;
        await clock.tickAsync(1);
        await expect(result).to.be.rejectedWith('timed out waiting for the window handle');
      } finally {
        clock.restore();
      }
    });

    // Like the UCSDK: a callback added while the endpoint is connected gets vdiClientConnected at once.
    function startWithEndpointConnected(): void {
      isEndpointConnected = true;
      (ucsdk.addVMEventCallback as sinon.SinonStub).callsFake(
        (callback: (event: CitrixVMEvent) => void) =>
          emitVMEvent(callback, { event: 'vdiClientConnected' })
      );
    }

    it('resolves on the vdiClientConnected the UCSDK sends again when the endpoint is already connected', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'), true);
      startWithEndpointConnected();
      const adapter = await CitrixVDIAdapter.connect({
        ucsdk,
        bootstrap,
        vendor: 'Vendor',
        timeoutMs: 20,
      });
      expect(adapter.windowHandle).to.equal('0x2a');
      expect(addEventListener.calledOnceWith('pagehide')).to.be.true;
    });

    it('rejects when the endpoint is already connected without Smart Sync', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'), true);
      startWithEndpointConnected();
      (ucsdk.isFeatureOn as sinon.SinonStub).withArgs('smart_sync').returns(false);
      await expect(
        CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 1000 })
      ).to.be.rejectedWith('does not support Smart Sync');
    });

    it('waits for vdiClientConnected even when the endpoint is already connected', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'), true);
      isEndpointConnected = true;
      await expect(
        CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 20 })
      ).to.be.rejectedWith('timed out waiting for the endpoint connection');
    });

    it('removes its callback when the endpoint does not connect', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      await expect(
        CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 5 })
      ).to.be.rejectedWith('timed out waiting for the endpoint connection');
      const added = (ucsdk.addVMEventCallback as sinon.SinonStub).firstCall.args[0];
      expect((ucsdk.removeVMEventCallback as sinon.SinonStub).calledOnceWithExactly(added)).to.be
        .true;
    });

    it('rejects when the endpoint does not connect in time', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      await expect(
        CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 5 })
      ).to.be.rejectedWith('timed out waiting for the endpoint connection');
    });

    it('tells its observers when the endpoint disconnects after it connected', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      let vmEventCallback: (event: CitrixVMEvent) => void;
      (ucsdk.addVMEventCallback as sinon.SinonStub).callsFake(
        (registered: (event: CitrixVMEvent) => void) => {
          vmEventCallback = registered;
          setTimeout(() => emitVMEvent(registered, { event: 'vdiClientConnected' }), 0);
        }
      );
      const adapter = await CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor' });
      const keptObserver = { endpointDidDisconnect: sinon.stub() };
      const removedObserver = { endpointDidDisconnect: sinon.stub() };
      adapter.addObserver(keptObserver);
      adapter.addObserver(removedObserver);
      adapter.addObserver({});
      adapter.removeObserver(removedObserver);
      emitVMEvent(vmEventCallback, {
        event: 'vdiClientDisconnected',
        reason: 7,
        msg: 'channel closed',
      });
      await tick();
      expect(keptObserver.endpointDidDisconnect.calledOnce).to.be.true;
      expect(removedObserver.endpointDidDisconnect.called).to.be.false;
    });

    describe('when the endpoint connects again', () => {
      let vmEventCallback: (event: CitrixVMEvent) => void;
      let observer: {
        endpointDidConnect: sinon.SinonStub;
        endpointDidConnectWithoutRedirection: sinon.SinonStub;
        endpointDidDisconnect: sinon.SinonStub;
      };

      async function connectAndDisconnect(logger?: NoOpLogger): Promise<void> {
        bootstrap = makeBootstrap(Promise.resolve('0x2a'));
        (ucsdk.addVMEventCallback as sinon.SinonStub).callsFake(
          (registered: (event: CitrixVMEvent) => void) => {
            vmEventCallback = registered;
            setTimeout(() => emitVMEvent(registered, { event: 'vdiClientConnected' }), 0);
          }
        );
        const adapter = await CitrixVDIAdapter.connect({
          ucsdk,
          bootstrap,
          vendor: 'Vendor',
          logger,
        });
        observer = {
          endpointDidConnect: sinon.stub(),
          endpointDidConnectWithoutRedirection: sinon.stub(),
          endpointDidDisconnect: sinon.stub(),
        };
        adapter.addObserver(observer);
        // An observer that only cares about some events, to cover the other events' own skip.
        adapter.addObserver({});
        emitVMEvent(vmEventCallback, { event: 'vdiClientDisconnected' });
        await tick();
      }

      it('tells its observers, and keeps listening', async () => {
        await connectAndDisconnect();
        emitVMEvent(vmEventCallback, { event: 'vdiClientConnected' });
        await tick();
        expect(observer.endpointDidConnect.calledOnce).to.be.true;
        expect(observer.endpointDidConnect.calledAfter(observer.endpointDidDisconnect)).to.be.true;
        expect(observer.endpointDidConnectWithoutRedirection.called).to.be.false;
        expect((ucsdk.removeVMEventCallback as sinon.SinonStub).called).to.be.false;
      });

      it('tells its observers it cannot redirect when the endpoint has no WebRTC redirection', async () => {
        await connectAndDisconnect();
        (ucsdk.isFeatureOn as sinon.SinonStub).withArgs('webrtc1.0').returns(false);
        emitVMEvent(vmEventCallback, { event: 'vdiClientConnected' });
        await tick();
        expect(observer.endpointDidConnect.called).to.be.false;
        expect(observer.endpointDidConnectWithoutRedirection.calledOnce).to.be.true;
      });

      it('tells its observers it cannot redirect and logs when the endpoint has no Smart Sync', async () => {
        const logger = new NoOpLogger();
        const warn = sinon.spy(logger, 'warn');
        await connectAndDisconnect(logger);
        (ucsdk.isFeatureOn as sinon.SinonStub).withArgs('smart_sync').returns(false);
        emitVMEvent(vmEventCallback, { event: 'vdiClientConnected' });
        await tick();
        expect(observer.endpointDidConnect.called).to.be.false;
        expect(observer.endpointDidConnectWithoutRedirection.calledOnce).to.be.true;
        expect(
          warn.calledWith(
            'CitrixVDIAdapter: the endpoint reconnected without WebRTC redirection or Smart Sync'
          )
        ).to.be.true;
      });
    });

    describe('objects from before an endpoint disconnect', () => {
      let vmEventCallback: (event: CitrixVMEvent) => void;
      let innerPeers: FakeEndpointPeer[];

      // A UCSDK connection that records calls and lets the test deliver a remote track.
      class FakeEndpointPeer {
        close = sinon.stub();
        sender = {
          track: { id: 'previous' },
          replaceTrack: sinon.stub().resolves(),
          setParameters: sinon.stub().resolves(),
        };
        private onTrack: (event: RTCTrackEvent) => void;

        constructor() {
          innerPeers.push(this);
        }

        addEventListener(type: string, listener: (event: RTCTrackEvent) => void): void {
          if (type === 'track') {
            this.onTrack = listener;
          }
        }

        getSenders(): object[] {
          return [this.sender];
        }

        deliver(track: object): void {
          const streams = [{ getTracks: () => [track] }];
          this.onTrack({ track, streams } as unknown as RTCTrackEvent);
        }
      }

      async function connect(): Promise<CitrixVDIAdapter> {
        innerPeers = [];
        ucsdk.CitrixPeerConnection =
          FakeEndpointPeer as unknown as CitrixUCSDK['CitrixPeerConnection'];
        bootstrap = makeBootstrap(Promise.resolve('0x2a'));
        (ucsdk.addVMEventCallback as sinon.SinonStub).callsFake(
          (registered: (event: CitrixVMEvent) => void) => {
            vmEventCallback = registered;
            setTimeout(() => emitVMEvent(registered, { event: 'vdiClientConnected' }), 0);
          }
        );
        return CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor' });
      }

      function disconnect(): void {
        emitVMEvent(vmEventCallback, { event: 'vdiClientDisconnected' });
      }

      function reconnect(): void {
        emitVMEvent(vmEventCallback, { event: 'vdiClientConnected' });
      }

      function endpointTrack(): { track: MediaStreamTrack; stop: sinon.SinonStub } {
        const stop = sinon.stub();
        return { track: { kind: 'video', stop } as unknown as MediaStreamTrack, stop };
      }

      function remoteTrack(): { track: object; dispatched: sinon.SinonStub } {
        const dispatched = sinon.stub();
        return { track: { dispatchEvent: dispatched }, dispatched };
      }

      it('reach the endpoint while it stays connected', async () => {
        const local = endpointTrack();
        (ucsdk.getUserMedia as sinon.SinonStub).resolves({ getTracks: () => [local.track] });
        const adapter = await connect();
        await adapter.mediaDevices.getUserMedia({ video: true });
        const peer = adapter.createPeerConnection({});
        const remote = remoteTrack();
        innerPeers[0].deliver(remote.track);
        local.track.stop();
        await peer.getSenders()[0].replaceTrack(local.track);
        await peer.getSenders()[0].setParameters({} as RTCRtpSendParameters);
        peer.close();
        expect(local.stop.calledOnce).to.be.true;
        expect(innerPeers[0].sender.replaceTrack.calledOnceWith(local.track)).to.be.true;
        expect(innerPeers[0].sender.setParameters.calledOnce).to.be.true;
        expect(innerPeers[0].close.calledOnce).to.be.true;
        expect(remote.dispatched.calledOnce).to.be.true;
        expect(remote.dispatched.firstCall.args[0].type).to.equal('ended');
        expect(remote.dispatched.calledAfter(innerPeers[0].close)).to.be.true;
      });

      it('are kept away from the endpoint that connects again', async () => {
        const local = endpointTrack();
        (ucsdk.getUserMedia as sinon.SinonStub).resolves({ getTracks: () => [local.track] });
        const adapter = await connect();
        await adapter.mediaDevices.getUserMedia({ video: true });
        const peer = adapter.createPeerConnection({});
        const sender = peer.getSenders()[0];
        const remote = remoteTrack();
        innerPeers[0].deliver(remote.track);
        disconnect();
        reconnect();
        local.track.stop();
        await sender.replaceTrack(null);
        await sender.setParameters({} as RTCRtpSendParameters);
        peer.close();
        peer.close();
        expect(local.stop.called).to.be.false;
        expect(innerPeers[0].sender.replaceTrack.called).to.be.false;
        expect(innerPeers[0].sender.setParameters.called).to.be.false;
        expect(innerPeers[0].close.called).to.be.false;
        expect(remote.dispatched.calledOnce).to.be.true;
        expect(remote.dispatched.firstCall.args[0].type).to.equal('ended');
      });

      it('ignore a later write to enabled, so a mute during the outage does not reach the endpoint', async () => {
        const local = endpointTrack();
        local.track.enabled = true;
        (ucsdk.getUserMedia as sinon.SinonStub).resolves({ getTracks: () => [local.track] });
        const adapter = await connect();
        await adapter.mediaDevices.getUserMedia({ video: true });
        disconnect();
        local.track.enabled = false;
        expect(local.track.enabled).to.be.true;
      });

      it('are not sent to a connection made after the disconnect', async () => {
        const local = endpointTrack();
        (ucsdk.getUserMedia as sinon.SinonStub).resolves({ getTracks: () => [local.track] });
        const adapter = await connect();
        await adapter.mediaDevices.getUserMedia({ video: true });
        disconnect();
        reconnect();
        await adapter.createPeerConnection({}).getSenders()[0].replaceTrack(local.track);
        expect(innerPeers[0].sender.replaceTrack.calledOnceWithExactly(null)).to.be.true;
      });

      it('include what was made while the endpoint was away', async () => {
        const local = endpointTrack();
        (ucsdk.getUserMedia as sinon.SinonStub).resolves({ getTracks: () => [local.track] });
        const adapter = await connect();
        disconnect();
        await adapter.mediaDevices.getUserMedia({ video: true });
        const peer = adapter.createPeerConnection({});
        reconnect();
        local.track.stop();
        peer.close();
        expect(local.stop.called).to.be.false;
        expect(innerPeers[0].close.called).to.be.false;
      });

      it('include the silent audio context and its tracks', async () => {
        const stop = sinon.stub();
        const close = sinon.stub().resolves();
        const silent = { getSettings: (): object => ({}), stop };
        (ucsdk.createAudioContext as sinon.SinonStub).returns({
          createMediaStreamDestination: () => ({ stream: { getTracks: () => [silent] } }),
          close,
        });
        const adapter = await connect();
        const before = adapter.createAudioContext();
        const track = before.createMediaStreamDestination().stream.getTracks()[0];
        await before.close();
        expect(close.calledOnce).to.be.true;
        disconnect();
        track.stop();
        await before.close();
        expect(stop.called).to.be.false;
        expect(close.calledOnce).to.be.true;
      });
    });

    describe('restoring the endpoint after it connects again', () => {
      let vmEventCallback: (event: CitrixVMEvent) => void;
      let blur: sinon.SinonStub;
      let disable: sinon.SinonStub;

      async function connect(logger?: NoOpLogger): Promise<CitrixVDIAdapter> {
        blur = sinon.stub().resolves();
        disable = sinon.stub().resolves();
        ucsdk.blurVideoBackground = blur;
        ucsdk.disableVideoBackgroundEffect = disable;
        ucsdk.replaceVideoBackgroundWithColor = sinon.stub().resolves();
        ucsdk.replaceVideoBackgroundWithImage = sinon.stub().resolves();
        bootstrap = makeBootstrap(Promise.resolve('0x2a'));
        (ucsdk.addVMEventCallback as sinon.SinonStub).callsFake(
          (registered: (event: CitrixVMEvent) => void) => {
            vmEventCallback = registered;
            setTimeout(() => emitVMEvent(registered, { event: 'vdiClientConnected' }), 0);
          }
        );
        return CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor', logger });
      }

      function reconnect(): void {
        emitVMEvent(vmEventCallback, { event: 'vdiClientDisconnected' });
        (ucsdk.mapVideoElement as sinon.SinonSpy).resetHistory();
        (ucsdk.disposeVideoElement as sinon.SinonSpy).resetHistory();
        (ucsdk.mapAudioElement as sinon.SinonSpy).resetHistory();
        (ucsdk.disposeAudioElement as sinon.SinonSpy).resetHistory();
        blur.resetHistory();
        disable.resetHistory();
        emitVMEvent(vmEventCallback, { event: 'vdiClientConnected' });
      }

      // The DOM mock does not track real page attachment, so isConnected is set by hand here;
      // the application's own elements are page elements, where it reflects real attachment.
      function pageElement(tag: 'video'): HTMLVideoElement;
      function pageElement(tag: 'audio'): HTMLAudioElement;
      function pageElement(tag: 'video' | 'audio'): HTMLVideoElement | HTMLAudioElement {
        const element = tag === 'video' ? document.createElement('video') : new HTMLAudioElement();
        Object.defineProperty(element, 'isConnected', { value: true, writable: true });
        return element as HTMLVideoElement | HTMLAudioElement;
      }

      it('maps the elements still bound and still in the page again, each dispose before its own map', async () => {
        const adapter = await connect();
        const video = pageElement('video');
        const video2 = pageElement('video');
        const unbound = pageElement('video');
        const audio = pageElement('audio');
        const unboundAudio = pageElement('audio');
        adapter.bindVideoElement(video);
        adapter.bindVideoElement(video2);
        adapter.bindVideoElement(unbound);
        adapter.unbindVideoElement(unbound);
        adapter.bindAudioElement(audio);
        adapter.bindAudioElement(unboundAudio);
        adapter.unbindAudioElement(unboundAudio);
        reconnect();
        const dispose = ucsdk.disposeVideoElement as sinon.SinonSpy;
        const map = ucsdk.mapVideoElement as sinon.SinonSpy;
        expect(dispose.args).to.deep.equal([
          [video, '0x2a'],
          [video2, '0x2a'],
        ]);
        expect(map.args).to.deep.equal([
          [video, '0x2a'],
          [video2, '0x2a'],
        ]);
        // Each element's own dispose comes before its own map, not before every map.
        expect(dispose.getCall(0).calledBefore(map.getCall(0))).to.be.true;
        expect(map.getCall(0).calledBefore(dispose.getCall(1))).to.be.true;
        expect(dispose.getCall(1).calledBefore(map.getCall(1))).to.be.true;
        expect((ucsdk.disposeAudioElement as sinon.SinonSpy).args).to.deep.equal([[audio]]);
        expect((ucsdk.mapAudioElement as sinon.SinonSpy).args).to.deep.equal([[audio]]);
      });

      it('drops an element removed from the page instead of mapping it again', async () => {
        const adapter = await connect();
        const video = pageElement('video');
        const removed = pageElement('video');
        const audio = pageElement('audio');
        const removedAudio = pageElement('audio');
        adapter.bindVideoElement(video);
        adapter.bindVideoElement(removed);
        adapter.bindAudioElement(audio);
        adapter.bindAudioElement(removedAudio);
        Object.defineProperty(removed, 'isConnected', { value: false }); // gone from the page
        Object.defineProperty(removedAudio, 'isConnected', { value: false });
        reconnect();
        const dispose = ucsdk.disposeVideoElement as sinon.SinonSpy;
        const map = ucsdk.mapVideoElement as sinon.SinonSpy;
        const disposeAudio = ucsdk.disposeAudioElement as sinon.SinonSpy;
        const mapAudio = ucsdk.mapAudioElement as sinon.SinonSpy;
        // The removed elements are unbound (their old, dead mapping disposed too), not just
        // forgotten: a later unbindVideoElement/unbindAudioElement call from the application,
        // acting on the stale element, must not reach whatever the new engine has since given
        // the same number.
        expect(dispose.args).to.deep.equal([
          [video, '0x2a'],
          [removed, '0x2a'],
        ]);
        expect(map.args).to.deep.equal([[video, '0x2a']]);
        expect(disposeAudio.args).to.deep.equal([[audio], [removedAudio]]);
        expect(mapAudio.args).to.deep.equal([[audio]]);
        // Dropped for good: a later reconnect does not see it either.
        dispose.resetHistory();
        map.resetHistory();
        disposeAudio.resetHistory();
        mapAudio.resetHistory();
        reconnect();
        expect(dispose.args).to.deep.equal([[video, '0x2a']]);
        expect(map.args).to.deep.equal([[video, '0x2a']]);
        expect(disposeAudio.args).to.deep.equal([[audio]]);
        expect(mapAudio.args).to.deep.equal([[audio]]);
      });

      it('keeps the meeting audio element autoplay through a reconnect', async () => {
        // The real UCSDK gives a re-mapped element a brand new remote object with autoplay off,
        // and reads the element's own autoplay (by then already proxied to that new object)
        // to seed it -- so a plain dispose-then-map-again only ever copies the new object's own
        // default back onto itself, losing whatever the application had set.
        const adapter = await connect();
        const audio = pageElement('audio');
        audio.autoplay = true;
        adapter.bindAudioElement(audio);
        expect(audio.autoplay).to.be.true;
        reconnect();
        expect(audio.autoplay).to.be.true;
      });

      it('sets the last background effect again', async () => {
        const adapter = await connect();
        await adapter.setBackgroundEffect({ type: 'blur' });
        reconnect();
        expect(blur.calledOnce).to.be.true;
        expect(disable.called).to.be.false;
        await adapter.setBackgroundEffect(null);
        reconnect();
        expect(disable.calledOnce).to.be.true;
        expect(blur.called).to.be.false;
      });

      it('sets no effect the application never set', async () => {
        await connect();
        reconnect();
        expect(blur.called).to.be.false;
        expect(disable.called).to.be.false;
      });

      it('sets no effect on an endpoint without background effects', async () => {
        const adapter = await connect();
        await adapter.setBackgroundEffect({ type: 'blur' });
        (ucsdk.isFeatureOn as sinon.SinonStub).withArgs('backgroundeffects').returns(false);
        reconnect();
        expect(blur.called).to.be.false;
      });

      it('logs when the effect cannot be set again', async () => {
        const logger = new NoOpLogger();
        const error = sinon.spy(logger, 'error');
        const adapter = await connect(logger);
        await adapter.setBackgroundEffect({ type: 'blur' });
        blur.rejects(new Error('busy'));
        reconnect();
        await tick();
        expect(
          error.calledWith(
            'CitrixVDIAdapter: could not set the background effect again: Error: busy'
          )
        ).to.be.true;
      });

      it('ignores a failure to set the effect again without a logger', async () => {
        const adapter = await connect();
        await adapter.setBackgroundEffect({ type: 'blur' });
        blur.rejects(new Error('busy'));
        reconnect();
        await tick();
        expect(blur.calledOnce).to.be.true;
      });

      it('restores nothing on an endpoint without redirection', async () => {
        const adapter = await connect();
        adapter.bindVideoElement(document.createElement('video'));
        (ucsdk.isFeatureOn as sinon.SinonStub).withArgs('webrtc1.0').returns(false);
        reconnect();
        expect((ucsdk.mapVideoElement as sinon.SinonSpy).called).to.be.false;
      });

      it('tells observers nothing when it connects without having disconnected', async () => {
        const adapter = await connect();
        const observer = { endpointDidConnect: sinon.stub() };
        adapter.addObserver(observer);
        adapter.bindVideoElement(document.createElement('video'));
        (ucsdk.mapVideoElement as sinon.SinonSpy).resetHistory();
        emitVMEvent(vmEventCallback, { event: 'vdiClientConnected' });
        await tick();
        expect(observer.endpointDidConnect.called).to.be.false;
        expect((ucsdk.mapVideoElement as sinon.SinonSpy).called).to.be.false;
      });

      it('does not tell an observer removed before the event reaches it', async () => {
        const adapter = await connect();
        const observer = { endpointDidDisconnect: sinon.stub() };
        adapter.addObserver(observer);
        emitVMEvent(vmEventCallback, { event: 'vdiClientDisconnected' });
        adapter.removeObserver(observer);
        await tick();
        expect(observer.endpointDidDisconnect.called).to.be.false;
      });

      it('tells observers the endpoint connected even when restoring an element for it fails', async () => {
        const logger = new NoOpLogger();
        const error = sinon.spy(logger, 'error');
        const adapter = await connect(logger);
        adapter.bindVideoElement(pageElement('video'));
        const observer = { endpointDidConnect: sinon.stub() };
        adapter.addObserver(observer);
        ucsdk.disposeVideoElement = sinon.stub().throws(new Error('boom'));
        reconnect();
        await tick();
        expect(observer.endpointDidConnect.calledOnce).to.be.true;
        expect(
          error.calledWith('CitrixVDIAdapter: could not restore the endpoint state: Error: boom')
        ).to.be.true;
      });

      it('tells observers the endpoint connected even when restoring an element for it fails without a logger', async () => {
        const adapter = await connect();
        adapter.bindVideoElement(pageElement('video'));
        const observer = { endpointDidConnect: sinon.stub() };
        adapter.addObserver(observer);
        ucsdk.disposeVideoElement = sinon.stub().throws(new Error('boom'));
        reconnect();
        await tick();
        expect(observer.endpointDidConnect.calledOnce).to.be.true;
      });
    });
  });

  describe('background effects', () => {
    let adapter: CitrixVDIAdapter;
    let backgroundEffectStubs: {
      blurVideoBackground: sinon.SinonStub;
      replaceVideoBackgroundWithColor: sinon.SinonStub;
      replaceVideoBackgroundWithImage: sinon.SinonStub;
      disableVideoBackgroundEffect: sinon.SinonStub;
    };

    beforeEach(() => {
      backgroundEffectStubs = {
        blurVideoBackground: sinon.stub().resolves(),
        replaceVideoBackgroundWithColor: sinon.stub().resolves(),
        replaceVideoBackgroundWithImage: sinon.stub().resolves(),
        disableVideoBackgroundEffect: sinon.stub().resolves(),
      };
      Object.assign(ucsdk, backgroundEffectStubs);
      adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
    });

    it('are supported when the UCSDK has them and the endpoint turns them on', () => {
      expect(adapter.supportsBackgroundEffects).to.be.true;
      expect((ucsdk.isFeatureOn as sinon.SinonStub).calledWith('backgroundeffects')).to.be.true;
    });

    it('are not supported when the endpoint turns them off', async () => {
      (ucsdk.isFeatureOn as sinon.SinonStub).returns(false);
      expect(adapter.supportsBackgroundEffects).to.be.false;
      await expect(adapter.setBackgroundEffect(null)).to.be.rejectedWith(
        'the endpoint has no background effects'
      );
      expect(backgroundEffectStubs.disableVideoBackgroundEffect.called).to.be.false;
    });

    for (const call of [
      'blurVideoBackground',
      'replaceVideoBackgroundWithColor',
      'replaceVideoBackgroundWithImage',
      'disableVideoBackgroundEffect',
    ] as const) {
      it(`are not supported by a UCSDK without ${call}`, () => {
        delete ucsdk[call];
        expect(new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' }).supportsBackgroundEffects).to
          .be.false;
      });
    }

    it('blurs, replaces with a color or an image, and turns effects off on the endpoint', async () => {
      await adapter.setBackgroundEffect({ type: 'blur' });
      await adapter.setBackgroundEffect({ type: 'colorReplacement', color: '#6E0FC3' });
      await adapter.setBackgroundEffect({
        type: 'imageReplacement',
        url: 'https://example.com/office.jpg',
      });
      await adapter.setBackgroundEffect(null);
      expect(backgroundEffectStubs.blurVideoBackground.calledOnce).to.be.true;
      expect(backgroundEffectStubs.replaceVideoBackgroundWithColor.calledOnceWith('#6E0FC3')).to.be
        .true;
      expect(backgroundEffectStubs.replaceVideoBackgroundWithColor.calledOn(ucsdk)).to.be.true;
      expect(
        backgroundEffectStubs.replaceVideoBackgroundWithImage.calledOnceWith(
          'https://example.com/office.jpg'
        )
      ).to.be.true;
      expect(backgroundEffectStubs.replaceVideoBackgroundWithImage.calledOn(ucsdk)).to.be.true;
      expect(backgroundEffectStubs.disableVideoBackgroundEffect.calledOnce).to.be.true;
      expect(backgroundEffectStubs.disableVideoBackgroundEffect.calledOn(ucsdk)).to.be.true;
      expect(backgroundEffectStubs.blurVideoBackground.calledOn(ucsdk)).to.be.true;
    });

    it('rejects when the endpoint rejects the effect', async () => {
      backgroundEffectStubs.blurVideoBackground.rejects(new Error('UCSDK is disconnected'));
      await expect(adapter.setBackgroundEffect({ type: 'blur' })).to.be.rejectedWith(
        'UCSDK is disconnected'
      );
    });
  });
});
