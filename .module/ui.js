// Shared browser UI entry. Use this from other components to keep one React runtime.
import React from './shared/react/react-runtime.js';
import {mountReactComponent} from './shared/react/mount.js';

export {React as default, mountReactComponent};
export {renderToStaticMarkup, renderWidgetMarkup, useCallback, useLayoutEffect,
  useMemo, useReducer, useRef, useState} from './shared/react/react-runtime.js';
export {svgIconSource} from './runtime/svg-icons.js';
export {mountSurface} from './runtime/editor-surface.js';
export {disposeReactChildren} from './shared/react/mount.js';

/** A field view overrides outer defaults without changing the command callback contract. */
export function createViewWidget(Component) {
  function Widget(props) {
    return React.createElement(Component, {...props, ...props.view});
  }
  Widget.mount = (container, props) => mountReactComponent(container, Widget, props);
  return Widget;
}

export {renderOwnedView} from './runtime/owned-view.js';
export {resizeCanvasForDisplay} from './shared/canvas-size.js';
