// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as chai from 'chai';
import chaiAsPromised from 'chai-as-promised';
import * as sinon from 'sinon';

import NoOpLogger from '../../../src/logger/NoOpLogger';
import CitrixMediaDevices from '../../../src/vdi/citrix/CitrixMediaDevices';
import CitrixUCSDK from '../../../src/vdi/citrix/CitrixUCSDK';
import CitrixVDIAdapter from '../../../src/vdi/citrix/CitrixVDIAdapter';
import { makeUcsdk } from './FakeCitrixUCSDK';

describe('CitrixMediaDevices', () => {
  const expect: Chai.ExpectStatic = chai.expect;
  chai.use(chaiAsPromised);
  let ucsdk: CitrixUCSDK;

  beforeEach(() => {
    ucsdk = makeUcsdk();
  });

  it('opens and lists devices through the UCSDK', async () => {
    const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f', logger: new NoOpLogger() });
    const devices = new CitrixMediaDevices(adapter);
    await devices.getUserMedia({ video: true });
    await devices.enumerateDevices();
    expect((ucsdk.getUserMedia as sinon.SinonStub).calledOnceWith({ video: true })).to.be.true;
    expect((ucsdk.enumerateDevices as sinon.SinonStub).calledOnce).to.be.true;
  });

  it('reports the streams it opens', async () => {
    const onStream = sinon.stub();
    const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
    const stream = await new CitrixMediaDevices(adapter, onStream).getUserMedia({ audio: true });
    expect(onStream.calledOnceWithExactly(stream)).to.be.true;
  });

  it('works without a logger', async () => {
    const devices = new CitrixMediaDevices(new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' }));
    await devices.getUserMedia({ audio: true });
    expect((ucsdk.getUserMedia as sinon.SinonStub).calledOnceWith({ audio: true })).to.be.true;
  });

  it('gives up on a getUserMedia call the UCSDK never answers', async () => {
    const clock = sinon.useFakeTimers();
    try {
      (ucsdk.getUserMedia as sinon.SinonStub).returns(new Promise(() => {})); // never settles
      const devices = new CitrixMediaDevices(new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' }));
      const result = devices.getUserMedia({ audio: true });
      const settled = sinon.stub();
      result.catch(settled);
      await clock.tickAsync(14999);
      expect(settled.called).to.be.false;
      await clock.tickAsync(1);
      expect(settled.calledOnce).to.be.true;
      await expect(result).to.be.rejectedWith('CitrixVDIAdapter: getUserMedia timed out');
    } finally {
      clock.restore();
    }
  });

  it('gives up on an enumerateDevices call the UCSDK never answers', async () => {
    const clock = sinon.useFakeTimers();
    try {
      (ucsdk.enumerateDevices as sinon.SinonStub).returns(new Promise(() => {})); // never settles
      const devices = new CitrixMediaDevices(new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' }));
      const result = devices.enumerateDevices();
      const settled = sinon.stub();
      result.catch(settled);
      await clock.tickAsync(14999);
      expect(settled.called).to.be.false;
      await clock.tickAsync(1);
      expect(settled.calledOnce).to.be.true;
      await expect(result).to.be.rejectedWith('CitrixVDIAdapter: enumerateDevices timed out');
    } finally {
      clock.restore();
    }
  });

  describe('before the endpoint reports stream constraints', () => {
    it('caps the maximum at the requested size', async () => {
      const devices = new CitrixMediaDevices(new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' }));
      await devices.getUserMedia({
        video: { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 15 } },
      });
      expect((ucsdk.getUserMedia as sinon.SinonStub).firstCall.args[0].video).to.deep.equal({
        width: { max: 960 },
        height: { max: 540 },
        frameRate: { ideal: 15 },
      });
    });

    it('leaves requests without a size or with only a minimum alone', async () => {
      const devices = new CitrixMediaDevices(new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' }));
      await devices.getUserMedia({ video: { deviceId: 'camera', height: { min: 360 } } });
      expect((ucsdk.getUserMedia as sinon.SinonStub).firstCall.args[0].video).to.deep.equal({
        deviceId: 'camera',
        height: { min: 360 },
      });
    });
  });

  describe("with the endpoint's maxOutgoingResolution", () => {
    function devicesWithEndpointLimit(maxOutgoingResolution: number): CitrixMediaDevices {
      const adapter = new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' });
      // @ts-ignore
      adapter.setStreamConstraints({ maxOutgoingResolution });
      return new CitrixMediaDevices(adapter);
    }

    function requested(): MediaStreamConstraints {
      return (ucsdk.getUserMedia as sinon.SinonStub).firstCall.args[0];
    }

    it('keeps the requested size when the endpoint allows more', async () => {
      const devices = devicesWithEndpointLimit(1080);
      await devices.getUserMedia({ video: { width: { ideal: 960 }, height: { ideal: 540 } } });
      expect(requested().video).to.deep.equal({ width: { max: 960 }, height: { max: 540 } });
    });

    it('caps the size at the endpoint limit when the request is larger', async () => {
      const devices = devicesWithEndpointLimit(360);
      await devices.getUserMedia({
        audio: true,
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: 15 },
      });
      expect(requested()).to.deep.equal({
        audio: true,
        video: { width: { max: 640 }, height: { max: 360 }, frameRate: 15 },
      });
    });

    it('keeps a requested maximum below the ideal size', async () => {
      const devices = devicesWithEndpointLimit(1080);
      await devices.getUserMedia({
        video: { width: { ideal: 1920, max: 1280 }, height: { ideal: 1080, max: 720 } },
      });
      expect(requested().video).to.deep.equal({ width: { max: 1280 }, height: { max: 720 } });
    });

    it('reads the requested size from exact, then ideal, then max, or a plain number', async () => {
      const devices = devicesWithEndpointLimit(720);
      await devices.getUserMedia({ video: { width: { ideal: 960, max: 1920 }, height: 240 } });
      await devices.getUserMedia({
        video: { width: { exact: 320, ideal: 640 }, height: { max: 180 } },
      });
      const calls = (ucsdk.getUserMedia as sinon.SinonStub).getCalls();
      expect(calls[0].args[0].video).to.deep.equal({ width: { max: 960 }, height: { max: 240 } });
      expect(calls[1].args[0].video).to.deep.equal({ width: { max: 320 }, height: { max: 180 } });
    });

    it('adds the endpoint limit when no size is requested', async () => {
      const devices = devicesWithEndpointLimit(240);
      await devices.getUserMedia({ video: { deviceId: 'camera', height: { min: 180 } } });
      expect(requested().video).to.deep.equal({ deviceId: 'camera', height: { max: 240 } });
    });

    it('adds the endpoint limit to a request for any camera', async () => {
      const devices = devicesWithEndpointLimit(720);
      await devices.getUserMedia({ video: true });
      expect(requested().video).to.deep.equal({ height: { max: 720 } });
    });

    it('keeps the requested aspect ratio when it lowers the height', async () => {
      const devices = devicesWithEndpointLimit(240);
      await devices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } } });
      expect(requested().video).to.deep.equal({ width: { max: 320 }, height: { max: 240 } });
    });

    it('leaves requests without video alone', async () => {
      const devices = devicesWithEndpointLimit(720);
      await devices.getUserMedia({ audio: true });
      expect(requested()).to.deep.equal({ audio: true });
    });
  });
});
