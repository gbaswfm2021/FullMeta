import test from 'node:test';
import assert from 'node:assert/strict';
import {collectionPolicy} from '../shared/row-collection/row-order.js';
import {renderKeyedChoiceMatrix,applyKeyedChoiceMatrixAction} from '../widgets/keyed-choice-matrix/widget.js';
import {renderRepeatableChoiceTable} from '../widgets/repeatable-choice-table/widget.js';
import {applyRepeatableChoiceAction} from '../shared/repeatable-choice/choice-rows.js';
import {renderScanTable,applyScanTableAction} from '../widgets/scan-table/widget.js';

test('UI may narrow but cannot widen schema bounds',()=>{
  const schema={minItems:1,maxItems:3};
  assert.equal(collectionPolicy(schema,{minItems:0},1).canRemove,false);
  assert.equal(collectionPolicy(schema,{maxItems:4},3).canAdd,false);
  assert.equal(collectionPolicy(schema,{minItems:2},2).canRemove,false);
  assert.equal(collectionPolicy(schema,{maxItems:2},2).canAdd,false);
  assert.equal(collectionPolicy({}, {}, 0).canAdd,true);
  assert.equal(collectionPolicy({readOnly:true},{readOnly:false},1).canRemove,false);
});

const context={choiceRecords:()=>[{id:'a'}],resolveSchema:s=>s||{},schemaItem:()=>({}),
  schemaAtPath:()=>({}),schemaProperty:()=>({})};
for(const [render,apply,action] of [
  [renderKeyedChoiceMatrix,applyKeyedChoiceMatrixAction,'add'],
  [renderRepeatableChoiceTable,applyRepeatableChoiceAction,'add'],
  [renderScanTable,applyScanTableAction,'add-row']
]){
  test(render.name+' uses the same add constraints as its command',()=>{
    for(const [schema,ui,blocked] of [[{},{},false],[{maxItems:0},{maxItems:3},true],
      [{},{maxItems:0},true],[{readOnly:true},{},true],[{},{readOnly:true},true]]){
      const value=[];
      const html=render({label:'Rows',value,path:[],schema,ui,context});
      const button=html.match(/<button[^>]*data-schema-widget-action="add(?:-row)?"[^>]*>/)?.[0];
      assert.ok(button,html);
      assert.equal(button.includes('disabled'),blocked,button);
      if(blocked){
        const result=apply({dataset:{schemaWidgetAction:action}},value,[],schema,ui,context);
        assert.equal(result.changed,false);
        assert.deepEqual(value,[]);
      }
    }
  });
}
