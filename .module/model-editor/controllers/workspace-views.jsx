import React from '../../shared/react/react-runtime.js';
import {renderOwnedView} from '../../runtime/owned-view.js';
/** Delegated action commands remain owned by the editor session. @param {any} host @param {any[]} bindings */
export function renderApplicationSelectionActions(host,bindings){return renderOwnedView(host,<>{[...bindings].sort((a,b)=>(a.order||0)-(b.order||0)).filter(binding=>binding.placement==='selection').map(binding=><button key={binding.id||binding.selector} type="button" id={binding.selector.slice(1)} className={`button ${binding.tone||''} hidden`.trim()} data-model-editor-selection-action="">{binding.label}</button>)}</>);}
