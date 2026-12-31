import {external,bindOperator} from './operators.mjs';
import {runStudy} from './study.js';
self.onmessage=async ({data})=>{
  try{
    const {model}=data;
    let {catalog}=data;
    const active=catalog.find(s=>s.ui.name===model.study.activeWave);
    if(external(active)){
      const bound=await bindOperator(active);
      catalog=catalog.map(s=>s===active?bound:s);
    }
    const result=runStudy(model,catalog,(done,total)=>self.postMessage({done,total}));
    self.postMessage({result});
  }catch(error){self.postMessage({error:error.message});}
};
