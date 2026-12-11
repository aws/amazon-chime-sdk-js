#!/usr/bin/env node

// eslint-disable-next-line @typescript-eslint/no-var-requires
const fs = require('fs-extra');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const path = require('path');

const walk = function (dir) {
  let results = [];
  let list = fs.readdirSync(dir);
  list.forEach(function (file) {
    file = dir + '/' + file;
    let stat = fs.statSync(file);
    if (stat && stat.isDirectory()) {
      results = results.concat(walk(file));
    } else {
      results.push(file);
    }
  });
  return results;
};

const importStrings = [];
const exportStrings = [];

const ignoredTypes = [
  // These are @internal Citrix peer connection wrappers.
  'CitrixRTCPeerConnection',
  'CitrixRTCRtpSender',
  'CitrixRTCRtpTransceiver',
  // The private CitrixVDIAdapter constructor's options.
  'CitrixVDIAdapterOptions',

  // These are @internal Voice Focus types.
  'VoiceFocusTransformDeviceDelegate',
  'LoggerAdapter',

  // These are @internal background filter types
  'BackgroundFilterVideoFrameProcessorDelegate',
  'BackgroundFilterProcessor',

  // These are @internal background blur types
  'BackgroundBlurVideoFrameProcessorDelegate',
  'BackgroundFilterFrameCounter',
  'BackgroundBlurProcessorBuiltIn',
  'BackgroundBlurProcessorProvided',

  // These are @internal background replacement types
  'BackgroundReplacementVideoFrameProcessorDelegate',
  'BackgroundReplacementFilter',

  // These are classes we don't want to export
  'StatsCollector',
  'ComputePressureMonitor',

  // Generated versioning data.
  'version',

  'SignalingProtocol',
  'index',
  'ScreenSignalingProtocol',

  // Worker transform classes - these are bundled into the worker and shouldn't be exported directly
  'RedundantAudioEncoder',
  'EncodedTransform',
  'EncodedTransformWorker',
  'AudioSenderMetricsTransform',
  'AudioReceiverMetricsTransform',
  'VideoSenderMetricsTransform',
  'VideoReceiverMetricsTransform',
  'MediaMetricsEncodedTransform',
  'WebRTCEncodedTransformTypes',

  // Events ingestion buffer's JSON interfaces.
  'JSONIngestionPayloadItem',
  'JSONIngestionEvent',
  'JSONIngestionRecord',

  // Events ingestion internal functions.
  'flattenEventAttributes',

  // Constants that we dont need to export
  'DeferredPromise',
  'VideoFxConstants',
  'VideoFxCanvasOpsManager',
  'VideoFxModelSpecBuilder',
  'VideoFxRenderer',
  'VideoFxSegmentationRateManager',
  'VideoFxStreamParameters',
  'VideoFxRendereringUnit',
  'VideoFxBackgroundBlurRenderingUnit',
  'VideoFxBackgroundReplacementRenderingUnit',
  'VideoFxModelSpec',
  'VideoFxAssetParams',
  'BackgroundSegmentationConstants',

  // Ignore utils
  'Utils',
];

walk('src')
  .filter(fn => fn.endsWith('.ts'))
  .forEach(file => {
    if (file.includes('rust/')) {
      return;
    }
    let typeToImport = path.basename(file).replace(new RegExp('[.].*'), '');
    let pathToImport = './' + path.dirname(file).replace('src/', '');
    if (ignoredTypes.includes(typeToImport)) {
      return;
    }

    // Starting to move away from one-class-per-file, resolving circular dependencies.
    if (typeToImport === 'Types') {
      importStrings.push(`import { Some, None, Maybe, MaybeProvider, Eq, PartialOrd } from '${pathToImport}/Types';`);
      Array.prototype.push.apply(exportStrings, [
        'Eq',
        'Maybe',
        'MaybeProvider',
        'None',
        'PartialOrd',
        'Some',
      ]);
      return;
    }

    const importLine = `import ${typeToImport} from '${pathToImport}/${typeToImport}';`;
    const exportLine = typeToImport;
    importStrings.push(importLine);
    exportStrings.push(exportLine);

    if (typeToImport === 'MeetingSessionTiming') {
      importStrings.push(`import { MeetingSessionSignalingTiming, MeetingSessionRemoteAudioTiming, MeetingSessionLocalAudioTiming, MeetingSessionLocalVideoTiming, MeetingSessionRemoteVideoTiming, MeetingSessionTimingObserver } from '${pathToImport}/MeetingSessionTiming';`);
      exportStrings.push('MeetingSessionSignalingTiming');
      exportStrings.push('MeetingSessionRemoteAudioTiming');
      exportStrings.push('MeetingSessionLocalAudioTiming');
      exportStrings.push('MeetingSessionLocalVideoTiming');
      exportStrings.push('MeetingSessionRemoteVideoTiming');
      exportStrings.push('MeetingSessionTimingObserver');
    }

    // Because these two types are very intertwined.
    if (typeToImport === 'VideoPreferences') {
      importStrings.push(`import { MutableVideoPreferences } from '${pathToImport}/VideoPreferences';`);
      exportStrings.push(`MutableVideoPreferences`);
    }

    // It's hard to add type guard functions to this Java-ish class model, so
    // forgive the hack.
    if (typeToImport === 'AudioTransformDevice') {
      importStrings.push(`import { isAudioTransformDevice } from '${pathToImport}/AudioTransformDevice';`);
      exportStrings.push(`isAudioTransformDevice`);
    }

    if (typeToImport === 'VideoTransformDevice') {
      importStrings.push(`import { isVideoTransformDevice } from '${pathToImport}/VideoTransformDevice';`);
      exportStrings.push(`isVideoTransformDevice`);
    }

    if (typeToImport === 'Destroyable') {
      importStrings.push(`import { isDestroyable } from '${pathToImport}/Destroyable';`);
      exportStrings.push(`isDestroyable`);
    }

    if (typeToImport === 'BackgroundSegmentationVideoFrameProcessor') {
      importStrings.push(`import { BackgroundSegmentationVideoFrameProcessorConfig, BlurStrength as BackgroundSegmentationBlurStrength, ModelType, ProcessorEffect } from './backgroundsegmentation/BackgroundSegmentationConstants';`);
      exportStrings.push(`BackgroundSegmentationVideoFrameProcessorConfig`);
      exportStrings.push(`BackgroundSegmentationBlurStrength`);
      exportStrings.push(`ModelType`);
      exportStrings.push(`ProcessorEffect`);
    }

    if (typeToImport === 'BackgroundSegmentationCompatibilityChecker') {
      importStrings.push(`import { BackgroundSegmentationCompatibilityResult } from '${pathToImport}/BackgroundSegmentationCompatibilityChecker';`);
      exportStrings.push(`BackgroundSegmentationCompatibilityResult`);
    }

    if (typeToImport === 'BackgroundSegmentationMetrics') {
      importStrings.push(`import { BackgroundSegmentationMetricsObserver } from '${pathToImport}/BackgroundSegmentationMetrics';`);
      importStrings.push(`import { BackgroundSegmentationInitializationMetrics } from '${pathToImport}/BackgroundSegmentationMetrics';`);
      importStrings.push(`import { BackgroundSegmentationInitializationStatus } from '${pathToImport}/BackgroundSegmentationMetrics';`);
      importStrings.push(`import { BackgroundSegmentationProcessorMetrics } from '${pathToImport}/BackgroundSegmentationMetrics';`);
      exportStrings.push(`BackgroundSegmentationMetricsObserver`);
      exportStrings.push(`BackgroundSegmentationInitializationMetrics`);
      exportStrings.push(`BackgroundSegmentationInitializationStatus`);
      exportStrings.push(`BackgroundSegmentationProcessorMetrics`);
    }
  });

importStrings.sort();
exportStrings.sort();

const compiledExports = exportStrings.map(s => `  ${s},`).join('\n');
const indexFile = importStrings.join('\n') + '\n\nexport {\n' + compiledExports + '\n}\n';
fs.writeFileSync('src/index.ts', indexFile);
