// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as chai from 'chai';
import * as sinon from 'sinon';

import CitrixRTCPeerConnection from '../../../src/vdi/citrix/CitrixRTCPeerConnection';
import CitrixRTCRtpSender, { retiredTracks } from '../../../src/vdi/citrix/CitrixRTCRtpSender';

describe('CitrixRTCRtpSender', () => {
  const expect: Chai.ExpectStatic = chai.expect;
  const livePeer = { retired: false } as CitrixRTCPeerConnection;

  it('forwards to the UCSDK sender', async () => {
    const inner = {
      dtmf: { id: 'dtmf' },
      track: { id: 'track' },
      transform: null as unknown,
      transport: { id: 'transport' },
      replaceTrack: sinon.stub().resolves(),
      getParameters: sinon.stub().returns('parameters'),
      getStats: sinon.stub().resolves('stats'),
      setParameters: sinon.stub().resolves(),
      setStreams: sinon.stub(),
    };
    const sender = new CitrixRTCRtpSender(inner as unknown as RTCRtpSender, livePeer);
    await sender.replaceTrack(null);
    expect(inner.replaceTrack.calledOnceWith(null)).to.be.true;
    inner.replaceTrack.resetHistory();
    expect(sender.dtmf).to.equal(inner.dtmf);
    expect(sender.track).to.equal(inner.track);
    expect(sender.transport).to.equal(inner.transport);
    const transform = {} as RTCRtpTransform;
    sender.transform = transform;
    expect(inner.transform).to.equal(transform);
    expect(sender.transform).to.equal(transform);
    const track = { id: 'other' } as MediaStreamTrack;
    await sender.replaceTrack(track);
    expect(inner.replaceTrack.calledOnceWith(track)).to.be.true;
    expect(sender.getParameters()).to.equal('parameters');
    expect(await sender.getStats()).to.equal('stats');
    const parameters = {} as RTCRtpSendParameters;
    const options = {} as RTCSetParameterOptions;
    await sender.setParameters(parameters, options);
    expect(inner.setParameters.calledOnceWith(parameters, options)).to.be.true;
    const stream = {} as MediaStream;
    sender.setStreams(stream);
    expect(inner.setStreams.calledOnceWith(stream)).to.be.true;
    Object.values(inner)
      .filter(value => typeof value === 'function')
      .forEach(stub => expect((stub as sinon.SinonStub).alwaysCalledOn(inner)).to.be.true);
  });

  it('reaches the UCSDK no more once its connection is retired', async () => {
    const inner = {
      track: { id: 'track' },
      transform: null as unknown,
      replaceTrack: sinon.stub(),
      setParameters: sinon.stub(),
      setStreams: sinon.stub(),
    };
    const sender = new CitrixRTCRtpSender(
      inner as unknown as RTCRtpSender,
      {
        retired: true,
      } as CitrixRTCPeerConnection
    );
    await sender.replaceTrack(null);
    await sender.setParameters({} as RTCRtpSendParameters);
    sender.transform = {} as RTCRtpTransform;
    sender.setStreams({} as MediaStream);
    expect(inner.replaceTrack.called).to.be.false;
    expect(inner.setParameters.called).to.be.false;
    expect(inner.transform).to.be.null;
    expect(inner.setStreams.called).to.be.false;
  });

  describe('replaceTrack', () => {
    function senderWith(track: { id?: string } | null): {
      inner: { track: { id?: string } | null; replaceTrack: sinon.SinonStub };
      sender: CitrixRTCRtpSender;
    } {
      const inner = { track, replaceTrack: sinon.stub().resolves() };
      const sender = new CitrixRTCRtpSender(inner as unknown as RTCRtpSender, livePeer);
      return { inner, sender };
    }

    it('sends no track from before an endpoint disconnect', async () => {
      const { inner, sender } = senderWith({ id: 'current' });
      const retired = { id: 'old' } as MediaStreamTrack;
      retiredTracks.add(retired);
      await sender.replaceTrack(retired);
      expect(inner.replaceTrack.calledOnceWithExactly(null)).to.be.true;
    });

    it('skips a null track on a sender with no track', async () => {
      const { inner, sender } = senderWith(null);
      await sender.replaceTrack(null);
      expect(inner.replaceTrack.called).to.be.false;
    });

    it('skips a null track on a sender with a placeholder track', async () => {
      const { inner, sender } = senderWith({});
      await sender.replaceTrack(null);
      expect(inner.replaceTrack.called).to.be.false;
    });

    it('sets an id-less track on a sender with a placeholder track', async () => {
      const { inner, sender } = senderWith({});
      const track = {} as MediaStreamTrack;
      await sender.replaceTrack(track);
      expect(inner.replaceTrack.args).to.deep.equal([[track]]);
    });

    it('sets a track on a sender with no track', async () => {
      const { inner, sender } = senderWith(null);
      const track = { id: 'camera' } as MediaStreamTrack;
      await sender.replaceTrack(track);
      expect(inner.replaceTrack.args).to.deep.equal([[track]]);
    });

    it('skips the track the sender already sends', async () => {
      const { inner, sender } = senderWith({ id: 'microphone' });
      await sender.replaceTrack({ id: 'microphone' } as MediaStreamTrack);
      expect(inner.replaceTrack.called).to.be.false;
    });

    describe('while a replacement is in flight', () => {
      function inFlight(): {
        inner: { track: { id?: string } | null; replaceTrack: sinon.SinonStub };
        sender: CitrixRTCRtpSender;
        finish: () => void;
        fail: () => void;
        first: Promise<void>;
      } {
        const { inner, sender } = senderWith({ id: 'microphone' });
        let finish: () => void;
        let fail: () => void;
        inner.replaceTrack.onFirstCall().returns(
          new Promise<void>((resolve, reject) => {
            finish = resolve;
            fail = () => reject(new Error('endpoint'));
          })
        );
        const first = sender.replaceTrack({ id: 'headset' } as MediaStreamTrack);
        return { inner, sender, finish, fail, first };
      }

      it('waits for the replacement when the same track is requested again', async () => {
        const { inner, sender, finish } = inFlight();
        const again = sender.replaceTrack({ id: 'headset' } as MediaStreamTrack);
        let settled = false;
        again.then(() => (settled = true));
        await Promise.resolve();
        expect(settled).to.be.false;
        finish();
        await again;
        expect(inner.replaceTrack.callCount).to.equal(1);
      });

      it('forwards the old track, which the sender still reports', async () => {
        const { inner, sender, finish } = inFlight();
        const track = { id: 'microphone' } as MediaStreamTrack;
        await sender.replaceTrack(track);
        expect(inner.replaceTrack.secondCall.args).to.deep.equal([track]);
        finish();
      });

      it('compares with the sender again once the replacement settles', async () => {
        const { inner, sender, fail, first } = inFlight();
        fail();
        await first.catch(() => {});
        await sender.replaceTrack({ id: 'microphone' } as MediaStreamTrack);
        expect(inner.replaceTrack.callCount).to.equal(1);
      });

      it('keeps the latest request when an earlier one settles', async () => {
        const { inner, sender, finish, first } = inFlight();
        let finishSecond: () => void;
        inner.replaceTrack
          .onSecondCall()
          .returns(new Promise<void>(resolve => (finishSecond = resolve)));
        const second = sender.replaceTrack(null);
        finish();
        await first;
        const third = sender.replaceTrack(null);
        expect(inner.replaceTrack.callCount).to.equal(2);
        finishSecond();
        await Promise.all([second, third]);
      });
    });

    it('replaces a different track', async () => {
      const { inner, sender } = senderWith({ id: 'microphone' });
      const track = { id: 'headset' } as MediaStreamTrack;
      await sender.replaceTrack(track);
      expect(inner.replaceTrack.args).to.deep.equal([[track]]);
    });
  });
});
