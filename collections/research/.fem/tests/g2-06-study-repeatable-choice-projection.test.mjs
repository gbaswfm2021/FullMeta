import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {projectSettingsSchema} from '../js/settings-schema.js';
import {schemaAtPath} from '../js/runtime/model-api.js';
import {schemaWidgetOptions} from '@fullmeta/module/shared/schema-widget.js';
import {applyRepeatableChoiceAction,applyRepeatableChoiceChange} from '@fullmeta/module/shared/repeatable-choice/choice-rows.js';
import {choiceIdentityToken} from '@fullmeta/module/shared/repeatable-choice/choice-identity.js';
import {rowReorderingAllowed} from '@fullmeta/module/shared/row-collection/row-order.js';
import {renderRepeatableChoiceTable} from '@fullmeta/module/widgets/repeatable-choice-table/widget.js';

test('Study-backed result-series projection keeps homogeneous rows reorderable', async()=>{
  const schema=JSON.parse(await readFile(new URL('../fem.schema.json',import.meta.url),'utf8'));
  const result={
    id:'plot',type:'plot.sweep',name:'Series',
    datasets:[{id:'dataset',name:'Study data',source:{type:'study',studyId:'study'},xColumn:'t'}],
    series:[
      {id:'series_v1',name:'v1',column:'v1',unit:'1',axis:'left'},
      {id:'series_v2',name:'v2',column:'v2',unit:'Pa',axis:'left'},
    ],
    tableColumns:['v1','v2'],
  };
  const model={scenario:{profileId:'acoustic-2d'},model:{
    variables:[{symbol:'v1',unit:'1'},{symbol:'v2',unit:'Pa'}],
    parameters:[],study:[{id:'study',type:'transient'}],results:[result],
  }};
  const getSchema=path=>schemaAtPath(model,path,{},schema);
  const project=path=>projectSettingsSchema({model,path,schema,getSchema});
  const projected=project(['model','results',0]);
  const seriesSchema=projected.properties.series;
  const ui=schemaWidgetOptions(seriesSchema);

  assert.equal(seriesSchema.type,'array');
  assert.ok(seriesSchema.items&&typeof seriesSchema.items==='object');
  assert.equal(seriesSchema.prefixItems.length,2,
    'the editor keeps per-row unit defaults while resolving each series');
  assert.equal(seriesSchema['x-fullmeta-projected-item-schemas'],true);
  assert.equal(rowReorderingAllowed(seriesSchema,ui),true);
  const datasetSchema=projected.properties.datasets;
  assert.equal(datasetSchema['x-fullmeta-projected-item-schemas'],true);
  assert.equal(datasetSchema.prefixItems[0].properties.source.properties.type.const,'study');
  assert.ok(datasetSchema.prefixItems[0].properties.source.required.includes('studyId'),
    'the Study source branch remains resolved in the per-row dataset projection');
  assert.equal(project(['model','results',0,'series',0,'unit']).default,'1');
  assert.equal(project(['model','results',0,'series',1,'unit']).default,'Pa');

  const records=[{symbol:'v1',unit:'1'},{symbol:'v2',unit:'Pa'}];
  const context={choiceRecords:()=>records};
  const markup=renderRepeatableChoiceTable({label:'Variables to plot',value:result.series,
    path:['series'],schema:seriesSchema,ui,context});
  assert.equal([...markup.matchAll(/data-row-move=/g)].length,4,
    'two rows expose both adjacent move controls');
  assert.match(markup,/aria-label="Move Variables to plot 1 up" disabled/);
  assert.match(markup,/aria-label="Move Variables to plot 2 down" disabled/);

  const moved=structuredClone(result);
  const outcome=applyRepeatableChoiceAction({dataset:{schemaWidgetAction:'move',schemaWidgetRow:'1',rowMove:'up'}},
    moved,['series'],seriesSchema,ui,context);
  assert.equal(outcome.changed,true);
  assert.deepEqual(moved.series.map(row=>row.column),['v2','v1']);
  assert.deepEqual(moved.tableColumns,['v2','v1']);

  assert.equal(rowReorderingAllowed({type:'array',prefixItems:[{type:'string'},{type:'string'}],minItems:2,maxItems:2}),false,
    'a genuinely fixed positional tuple stays non-reorderable');
});

test('Study-backed series add, choice and remove actions preserve defaults, uniqueness and mirrored columns',async()=>{
  const schema=JSON.parse(await readFile(new URL('../fem.schema.json',import.meta.url),'utf8'));
  const result={
    id:'plot',type:'plot.sweep',name:'Series',
    datasets:[{id:'dataset',name:'Study data',source:{type:'study',studyId:'study'},xColumn:'t'}],
    series:[{id:'series_v1',name:'v1',column:'v1',unit:'1',axis:'left'}],
    tableColumns:['v1'],
  };
  const model={scenario:{profileId:'acoustic-2d'},model:{
    variables:[{symbol:'v1',unit:'1'},{symbol:'v2',unit:'Pa'},{symbol:'v3',unit:'K'}],
    parameters:[],study:[{id:'study',type:'transient'}],results:[result],
  }};
  const getSchema=path=>schemaAtPath(model,path,{},schema);
  const projected=projectSettingsSchema({model,path:['model','results',0],schema,getSchema});
  const seriesSchema=projected.properties.series,ui=schemaWidgetOptions(seriesSchema);
  const records=[{symbol:'v1',unit:'1'},{symbol:'v2',unit:'Pa'},{symbol:'v3',unit:'K'}];
  const context={
    choiceRecords:()=>records,
    formatChoiceLabel:(template,record)=>String(template||'').replaceAll('{symbol}',record.symbol),
    makeUniqueId:base=>base,
  };

  const added=applyRepeatableChoiceAction({dataset:{schemaWidgetAction:'add'}},result,['series'],seriesSchema,ui,context);
  assert.equal(added.changed,true);
  assert.deepEqual(result.series[1],{
    axis:'left',column:'v2',id:'series_v2',name:'v2',unit:'Pa',
  },'Add creates the first unused Study result series with its declared assignments and defaults');
  assert.deepEqual(result.tableColumns,['v1','v2'],'Add mirrors the ordered column list');

  const markup=renderRepeatableChoiceTable({label:'Variables to plot',value:result.series,
    path:['series'],schema:seriesSchema,ui,context});
  const selects=[...markup.matchAll(/<select\b[\s\S]*?<\/select>/g)].map(match=>match[0]);
  const encodedChoice=symbol=>`value="${choiceIdentityToken(symbol).replaceAll('"','&quot;')}"`;
  assert.equal(selects.length,2);
  assert.ok(selects[0].includes(encodedChoice('v1')));
  assert.ok(selects[0].includes(encodedChoice('v3')));
  assert.ok(!selects[0].includes(encodedChoice('v2')),
    'the first row cannot select the choice already used by the second');
  assert.ok(selects[1].includes(encodedChoice('v2')));
  assert.ok(!selects[1].includes(encodedChoice('v1')),
    'the second row cannot select the choice already used by the first');

  const duplicate=applyRepeatableChoiceChange({dataset:{schemaWidgetRow:'0'},value:'v2'},
    result,['series'],seriesSchema,ui,context);
  assert.equal(duplicate.changed,false);
  assert.equal(duplicate.error,'Each choice can appear only once.');
  assert.deepEqual(result.tableColumns,['v1','v2'],'a rejected duplicate leaves mirrored columns unchanged');

  const changed=applyRepeatableChoiceChange({dataset:{schemaWidgetRow:'0'},value:'v3'},
    result,['series'],seriesSchema,ui,context);
  assert.equal(changed.changed,true);
  assert.deepEqual(result.series[0],{
    axis:'left',column:'v3',id:'series_v1',name:'v3',unit:'K',
  },'changing a row updates choice assignments while preserving the generated row identity');
  assert.deepEqual(result.tableColumns,['v3','v2'],'choice changes update the sibling mirror in row order');

  const removed=applyRepeatableChoiceAction({dataset:{schemaWidgetAction:'remove',schemaWidgetRow:'0'}},
    result,['series'],seriesSchema,ui,context);
  assert.equal(removed.changed,true);
  assert.deepEqual(result.series.map(row=>row.column),['v2']);
  assert.deepEqual(result.tableColumns,['v2'],'Remove mirrors the remaining row');
  const minimum=applyRepeatableChoiceAction({dataset:{schemaWidgetAction:'remove',schemaWidgetRow:'0'}},
    result,['series'],seriesSchema,ui,context);
  assert.equal(minimum.changed,false);
  assert.equal(minimum.error,'The minimum number of rows must remain.');
  assert.deepEqual(result.series.map(row=>row.column),['v2'],'the minimum-row guard preserves the final series');
});
