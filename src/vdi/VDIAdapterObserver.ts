// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Hears about the endpoint that runs a `VDIAdapter`'s media, through the adapter's
 * `addObserver`.
 */
export default interface VDIAdapterObserver {
  /**
   * The endpoint disconnected. Keep the adapter: `endpointDidConnect` or
   * `endpointDidConnectWithoutRedirection` is called when the endpoint comes back.
   */
  endpointDidDisconnect?(): void;
  /**
   * The endpoint connected again after `endpointDidDisconnect`, such as after a network drop, and
   * still redirects media.
   */
  endpointDidConnect?(): void;
  /**
   * The endpoint connected again after `endpointDidDisconnect` but no longer redirects media, such
   * as a client on another device. Stop using the adapter and use the browser: the SDK itself
   * does not switch away from a configured adapter on this event, it only stops suppressing
   * device-change notifications for the outage.
   */
  endpointDidConnectWithoutRedirection?(): void;
}
