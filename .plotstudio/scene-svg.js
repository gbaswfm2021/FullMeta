import {numbers} from './scene-data.js';

const ns='http://www.w3.org/2000/svg';
export function node(parent,tag,attrs={}){
  const el=document.createElementNS(ns,tag);
  for(const [key,val] of Object.entries(attrs)){
    if(val==null) continue;
    if((key==='fill'||key==='stroke') && /url\s*\(/i.test(val) && !/^url\(#ps\w+\)$/.test(val))
      throw Error('Use a local colour');
    el.setAttribute(key,val);
  }
  parent?.append(el);
  return el;
}
export function label(parent,x,y,value,size,opts={}){
  const el=node(parent,'text',{x,y,'font-size':size,'text-anchor':'middle',...opts});
  el.style.whiteSpace='pre';
  const greek='alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega'.split(' ');
  const text=String(value??'').split('$').map((part,i)=>i%2?
    part.replace(/\\([a-zA-Z]+)/g,(token,key)=>{
      const symbols={langle:'⟨',rangle:'⟩',times:'×',pm:'±',cdot:'⋅',leq:'≤',geq:'≥',infty:'∞'};
      if(Object.hasOwn(symbols,key))return symbols[key];
      const j=greek.indexOf(key.toLowerCase());
      return j<0?token:String.fromCodePoint((key[0]===key[0].toLowerCase()?945:913)+j+(j>=17?1:0));
    }).replace(/\\tilde\{([^}]+)\}/g,'$1\u0303').replace(/\\overline\{([^}]+)\}/g,(_,v)=>Array.from(v,c=>c+'\u0305').join('')):part.replaceAll('\\n','\n')).join('$');
  const lines=text.split('\n');
  lines.forEach((line,i)=>{
    // Plain text and simple math spans. Never inject markup from the document.
    const span=node(el,'tspan',{x,dy:i?size*1.17:0});
    for(const [j,s] of line.split('$').entries()){
      if(j%2===0){span.append(document.createTextNode(s));continue}
      for(const match of s.matchAll(/\\mathrm\{([^}]*)\}|\\,|([_^])(?:\{([^}]*)\}|(.))|([a-zA-Z]+)|./g)){
        const [token,roman,script,group,char,letters]=match;
        const attrs=script?{'baseline-shift':script==='_'?'sub':'super','font-size':'72%'}:{'font-style':letters?'italic':'normal'};
        node(span,'tspan',attrs).textContent=roman??group??char??(token==='\\,'?'\u2009':token);
      }
    }
  });
  return el;
}
export const line=(parent,x1,y1,x2,y2,stroke,width,attrs={})=>
  node(parent,'line',{x1,y1,x2,y2,stroke,'stroke-width':width,...attrs});
export const box=(parent,[x,y,width,height],fill,attrs={})=>
  node(parent,'rect',{x,y,width,height,fill,...attrs});

export function ticks(lo,hi,count=5,log=false){
  const min=Math.min(lo,hi),max=Math.max(lo,hi);
  if(log){
    const values=[];
    for(let i=Math.ceil(Math.log10(min));i<=Math.floor(Math.log10(max));i++) values.push(10**i);
    if(values.length>1) return values;
  }
  const raw=(max-min)/count;
  const power=10**Math.floor(Math.log10(raw));
  const step=power*[1,2,2.5,5,10].find(v=>v>=raw/power);
  const start=Math.ceil(min/step-1e-9);
  const values=[];
  for(let i=0;i<=count+2;i++){
    const v=(start+i)*step;
    if(v>max+step*1e-9)break;
    values.push(+v.toPrecision(10));
  }
  return values;
}
function projection([lo,hi],start,length,log){
  if(lo===hi || ![lo,hi].every(Number.isFinite) || (log&&Math.min(lo,hi)<=0)) throw Error('Check axis limits');
  const f=log?Math.log: Number;
  return v=>start+length*(f(v)-f(lo))/(f(hi)-f(lo));
}
export function makePanel(parent,i,p,rect,limits,page){
  const [x,y,w,h]=rect;
  if(!(w>0&&h>0))throw Error('Panel size must be positive');
  const group=node(parent,'g',{id:'psP'+i});
  box(node(group,'g',{id:'patch_'+i}),rect,p.background||'white');
  const X=projection(limits[0],x,w,p.logX), Y=projection(limits[1],y+h,-h,p.logY);
  const clip='psClip'+i;
  box(node(group,'clipPath',{id:clip}),rect,'white');
  const grid=node(group,'g',{'data-role':'grid','data-grid':p.grid?'on':'off'});
  const objects=node(group,'g',{'data-role':'plots'});
  const ink=page.ink, size=page.fontSize,small=size*page.tickRatio;
  if(p.frame!=='off'){
    for(const axis of ['x','y']){
      const horizontal=axis==='x', scale=horizontal?X:Y;
      const g=node(group,'g',{id:'ps'+axis.toUpperCase()+i});
      const [lo,hi]=limits[horizontal?0:1];
      const values=p[axis+'ticks']?numbers(p[axis+'ticks']):ticks(lo,hi,Math.max(2,Math.min(10,Math.floor((horizontal?w:h)/(small*(horizontal?5:2.6))))),horizontal?p.logX:p.logY);
      const categories=p[axis+'ticklabels']?JSON.parse(p[axis+'ticklabels'].replaceAll("'",'"')):[];
      const visible=values.filter(v=>v>=Math.min(lo,hi)&&v<=Math.max(lo,hi));
      let maxLen=0;
      values.forEach((v,j)=>{
        if(!visible.includes(v))return;
        const at=scale(v), t=String(categories[j]??v).replace(/^-/,'−');
        maxLen=Math.max(maxLen,t.length);
        if(horizontal){
          if(p.grid)line(grid,at,y,at,y+h,page.gridColor,.45);
          line(g,at,y+h,at,y+h+3,ink,page.axisWidth);
          label(g,at,y+h+6+small*.8,t,small,{'data-part':'tick'+v});
        }else{
          if(p.grid)line(grid,x,at,x+w,at,page.gridColor,.45);
          line(g,x-3,at,x,at,ink,page.axisWidth);
          label(g,x-6,at+small*.34,t,small,{'text-anchor':'end','data-part':'tick'+v});
        }
      });
      const title=p[axis+'label'];
      if(title){
        if(horizontal) label(g,x+w/2,y+h+(visible.length?small+10:3)+size,title,size,{'data-part':'title'});
        else{
          const tx=x-(visible.length?small*.62*maxLen+10:3),ty=y+h/2;
          label(g,tx,ty,title,size,{'data-part':'title',transform:'rotate(-90 '+tx+' '+ty+')'});
        }
      }
    }
    if(p.frame==='box')box(group,rect,'none',{stroke:ink,'stroke-width':page.axisWidth,'pointer-events':'none'});
    else {
      line(group,x,y,x,y+h,ink,page.axisWidth);
      line(group,x,y+h,x+w,y+h,ink,page.axisWidth);
    }
  }
  if(p.title)label(group,x,y-6,p.title,size*page.titleRatio,{id:'psT'+i,'text-anchor':'start','font-weight':(page.labelWeight||page.headingWeight||'bold').toLowerCase()});
  return {X,Y,group,objects,rect,clip:'url(#'+clip+')',limits,series:[]};
}

export const pen=l=>({stroke:l.color,'stroke-width':l.width??1,'stroke-dasharray':({'--':'5 3',':':'1 2','-.':'5 2 1 2'})[l.style],fill:'none'});
export function marker(el,x,y,l){
  const r=(l.size||4)/2,attrs={...pen(l),fill:l.fill||l.color};
  switch(l.marker){
    case 's':return box(el,[x-r,y-r,r*2,r*2],attrs.fill,attrs);
    case 'D':case 'd':return node(el,'polygon',{points:[x,y-r,x+r,y,x,y+r,x-r,y].join(' '),...attrs});
    case '^':case 'v':{const d=l.marker==='v'?-r:r;return node(el,'polygon',{points:[x-r,y+d,x,y-d,x+r,y+d].join(' '),...attrs})}
    case '+':case 'x':return node(el,'path',{d:'M'+(x-r)+' '+y+'h'+r*2+'M'+x+' '+(y-r)+'v'+r*2,transform:l.marker==='x'?'rotate(45 '+x+' '+y+')':null,...pen(l)});
    default:return node(el,'circle',{cx:x,cy:y,r,...attrs});
  }
}
export function drawCurve(el,p,l,points){
  const {X,Y}=p;
  let path='',last=false;
  for(const point of points){
    if(!point){last=false;continue}
    const [a,b]=point,x=X(a),y=Y(b);
    if(!Number.isFinite(x+y)){last=false;continue}
    if(l.kind==='bars'){
      const w=l.width||.36,center=a+((l.group||1)-((l.groups||1)+1)/2)*(w+(l.gap||0));
      box(el,[Math.min(X(center-w/2),X(center+w/2)),Math.min(y,Y(0)),Math.abs(X(center+w/2)-X(center-w/2)),Math.abs(y-Y(0))],l.color);
      continue;
    }
    if(l.kind!=='points' && l.style!=='none'){
      path+=!last?'M'+x+' '+y:l.kind==='step'?'H'+x+'V'+y:'L'+x+' '+y;
      last=true;
    }
    if(l.kind==='points'||l.marker)marker(el,x,y,l);
  }
  if(path)el.prepend(node(null,'path',{d:path,...pen(l),'stroke-linejoin':'round'}));
  if(l.label)p.series.push(l);
}

export function drawObject(el,{X,Y},l,page){
  const x=numbers(l.x).map(X), y=numbers(l.y).map(Y);
  const a=x[0],b=y[0],c=l.color||page.ink,fill=l.fill||c;
  const attrs={'text-anchor':({left:'start',right:'end'})[l.align]||'middle','dominant-baseline':'central',fill:c,'font-weight':l.bold?'bold':'normal'};
  if(!Number.isFinite(a+b))throw Error('Check drawing coordinates');
  switch(l.kind){
    case 'text':{
      const size=l.fontSize||page.fontSize;
      const lines=String(l.label||'').split('$').filter((_,i)=>i%2===0).join('').replaceAll('\\n','\n').split('\n');
      label(el,a,b-(lines.length-1)*size*.585,l.label,size,attrs);
      break;
    }
    case 'rectangle':{
      const w=Math.abs(X(l.boxWidth)-X(0)),h=Math.abs(Y(l.boxHeight)-Y(0));
      box(el,[a,b-h,w,h],fill,{...pen(l),fill,rx:Math.abs(X(l.radius||0)-X(0))});
      if(l.label){
        const size=l.fontSize||page.fontSize;
        const lines=l.label.split('\n').length;
        const pad=Math.abs(X(l.inset||0)-X(0));
        const tx=l.align==='left'?a+pad:l.align==='right'?a+w-pad:a+w/2;
        const lineHeight=size*1.17;
        const ty=l.valign==='top'?b-h+pad+size*.5:l.valign==='bottom'?b-pad-size*.5-(lines-1)*lineHeight:b-h/2-(lines-1)*lineHeight/2;
        label(el,tx,ty,l.label,size,{...attrs,fill:l.textColor||page.ink,'font-family':l.monospace?'monospace':null});
      }
      break;
    }
    case 'polygon':node(el,'polygon',{points:x.map((v,j)=>v+','+y[j]).join(' '),...pen(l),fill});break;
    case 'circle':node(el,'ellipse',{cx:a,cy:b,rx:Math.abs(X(+l.z)-X(0)),ry:Math.abs(Y(+l.z)-Y(0)),...pen(l),fill});break;
    case 'vertical':for(const u of x)line(el,u,b,u,y[1],c,l.width,pen(l));break;
    case 'horizontal':for(const v of y)line(el,a,v,x[1],v,c,l.width,pen(l));break;
    case 'connector':
    case 'arrow':{
      const n=x.length-1;
      node(el,'polyline',{points:x.map((v,j)=>v+','+y[j]).join(' '),...pen(l)});
      function head(i,j){
        const angle=Math.atan2(y[i]-y[j],x[i]-x[j])*180/Math.PI;
        node(el,'path',{transform:'translate('+x[i]+' '+y[i]+') rotate('+angle+')',d:'M-5 -2L0 0L-5 2',stroke:c,'stroke-width':l.width,fill:!l.marker||l.marker.includes('|')?c:'none'});
      }
      if(!l.marker||l.marker.includes('>'))head(n,n-1);
      if(l.marker?.includes('<'))head(0,1);
      const j=Math.floor(n/2);
      if(l.label && l.kind==='connector')label(el,(x[j]+x[j+1])/2,(y[j]+y[j+1])/2-4,l.label,page.fontSize,attrs);
      else if(l.label)label(el,a,b,l.label,page.fontSize*.86,{...attrs,'dominant-baseline':'auto'});
    }
  }
}
