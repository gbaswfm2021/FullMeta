import test from 'node:test';
import assert from 'node:assert/strict';
import {createSettingsSurface, updateSettingsPanel} from '../model-editor/settings-panel.js';
import {treeChildren, dynamicTreeEntries, childRenderer} from '../tree/tree-children.js';

test('settings selection and draft state can change independently', () => {
  const panel = {dataset:{}}, headers = [], nodes = {'#selection-path':{}, '#editor-note':{}};
  const mount = {update: props => headers.push(props)};
  const context = {$: key => nodes[key], settingsSurface:createSettingsSurface(panel,mount,'Settings')};
  updateSettingsPanel(context,{title:'Item',path:'a',note:'Edit'});
  updateSettingsPanel(context,{draft:'pending'});
  updateSettingsPanel(context,{note:'Waiting'});
  updateSettingsPanel(context,{title:'New item'});
  assert.equal(headers.length,3);
  assert.deepEqual(headers.at(-1),{title:'New item',draft:'pending'});
  assert.equal(nodes['#selection-path'].textContent,'a');
  assert.equal(nodes['#editor-note'].textContent,'Waiting');
  assert.equal(panel.dataset.draftState,'pending');
});

test('lazy declarations survive while unpopulated and dynamic entries exclude declared keys', () => {
  const child = {'x-fullmeta-schema':'example','x-fullmeta-ui-tree':{role:'children'}};
  const schema = {properties:{items:child, label:{}}};
  const resolve = node => node;
  assert.deepEqual(treeChildren(schema,resolve,{}),[]);
  assert.equal(treeChildren(schema,resolve,undefined,true)[0].key,'items');
  assert.equal(treeChildren(schema,resolve,{items:[]})[0].key,'items');
  assert.deepEqual(dynamicTreeEntries({items:[],other:1},schema),[['other',1]]);
});

test('schema children come first and explicit children retain their scope and source path', () => {
  const seen = [];
  const render = childRenderer(() => seen.push('schema'), (list,value,path,def,scope) => seen.push([path,def,scope]));
  render([],{},['a'],{children:['first','second']},'prefix');
  assert.deepEqual(seen,['schema',[['a'],'first','prefix'],[['a'],'second','prefix']]);
});
