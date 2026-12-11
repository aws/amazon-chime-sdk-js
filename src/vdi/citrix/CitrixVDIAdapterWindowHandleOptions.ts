// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import CitrixVDIAdapterConnectOptions from './CitrixVDIAdapterConnectOptions';

export default interface CitrixVDIAdapterWindowHandleOptions extends CitrixVDIAdapterConnectOptions {
  /** Hex window handle of the top-level window, which the top-level page got from its Bootstrap. */
  windowHandle: string;
  /**
   * Where the page's viewport starts in the window, in CSS pixels, for a page the UCSDK cannot
   * measure itself, such as an iframe from another origin. Without it, the UCSDK adds the title
   * bar of the top-level window it can reach.
   */
  clientAreaOffset?: { x: number; y: number };
}
