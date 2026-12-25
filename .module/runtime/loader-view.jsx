import React from '../shared/react/react-runtime.js';
import {mountReactComponent} from '../shared/react/mount.js';
/** @param {{message:string}} props */
export function LoaderFailure({message}){return <p role="alert">Could not open the editor: {message}</p>;}
export const mountLoaderFailure=(container,message)=>mountReactComponent(container,LoaderFailure,{message});

function UnresolvedDocument({message, value}) {
  return React.createElement('div', {style:{height:'100%',overflow:'auto'}},
    React.createElement('p', {role:'alert'}, message+' — read-only document'),
    React.createElement('pre', null, JSON.stringify(value,null,2)));
}
export const mountUnresolvedDocument=(container,message,value)=>
  mountReactComponent(container,UnresolvedDocument,{message,value});
