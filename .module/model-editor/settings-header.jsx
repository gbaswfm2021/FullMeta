import React from '../shared/react/react-runtime.js';
import {mountReactComponent} from '../shared/react/mount.js';
export function SettingsHeader({title='Settings',draft='saved'}){return <><h2 id="selection-title">{title}</h2><span className="jsx-surface-state" data-draft-state={draft} aria-live="polite">{draft==='pending'?'Pending draft':draft==='unsaved'?'Unsaved changes':''}</span></>;}
export const mountSettingsHeader=(container,props)=>mountReactComponent(container,SettingsHeader,props);
