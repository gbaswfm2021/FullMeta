/** One shared React instance for every compiled platform/application component. */
import React from 'react';
export default React;
// Explicit exports keep both browser ESM imports and boundary inspection static.
export const { Activity, Children, Component, Fragment, Profiler, PureComponent,
  StrictMode, Suspense, ViewTransition, act, addTransitionType, cache, cacheSignal,
  captureOwnerStack, cloneElement, createContext, createElement, createRef,
  forwardRef, isValidElement, lazy, memo, startTransition, use, useActionState,
  useCallback, useContext, useDebugValue, useDeferredValue, useEffect, useEffectEvent,
  useId, useImperativeHandle, useInsertionEffect, useLayoutEffect, useMemo,
  useOptimistic, useReducer, useRef, useState, useSyncExternalStore, useTransition,
  version } = React;
export { createRoot, hydrateRoot } from 'react-dom/client';
export { createPortal, flushSync } from 'react-dom';
// Resolved to the pinned synchronous legacy SSR implementation by the builder.
// The public server.browser barrel also eagerly loads streaming MessageChannels.
import staticRenderer from 'fullmeta:react-static';
export const renderToStaticMarkup = staticRenderer.renderToStaticMarkup;
export const renderWidgetMarkup = element => renderToStaticMarkup(element);
