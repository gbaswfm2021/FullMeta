import test from 'node:test';
import assert from 'node:assert/strict';
import React, {createViewWidget,renderToStaticMarkup} from '../ui.js';
import {CollectionRowMove,collectionCommand} from '../shared/react/collection-controls.js';

test('field view overrides defaults and keeps the outer callback',()=>{
  const onCommand=()=>{};
  const Widget=createViewWidget(({label,path,onCommand:callback})=>{
    assert.equal(callback,onCommand);
    return React.createElement('span',null,path.join('/')+' '+label);
  });
  const props=Object.freeze({label:'default',path:['rows'],onCommand,view:Object.freeze({label:'current'})});
  assert.equal(renderToStaticMarkup(React.createElement(Widget,props)),'<span>rows current</span>');
  assert.equal(typeof Widget.mount,'function');
});

test('row presentation follows bounds and schema permissions',()=>{
  const render=(schema={},ui={})=>renderToStaticMarkup(React.createElement(CollectionRowMove,
    {schema,ui,index:0,length:2,label:'item',path:['rows'],args:{rowIdentityToken:'key'}}));
  const html=render();
  assert.match(html,/aria-label="Move item up"[^>]*disabled/);
  assert.doesNotMatch(html,/aria-label="Move item down"[^>]*disabled/);
  assert.match(html,/data-schema-widget-row-identity-token="key"/);
  assert.equal(render({readOnly:true}),'');
  assert.equal(render({},{readOnly:true}),'');
  assert.equal(render({minItems:2,maxItems:2}),'');
});

test('the control declares whether an unfamiliar command changes a value',()=>{
  for(const change of [true,false]){
    const dataset=change?{schemaWidgetChange:'custom'}:{schemaWidgetAction:'custom'};
    let stopped=false;
    const event={currentTarget:{dataset},stopPropagation(){stopped=true}};
    const result=collectionCommand(c=>c,'sample',['rows'],'custom',{row:1},event);
    assert.equal(stopped,true);
    assert.deepEqual(result.args,change?{kind:'change',change:'custom',row:1}:{kind:'action',row:1});
  }
});

import {choiceKeys, choiceAvailability, readChoices} from '../shared/repeatable-choice/choice-identity.js';
import {applyRepeatableChoiceAction,applyRepeatableChoiceChange} from '../shared/repeatable-choice/choice-rows.js';
import {applyKeyedChoiceMatrixAction} from '../widgets/keyed-choice-matrix/runtime.js';

test('renamed choice keys agree on selection, duplicates and next unused record',()=>{
  const ui={choiceValueProperty:'symbol',choiceAssignments:{column:'symbol'}};
  const schema={items:{type:'object'}},data={rows:[{column:'A'}]};
  const ctx={choiceRecords:()=>[{symbol:'A'},{symbol:'B'}]};
  assert.equal(choiceKeys(ui).uniqueBy,'column');
  assert.equal(choiceKeys({...ui,uniqueBy:'custom'}).uniqueBy,'custom');
  const action=applyRepeatableChoiceAction({dataset:{schemaWidgetAction:'add'}},data,['rows'],schema,ui,ctx);
  assert.equal(action.changed,true);
  assert.deepEqual(data.rows,[{column:'A'},{column:'B'}]);
  const duplicate=applyRepeatableChoiceChange({dataset:{schemaWidgetRow:'1'},value:'A'},data,['rows'],schema,ui,ctx);
  assert.equal(duplicate.changed,false);
  assert.equal(data.rows[1].column,'B');
});

test('choice availability preserves current value, signed zero and value types',()=>{
  const records=[0,-0,'0',1], id=x=>x;
  const filter=choiceAvailability([0,1],id,id);
  assert.deepEqual(records.filter(filter.unused),[-0,'0']);
  assert.deepEqual(records.filter(filter.forRow(0)),[0,-0,'0']);
  const data=[0];
  const r=applyRepeatableChoiceChange({dataset:{schemaWidgetRow:'0'},value:'1'},data,[],{items:{type:'number'}},{},{choiceRecords:()=>[{id:1}]});
  assert.equal(r.changed,true);
  assert.deepEqual(data,[1]);
});

test('unavailable choice providers do not mutate a collection',()=>{
  assert.deepEqual(readChoices({},null),{records:[],error:null});
  for(const choiceRecords of [()=>({}),()=>{throw Error('failed')}]){
    const ctx={choiceRecords};
    for(const apply of [applyRepeatableChoiceAction,applyKeyedChoiceMatrixAction]){
      const rows=[];
      const result=apply({dataset:{schemaWidgetAction:'add'}},rows,[],{},{},ctx);
      assert.equal(result.changed,false);
      assert.ok(result.error);
      assert.deepEqual(rows,[]);
    }
  }
});
