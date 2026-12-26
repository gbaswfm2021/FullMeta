// Layer-local coordinates in metres. Later rings paint over earlier ones.
export function parseContours(layer,{periodX,periodY}){
  const materials=new Map([['air',null]]),rings=[];
  const xs=new Set([0,1]);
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
    if(tokens[0]==='circle'){
      const [x,y,r]=tokens.slice(1).map(Number);
      if(tokens.length!==4||!materials.get(name)||!(r>0&&x>=r&&y>=r&&x+r<=periodX&&y+r<=periodY))
        fail('Use “material circle x y r”. The circle must fit inside the unit cell.');
      const points=Array.from({length:128},(_,i)=>{
        const t=2*Math.PI*i/128;
        return [(x+r*Math.cos(t))/periodX,(y+r*Math.sin(t))/periodY];
      });
      rings.push({points,material:materials.get(name),circle:{x,y,r}});
      continue;
    }
    if(tokens.length<3) fail('Each contour needs at least three x,y vertices.');
    const points=tokens.map(token=>{
      const pair=token.split(','),[x,y]=pair.map(Number);
      if(pair.length!==2||pair.includes('')||!(x>=0&&x<=periodX&&y>=0&&y<=periodY))
        fail('Vertex '+token+' is outside the layer or unit cell.');
      xs.add(x/periodX);
      return [x/periodX,y/periodY];
    });
    let area=0;
    for(let i=0;i<points.length;i++){
      const [x,y]=points[i],[a,b]=points[(i+1)%points.length];
      area+=x*b-y*a;
    }
    if(!area) fail('The polygon has zero area.');
    rings.push({points,material:materials.get(name)});
  }
  if(rings.length>1&&rings.some(v=>v.circle))throw Error('An analytic circle must occupy its own layer. Use polygons for combined contours.');
  return {rings,materials,edges:[...xs].sort((a,b)=>a-b)};
}

export function intervals(rings,x){
  let segments=[];
  for(const {points,material} of rings){
    const hits=[];
    for(let i=0;i<points.length;i++){
      const [a,b]=points[i],[c,d]=points[(i+1)%points.length];
      if((a>x)!==(c>x)) hits.push((b+(x-a)*(d-b)/(c-a)));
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

export function materialColor(name){
  let hash=0;
  for(const c of name) hash=(hash*31+c.codePointAt(0))%360;
  return 'hsl('+((hash*137)%360)+' 70% 65%)';
}
