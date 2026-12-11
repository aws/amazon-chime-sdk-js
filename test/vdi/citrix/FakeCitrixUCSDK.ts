// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import * as sinon from 'sinon';

import CitrixUCSDK, { CitrixPeerConnection } from '../../../src/vdi/citrix/CitrixUCSDK';
import CitrixVDIAdapter from '../../../src/vdi/citrix/CitrixVDIAdapter';
import CitrixVDIAdapterOptions from '../../../src/vdi/citrix/CitrixVDIAdapterOptions';

export function citrixStream(): MediaStream {
  const track = { kind: 'audio', enabled: true };
  return {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream;
}

export class FakePeerConnection {
  constructor(public configuration: RTCConfiguration) {}
}

/* eslint-disable @typescript-eslint/no-explicit-any */
// Like the UCSDK: map skips an element it already maps, redefines srcObject and
// setSinkId to forward to a remote element, and dispose removes the remote
// element without restoring them.
function mapElement(element: any, property: string): void {
  if (element[property] !== undefined) {
    return;
  }
  const remote = {
    srcObject: null as MediaStream | null,
    sinkId: '',
    setSinkId(sinkId: string): Promise<void> {
      if (sinkId === '') {
        return Promise.reject(new DOMException('Invalid sink id', 'NotFoundError'));
      }
      remote.sinkId = sinkId;
      return Promise.resolve();
    },
  };
  element[property] = remote;
  Object.defineProperty(element, 'srcObject', {
    configurable: true,
    get: () => element[property]?.srcObject,
    set: (stream: MediaStream | null) => {
      element[property].srcObject = stream;
    },
  });
  Object.defineProperty(element, 'sinkId', {
    configurable: true,
    get: () => element[property]?.sinkId,
  });
  element.setSinkId = (sinkId: string): Promise<void> => element[property].setSinkId(sinkId);
}

function disposeElement(element: any, property: string): void {
  element[property] = undefined;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export function makeUcsdk(devices: MediaDeviceInfo[] = []): CitrixUCSDK {
  const ucsdk: CitrixUCSDK = {
    CitrixPeerConnection: FakePeerConnection as unknown as new (
      configuration: RTCConfiguration
    ) => CitrixPeerConnection,
    getUserMedia: sinon.stub().resolves(citrixStream()),
    enumerateDevices: sinon.stub().resolves(devices),
    initUCSDK: sinon.stub(),
    deinitUCSDK: sinon.stub(),
    onWindowClose: sinon.stub(),
    addVMEventCallback: sinon.stub(),
    removeVMEventCallback: sinon.stub(),
    isFeatureOn: sinon.stub().returns(true),
    setClientAreaOffset: sinon.spy(),
    mapVideoElement: sinon.spy((element: HTMLVideoElement) =>
      mapElement(element, 'remoteVideoElement')
    ),
    disposeVideoElement: sinon.spy((element: HTMLVideoElement) =>
      disposeElement(element, 'remoteVideoElement')
    ),
    mapAudioElement: sinon.spy((element: HTMLAudioElement) =>
      mapElement(element, 'remoteAudioElement')
    ),
    disposeAudioElement: sinon.spy((element: HTMLAudioElement) =>
      disposeElement(element, 'remoteAudioElement')
    ),
    createAudioContext: sinon.stub().callsFake(() => ({
      createMediaStreamDestination: () => {
        const track = {
          kind: 'audio',
          getSettings: (): MediaTrackSettings => undefined,
          stop: sinon.stub(),
        };
        return { stream: { getTracks: () => [track] } as unknown as MediaStream };
      },
      close: sinon.stub().resolves(),
    })),
  };
  return ucsdk;
}

// The constructor is private: applications get an adapter only from a connect call.
export function newCitrixAdapter(options: CitrixVDIAdapterOptions): CitrixVDIAdapter {
  const Adapter = CitrixVDIAdapter as unknown as new (
    options: CitrixVDIAdapterOptions
  ) => CitrixVDIAdapter;
  return new Adapter(options);
}

export function makeCitrixAdapter(ucsdk: CitrixUCSDK = makeUcsdk()): CitrixVDIAdapter {
  return newCitrixAdapter({ ucsdk, windowHandle: '0x1f' });
}
