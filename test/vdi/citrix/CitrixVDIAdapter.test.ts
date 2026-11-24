// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as chai from 'chai';
import chaiAsPromised from 'chai-as-promised';
import * as sinon from 'sinon';

import NoOpLogger from '../../../src/logger/NoOpLogger';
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

  describe('createSilentAudioStream', () => {
    it('returns the stream of an endpoint Web Audio destination', async () => {
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
      expect(await adapter.createSilentAudioStream()).to.exist;
      expect((ucsdk.getUserMedia as sinon.SinonStub).called).to.be.false;
    });

    it('reports empty track settings until the endpoint sends them', async () => {
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
      const track = (await adapter.createSilentAudioStream()).getTracks()[0];
      expect(track.getSettings()).to.deep.equal({});
    });

    it('reports the track settings the endpoint sent', async () => {
      const settings = { deviceId: 'web-audio' };
      (ucsdk.createAudioContext as sinon.SinonStub).returns({
        createMediaStreamDestination: () => ({
          stream: { getTracks: () => [{ getSettings: () => settings }] },
        }),
        close: sinon.stub().resolves(),
      });
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
      const track = (await adapter.createSilentAudioStream()).getTracks()[0];
      expect(track.getSettings()).to.equal(settings);
    });

    it('closes the previous Web Audio context', async () => {
      const logger = new NoOpLogger();
      const warn = sinon.spy(logger, 'warn');
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f', logger });
      await adapter.createSilentAudioStream();
      const first = (ucsdk.createAudioContext as sinon.SinonStub).firstCall.returnValue;
      first.close.rejects(new Error('gone'));
      await adapter.createSilentAudioStream();
      expect(first.close.calledOnce).to.be.true;
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(warn.calledWith('CitrixVDIAdapter: closing Web Audio failed: Error: gone')).to.be.true;
      const silent = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
      await silent.createSilentAudioStream();
      (
        (ucsdk.createAudioContext as sinon.SinonStub).lastCall.returnValue.close as sinon.SinonStub
      ).rejects(new Error('gone'));
      await silent.createSilentAudioStream();
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    it('logs an error and returns null when the endpoint has no Web Audio', async () => {
      (ucsdk.createAudioContext as sinon.SinonStub).returns(null);
      const logger = new NoOpLogger();
      const error = sinon.spy(logger, 'error');
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f', logger });
      expect(await adapter.createSilentAudioStream()).to.be.null;
      expect(error.calledOnce).to.be.true;
      expect(await new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' }).createSilentAudioStream())
        .to.be.null;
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

      it('disposes an element with the window handle', () => {
        adapter.bindVideoElement(element);
        adapter.unbindVideoElement(element);
        expect((ucsdk.disposeVideoElement as sinon.SinonSpy).calledOnceWith(element, '0x1f')).to.be
          .true;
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

  describe('connect', () => {
    let bootstrap: CitrixBootstrap;

    function makeBootstrap(handle: Promise<string>, initialized = false): CitrixBootstrap {
      return {
        initBootstrap: sinon.stub(),
        isBootstrapInitialized: sinon.stub().returns(initialized),
        getWindowHandle: sinon.stub().returns(handle),
      };
    }

    // Sends `events` through the callback the adapter registered, once it registers one.
    function emitOnRegister(...events: CitrixVMEvent[]): void {
      (ucsdk.setVMEventCallback as sinon.SinonStub).callsFake(
        (callback: (event: CitrixVMEvent) => void) => {
          setTimeout(() => events.forEach(event => callback(event)), 0);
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
          ucsdk.setVMEventCallback as sinon.SinonStub
        )
      ).to.be.true;
      expect(adapter.windowHandle).to.equal('0x2a');
    });

    it('records the stream constraints sent before and after the endpoint connects', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      let callback: (event: CitrixVMEvent) => void;
      (ucsdk.setVMEventCallback as sinon.SinonStub).callsFake(
        (registered: (event: CitrixVMEvent) => void) => {
          callback = registered;
          setTimeout(() => {
            callback({ event: 'vdiStreamConstraintsChanged', maxOutgoingResolution: 720 });
            callback({ event: 'vdiClientConnected' });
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
      expect((ucsdk.isFeatureOn as sinon.SinonStub).calledOnceWith('webrtc1.0')).to.be.true;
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

    it('rejects when the endpoint does not connect in time', async () => {
      bootstrap = makeBootstrap(Promise.resolve('0x2a'));
      await expect(
        CitrixVDIAdapter.connect({ ucsdk, bootstrap, vendor: 'Vendor', timeoutMs: 5 })
      ).to.be.rejectedWith('timed out waiting for the endpoint connection');
    });
  });
});
