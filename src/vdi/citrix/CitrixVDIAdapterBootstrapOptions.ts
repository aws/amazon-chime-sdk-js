// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import CitrixBootstrap from './CitrixBootstrap';
import CitrixVDIAdapterConnectOptions from './CitrixVDIAdapterConnectOptions';

export default interface CitrixVDIAdapterBootstrapOptions extends CitrixVDIAdapterConnectOptions {
  /** Gets the window handle. */
  bootstrap: CitrixBootstrap;
}
