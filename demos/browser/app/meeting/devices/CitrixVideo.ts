// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import {
  CitrixBackgroundEffect,
  CitrixBootstrap,
  CitrixUCSDK,
  CitrixVDIAdapter,
  Logger,
} from 'amazon-chime-sdk-js';

import type { BackgroundSettings } from './BackgroundEffect';

declare global {
  interface Window {
    CitrixBootstrap?: CitrixBootstrap;
    CitrixWebRTC?: CitrixUCSDK;
  }
}

type VMEventCallback = Parameters<CitrixUCSDK['addVMEventCallback']>[0];

/**
 * UCSDK 5.1 has a single setVMEventCallback slot, and the SDK needs addVMEventCallback.
 * TODO: remove once the UCSDK provides addVMEventCallback and removeVMEventCallback.
 */
function addVMEventCallbackMethods(
  ucsdk: CitrixUCSDK & { setVMEventCallback?(callback: VMEventCallback): void }
): void {
  if (typeof ucsdk.addVMEventCallback === 'function') {
    return;
  }
  const callbacks = new Set<VMEventCallback>();
  ucsdk.addVMEventCallback = callback => {
    callbacks.add(callback);
    // Also sends vdiClientConnected at once when the endpoint is already connected.
    ucsdk.setVMEventCallback!(event => callbacks.forEach(each => each(event)));
  };
  ucsdk.removeVMEventCallback = callback => {
    callbacks.delete(callback);
  };
}

function loadScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`could not load ${url}`));
    document.head.appendChild(script);
  });
}

/**
 * Loads the Citrix UCSDK 5.1 from `baseUrl`, a same-origin folder holding CitrixBootstrap.js and
 * CitrixWebRTC.js, which the SDK does not include, and connects to the Citrix endpoint.
 * Resolves undefined when the endpoint cannot redirect video, so the demo uses the browser.
 */
export async function connectCitrixVideo(
  baseUrl: string,
  logger: Logger
): Promise<CitrixVDIAdapter | undefined> {
  try {
    const base = baseUrl.replace(/\/$/, '');
    await loadScript(`${base}/CitrixBootstrap.js`);
    await loadScript(`${base}/CitrixWebRTC.js`);
    if (window.CitrixBootstrap === undefined || window.CitrixWebRTC === undefined) {
      throw new Error('the scripts did not define CitrixBootstrap and CitrixWebRTC');
    }
    addVMEventCallbackMethods(window.CitrixWebRTC);
    const adapter = await CitrixVDIAdapter.connect({
      ucsdk: window.CitrixWebRTC,
      bootstrap: window.CitrixBootstrap,
      vendor: 'AmazonChimeSDKDemo',
      logger,
    });
    logger.info('[DEMO] Video redirected to the Citrix endpoint');
    return adapter;
  } catch (error) {
    logger.warn(`[DEMO] Citrix video redirection unavailable, using the browser: ${error}`);
    return undefined;
  }
}

export function citrixBackgroundEffect(
  settings: BackgroundSettings
): CitrixBackgroundEffect | null {
  switch (settings.effect) {
    case 'blur':
      return { type: 'blur' };
    case 'color':
      return { type: 'colorReplacement', color: settings.color };
    case 'image':
      // The endpoint downloads the image itself, so it needs an absolute http or https URL.
      // TODO: an uploaded image is a data URL, which the endpoint cannot download.
      return { type: 'imageReplacement', url: new URL(settings.image, location.href).href };
    default:
      return null;
  }
}
