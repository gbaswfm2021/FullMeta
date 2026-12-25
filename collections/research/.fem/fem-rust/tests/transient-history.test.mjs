import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareResultDataset} from '../../js/result-tables.js';
import {globalPlotTreeItem} from '../../js/result-tree.js';

test('transient history plots physical time and filters sweep cases',()=>{
  const model={model:{variables:[{symbol:'energy',unit:'1'}],study:[{id:'time',type:'transient',physicsId:'physics'}],parameters:[{symbol:'a',unit:'1'}]}};
  const plot=globalPlotTreeItem({model,destinationPath:'',makeId:name=>name,makeName:(_,name)=>name});
  assert.equal(plot.datasets[0].xColumn,'t');assert.equal(plot.datasets[0].xUnit,'s');
  const dataset={...plot.datasets[0],filters:{a:2},storedVariableExpressions:{energy:'probe(p)'},storedVariableUnits:{energy:'1'},
    tabularMetadata:{columns:[{key:'t',label:'Time',unit:'s',displayScale:1,role:'parameter'},{key:'a',label:'Amplitude',unit:'1',displayScale:1,role:'parameter'}],
      coordinates:[{values:{t:0,a:1}},{values:{t:1e-12,a:1}},{values:{t:0,a:2}},{values:{t:2e-12,a:2}}]}};
  const csv='case_index,sample_index,t,energy_re,energy_im\n0,0,0,1,0\n0,1,1e-12,2,0\n1,0,0,3,0\n1,1,2e-12,4,0\n';
  const result=prepareResultDataset(csv,dataset,plot,model);
  assert.deepEqual(result.view.rows.map(row=>row.t),[0,2e-12]);
  assert.deepEqual(result.view.rows.map(row=>row.energy),[3,4]);
  assert.equal(result.view.columns.find(column=>column.key==='t').unit,'s');
  assert.throws(()=>prepareResultDataset(csv.replace('2e-12,4','1e-12,4'),dataset,plot,model),/differs from saved case/);
});
