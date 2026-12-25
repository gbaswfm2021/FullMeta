// Layer-local coordinates in metres. Later rings paint over earlier ones.
export function parseContours(layer,period){
  const materials=new Map([['air',null]]),rings=[];
  const xs=new Set([0,layer.depth]);
  for(const [index,line] of (layer.contours||'').split(/\r?\n/).entries()){
    const text=line.trim();
    if(!text) continue;
    const [name,...tokens]=text.split(/\s+/);
    function fail(message){throw Error(layer.name+' · 第 '+(index+1)+' 行：'+message);}
    if(tokens.length===2&&!tokens[0].includes(',')){
      const [density,speed]=tokens.map(Number);
      if(materials.has(name)) fail('材料名重复或使用了保留名 air。');
      if(![density,speed].every(x=>x>=1e-7&&x<=1e8)) fail('材料密度、声速需在 1e-7 至 1e8 之间。');
      materials.set(name,{name,density,speed});
      continue;
    }
    if(!materials.has(name)) fail('请先声明材料 '+name+' 的密度和声速。');
    if(tokens.length<3) fail('每条轮廓至少需要三个 x,y 顶点。');
    const points=tokens.map(token=>{
      const pair=token.split(','),[x,y]=pair.map(Number);
      if(pair.length!==2||pair.includes('')||!(x>=0&&x<=layer.depth&&Math.abs(y)<=period/2))
        fail('顶点 '+token+' 超出本层或周期范围。');
      xs.add(x);
      return [x,y];
    });
    let area=0;
    for(let i=0;i<points.length;i++){
      const [x,y]=points[i],[a,b]=points[(i+1)%points.length];
      area+=x*b-y*a;
    }
    if(!area) fail('多边形面积为零。');
    rings.push({points,material:materials.get(name)});
  }
  if(!rings.length) throw Error(layer.name+'：请填写多边形材料与顶点。');
  if(xs.size-1>layer.slices) throw Error('轮廓切片数至少为 '+(xs.size-1)+'，以保留全部顶点。');
  return {rings,materials,edges:[...xs].sort((a,b)=>a-b)};
}

function intervals(rings,x,period){
  let segments=[];
  for(const {points,material} of rings){
    const hits=[];
    for(let i=0;i<points.length;i++){
      const [a,b]=points[i],[c,d]=points[(i+1)%points.length];
      if((a>x)!==(c>x)) hits.push((b+(x-a)*(d-b)/(c-a))/period);
    }
    hits.sort((a,b)=>a-b);
    for(let j=0;j<hits.length;j+=2){
      const lo=hits[j],hi=hits[j+1];
      if(hi<=lo) continue;
      const next=[];
      for(const s of segments){
        if(s.hi<=lo||s.lo>=hi) next.push(s);
        else {
          if(s.lo<lo) next.push({...s,hi:lo});
          if(s.hi>hi) next.push({...s,lo:hi});
        }
      }
      if(material) next.push({lo,hi,material});
      segments=next;
    }
  }
  return segments.sort((a,b)=>a.lo-b.lo);
}

export function polygonSlices(layer,period){
  const {rings,edges}=parseContours(layer,period);
  // Reserve one slice per vertex interval, then distribute the remainder
  // by cumulative length so that thin features cannot disappear.
  const spare=layer.slices-(edges.length-1),parts=[];
  for(let i=1;i<edges.length;i++){
    const a=edges[i-1],b=edges[i];
    const count=1+Math.round(spare*b/layer.depth)-Math.round(spare*a/layer.depth);
    const depth=(b-a)/count;
    for(let j=0;j<count;j++){
      const regions=intervals(rings,a+(j+.5)*depth,period);
      parts.push({layer,depth,regions});
    }
  }
  return parts;
}

export function materialColor(name){
  let hash=0;
  for(const c of name) hash=(hash*31+c.codePointAt(0))%360;
  return 'hsl('+((hash*137)%360)+' 70% 65%)';
}
