/** Small document chooser surfaces. Controllers own document effects and selection. */
import React from '../../shared/react/react-runtime.js';
import {renderOwnedView} from '../../runtime/owned-view.js';
/** @param {any} host @param {any[]} choices */
export function renderNewModelChoices(host,choices){return renderOwnedView(host,<>{choices.map(choice=><option key={choice.id} value={choice.id}>{choice.label||choice.id}</option>)}</>);}
/** @param {any} host @param {any[]} matches @param {(match:any)=>void} onChoose */
export function renderMatchingModels(host,matches,onChoose){return renderOwnedView(host,<>{matches.map((match,index)=><button key={typeof match==='string'?match:match.folder+'/'+match.file+'/'+index} type="button" className="button" onClick={()=>onChoose(match)}>{typeof match==='string'?match:match.folder==='.'?match.file:`${match.folder}/${match.file}`}</button>)}</>);}
