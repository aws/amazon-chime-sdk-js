// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

export default interface CitrixVDIAdapterObserver {
  /**
   * The endpoint disconnected. Keep the adapter: `endpointDidConnect` is called when the endpoint
   * comes back with WebRTC redirection and Smart Sync.
   */
  endpointDidDisconnect?(): void;
  /**
   * The endpoint connected again after `endpointDidDisconnect`, such as after a network drop, and
   * still has WebRTC redirection and Smart Sync.
   */
  endpointDidConnect?(): void;
}
