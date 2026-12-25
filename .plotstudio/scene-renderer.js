import {composeGraphics,objectKey} from './graphics.js';
import {linkInstances,route} from './scene-instances.js';
import {origin} from './drawings.js';
import {numbers, raster} from './scene-data.js';
import {node, label, line, box, ticks, makePanel, pen, marker, drawCurve, drawObject} from './scene-svg.js';

function attached(item,panels,page){
  const [u,v]=numbers(item.anchorPoint||'0.5,1',2);
  const [x,y,w,h]=panels.get(item.attachTo).rect;
  return [x+u*w+(+item.dx||0),y+(1-v)*h-(+item.dy||0)];
}
function legend(root,id,p,d,page,panels){
  if(!d.legend || !p?.series.length || d.visible===false)return;
  const [left,top,width,height]=p.rect;
  const font=d.legendSize||page.fontSize*page.legendRatio;
  const gap=font*.55, stride=font*1.48, sample=font*2;
  const ctx=document.createElement('canvas').getContext('2d');
  ctx.font=font+'px "'+page.family+'"';
  const cols=Math.min(p.series.length,Math.max(1,Math.floor(d.columns||1)));
  const rows=Math.ceil(p.series.length/cols);
  const cell=sample+gap*3+Math.max(...p.series.map(l=>ctx.measureText(l.label).width));
  const w=cols*cell, h=rows*stride+gap;
  let loc=d.legend;
  if(loc==='best'){
    const score=corner=>p.series.reduce((sum,l)=>sum+(l.xy||[]).filter(pt=>pt &&
      (corner.includes('left')?p.X(pt[0])-left:left+width-p.X(pt[0]))<w+gap &&
      (corner.includes('upper')?p.Y(pt[1])-top:top+height-p.Y(pt[1]))<h+gap).length,0);
    loc=['upper right','upper left','lower left','lower right'].sort((a,b)=>score(a)-score(b))[0];
  }
  let x=left+(loc.includes('left')?gap:loc.includes('right')?width-w-gap:(width-w)/2);
  let y=top+(loc.includes('upper')?gap:loc.includes('lower')?height-h-gap:(height-h)/2);
  if(loc==='outside')x=left+width+gap;
  if(d.attachTo){
    const [a,b]=attached(d,panels,page);x=a-w/2;y=b-h/2;
  }else if(loc==='custom'||loc==='page'){
    const [a,b]=numbers(d.anchor,2);
    x=(loc==='page'?a*page.W:left+a*width)-w/2;
    y=(loc==='page'?(1-b)*page.H:top+(1-b)*height)-h/2;
  }
  const el=node(root,'g',{id,transform:'translate('+x+' '+y+')'});
  box(el,[0,0,w,h],d.legendFrame?'white':'transparent',{stroke:d.legendFrame?'#bbb':'none','stroke-width':.5,rx:1});
  const legendGroup=el;
  legendGroup.dataset.role='legend';
  legendGroup.dataset.panel=d.panel||d.symbol||'';
  legendGroup.dataset.object='D/'+objectKey(d);
  p.series.forEach((l,i)=>{
    const el=node(legendGroup,'g',{'data-role':'legend-entry','aria-label':l.label,
      'data-object':legendGroup.dataset.object+'/entry/'+objectKey(l)});
    const u=Math.floor(i/rows)*cell+gap,v=(i%rows+.5)*stride+gap/2;
    if(l.kind==='bars')box(el,[u,v-font*.35,sample,font*.7],l.color);
    else if(l.kind!=='points')line(el,u,v,u+sample,v,l.color,l.width,pen(l));
    if(l.kind==='points'||l.marker)marker(el,u+sample/2,v,l);
    label(el,u+sample+gap,v+font*.34,l.label,font,{'text-anchor':'start','data-part':objectKey(l)});
  });
}

function colorbar(root,id,d,image,page,panels){
  if(!image)return;
  const [u,v,a,b]=numbers(d.colorbar,4);
  const w=a*page.W,h=b*page.H;
  const [x,y]=d.attachTo?attached(d,panels,page):[u*page.W,(1-v)*page.H];
  const wide=d.orientation==='horizontal'||(!d.orientation||d.orientation==='auto')&&w>h;
  const el=node(root,'g',{id,transform:'translate('+x+' '+(y-h)+')'});
  el.dataset.role='colorbar';
  const grad=node(node(el,'defs'),'linearGradient',{id:id+'Gradient',x1:0,y1:wide?0:1,x2:wide?1:0,y2:0});
  image.colors.forEach((color,j)=>node(grad,'stop',{offset:j/255,'stop-color':'rgb('+color.slice(0,3).join(',')+')'}));
  box(el,[0,0,w,h],'url(#'+id+'Gradient)',{stroke:page.ink,'stroke-width':page.axisWidth});
  const {lo,hi}=image;
  for(const t of d.ticks?numbers(d.ticks):ticks(lo,hi)){
    if(t<lo||t>hi) continue;
    const f=(t-lo)/(hi-lo),tx=wide?f*w:w,ty=wide?h:(1-f)*h;
    line(el,tx,ty,tx+(wide?0:3),ty+(wide?3:0),page.ink,.5);
    label(el,tx+(wide?0:5),ty+(wide?12:2.5),t,page.fontSize*page.tickRatio,{'text-anchor':wide?'middle':'start'});
  }
  if(d.label)label(el,wide?w/2:0,wide?h+24:0,d.label,page.fontSize,{transform:wide?null:'translate('+(w+30)+' '+h/2+') rotate(-90)'});
}

// Build the whole scene detached. Keep the last good view if a formula,
// missing dataset or unsupported primitive requires server preparation.
export function composeFigure(m,scene,result){
  if(scene.project)m=scene.project(m);
  const config=m.page[0];
  const page={...config,...(config.styleFile?result.publication:{}),W:config.width*72,H:config.height*72};
  const {W,H}=page;
  const svg=node(null,'svg',{viewBox:'0 0 '+W+' '+H,'data-renderer':'scene',fill:page.ink,'font-family':page.family+', sans-serif','font-size':page.fontSize});
  const root=node(svg,'g',{id:'figure_1','data-role':'figure','data-project':config.id});
  box(root,[0,0,W,H],'white');
  const panels3d=[],panels=new Map(),images=new Map(),boxes=Object.create(null),probes={};
  const sheet={X:u=>u*W,Y:v=>(1-v)*H,objects:root,series:[]};
  const numbered=m.panels.filter(p=>!p.skipLabel&&p.visible!==false);
  if(page.labelFormat&&['Rows','Columns'].includes(page.labelOrder)){
    const pos=p=>{const [x,y,,h]=numbers(p.rect,4);return [x,-y-h]};
    const j=page.labelOrder==='Rows'?1:0;
    numbered.sort((a,b)=>Math.round(pos(a)[j]*1e4)-Math.round(pos(b)[j]*1e4)||pos(a)[1-j]-pos(b)[1-j]);
  }
  m.panels.forEach((p,i)=>{
    if(p.visible===false)return;
    const [x,y,w,h]=numbers(p.rect,4);
    const rect=[x*W,(1-y-h)*H,w*W,h*H];
    const initial=scene.original[p.symbol];
    const values=['xlim','ylim'].map((key,j)=>p[key]?numbers(p[key],2):initial?.[1+j]||[0,1]);
    if(p.equal){
      const span=([a,b],log)=>Math.abs(log?Math.log10(b/a):b-a);
      const ratio=span(values[0],p.logX)/span(values[1],p.logY);
      const width=Math.min(rect[2],rect[3]*ratio),height=width/ratio;
      rect[0]+=(rect[2]-width)/2;rect[1]+=(rect[3]-height)/2;
      rect[2]=width;rect[3]=height;
    }
    boxes[p.symbol]=[rect,...values];
    let prefix='';
    if(page.labelFormat&&!p.skipLabel){
      const n=numbered.indexOf(p);
      prefix=page.labelFormat.replace(/[aA1]/g,t=>t==='1'?String(n+1):String.fromCharCode(t.charCodeAt(0)+n%26)+(n<26?'':String(Math.floor(n/26)+1)));
      if(!page.labelPosition||page.labelPosition==='Title'){
        p={...p,title:prefix+(p.title?'  '+p.title.replace(/^\([A-Za-z0-9]+\) +/,''):'')};
        prefix='';
      }
    }
    const panel=makePanel(root,i,p,rect,values,page);
    panels.set(p.symbol,panel);
    if(p.panelType==='3D'){
      const slot='psView'+i;
      node(panel.objects,'g',{id:slot});
      panels3d.push({id:p.id,name:p.name,path:p.glbFile,projection:p.projection3d,
        pose:p.camera3d||'',rect,slot});
    }
    if(prefix){
      const right=page.labelPosition==='Upper right';
      label(panel.group,rect[0]+(right ? .98 : .02)*rect[2],rect[1]+page.fontSize+rect[3]*.02,prefix,page.fontSize,{'text-anchor':right?'end':'start','font-weight':'bold','data-part':'prefix'});
    }
  });
  m.layers.forEach((layer,i)=>{
    if(layer.visible===false)return;
    if(layer.kind==='drawingGroup')return;
    const l={...layer,color:layer.color||page.ink};
    if(l.usePublication){
      if(l.kind==='text')Object.assign(l,{color:page.annotationInk,fontSize:page.annotationSize});
      else if(['field','map'].includes(l.kind))l.palette=page.defaultPalette;
      else Object.assign(l,{color:page.drawingInk,width:page.drawingWidth});
    }
    if(l.inheritLine)Object.assign(l,{color:page.lineColor,width:page.lineWidth,size:page.markerSize});
    if(l.kind==='connector'){
      const points=route(l,m.layers,origin,numbers);
      if(!points)return;
      Object.assign(l,points,{parentGroup:''});
    }
    if(l.parentGroup){
      const pos=origin(l,m.layers);
      for(let group=l;group.parentGroup;){
        group=m.layers.find(t=>t.id===group.parentGroup);
        if(group.visible===false)return;
      }
      for(const key of ['x','y'])l[key]=numbers(l[key]).map(v=>pos[key]+pos.s*v);
      for(const key of ['boxWidth','boxHeight','inset','radius','width'])if(l[key])l[key]*=pos.s;
      if(l.kind==='circle')l.z*=pos.s;
      l.fontSize=(l.fontSize||page.fontSize)*pos.s;
    }
    const p=l.panel==='page'||l.attachTo?sheet:panels.get(l.panel);
    if(!p)return;
    const data=scene.get(layer);
    const key=layer._key||i+'s0';
    const el=node(p.objects,'g',{id:'psL'+i+'s0a0','clip-path':data?.points||data?.paths||data?.values||data?.png?p.clip:null,opacity:l.opacity});
    if(data?.probe){
      const panel=m.panels.find(o=>o.symbol===l.panel);
      const [x0,x1]=p.limits[0],[y0,y1]=p.limits[1];
      probes[key]={...data.probe,gridValues:data.values,limits:[x0,x1,y0,y1],logX:!!panel.logX,logY:!!panel.logY};
    }
    if(data?.faces){
      const fills=(l.fill||l.color).split(',');
      data.faces.forEach((face,j)=>node(el,'polygon',{...pen(l),fill:fills[j%fills.length],
        points:face.map(([x,y])=>p.X(x)+','+p.Y(y)).join(' ')}));
    }else if(data?.paths){
      const colors=l.color.split(',');
      data.paths.forEach((paths,j)=>{
        const d=paths.map(path=>path.map(([x,y],k)=>(k?'L':'M')+p.X(x)+' '+p.Y(y)).join('')).join('');
        node(el,'path',{d,...pen(l),stroke:colors[j%colors.length]});
      });
    }else if(data?.png){
      const [rows,cols]=data.shape;
      const scale=Math.min(l.boxWidth/cols,l.boxHeight/rows);
      const w=l.keepAspect?scale*cols:l.boxWidth,h=l.keepAspect?scale*rows:l.boxHeight;
      const x=+l.x,y=+l.y;
      node(el,'image',{href:'data:image/png;base64,'+data.png,x:p.X(x),y:p.Y(y+h),width:p.X(x+w)-p.X(x),height:p.Y(y)-p.Y(y+h),preserveAspectRatio:'none'});
    }else if(data?.points){
      drawCurve(el,p,{...l,xy:data.points},data.points);
    }else if(data?.values){
      const scale=m.decorations.find(d=>d.kind==='scale' && d.symbol===l.scaleRef)||l;
      const image=raster(scale,data);
      images.set(l.scaleRef,image);
      const [a,b,c,d]=data.extent;
      const left=p.X(a),right=p.X(b),top=p.Y(d),bottom=p.Y(c);
      node(el,'image',{x:0,y:0,width:1,height:1,transform:'matrix('+(right-left)+' 0 0 '+(bottom-top)+' '+left+' '+top+')',preserveAspectRatio:'none',href:image.url,'image-rendering':l.interpolation==='nearest'?'pixelated':'auto'});
    }else{
      if(l.attachTo){const [x,y]=attached(l,panels,page);l.x=x/W;l.y=1-y/H}
      drawObject(el,p,l,page);
    }
  });
  const decorated=new Set();
  m.decorations.forEach((d,i)=>{
    if(d.visible===false)return;
    if(d.kind==='legend'){
      decorated.add(d.panel);
      legend(root,'psD'+i,panels.get(d.panel),d,page,panels);
    }else if(d.kind==='bar')colorbar(root,'psD'+i,d,images.get(d.scaleRef),page,panels);
  });
  m.panels.forEach((p,i)=>{
    if(!decorated.has(p.symbol))legend(root,'legend'+i,panels.get(p.symbol),p,page,panels);
  });
  composeGraphics(svg,m);
  if(scene.project)linkInstances(svg,m);
  return {svg,boxes,probes,panels3d};
}

// Compose a clean copy: no editor guides, selection filters or focus zoom.
function publicationSvg(m,scene,result){
  const pg=m.page[0], {svg}=composeFigure(m,scene,result);
  const w=pg.width*72,h=pg.height*72;
  svg.setAttribute('width',w+'pt');
  svg.setAttribute('height',h+'pt');
  return svg;
}
export function svgSnapshot(m,svg){
    svg.setAttribute('width',m.page[0].width*72+'pt');
    svg.setAttribute('height',m.page[0].height*72+'pt');
    // Keep the live editor's attributes in memory only.
    svg=svg.cloneNode(true);
    let image=0;
    for(const el of [svg,...svg.querySelectorAll('*')]){
      for(const key of Object.keys(el.dataset))delete el.dataset[key];
      if(el.localName==='image')el.id='image-'+(++image);
    }
    return new XMLSerializer().serializeToString(svg);
}
export async function figureFile(m,scene,result,format,xml){
  const pg=m.page[0];
  const canvas=document.createElement('canvas');
  const width=Math.round(pg.width*pg.dpi),height=Math.round(pg.height*pg.dpi);
  if(width*height>40000000 || Math.max(width,height)>14000)throw Error('Reduce the page size or DPI for PNG export');
  canvas.width=width;canvas.height=height;
  const blob=new Blob([xml||new XMLSerializer().serializeToString(publicationSvg(m,scene,result))],{type:'image/svg+xml'});
  const source=new Image(),url=URL.createObjectURL(blob);
  try{
    source.src=url;
    await source.decode();
    canvas.getContext('2d').drawImage(source,0,0,width,height);
    return await new Promise((resolve,reject)=>canvas.toBlob(file=>file?resolve(file):reject(Error('PNG encoding failed'))));
  }finally{URL.revokeObjectURL(url)}
}

// Print only the embedded artwork. Image mode keeps saved SVG data inert.
export async function printFigure(xml){
  const root=new DOMParser().parseFromString(xml,'image/svg+xml').documentElement;
  if(root.localName!=='svg')throw Error('Invalid SVG.');
  const {width,height}=root.viewBox.baseVal;
  if(!(width>0&&height>0))throw Error('Invalid SVG page size.');
  const frame=document.createElement('iframe');
  frame.style.cssText='position:fixed;left:-10000px;top:0;width:'+width+'pt;height:'+height+'pt;border:0';
  document.body.append(frame);
  const win=frame.contentWindow;
  const doc=win.document,style=doc.createElement('style');
  const size=width+'pt '+height+'pt';
  style.textContent='@page{size:'+size+';margin:0}html,body{margin:0;padding:0}img{display:block;width:'+width+'pt;height:'+height+'pt;print-color-adjust:exact}';
  doc.head.append(style);
  const image=doc.createElement('img');
  const url=URL.createObjectURL(new Blob([xml],{type:'image/svg+xml'}));
  image.src=url;
  doc.body.replaceChildren(image);
  const clean=()=>{URL.revokeObjectURL(url);frame.remove()};
  win.onafterprint=()=>setTimeout(clean,100);
  try{await image.decode();win.focus();win.print()}
  catch(error){clean();throw error}
}
