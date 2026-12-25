// Differentiate the selected scalar in physical display units. Every sample
// goes through the same verified FEM path as the accepted design.
async function differentiate(settings,proposal,solve){
  if (!['adam','adamw','lbfgs'].includes(settings.strategy) || settings.gradientMethod!=='numerical')
    return solve(proposal);
  const fraction=settings.differenceStep??1e-4;
  if(!(fraction>0 && fraction<=0.1))throw Error('Choose a difference step in (0, 0.1].');
  let topology;
  function checkMesh(sample){
    const archive=sample.evidence?.geometryArchive;
    if(!archive)return; // Pure objective tests have no FEM artifacts.
    const current=archive.files.find(f=>f.kind==='mesh')?.connectivity;
    if(!current || (topology&&topology!==current))
      throw Error('Mesh connectivity or tags changed during differentiation. Check the reference map.');
    topology=current;
  }
  const gradient={}, probes=[], intervals=[];
  for(const variable of settings.variables){
    const {name,lower,upper}=variable;
    if(settings.designNames&&!settings.designNames.includes(name))continue;
    const x=proposal.parameters[name], log=variable.scale==='log';
    const h=(log?Math.log(upper)-Math.log(lower):upper-lower)*fraction;
    const lo=log?x*Math.exp(-h):x-h,hi=log?x*Math.exp(h):x+h;
    const a=lo>=lower?lo:x,b=hi<=upper?hi:x;
    if(!(b>a))throw Error('No representable step for '+name);
    const sample=async value=>{
      if(value===x)return null;
      const trial={...proposal,parameters:{...proposal.parameters,[name]:value}};
      const probe=await solve(trial,true);
      checkMesh(probe);
      probes.push({name,value,...probe.reference});
      return probe.result.value;
    };
    intervals.push({name,span:log?x*Math.log(b/a):b-a,left:await sample(a),right:await sample(b)});
  }
  const base=await solve(proposal);
  checkMesh(base);
  for(const {name,span,left,right} of intervals){
    gradient[name]=((right??base.result.value)-(left??base.result.value))/span;
    if(!Number.isFinite(gradient[name]))throw Error('Invalid derivative for '+name);
  }
  base.result.gradient=gradient;
  base.evidence.differences={fraction,probes,gradient};
  return base;
}


// Verification is a distinct stencil. Do not count probes as optimizer iterations.
export async function evaluateDesign(settings,proposal,solve){
  if(!settings.verifyGradient||proposal.index!==1||!['adam','adamw','lbfgs'].includes(settings.strategy))
    return differentiate(settings,proposal,solve);
  const fraction=(settings.differenceStep??1e-4)/2;
  const verify={...settings,gradientMethod:'numerical',differenceStep:fraction};
  const extra=await differentiate(verify,proposal,async(point,probe)=>{
    if(!probe){
      const main=await differentiate(settings,proposal,solve);
      return {result:{value:main.result.value},evidence:{geometryArchive:main.evidence.geometryArchive},main};
    }
    return solve(point,true,verify);
  });
  const {main}=extra;
  const errors={};
  for(const [key,ref] of Object.entries(extra.result.gradient)){
    const value=main.result.gradient[key];
    const error=Math.abs(value-ref)/Math.max(1e-10,Math.abs(value),Math.abs(ref));
    if(!Number.isFinite(error)||error>(settings.gradientTolerance??0.05))
      throw Error('Gradient check failed for '+key+' (computed '+value+', reference '+ref+'). Check the step and solver tolerance.');
    errors[key]=error;
  }
  main.evidence.verification=extra.evidence.differences;
  main.result.gradientCheck=errors;
  return main;
}
