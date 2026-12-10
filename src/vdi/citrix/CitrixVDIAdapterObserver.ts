// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

export default interface CitrixVDIAdapterObserver {
  /**
   * The endpoint disconnected. Keep the adapter: `endpointDidConnect` or
   * `endpointDidConnectWithoutRedirection` is called when the endpoint comes back.
   */
  endpointDidDisconnect?(): void;
  /**
   * The endpoint connected again after `endpointDidDisconnect`, such as after a network drop, and
   * still has WebRTC redirection and Smart Sync.
   */
  endpointDidConnect?(): void;
  /**
   * The endpoint connected again after `endpointDidDisconnect` without WebRTC redirection or Smart
   * Sync, such as a Citrix Workspace app on another device. The adapter cannot redirect video any
   * more: release it and use browser video.
   */
  endpointDidConnectWithoutRedirection?(): void;
}
