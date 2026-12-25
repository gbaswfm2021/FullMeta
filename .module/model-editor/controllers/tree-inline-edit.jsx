import React from '../../shared/react/react-runtime.js';
import {TreeInlineRename} from '../../tree/widget.js';
import {renderOwnedView} from '../../runtime/owned-view.js';
/** @param {any} sessionContext @param {any} options */
export function renderTreeRootTitle(sessionContext,{label,onChange,onCommit,onCancel}){const host=sessionContext.$('.tree-root-heading h2');if(!host)return;renderOwnedView(host,sessionContext.treeRename?.nodeId==='@root'?<TreeInlineRename rename={sessionContext.treeRename} onChange={onChange} onCommit={onCommit} onCancel={onCancel}/>:<button id="tree-home" className="tree-home-button tree-root-title" type="button" title={`Show model overview for ${label}`} {...(sessionContext.activeApplicationPackage?.capabilities.editRoot?{'data-model-path':'[]'}:{})} onClick={sessionContext.showModelOverview}>{label}</button>);}
