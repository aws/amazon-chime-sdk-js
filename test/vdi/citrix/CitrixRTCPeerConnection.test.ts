// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as chai from 'chai';
import chaiAsPromised from 'chai-as-promised';
import * as sinon from 'sinon';

import NoOpLogger from '../../../src/logger/NoOpLogger';
import CitrixRTCPeerConnection, { unwrap } from '../../../src/vdi/citrix/CitrixRTCPeerConnection';
import CitrixRTCRtpSender from '../../../src/vdi/citrix/CitrixRTCRtpSender';
import CitrixRTCRtpTransceiver from '../../../src/vdi/citrix/CitrixRTCRtpTransceiver';
import CitrixUCSDK, { CitrixPeerConnection } from '../../../src/vdi/citrix/CitrixUCSDK';
import CitrixVDIAdapter from '../../../src/vdi/citrix/CitrixVDIAdapter';
import { makeUcsdk } from './FakeCitrixUCSDK';

// A UCSDK transceiver: reports `mid` through a getter and has its own sender and receiver.
class FakeTransceiver {
  sender = { kind: 'sender' };
  receiver = { kind: 'receiver' };

  constructor(public reported: string | null = null) {}

  get mid(): string | null {
    return this.reported;
  }
}

describe('CitrixRTCPeerConnection', () => {
  const expect: Chai.ExpectStatic = chai.expect;
  chai.use(chaiAsPromised);
  let ucsdk: CitrixUCSDK;
  let adapter: CitrixVDIAdapter;

  beforeEach(() => {
    ucsdk = makeUcsdk();
    adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f', logger: new NoOpLogger() });
  });

  // A UCSDK connection whose getTransceivers() returns `listed`; addTransceiver returns `added`.
  function peerWith(listed: object[], added: object = new FakeTransceiver()): RTCPeerConnection {
    ucsdk.CitrixPeerConnection = class {
      addEventListener(): void {}
      addTransceiver(): object {
        return added;
      }
      getTransceivers(): object[] {
        return listed;
      }
    } as unknown as CitrixUCSDK['CitrixPeerConnection'];
    return adapter.createPeerConnection({});
  }

  it('unwraps a wrapper and passes anything else through', () => {
    const peer = peerWith([]);
    expect(unwrap(peer)).to.equal((peer as CitrixRTCPeerConnection).inner);
    const plain = {};
    expect(unwrap(plain)).to.equal(plain);
  });

  describe('mid', () => {
    it('returns the mid the UCSDK transceiver reports', () => {
      expect(peerWith([new FakeTransceiver('1')]).getTransceivers()[0].mid).to.equal('1');
      expect(peerWith([new FakeTransceiver()]).getTransceivers()[0].mid).to.equal(null);
    });
  });

  describe('setLocalDescription', () => {
    function innerWith(setLocalDescription: sinon.SinonStub): {
      inner: { setLocalDescription: sinon.SinonStub; getTransceiversAsync: sinon.SinonStub };
      peer: RTCPeerConnection;
    } {
      const inner = {
        addEventListener: sinon.stub(),
        setLocalDescription,
        getTransceiversAsync: sinon.stub().resolves([]),
      };
      const peer = new CitrixRTCPeerConnection(inner as unknown as CitrixPeerConnection, adapter);
      return { inner, peer };
    }

    it('resolves without waiting for the transceiver sync', async () => {
      let finishSync: (transceivers: RTCRtpTransceiver[]) => void;
      const { inner, peer } = innerWith(sinon.stub().resolves());
      inner.getTransceiversAsync.returns(new Promise(resolve => (finishSync = resolve)));
      const description = { type: 'offer', sdp: 'v=0' } as RTCSessionDescriptionInit;
      await peer.setLocalDescription(description);
      expect(inner.setLocalDescription.calledOnceWithExactly(description)).to.be.true;
      expect(inner.setLocalDescription.firstCall.thisValue).to.equal(inner);
      expect(inner.getTransceiversAsync.calledOnce).to.be.true;
      expect(inner.getTransceiversAsync.calledAfter(inner.setLocalDescription)).to.be.true;
      finishSync([]);
    });

    it('rejects without starting the sync when the UCSDK rejects the description', async () => {
      const { inner, peer } = innerWith(sinon.stub().rejects(new Error('description')));
      await expect(peer.setLocalDescription({ type: 'offer' })).to.be.rejectedWith('description');
      expect(inner.getTransceiversAsync.called).to.be.false;
    });
  });

  describe('transceiversSynced', () => {
    function innerWith(getTransceiversAsync: sinon.SinonStub): {
      inner: { setLocalDescription: sinon.SinonStub; getTransceiversAsync: sinon.SinonStub };
      peer: CitrixRTCPeerConnection;
    } {
      const inner = {
        addEventListener: sinon.stub(),
        setLocalDescription: sinon.stub().resolves(),
        getTransceiversAsync,
      };
      const peer = new CitrixRTCPeerConnection(inner as unknown as CitrixPeerConnection, adapter);
      return { inner, peer };
    }

    it('resolves once the sync started by setLocalDescription resolves', async () => {
      let finishSync: (transceivers: RTCRtpTransceiver[]) => void;
      const { peer } = innerWith(
        sinon.stub().returns(new Promise(resolve => (finishSync = resolve)))
      );
      await peer.setLocalDescription({ type: 'offer' });
      let settled = false;
      const done = peer.transceiversSynced().then(() => (settled = true));
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(settled).to.be.false;
      finishSync([]);
      await done;
      expect(settled).to.be.true;
    });

    it('rejects once the endpoint never answers the sync', async () => {
      const clock = sinon.useFakeTimers();
      try {
        const { peer } = innerWith(sinon.stub().returns(new Promise(() => {})));
        await peer.setLocalDescription({ type: 'offer' });
        const result = expect(peer.transceiversSynced()).to.be.rejectedWith(
          'CitrixVDIAdapter: syncing transceivers timed out after 15000 ms'
        );
        await clock.tickAsync(14999);
        await clock.tickAsync(1);
        await result;
      } finally {
        clock.restore();
      }
    });

    it('rejects right away once the connection is retired, without waiting for the sync', async () => {
      const { peer } = innerWith(sinon.stub().returns(new Promise(() => {})));
      await peer.setLocalDescription({ type: 'offer' });
      peer.retire();
      await expect(peer.transceiversSynced()).to.be.rejectedWith('the connection was retired');
    });

    it('resolves before any setLocalDescription, so a caller with no connection yet is not stuck', async () => {
      const { peer } = innerWith(sinon.stub());
      await peer.transceiversSynced();
    });
  });

  describe('identity', () => {
    it('hands out one wrapper per UCSDK transceiver and sender', () => {
      const transceiver = new FakeTransceiver('0');
      const peer = peerWith([transceiver], transceiver);
      const wrapped = peer.getTransceivers()[0];
      expect(wrapped).to.be.instanceOf(CitrixRTCRtpTransceiver);
      expect(peer.getTransceivers()[0]).to.equal(wrapped);
      expect(peer.addTransceiver('audio')).to.equal(wrapped);
      expect(wrapped.sender).to.be.instanceOf(CitrixRTCRtpSender);
      expect(wrapped.sender).to.equal(wrapped.sender);
      expect(wrapped.receiver).to.equal(transceiver.receiver);
    });

    it('passes a missing object through unwrapped', () => {
      const peer = peerWith([], null);
      expect(peer.addTransceiver('video')).to.equal(null);
    });

    it('wraps getSenders and addTrack, and unwraps removeTrack', () => {
      const sender = { kind: 'sender' };
      const inner = {
        addEventListener: sinon.stub(),
        getSenders: (): object[] => [sender],
        addTrack: sinon.stub().returns(sender),
        removeTrack: sinon.stub(),
      };
      const peer = new CitrixRTCPeerConnection(inner as unknown as CitrixPeerConnection, adapter);
      const track = {} as MediaStreamTrack;
      const stream = {} as MediaStream;
      const added = peer.addTrack(track, stream);
      expect(inner.addTrack.calledWith(track, stream)).to.be.true;
      expect(added).to.be.instanceOf(CitrixRTCRtpSender);
      expect(peer.getSenders()[0]).to.equal(added);
      peer.removeTrack(added);
      expect(inner.removeTrack.calledWith(sender)).to.be.true;
    });
  });

  describe('close', () => {
    // A UCSDK connection that lets the test deliver one remote stream.
    function peerWithRemoteTracks(): {
      close: sinon.SinonStub;
      dispatched: sinon.SinonStub[];
      peer: CitrixRTCPeerConnection;
    } {
      const dispatched = [sinon.stub(), sinon.stub()];
      const stream = { getTracks: () => dispatched.map(dispatchEvent => ({ dispatchEvent })) };
      const close = sinon.stub();
      const inner = {
        close,
        addEventListener: (_type: string, listener: (event: RTCTrackEvent) => void): void =>
          listener({ streams: [stream] } as unknown as RTCTrackEvent),
      };
      const peer = new CitrixRTCPeerConnection(inner as unknown as CitrixPeerConnection, adapter);
      return { close, dispatched, peer };
    }

    function expectEndedOnce(dispatched: sinon.SinonStub[]): void {
      dispatched.forEach(dispatch => {
        expect(dispatch.calledOnce).to.be.true;
        expect(dispatch.firstCall.args[0].type).to.equal('ended');
      });
    }

    it('closes the UCSDK connection and ends the remote tracks once', () => {
      const { close, dispatched, peer } = peerWithRemoteTracks();
      peer.close();
      peer.close();
      expect(close.calledTwice).to.be.true;
      expectEndedOnce(dispatched);
    });

    it('only ends the remote tracks once the connection is retired', () => {
      const { close, dispatched, peer } = peerWithRemoteTracks();
      peer.retire();
      expect(peer.retired).to.be.true;
      peer.close();
      expect(close.called).to.be.false;
      expectEndedOnce(dispatched);
    });
  });

  describe('retired', () => {
    // A UCSDK connection recording whether anything beyond construction reached it.
    function retiredPeer(): {
      inner: Record<string, sinon.SinonStub>;
      peer: CitrixRTCPeerConnection;
    } {
      const names = [
        'addTransceiver',
        'addTrack',
        'removeTrack',
        'createDataChannel',
        'restartIce',
        'setConfiguration',
        'addIceCandidate',
        'createAnswer',
        'createOffer',
        'setLocalDescription',
        'setRemoteDescription',
      ];
      const inner: Record<string, sinon.SinonStub> = { addEventListener: sinon.stub() };
      names.forEach(name => (inner[name] = sinon.stub()));
      const peer = new CitrixRTCPeerConnection(inner as unknown as CitrixPeerConnection, adapter);
      peer.retire();
      return { inner, peer };
    }

    it('throws instead of adding a transceiver or a track', () => {
      const { inner, peer } = retiredPeer();
      expect(() => peer.addTransceiver('audio')).to.throw('the connection was retired');
      expect(() => peer.addTrack({} as MediaStreamTrack)).to.throw('the connection was retired');
      expect(inner.addTransceiver.called).to.be.false;
      expect(inner.addTrack.called).to.be.false;
    });

    it('skips removing a track and the synchronous ICE calls', () => {
      const { inner, peer } = retiredPeer();
      peer.removeTrack({} as RTCRtpSender);
      peer.restartIce();
      peer.setConfiguration({});
      expect(inner.removeTrack.called).to.be.false;
      expect(inner.restartIce.called).to.be.false;
      expect(inner.setConfiguration.called).to.be.false;
    });

    it('throws instead of creating a data channel', () => {
      const { inner, peer } = retiredPeer();
      expect(() => peer.createDataChannel('label')).to.throw('the connection was retired');
      expect(inner.createDataChannel.called).to.be.false;
    });

    it('rejects every negotiating call instead of reaching the UCSDK', async () => {
      const { inner, peer } = retiredPeer();
      await expect(peer.addIceCandidate({})).to.be.rejectedWith('the connection was retired');
      await expect(peer.createAnswer()).to.be.rejectedWith('the connection was retired');
      await expect(peer.createOffer()).to.be.rejectedWith('the connection was retired');
      await expect(peer.setRemoteDescription({})).to.be.rejectedWith('the connection was retired');
      await expect(peer.setLocalDescription({})).to.be.rejectedWith('the connection was retired');
      expect(inner.addIceCandidate.called).to.be.false;
      expect(inner.createAnswer.called).to.be.false;
      expect(inner.createOffer.called).to.be.false;
      expect(inner.setRemoteDescription.called).to.be.false;
      expect(inner.setLocalDescription.called).to.be.false;
    });
  });

  describe('forwards', () => {
    const getters = [
      'canTrickleIceCandidates',
      'connectionState',
      'currentLocalDescription',
      'currentRemoteDescription',
      'iceConnectionState',
      'iceGatheringState',
      'localDescription',
      'pendingLocalDescription',
      'pendingRemoteDescription',
      'remoteDescription',
      'sctp',
      'signalingState',
    ];
    const handlers = [
      'onconnectionstatechange',
      'ondatachannel',
      'onicecandidate',
      'onicecandidateerror',
      'oniceconnectionstatechange',
      'onicegatheringstatechange',
      'onnegotiationneeded',
      'onsignalingstatechange',
      'ontrack',
    ];
    // Each method and the arguments it passes on when called with ('a', 'b').
    const methods: Record<string, string[]> = {
      close: [],
      addEventListener: ['a', 'b', undefined],
      removeEventListener: ['a', 'b', undefined],
      getReceivers: [],
      createDataChannel: ['a', 'b'],
      dispatchEvent: ['a'],
      getConfiguration: [],
      getStats: ['a'],
      restartIce: [],
      setConfiguration: ['a'],
      addIceCandidate: ['a', 'b'],
      createAnswer: ['a', 'b'],
      createOffer: ['a', 'b'],
      setRemoteDescription: ['a', 'b'],
    };

    it('reads properties from the UCSDK connection', () => {
      const inner: Record<string, unknown> = { addEventListener: sinon.stub() };
      getters.forEach(name => (inner[name] = { name }));
      const peer = new CitrixRTCPeerConnection(inner as unknown as CitrixPeerConnection, adapter);
      getters.forEach(name =>
        expect((peer as unknown as Record<string, unknown>)[name], name).to.equal(inner[name])
      );
    });

    it('returns the signaling state handler the UCSDK cannot read back', () => {
      const set = sinon.stub();
      const inner = { addEventListener: sinon.stub() };
      Object.defineProperty(inner, 'onsignalingstatechange', { set });
      const peer = new CitrixRTCPeerConnection(inner as unknown as CitrixPeerConnection, adapter);
      const handler = (): void => {};
      peer.onsignalingstatechange = handler;
      expect(set.calledOnceWith(handler)).to.be.true;
      expect(peer.onsignalingstatechange).to.equal(handler);
    });

    it('logs a rejected restartIce or setConfiguration', async () => {
      const warn = sinon.stub(adapter.logger, 'warn');
      const inner = {
        addEventListener: sinon.stub(),
        restartIce: (): Promise<void> => Promise.reject(new Error('restart')),
        setConfiguration: (): Promise<void> => Promise.reject(new Error('configuration')),
      };
      const peer = new CitrixRTCPeerConnection(inner as unknown as CitrixPeerConnection, adapter);
      peer.restartIce();
      peer.setConfiguration({});
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(warn.args.map(args => args[0])).to.deep.equal([
        'CitrixVDIAdapter: restartIce failed: Error: restart',
        'CitrixVDIAdapter: setConfiguration failed: Error: configuration',
      ]);
    });

    it('works without a logger', async () => {
      const inner = {
        addEventListener: sinon.stub(),
        restartIce: (): Promise<void> => Promise.reject(new Error('restart')),
      };
      const peer = new CitrixRTCPeerConnection(
        inner as unknown as CitrixPeerConnection,
        new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' })
      );
      peer.restartIce();
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    it('reads and sets event handlers on the UCSDK connection', () => {
      const inner: Record<string, unknown> = { addEventListener: sinon.stub() };
      const peer = new CitrixRTCPeerConnection(inner as unknown as CitrixPeerConnection, adapter);
      const view = peer as unknown as Record<string, unknown>;
      handlers.forEach(name => {
        const handler = (): void => {};
        view[name] = handler;
        expect(inner[name], name).to.equal(handler);
        expect(view[name], name).to.equal(handler);
      });
    });

    it('calls methods on the UCSDK connection with the same arguments', () => {
      const inner: Record<string, sinon.SinonStub> = {};
      Object.keys(methods).forEach(name => (inner[name] = sinon.stub().returns(name)));
      const peer = new CitrixRTCPeerConnection(inner as unknown as CitrixPeerConnection, adapter);
      // The constructor listens for remote tracks.
      inner.addEventListener.resetHistory();
      const view = peer as unknown as Record<string, (...args: unknown[]) => unknown>;
      Object.entries(methods).forEach(([name, args]) => {
        const result = view[name]('a', 'b');
        expect(inner[name].calledOnce, name).to.be.true;
        expect(inner[name].firstCall.args, name).to.deep.equal(args);
        expect(inner[name].firstCall.thisValue, name).to.equal(inner);
        if (
          ![
            'close',
            'addEventListener',
            'removeEventListener',
            'restartIce',
            'setConfiguration',
          ].includes(name)
        ) {
          expect(result, name).to.equal(name);
        }
      });
    });
  });
});
