import { mountRegisteredEditor } from "@fullmeta/module/runtime/editor-host.js";
import {mountLoaderFailure} from '@fullmeta/module/runtime/loader-view.js';

// Preserve resource URLs while the selected editor and its dependencies load.
performance.setResourceTimingBufferSize(12000);
const container = document.querySelector('#editor-host');
try {
  const parameters = new URLSearchParams(location.search);
  await mountRegisteredEditor(container, {
    modelPath: parameters.get('model'),
    interpreter: parameters.get('interpreter'),
    action: parameters.get('action'),
  });

} catch (error) {
  mountLoaderFailure(container,error.message);
}
