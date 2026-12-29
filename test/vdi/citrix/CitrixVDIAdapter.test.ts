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
import { FakePeerConnection, makeUcsdk, newCitrixAdapter } from './FakeCitrixUCSDK';

describe('CitrixVDIAdapter', () => {
  const expect: Chai.ExpectStatic = chai.expect;
  chai.use(chaiAsPromised);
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
    const adapter = newCitrixAdapter({ ucsdk, windowHandle: '0x1f' });
    expect(adapter.name).to.equal('CitrixVDIAdapter');
    expect(adapter.ucsdk).to.equal(ucsdk);
    expect(adapter.windowHandle).to.equal('0x1f');
    expect(adapter.supportsEncodedTransforms).to.be.false;
  });

  it('opens and lists devices with CitrixMediaDevices', () => {
    const adapter = newCitrixAdapter({ ucsdk, windowHandle: '0x1f' });
    expect(adapter.mediaDevices).to.be.instanceOf(CitrixMediaDevices);
  });

  it('creates the UCSDK peer connection, wrapped', () => {
    const configuration = { iceServers: [] as RTCIceServer[] };
    const adapter = newCitrixAdapter({ ucsdk, windowHandle: '0x1f', logger: new NoOpLogger() });
    const peer = adapter.createPeerConnection(configuration) as CitrixRTCPeerConnection;
    expect(peer).to.be.instanceOf(CitrixRTCPeerConnection);
    expect(peer.inner).to.be.instanceOf(FakePeerConnection);
    expect((peer.inner as unknown as FakePeerConnection).configuration).to.equal(configuration);
    expect(
      (
        newCitrixAdapter({ ucsdk, windowHandle: '0x1f' }).createPeerConnection(
          {}
        ) as CitrixRTCPeerConnection
      ).inner
    ).to.be.instanceOf(FakePeerConnection);
  });

  describe('createAudioContext', () => {
    it('makes destinations on the endpoint Web Audio', () => {
      const adapter = newCitrixAdapter({ ucsdk, windowHandle: '0x1f' });
      expect(adapter.createAudioContext().createMediaStreamDestination().stream).to.exist;
      expect((ucsdk.createAudioContext as sinon.SinonStub).calledOnce).to.be.true;
      expect((ucsdk.getUserMedia as sinon.SinonStub).called).to.be.false;
    });

    it('reports empty track settings until the endpoint sends them', () => {
      const adapter = newCitrixAdapter({ ucsdk, windowHandle: '0x1f' });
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
      const adapter = newCitrixAdapter({ ucsdk, windowHandle: '0x1f' });
      const track = adapter
        .createAudioContext()
        .createMediaStreamDestination()
        .stream.getTracks()[0];
      expect(track.getSettings()).to.equal(settings);
    });

    it('closes the endpoint Web Audio', async () => {
      const adapter = newCitrixAdapter({ ucsdk, windowHandle: '0x1f' });
      await adapter.createAudioContext().close();
      const context = (ucsdk.createAudioContext as sinon.SinonStub).firstCall.returnValue;
      expect(context.close.calledOnce).to.be.true;
    });

    it('returns null when the endpoint is disconnected', () => {
      (ucsdk.createAudioContext as sinon.SinonStub).returns(undefined);
      const adapter = newCitrixAdapter({ ucsdk, windowHandle: '0x1f' });
      expect(adapter.createAudioContext()).to.be.null;
    });

    it('logs an error and returns null when the endpoint has no Web Audio', () => {
      (ucsdk.createAudioContext as sinon.SinonStub).returns(null);
      const logger = new NoOpLogger();
      const error = sinon.spy(logger, 'error');
      const adapter = newCitrixAdapter({ ucsdk, windowHandle: '0x1f', logger });
      expect(adapter.createAudioContext()).to.be.null;
      expect(error.calledOnce).to.be.true;
    });
  });

  describe('stream constraints', () => {
    it('are null until the endpoint reports them', () => {
      const adapter = newCitrixAdapter({ ucsdk, windowHandle: '0x1f' });
      expect(adapter.streamConstraints).to.be.null;
    });

    it('keep only the constraint fields', () => {
      const adapter = newCitrixAdapter({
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
      adapter = newCitrixAdapter({ ucsdk, windowHandle: '0x1f' });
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

      it('uses the client area offset it was given, without the UCSDK title bar', () => {
        adapter = newCitrixAdapter({
          ucsdk,
          windowHandle: '0x1f',
          clientAreaOffset: { x: 18, y: 260 },
        });
        adapter.bindVideoElement(element);
        const setOffset = ucsdk.setClientAreaOffset as sinon.SinonSpy;
        expect(setOffset.calledOnceWith(18, 260, '0x1f', false)).to.be.true;
        expect(setOffset.calledBefore(ucsdk.mapVideoElement as sinon.SinonSpy)).to.be.true;
      });

      it('applies a new client area offset to bound video and places it again', () => {
        const view = { dispatchEvent: sinon.spy() };
        const video = {
          ownerDocument: { addEventListener: sinon.spy(), defaultView: view },
        } as unknown as HTMLVideoElement;
        adapter.bindVideoElement(video);
        adapter.setClientAreaOffset(5, 90);
        const setOffset = ucsdk.setClientAreaOffset as sinon.SinonSpy;
        expect(setOffset.lastCall.args).to.deep.equal([5, 90, '0x1f', false]);
        expect(view.dispatchEvent.calledOnce).to.be.true;
        expect(view.dispatchEvent.firstCall.args[0].type).to.equal('scroll');
      });

      it('applies a new client area offset to video outside a document', () => {
        adapter.bindVideoElement({ ownerDocument: null } as unknown as HTMLVideoElement);
        adapter.setClientAreaOffset(5, 90);
        expect((ucsdk.setClientAreaOffset as sinon.SinonSpy).lastCall.args).to.deep.equal([
          5,
          90,
          '0x1f',
          false,
        ]);
      });

      it('keeps a new client area offset for the next bound video', () => {
        adapter.setClientAreaOffset(5, 90);
        const setOffset = ucsdk.setClientAreaOffset as sinon.SinonSpy;
        expect(setOffset.called).to.be.false;
        adapter.bindVideoElement(element);
        expect(setOffset.calledOnceWith(5, 90, '0x1f', false)).to.be.true;
      });

      it('does not apply a new client area offset once video is unbound', () => {
        adapter.bindVideoElement(element);
        adapter.unbindVideoElement(element);
        adapter.setClientAreaOffset(5, 90);
        expect((ucsdk.setClientAreaOffset as sinon.SinonSpy).calledOnce).to.be.true;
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
    const adapter = newCitrixAdapter({ ucsdk, windowHandle: '0x1f' });
    expect(adapter.getVideoSendCodecPreferences()).to.deep.equal([
      VideoCodecCapability.h264ConstrainedBaselineProfile(),
    ]);
  });

  describe('connect', () => {
    let bootstrap: CitrixBootstrap;
    let addEventListener: sinon.SinonStub;
    let removeEventListener: sinon.SinonStub;
    let isEndpointConnected: boolean;

    beforeEach(() => {
      addEventListener = sinon.stub();
      window.addEventListener = addEventListener;
      removeEventListener = sinon.stub();
      window.removeEventListener = removeEventListener;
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
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (window as any).removeEventListener;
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
      const adapter = await CitrixVDIAdapter.connectWithBootstrap({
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
      await CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor' });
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
      await CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor', logger });
      addEventListener.firstCall.args[1]();
      expect(info.calledWith('CitrixVDIAdapter: page hidden, releasing the endpoint')).to.be.true;
    });

    it('does not listen for pagehide when the endpoint does not connect', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      (ucsdk.isFeatureOn as sinon.SinonStub).returns(false);
      emitOnRegister({ event: 'vdiClientConnected' });
      await expect(CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor' })).to
        .be.rejected;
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
      const adapter = await CitrixVDIAdapter.connectWithBootstrap({
        ucsdk,
        bootstrap,
        vendor: 'Vendor',
      });
      expect(adapter.streamConstraints.maxOutgoingResolution).to.equal(720);

      callback({ event: 'vdiStreamConstraintsChanged', maxOutgoingResolution: 360 });
      expect(adapter.streamConstraints.maxOutgoingResolution).to.equal(360);
    });

    it('has no stream constraints when the endpoint sent none', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      emitOnRegister({ event: 'vdiClientConnected' });
      const adapter = await CitrixVDIAdapter.connectWithBootstrap({
        ucsdk,
        bootstrap,
        vendor: 'Vendor',
      });
      expect(adapter.streamConstraints).to.be.null;
    });

    it('does not initialize a Bootstrap that is already initialized', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'), true);
      emitOnRegister({ event: 'vdiClientConnected' });
      await CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor' });
      expect((bootstrap.initBootstrap as sinon.SinonStub).called).to.be.false;
    });

    it('rejects when the endpoint cannot redirect WebRTC', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      (ucsdk.isFeatureOn as sinon.SinonStub).returns(false);
      emitOnRegister({ event: 'vdiClientConnected' });
      await expect(
        CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor' })
      ).to.be.rejectedWith('does not support WebRTC redirection');
      expect((ucsdk.isFeatureOn as sinon.SinonStub).calledWith('smart_sync')).to.be.false;
      const added = (ucsdk.addVMEventCallback as sinon.SinonStub).firstCall.args[0];
      expect((ucsdk.removeVMEventCallback as sinon.SinonStub).calledOnceWithExactly(added)).to.be
        .true;
    });

    it('rejects when the endpoint has no Smart Sync', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      (ucsdk.isFeatureOn as sinon.SinonStub).withArgs('smart_sync').returns(false);
      emitOnRegister({ event: 'vdiClientConnected' });
      await expect(
        CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor' })
      ).to.be.rejectedWith('does not support Smart Sync');
      const added = (ucsdk.addVMEventCallback as sinon.SinonStub).firstCall.args[0];
      expect((ucsdk.removeVMEventCallback as sinon.SinonStub).calledOnceWithExactly(added)).to.be
        .true;
    });

    it('connects with the window handle and client area offset it is given', async () => {
      emitOnRegister({ event: 'vdiClientConnected' });
      const adapter = await CitrixVDIAdapter.connectWithWindowHandle({
        ucsdk,
        windowHandle: '0x77',
        clientAreaOffset: { x: 18, y: 260 },
        vendor: 'Vendor',
      });
      expect(adapter.windowHandle).to.equal('0x77');
      adapter.bindVideoElement(document.createElement('video'));
      expect((ucsdk.setClientAreaOffset as sinon.SinonSpy).calledOnceWith(18, 260, '0x77', false))
        .to.be.true;
    });

    it('lets the UCSDK add the title bar height when it is given no client area offset', async () => {
      emitOnRegister({ event: 'vdiClientConnected' });
      const adapter = await CitrixVDIAdapter.connectWithWindowHandle({
        ucsdk,
        windowHandle: '0x77',
        vendor: 'Vendor',
      });
      adapter.bindVideoElement(document.createElement('video'));
      expect((ucsdk.setClientAreaOffset as sinon.SinonSpy).calledOnceWith(0, 0, '0x77', true)).to.be
        .true;
    });

    it('rejects an empty window handle', async () => {
      await expect(
        CitrixVDIAdapter.connectWithWindowHandle({ ucsdk, windowHandle: '', vendor: 'Vendor' })
      ).to.be.rejectedWith('no window handle');
    });

    it('rejects when the Bootstrap returns no window handle', async () => {
      bootstrap = makeBootstrap(Promise.resolve(''));
      await expect(
        CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor' })
      ).to.be.rejectedWith('no window handle');
      expect((ucsdk.initUCSDK as sinon.SinonStub).called).to.be.false;
    });

    it('rejects when the window handle does not arrive in time', async () => {
      bootstrap = makeBootstrap(new Promise<string>(() => {}));
      await expect(
        CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 5 })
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
      await CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor', logger });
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
        CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 20 })
      ).to.be.rejectedWith('timed out waiting for the endpoint connection');
    });

    it('applies the timeout to each wait', async () => {
      bootstrap = makeBootstrap(new Promise(resolve => setTimeout(() => resolve('0x2a'), 30)));
      const start = Date.now();
      await expect(
        CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 50 })
      ).to.be.rejectedWith('timed out waiting for the endpoint connection');
      expect(Date.now() - start).to.be.at.least(75);
    });

    it('waits 10 s for each by default', async () => {
      const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        bootstrap = makeBootstrap(new Promise<string>(() => {}));
        let rejected = false;
        const result = CitrixVDIAdapter.connectWithBootstrap({
          ucsdk,
          bootstrap,
          vendor: 'Vendor',
        });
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
      const adapter = await CitrixVDIAdapter.connectWithBootstrap({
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
        CitrixVDIAdapter.connectWithBootstrap({
          ucsdk,
          bootstrap,
          vendor: 'Vendor',
          timeoutMs: 1000,
        })
      ).to.be.rejectedWith('does not support Smart Sync');
    });

    it('waits for vdiClientConnected even when the endpoint is already connected', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'), true);
      isEndpointConnected = true;
      await expect(
        CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 20 })
      ).to.be.rejectedWith('timed out waiting for the endpoint connection');
    });

    it('removes its callback when the endpoint does not connect', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      await expect(
        CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 5 })
      ).to.be.rejectedWith('timed out waiting for the endpoint connection');
      const added = (ucsdk.addVMEventCallback as sinon.SinonStub).firstCall.args[0];
      expect((ucsdk.removeVMEventCallback as sinon.SinonStub).calledOnceWithExactly(added)).to.be
        .true;
    });

    it('rejects when the endpoint does not connect in time', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      await expect(
        CitrixVDIAdapter.connectWithBootstrap({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 5 })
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
      const adapter = await CitrixVDIAdapter.connectWithBootstrap({
        ucsdk,
        bootstrap,
        vendor: 'Vendor',
      });
      const keptObserver = { endpointDidDisconnect: sinon.stub() };
      const removedObserver = { endpointDidDisconnect: sinon.stub() };
      adapter.addObserver({
        endpointDidDisconnect: () => {
          throw new Error('observer failed');
        },
      });
      adapter.addObserver(keptObserver);
      adapter.addObserver(removedObserver);
      adapter.addObserver({});
      adapter.removeObserver(removedObserver);
      emitVMEvent(vmEventCallback, {
        event: 'vdiClientDisconnected',
        reason: 7,
        msg: 'channel closed',
      });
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
        const adapter = await CitrixVDIAdapter.connectWithBootstrap({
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
        emitVMEvent(vmEventCallback, { event: 'vdiClientDisconnected' });
      }

      it('tells its observers, and keeps listening', async () => {
        await connectAndDisconnect();
        emitVMEvent(vmEventCallback, { event: 'vdiClientConnected' });
        expect(observer.endpointDidConnect.calledOnce).to.be.true;
        expect(observer.endpointDidConnect.calledAfter(observer.endpointDidDisconnect)).to.be.true;
        expect(observer.endpointDidConnectWithoutRedirection.called).to.be.false;
        expect((ucsdk.removeVMEventCallback as sinon.SinonStub).called).to.be.false;
      });

      it('tells its observers it cannot redirect when the endpoint has no WebRTC redirection', async () => {
        await connectAndDisconnect();
        (ucsdk.isFeatureOn as sinon.SinonStub).withArgs('webrtc1.0').returns(false);
        emitVMEvent(vmEventCallback, { event: 'vdiClientConnected' });
        expect(observer.endpointDidConnect.called).to.be.false;
        expect(observer.endpointDidConnectWithoutRedirection.calledOnce).to.be.true;
      });

      it('tells its observers it cannot redirect and logs when the endpoint has no Smart Sync', async () => {
        const logger = new NoOpLogger();
        const warn = sinon.spy(logger, 'warn');
        await connectAndDisconnect(logger);
        (ucsdk.isFeatureOn as sinon.SinonStub).withArgs('smart_sync').returns(false);
        emitVMEvent(vmEventCallback, { event: 'vdiClientConnected' });
        expect(observer.endpointDidConnect.called).to.be.false;
        expect(observer.endpointDidConnectWithoutRedirection.calledOnce).to.be.true;
        expect(
          warn.calledWith(
            'CitrixVDIAdapter: the endpoint reconnected without WebRTC redirection or Smart Sync'
          )
        ).to.be.true;
      });
    });

    it('tells the other observers and logs when an observer throws', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      let vmEventCallback: (event: CitrixVMEvent) => void;
      (ucsdk.addVMEventCallback as sinon.SinonStub).callsFake(
        (registered: (event: CitrixVMEvent) => void) => {
          vmEventCallback = registered;
          setTimeout(() => emitVMEvent(registered, { event: 'vdiClientConnected' }), 0);
        }
      );
      const logger = new NoOpLogger();
      const error = sinon.spy(logger, 'error');
      const adapter = await CitrixVDIAdapter.connectWithBootstrap({
        ucsdk,
        bootstrap,
        vendor: 'Vendor',
        logger,
      });
      const laterObserver = { endpointDidDisconnect: sinon.stub() };
      adapter.addObserver({
        endpointDidDisconnect: () => {
          throw new Error('observer failed');
        },
      });
      adapter.addObserver(laterObserver);
      emitVMEvent(vmEventCallback, { event: 'vdiClientDisconnected' });
      expect(laterObserver.endpointDidDisconnect.calledOnce).to.be.true;
      expect(
        error.calledWith(
          'CitrixVDIAdapter: endpointDidDisconnect observer threw: Error: observer failed'
        )
      ).to.be.true;
    });

    describe('release', () => {
      it('removes the VM event callback and the pagehide listener it added, once', async () => {
        bootstrap = makeBootstrap(Promise.resolve('0x2a'));
        emitOnRegister({ event: 'vdiClientConnected' });
        const adapter = await CitrixVDIAdapter.connectWithBootstrap({
          ucsdk,
          bootstrap,
          vendor: 'Vendor',
        });
        const vmEventCallback = (ucsdk.addVMEventCallback as sinon.SinonStub).firstCall.args[0];
        const pageHideListener = addEventListener.firstCall.args[1];

        adapter.release();
        adapter.release();
        expect(
          (ucsdk.removeVMEventCallback as sinon.SinonStub).calledOnceWithExactly(vmEventCallback)
        ).to.be.true;
        expect(removeEventListener.calledOnceWithExactly('pagehide', pageHideListener)).to.be.true;
      });

      it('keeps the UCSDK initialized and the window overlays', async () => {
        bootstrap = makeBootstrap(Promise.resolve('0x2a'));
        emitOnRegister({ event: 'vdiClientConnected' });
        const adapter = await CitrixVDIAdapter.connectWithBootstrap({
          ucsdk,
          bootstrap,
          vendor: 'Vendor',
        });
        adapter.release();
        expect((ucsdk.deinitUCSDK as sinon.SinonStub).called).to.be.false;
        expect((ucsdk.onWindowClose as sinon.SinonStub).called).to.be.false;
      });

      it('keeps removing the overlays on pagehide until video bound before release is unbound', async () => {
        bootstrap = makeBootstrap(Promise.resolve('0x2a'));
        emitOnRegister({ event: 'vdiClientConnected' });
        const adapter = await CitrixVDIAdapter.connectWithBootstrap({
          ucsdk,
          bootstrap,
          vendor: 'Vendor',
        });
        const pageHideListener = addEventListener.firstCall.args[1];
        const element = document.createElement('video');
        adapter.bindVideoElement(element);

        adapter.release();
        expect((ucsdk.removeVMEventCallback as sinon.SinonStub).calledOnce).to.be.true;
        expect(removeEventListener.called).to.be.false;
        pageHideListener();
        expect((ucsdk.onWindowClose as sinon.SinonStub).calledOnceWith('0x2a')).to.be.true;

        adapter.unbindVideoElement(element);
        expect(removeEventListener.calledOnceWithExactly('pagehide', pageHideListener)).to.be.true;
      });

      it('keeps the pagehide listener when video is unbound before release', async () => {
        bootstrap = makeBootstrap(Promise.resolve('0x2a'));
        emitOnRegister({ event: 'vdiClientConnected' });
        const adapter = await CitrixVDIAdapter.connectWithBootstrap({
          ucsdk,
          bootstrap,
          vendor: 'Vendor',
        });
        const element = document.createElement('video');
        adapter.bindVideoElement(element);
        adapter.unbindVideoElement(element);
        expect(removeEventListener.called).to.be.false;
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
      adapter = newCitrixAdapter({ ucsdk, windowHandle: '0x1f' });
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
        expect(newCitrixAdapter({ ucsdk, windowHandle: '0x1f' }).supportsBackgroundEffects).to.be
          .false;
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
