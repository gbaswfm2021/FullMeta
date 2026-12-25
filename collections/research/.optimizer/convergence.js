import {drawPlot1d} from '@fullmeta/graphics/plot-1d/widget.js';
import {asRun,plotData,sections,settingsFor,labels,selectedRun,effectiveSettings} from './tree.js';
import {stable} from './fem-result-common.js';

export function convergence(load,latest,resolve = settingsFor) {
  let args,legend,observer,snapshot,config,last='',runs=[],message='',epoch=0;
  function draw(){
    const canvas=args?.previewCanvas;
    if(!canvas?.clientWidth||!canvas.clientHeight)return;
    const get=args.getElement, m=sections(args.model.model);
    let expected;
    try{expected=stable(effectiveSettings(resolve(m)));}
    catch(e){const note=get('#geometry-note');if(note)note.textContent=e.message;drawPlot1d({canvas,data:{series:[]}});legend.hidden=true;return;}
    const current=snapshot && stable(effectiveSettings(config))===expected;
    const method=m.study.strategy;
    const candidate=current?asRun(snapshot):selectedRun(runs,method);
    const mismatch=candidate?.settings && stable(effectiveSettings(candidate.settings))!==expected;
    const list=candidate&&!mismatch?[candidate]:[];
    const note=get('#geometry-note'),summary=get('#preview-summary'),title=get('#graphics-widget-title');
    if(title)title.textContent=(labels[method]||'Optimization')+' · '+(m.results.quantity||'Convergence');
    const n=list.reduce((v,r)=>v+r.history.length,0);
    if(summary)summary.textContent=n?n+(n===1?' design':' designs'):'';
    const show=(data,info)=>{
      const markup=drawPlot1d({canvas,data});
      if(legend.innerHTML!==markup){
        legend.innerHTML=markup;
        for(const e of legend.querySelectorAll('.legend-swatch'))e.style.cssText+=';display:inline-block;width:18px;margin:0 6px 3px 0;border-top-width:2px';
      }
      legend.hidden=!markup;
      if(note)note.textContent=info;
    };
    try {
      const input=plotData(list,m.results);
      canvas.setAttribute('aria-label','Convergence by design index, '+input.yAxes.left.label);
      const info=current?'Current run':mismatch?'Settings changed. Run this study to plot its results.':
        runs.length&&!candidate?'No saved result for this method. Run the study.':message;
      show(input,n?info:info||'Run the study or choose a saved history under Results.');
    }catch(e){show({series:[]},e.message);}
  }
  function clear(){
    ++epoch;observer?.disconnect();legend?.remove();args=null;last='';runs=[];
  }
  function preview(next){
    if(!next.previewCanvas||!next.model?.model)return;
    if(args?.previewCanvas!==next.previewCanvas){
      clear();
      legend=next.previewCanvas.ownerDocument.createElement('div');
      legend.style.cssText='flex:none;font-size:12px;color:#cfe0ee;padding:5px 12px;line-height:20px;display:flex;gap:6px 16px;flex-wrap:wrap';
      next.getElement('#preview-summary').parentElement.after(legend);
      observer=new ResizeObserver(draw);observer.observe(next.previewCanvas);
    }
    args=next;
    const path=latest()||sections(next.model.model).results?.historyFile?.trim()||'';
    if(last!==path){
      last=path;runs=[];message='';const token=++epoch;
      if(path){
        message='Reading saved history…';
        Promise.resolve().then(()=>load(path)).then(doc=>{
          if(token!==epoch)return;
          const data=doc.format==='fullmeta-optimization-run/1'?[{...asRun(doc.snapshot),settings:doc.settings}]:doc.runs;
          if(!Array.isArray(data)||!data.length||data.some(r=>!Array.isArray(r.history)))throw Error('Choose an optimizer run or saved history.');
          runs=data;message='Saved history · '+path;draw();
        }).catch(e=>{if(token===epoch){message=e.message;draw();}});
      }
    }
    draw();
  }
  return {preview,clear,update(run){snapshot=run?.snapshot;config=run?.settings;draw();}};
}

