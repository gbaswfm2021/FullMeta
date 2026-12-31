import test from 'node:test';
import assert from 'node:assert/strict';
import {dimensions,fromLength,units} from '../js/dimensions.js';
import {direction,layerSize} from '../js/geometry-diagram.js';
const profile={branch:3,catalog:[{ui:{name:'Maxwell',group:'optics',period:['mul','period',1e-6]}}]};
const model={study:{activeWave:'Maxwell'},optics:{period:1.5,periodY:1.23}};
const path=['model','layers',0];
const rect={shape:'Rectangle',fill:.45,fillY:.6,ratio:4/15};
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-10, a+' vs '+b);

test('Rectangle uses independent periods for widths and Px for thickness',()=>{
  const [x,y,z]=dimensions(profile,model,path,rect);
  const size=layerSize(rect,1500,1230);
  close(size.x,675);close(size.y,738);close(size.z,400);
  close(fromLength(x,720,'nm'),.48);
  close(fromLength(y,.738,'µm'),.6);
  close(fromLength(z,400,'nm'),rect.ratio);
});
test('Circle uses the smaller period regardless of which axis is shorter',()=>{
  for(const [period,periodY] of [[1.5,1.23],[1.23,1.5]]){
    const layer={...rect,shape:'Circle'};
    const [diameter,thickness]=dimensions(profile,{...model,optics:{period,periodY}},path,layer);
    const s=layerSize(layer,period*1000,periodY*1000);
    close(s.x,553.5);close(s.y,s.x);
    close(fromLength(diameter,615,'nm'),.5);
    close(fromLength(thickness,period/2,'µm'),.5);
    assert.throws(()=>fromLength(diameter,1231,'nm'));
  }
});
test('Unit changes round-trip and disallow invalid sizes',()=>{
  for(const field of dimensions(profile,model,path,rect)){
    for(const [unit,scale] of Object.entries(units))close(fromLength(field,field.value*field.scale/scale,unit),field.value);
    for(const v of ['',-1,Infinity,'abc'])assert.throws(()=>fromLength(field,v,'nm'));
  }
  assert.throws(()=>fromLength(dimensions(profile,model,path,rect)[2],0,'nm'));
});
test('Acoustic strip uses a lateral period and physical depth',()=>{
  const [width,depth]=dimensions({branch:1},{cell:{period:.15}},path,{shape:'Strip',depth:.04,fill:.5});
  close(fromLength(width,60,'mm'),.4);
  close(fromLength(depth,55,'mm'),.055);
});
test('Expression-linked values are not replaced by literal dimensions',()=>{
  const fields=dimensions({branch:0},{},['model','customGeometry'],{periodUm:{expression:'p/2'},periodYUm:{expression:'0.8'}});
  assert.deepEqual(fields.map(f=>f.key),['periodYUm']);
});
test('Signed incidence, azimuth and dedicated acoustic normal follow solver coordinates',()=>{
  for(const a of [-75,-25,0,33,85]){
    const [x,y,z]=direction(a,90);
    close(x,0);close(y,Math.sin(a*Math.PI/180));close(z,Math.cos(a*Math.PI/180));
    close(Math.hypot(...direction(a,41)),1);
    const [u,v,t]=direction(a,0,true);
    close(u,z);close(v,y);close(t,0);
  }
});
