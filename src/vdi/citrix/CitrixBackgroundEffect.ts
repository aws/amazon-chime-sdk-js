// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Background effect on the endpoint camera: `blur`, `colorReplacement` with a `#RRGGBB` `color`,
 * or `imageReplacement` with an http or https `url`.
 */
type CitrixBackgroundEffect =
  | { type: 'blur' }
  | { type: 'colorReplacement'; color: string }
  | { type: 'imageReplacement'; url: string };

export default CitrixBackgroundEffect;
