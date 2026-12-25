import React from '@fullmeta/module/shared/react/react-runtime.js';
import {summary} from './study-list.js';
const h=React.createElement;
const link=(path,label)=>!/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:json|module|method|task)$/.test(path)?label:h('a',{href:'/loader.html?model='+encodeURIComponent(path),target:'_blank',rel:'noopener',style:{color:'#70dce4'}},label);
export function RunTable({view}){
  const rows=view.rows||[];
  return h('section',{'aria-label':'Study list progress'},
    h('p',{role:'status'},view.batchStatus||'List saved Optimizer tasks to evaluate sequentially. Each study stores its own run.'),
    view.report?h('p',null,view.report):null,
    rows.length?h('table',{'aria-label':'Study results'},
      h('thead',null,h('tr',null,...['Study','Method','Status','Designs','Initial','Best score','Best feasible','First gradient','Model'].map(t=>h('th',{key:t},t)))),
      h('tbody',null,rows.map(row=>h('tr',{key:row.path},h('td',null,link(row.path,row.path.split('/').slice(-2).join('/'))),
        ...[row.method,row.state,row.count,row.initial,row.best,row.feasible].map((v,i)=>h('td',{key:i},v??'—')),
        h('td',null,Object.entries(row.firstGradient??{}).map(([k,v])=>k+' '+v.toPrecision(6)).join(', ')),
        h('td',null,row.model?link(row.model,'Open FEM'):null))))):null);
}
export function BestPanel({view}){
  if(!view.snapshot)return h('p',null,'Resume the saved run to open the best design.');
  const s=summary(view.snapshot);
  const eligible=view.snapshot.history.filter(r=>r.status==='success'&&r.metadata?.feasible!==false);
  const best=eligible.reduce((a,b)=>!a||(view.snapshot.config.direction==='minimize'?a.value>b.value:a.value<b.value)?b:a,null);
  const paths=best?.metadata.casePaths??(s.model?[s.model]:[]);
  return h('section',null,h('strong',null,best?'Best feasible design · '+s.feasible:'No feasible design recorded'),
    h('p',null,Object.entries(s.design).map(([k,v])=>k+' = '+v).join(', ')),
    ...paths.map((path,i)=>h('p',{key:path},link(path,(best?'Open FEM design':'Inspect penalized candidate')+(paths.length>1?' · case '+(i+1):'')))));
}

export function SelectorPanel({view,kind,select,draft}){
  const rows=view.parameters??[];
  const [chosen,setChosen]=React.useState('');
  const [slot,setSlot]=React.useState('0');
  if(!rows.length)return h('p',null,'Choose a saved model under FEM and objective to discover its parameters.');
  const n=draft()?.variables?.length??0;
  return h('section',null,h('h3',null,'FEM parameters'),
    h('label',null,'Parameter ',h('select',{'aria-label':'FEM parameter',value:chosen,onChange:e=>setChosen(e.target.value)},
      h('option',{value:''},'Choose a parameter'),rows.map(p=>h('option',{key:p.symbol,value:p.symbol},p.symbol+' ['+p.unit+'] · '+p.expression)))),
    kind==='design'?h('label',null,' Destination ',h('select',{'aria-label':'Design row',value:slot,onChange:e=>setSlot(e.target.value)},
      Array.from({length:n},(_,i)=>h('option',{key:i,value:String(i)},'Replace row '+(i+1))),h('option',{value:'new'},'Add a variable'))):null,
    h('button',{type:'button',disabled:!chosen||!!view.snapshot,onClick:()=>select(kind,chosen,slot)},'Use parameter'),
    h('p',{role:'status'},view.message));
}
export function SourcePanel({view,onStudy,onObjectiveChange}){
  return h('section',null,h('h3',null,'Available FEM inputs'),
    h('p',{role:'status'},view.message),
    view.studies?.length?h('label',null,'Study ',h('select',{'aria-label':'FEM study',value:view.studyId||'',onChange:e=>onStudy(e.target.value),disabled:!!view.snapshot},
      h('option',{value:''},'Select a study'),view.studies.map(s=>h('option',{key:s.id,value:s.id,disabled:!!s.parameterSweep},s.name+' · '+s.id+' · '+s.type+(s.parameterSweep?' (sweep)':''))))):null,
    view.studyId?h('label',null,' Output ',h('select',{'aria-label':'FEM global variable',value:view.selectedObjective||'',disabled:!!view.snapshot,onChange:e=>onObjectiveChange(e.target.value)},
      h('option',{value:''},'Choose an output or type an expression above'),view.objectives.map(item=>h('option',{key:item.symbol,value:item.symbol},item.symbol+' ['+item.unit+'] '+item.description)))):null,
    view.compatibility?h('p',null,view.compatibility):null);
}
