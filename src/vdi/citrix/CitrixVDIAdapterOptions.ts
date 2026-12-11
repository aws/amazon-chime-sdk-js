// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

import Logger from '../../logger/Logger';
import CitrixUCSDK from './CitrixUCSDK';

export default interface CitrixVDIAdapterOptions {
  ucsdk: CitrixUCSDK;
  windowHandle: string;
  clientAreaOffset?: { x: number; y: number };
  logger?: Logger;
}
