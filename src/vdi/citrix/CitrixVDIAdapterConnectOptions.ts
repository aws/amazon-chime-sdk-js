// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import Logger from '../../logger/Logger';
import CitrixUCSDK from './CitrixUCSDK';

/** What `CitrixVDIAdapter.connectWithBootstrap` and `connectWithWindowHandle` both take. */
export default interface CitrixVDIAdapterConnectOptions {
  /**
   * UCSDK object (UCSDK 5.1 or later), for an endpoint with Smart Sync on: Citrix Workspace app
   * 2701 or later for Windows or Linux, and VDA 2203 LTSR or 2209 CR or later.
   */
  ucsdk: CitrixUCSDK;
  /** Vendor name passed to `initUCSDK`, and to `initBootstrap` by `connectWithBootstrap`. */
  vendor: string;
  /**
   * Limit in ms for each wait: the window handle (`connectWithBootstrap` only), then the endpoint
   * connection. Defaults to 10000.
   */
  timeoutMs?: number;
  logger?: Logger;
}
