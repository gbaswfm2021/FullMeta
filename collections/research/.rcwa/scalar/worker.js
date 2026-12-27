import {runStudy} from './study.js';
self.onmessage=({data})=>{
  try{
    const result=runStudy(data.model,data.catalog,(done,total)=>self.postMessage({done,total}));
    self.postMessage({result});
  }catch(error){self.postMessage({error:error.message});}
};
