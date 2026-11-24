// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as chai from 'chai';
import * as sinon from 'sinon';

import NoOpLogger from '../../../src/logger/NoOpLogger';
import CitrixMediaDevices from '../../../src/vdi/citrix/CitrixMediaDevices';
import CitrixUCSDK from '../../../src/vdi/citrix/CitrixUCSDK';
import CitrixVDIAdapter from '../../../src/vdi/citrix/CitrixVDIAdapter';
import { makeUcsdk } from './FakeCitrixUCSDK';

describe('CitrixMediaDevices', () => {
  const expect: Chai.ExpectStatic = chai.expect;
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

  it('works without a logger', async () => {
    const devices = new CitrixMediaDevices(new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' }));
    await devices.getUserMedia({ audio: true });
    expect((ucsdk.getUserMedia as sinon.SinonStub).calledOnceWith({ audio: true })).to.be.true;
  });

  describe('before the endpoint reports stream constraints', () => {
    it('caps the maximum at the ideal size', async () => {
      const devices = new CitrixMediaDevices(new CitrixVDIAdapter({ ucsdk, windowHandle: '0x1f' }));
      await devices.getUserMedia({
        video: { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 15 } },
      });
      expect((ucsdk.getUserMedia as sinon.SinonStub).firstCall.args[0].video).to.deep.equal({
        width: { ideal: 960, max: 960 },
        height: { ideal: 540, max: 540 },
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
      adapter.setStreamConstraints({ maxOutgoingResolution });
      return new CitrixMediaDevices(adapter);
    }

    function requested(): MediaStreamConstraints {
      return (ucsdk.getUserMedia as sinon.SinonStub).firstCall.args[0];
    }

    it('caps the maximum at the ideal size when the endpoint allows more', async () => {
      const devices = devicesWithEndpointLimit(1080);
      await devices.getUserMedia({
        video: { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 15 } },
      });
      expect(requested().video).to.deep.equal({
        width: { ideal: 960, max: 960 },
        height: { ideal: 540, max: 540 },
        frameRate: { ideal: 15 },
      });
    });

    it('caps the size at the endpoint limit when the request is larger', async () => {
      const devices = devicesWithEndpointLimit(360);
      await devices.getUserMedia({
        audio: true,
        video: { width: { ideal: 1280 }, height: { ideal: 720, min: 480 }, frameRate: 15 },
      });
      expect(requested()).to.deep.equal({
        audio: true,
        video: {
          width: { ideal: 640, max: 640 },
          height: { ideal: 360, min: 360, max: 360 },
          frameRate: 15,
        },
      });
    });

    it('keeps a requested maximum below the endpoint limit', async () => {
      const devices = devicesWithEndpointLimit(720);
      await devices.getUserMedia({
        video: { width: { ideal: 1280, max: 640 }, height: { max: 360 } },
      });
      expect(requested().video).to.deep.equal({
        width: { ideal: 640, max: 640 },
        height: { max: 360 },
      });
    });

    it('caps at an exact size and turns a plain number into ideal and maximum', async () => {
      const devices = devicesWithEndpointLimit(360);
      await devices.getUserMedia({ video: { width: 320, height: { exact: 720 } } });
      expect(requested().video).to.deep.equal({
        width: { ideal: 320, max: 320 },
        height: { exact: 360, max: 360 },
      });
    });

    it('adds the endpoint limit as the maximum when only a minimum is requested', async () => {
      const devices = devicesWithEndpointLimit(360);
      await devices.getUserMedia({ video: { width: { min: 320 }, height: { min: 180 } } });
      expect(requested().video).to.deep.equal({
        width: { min: 320, max: 640 },
        height: { min: 180, max: 360 },
      });
    });

    it('adds the endpoint limit when no size is requested', async () => {
      const devices = devicesWithEndpointLimit(240);
      await devices.getUserMedia({ video: { deviceId: 'camera' } });
      expect(requested().video).to.deep.equal({
        deviceId: 'camera',
        width: { max: 427 },
        height: { max: 240 },
      });
    });

    it('leaves requests without video constraints alone', async () => {
      const devices = devicesWithEndpointLimit(720);
      await devices.getUserMedia({ video: true });
      await devices.getUserMedia({ audio: true });
      expect((ucsdk.getUserMedia as sinon.SinonStub).firstCall.args[0]).to.deep.equal({
        video: true,
      });
      expect((ucsdk.getUserMedia as sinon.SinonStub).secondCall.args[0]).to.deep.equal({
        audio: true,
      });
    });
  });
});
