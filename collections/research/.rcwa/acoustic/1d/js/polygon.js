// Layer-local coordinates in metres. Later rings paint over earlier ones.
export function parseContours(layer,period){
  const materials=new Map([['air',null]]),rings=[];
  const xs=new Set([0,layer.depth]);
  for(const [index,line] of (layer.contours||'').split(/\r?\n/).entries()){
    const text=line.trim();
    if(!text) continue;
    const [name,...tokens]=text.split(/\s+/);
    function fail(message){throw Error(layer.name+' · Line '+(index+1)+': '+message);}
    if(tokens.length===2&&!tokens[0].includes(',')){
      const [density,speed]=tokens.map(Number);
      if(materials.has(name)) fail('Duplicate material name or reserved name air.');
      if(![density,speed].every(x=>x>=1e-7&&x<=1e8)) fail('Material density and sound speed must each be between 1e-7 and 1e8.');
      materials.set(name,{name,density,speed});
      continue;
    }
    if(!materials.has(name)) fail('Declare the density and sound speed for material '+name+' first.');
    if(tokens.length<3) fail('Each contour needs at least three x,y vertices.');
    const points=tokens.map(token=>{
      const pair=token.split(','),[x,y]=pair.map(Number);
      if(pair.length!==2||pair.includes('')||!(x>=0&&x<=layer.depth&&Math.abs(y)<=period/2))
        fail('Vertex '+token+' is outside the layer or unit cell.');
      xs.add(x);
      return [x,y];
    });
    let area=0;
    for(let i=0;i<points.length;i++){
      const [x,y]=points[i],[a,b]=points[(i+1)%points.length];
      area+=x*b-y*a;
    }
    if(!area) fail('The polygon has zero area.');
    rings.push({points,material:materials.get(name)});
  }
  if(!rings.length) throw Error(layer.name+': Enter polygon materials and vertices.');
  if(xs.size-1>layer.slices) throw Error('Set the slice count to at least '+(xs.size-1)+' to preserve all vertices.');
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
