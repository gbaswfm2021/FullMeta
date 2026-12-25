// Projected limited-memory BFGS in normalized coordinates. A rejected Armijo
// trial remains in the evaluation history and consumes one design evaluation.
const dot=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0);
const plus=(a,b,t)=>a.map((x,i)=>x+t*b[i]);
function feasible(x,p) {
  return p.map((v,i)=>(x[i]<=0 && v<0)||(x[i]>=1 && v>0)?0:v);
}
function direction(x,g,pairs) {
  let q=g.slice();
  const alpha=[];
  for(let i=pairs.length-1;i>=0;i--){
    const {s,y,rho}=pairs[i];
    alpha[i]=rho*dot(s,q);
    q=plus(q,y,-alpha[i]);
  }
  const last=pairs.at(-1);
  const scale=last?dot(last.s,last.y)/dot(last.y,last.y):1;
  let r=q.map(v=>scale*v);
  for(let i=0;i<pairs.length;i++){
    const {s,y,rho}=pairs[i];
    r=plus(r,s,alpha[i]-rho*dot(y,r));
  }
  let p=feasible(x,r.map(v=>-v));
  if(!(dot(g,p)<0)) p=feasible(x,g.map(v=>-v));
  return p;
}
export function lbfgs(config,history,start) {
  const pairs=[],sign=config.direction==='maximize'?-1:1;
  let base,step,p,next=start.slice();
  for(const row of history){
    if(row.status!=='success'||!next||row.normalized.some((v,i)=>Math.abs(v-next[i])>1e-10))
      throw new Error('Inconsistent L-BFGS trial history.');
    const x=row.normalized, f=sign*row.value;
    const g=config.variables.map(({name,scale,lower,upper})=>{
      const d=row.metadata?.gradient?.[name];
      const v=sign*d*(scale==='log'?row.parameters[name]*(Math.log(upper)-Math.log(lower)):upper-lower);
      if(!Number.isFinite(d)||!Number.isFinite(v*v))throw new Error('Missing or invalid L-BFGS derivative for '+name);
      return v;
    });
    const s=base && plus(x,base.x,-1);
    if(base && f>base.f+1e-4*dot(base.g,s)){
      step*=0.5;
    }else{
      if(base){
        const y=plus(g,base.g,-1),sy=dot(s,y);
        if(sy>1e-10*Math.sqrt(dot(s,s)*dot(y,y))){
          pairs.push({s,y,rho:1/sy});
          if(pairs.length>config.memory)pairs.shift();
        }
      }
      base={x,f,g};
      p=direction(x,g,pairs);
      const norm=Math.max(...p.map(Math.abs));
      if(!norm)return null;
      step=pairs.length?1:0.25/norm;
    }
    next=plus(base.x,p,step).map(v=>Math.max(0,Math.min(1,v)));
    if(next.every((v,i)=>Math.abs(v-base.x[i])<1e-12))return null;
  }
  return next;
}

