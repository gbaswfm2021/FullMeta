import {openSourceTable,openDatasetTable,datasetCases} from './source-table.js';
import {graphicsEditor} from './graphics.js';
import {prepareScene} from './scene-data.js'
import {createViews} from './webgl-view.js'
import {composeFigure,figureFile,svgSnapshot,printFigure} from './scene-renderer.js'
import {panelPreview} from './panel-preview.js';
import {duplicate,sync,detach,visual,propagate} from './composition.js'
import {shapes,inside,organise,handles} from './drawings.js';
import {createSchemaProjectPackage} from '@fullmeta/module/model-editor/widget.js';
import {activeModelSchema,activateModelSchema,loadModelSchema} from './schema-documents.js';
import {documentationViewerUrl} from '@fullmeta/module/documentation/documentation-markdown.js';
const workspace=new URL('../../',import.meta.url);
const kinds={line:'Line',points:'Points',step:'Step',bars:'Bars',area:'Filled area',error:'Error bars',histogram:'Histogram',field:'Field',contour:'Contour',map:'Map',image:'Image',connector:'Connector',drawingGroup:'Drawing group',rectangle:'Rectangle / text box',polygon:'Polygon',cuboid:'Cuboid',circle:'Circle',vertical:'Guide lines',arrow:'Arrow',text:'Text'};
kinds.junction='Junction';const drawingKinds=[...shapes,'junction']
const clone=structuredClone;
const fingerprint=value=>JSON.stringify(value,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const id=()=>crypto.randomUUID();
const gen=(tag,props={},...kids)=>{const el=document.createElement(tag);Object.assign(el,props);el.append(...kids);return el};
const button=(text,onclick,title=text)=>gen('button',{type:'button',textContent:text,title,onclick});
const field=(name,el,tip='')=>{el.setAttribute('aria-label',name);const row=gen('label',{className:'psrow',title:tip},gen('span',{textContent:name}),el);if(tip){const info=button('i',e=>{e.preventDefault();alert(tip)},tip);info.className='psinfo';row.append(info)}return row};
function menu(options,value,onchange){
 const input=gen('select',{onchange});
 for(const entry of options){const [k,v]=Array.isArray(entry)?entry:[entry,entry];input.add(new Option(v,k))}
 if(value!=null){if(![...input.options].some(o=>o.value===String(value)))input.add(new Option(value,value));input.value=value}
 return input;
}
const opts={legend:[['','Hidden'],'best','upper left','upper center','upper right','center left','center','center right','lower left','lower center','lower right','outside','custom',['page','Shared on page']],frame:['axes','box','off'],style:[['-','Solid  ━━━'],['--','Dashed  ━ ━'],[':','Dotted  ····'],['-.','Dash dot  ━ ·']],marker:[['','Default'],['o','● Circle'],['x','× Cross'],['+','+ Plus'],['s','■ Square'],['^','▲ Triangle'],['D','◆ Diamond'],['.','· Dot'],['*','★ Star']],align:['left','center','right'],interpolation:['bilinear','nearest','bicubic'],transform:[['','As entered'],['minimum','Running minimum'],['maximum','Running maximum'],['absolute','Magnitude'],['power','Magnitude squared'],['real','Real part'],['imag','Imaginary part'],['phase','Phase (degrees)'],['unwrap','Unwrapped phase']]};
const names={glbFile:'GLB file',projection3d:'3D projection',exportName:"Download name (optional)",derivedColumn:'New quantity',boundaryOnly:'Boundary only',spanAxis:'Span axis',relativeBox:'Follow box',monospace:'Monospace',drawingWidth:'Drawing width',drawingInk:'Drawing colour',defaultPalette:'Default palette',headingWeight:'Default heading weight',annotationSize:'Annotation font size',annotationInk:'Annotation colour',usePublication:'Publication appearance',rowsExpr:'Row numbers',contentRef:'Content',autoCases:'Automatic cases',parameterName:'Parameter column',sampleAnchor:'Anchor sample',labelX:'Label X',labelY:'Label Y',placementMode:'Label placement',labelWeight:'Heading weight',startX:'Start X offset',startY:'Start Y offset',endX:'End X offset',endY:'End Y offset',labelFormat:'Panel labels',labelOrder:'Label order',labelPosition:'Label position',skipLabel:'Skip panel label',panelType:'Panel type',imageCrop:'Crop pixels',keepAspect:'Preserve aspect ratio',indexed:'Indexed colour',fromBox:'Start object',toBox:'End object',startSide:'Start anchor',endSide:'End anchor',route:'Routing',parentGroup:'Drawing group',boxWidth:'Box width',boxHeight:'Box height',radius:'Corner radius',inset:'Text padding',textColor:'Text color',valign:'Vertical alignment',trim:'Trim margins',padding:'Padding (pt)',name:'Name',symbol:'Symbol',path:'File',expression:'Expression',unit:'Unit',width:'Width',height:'Height',fontSize:'Font size',dpi:'Resolution',ink:'Ink',filename:'Filename',cols:'Columns',hgap:'Horizontal gap',vgap:'Vertical gap',rect:'Position',xlabel:'X label',ylabel:'Y label',xlim:'X limits',ylim:'Y limits',xticks:'X ticks',yticks:'Y ticks',xticklabels:'X categories',yticklabels:'Y categories',logX:'Log X',logY:'Log Y',equal:'Equal scale',legendFrame:'Legend frame',legendSize:'Legend size',x:'X',y:'Y',z:'Z',colorbar:'Colorbar',first:'First row',last:'Last row',gap:'Bar gap',group:'Group index',groups:'Group count',wrap:'Break at jump',cases:'Sweep values',colors:'Sweep colors',sweep:'Sweep by',numberFormat:'Number format',size:'Marker size',cells:'Triangles',mirror:'Mirror Y',range:'Color limits',projection:'Projection',dimensions:'Dimensions'};
const tips={glbFile:'Path relative to this task folder. Drag to orbit, right drag to pan, scroll to zoom. Double-click to reset.',imageCrop:'[left, top, right, bottom] in original pixels from upper left.',indexed:'Use a 256 colour palette for compact graphics.',panelType:'Drawing panels start with hidden axes and page coordinates. Plot panels start with data axes.',parentGroup:'Coordinates are relative to the selected group origin.',boxWidth:'Width in local axis units. X and Y locate the lower left corner.',inset:'Inset in local axis units for edge-aligned text.',radius:'Corner radius in local units, up to half the shortest side.',scale:'Scale positions, dimensions, fonts and strokes around the group origin.',trim:'Fit the page to all visible artwork. The final page dimensions follow the content.',padding:'White border in points when trimming margins.',rect:'[left, bottom, width, height] as fractions from the lower left. Use Layout to arrange panels automatically.',path:'Choose a CSV, NPZ or JSON file under tasks.',expression:'Use source columns or earlier variables. Press F1 for examples.',x:'Pick a column, variable or enter an expression. Use [start,end] for an arrow.',y:'Choose numeric data or an expression. A text or circle layer uses a single coordinate.',z:'Field values, circle radius, error sizes, cuboid base or text value for {}.',cells:'Three zero-based node indices per triangle.',first:'Rows start at 1. Row selection is applied after sweep filtering.',last:'Inclusive. Zero includes the rest of the rows.',range:'[minimum, maximum]. Leave empty for automatic limits.',extent:'[xmin,xmax,ymin,ymax] in axis units.',dimensions:'[width,depth,height] about the X,Y centre.',sweep:'Choose a column with one value per sample. The same filter is applied to X and Y.',cases:'Example [50,100,125,140]. Leave empty for all distinct values.',colors:'Comma-separated colors, one per sweep case.',label:'Legend entry or annotation. Use {} for a sweep value or a formatted text value.',colorbar:'[left,bottom,width,height] in page fractions. Leave blank to hide.',group:'One-based position inside the group of bars.',palette:'Choose a palette or type comma-separated colors.',width:'Stroke in points, bar width in axis units, or page width in inches.',filename:'Export replaces the named PDF, SVG or PNG in this task folder.',wrap:'Break a line if adjacent values differ by more than this amount. Zero disables breaks.',anchor:'[x,y] in panel fractions, or page fractions for a shared legend.',fontSize:'Points. Zero inherits the page size on text layers.',symbol:'Unique identifier for use in expressions. Keep existing references in sync when renaming.'};
Object.assign(opts,{layoutMode:['Free','Grid','Custom grid','Nested'],direction:['Column','Row'],orientation:['auto','horizontal','vertical']})
Object.assign(names,{layoutMode:'Layout mode',columnWidths:'Column weights',rowHeights:'Row weights',scaleRef:'Color scale',styleRef:'Shared style',lines:'Line styles',labels:'Case labels',field:'Values column',nodes:'Coordinates',connectivity:'Connectivity',tags:'Domain tags',alias:'Field name',crop:'Crop rows, columns'})
Object.assign(names,{xExpr:'Horizontal coordinate',yExpr:'Vertical coordinate',previewField:'Preview quantity',rowKey:'Select by',rowValues:'Selected values',scaleRef:'Color scale'})
const types={selection:'Selection',mesh:'Mesh',matrix:'Matrix',table:'Table',derived:'Derived',legend:'Legend',scale:'Color scale',bar:'Colorbar'}
const publication={defaultPalette:'viridis',annotationInk:'#152f4c',annotationSize:0,drawingInk:'#186cc0',drawingWidth:1.1,headingWeight:'Bold',family:'DejaVu Sans',lineWidth:1.1,lineColor:'#186cc0',markerSize:4,axisWidth:.6,titleRatio:1.08,tickRatio:.86,legendRatio:.88,gridColor:'#dbe5ed'}
Object.assign(names,{sourceType:'Source type',studyId:'Study',artifact:'Result',styleFile:'Shared style file',family:'Font family',axisWidth:'Axis width',lineWidth:'Line width',lineColor:'Line color',markerSize:'Default marker size',titleRatio:'Title scale',tickRatio:'Tick scale',legendRatio:'Legend scale',gridColor:'Grid color',inheritLine:'Inherit line style',attachTo:'Attach to',anchorPoint:'Anchor point',dx:'Horizontal offset (pt)',dy:'Vertical offset (pt)',curveRef:'Reference plot',otherRef:'Second plot',caseValue:'Case value',startValue:'Start value',endValue:'End value',coordinate:'Curve coordinate',autoTable:'Create table',annotation:'Annotation'})
Object.assign(opts,{family:['DejaVu Sans','DejaVu Serif','DejaVu Sans Mono'],sourceType:[['File','File'],['Task','FullMeta task']],operation:['RMS','Mean','Minimum','Maximum','Integral'],weighting:['Area','Samples'],annotation:['First','Last','Complex coordinates','Projection','Case trajectories','Point','Value','Minimum','Maximum','Direction','Distance','Intersection'],anchorPoint:[['0.5,1','Top centre'],['0.5,0','Bottom centre'],['1,0.5','Right centre'],['0,0.5','Left centre'],['0.5,0.5','Centre'],['0,0','Bottom left'],['1,0','Bottom right'],['0,1','Top left'],['1,1','Top right']]})
const axes={X:['xlim','xticks','xticklabels','xlabel','logX'],Y:['ylim','yticks','yticklabels','ylabel','logY']}
const categories={Appearance:[...visual,'appearance','styleRef','marker','background','frame','grid','equal','align','bold','fontSize','textColor','radius','inset'],Axes:[...axes.X,...axes.Y],Scale:['range','palette','scaleRef','levels'],Dataset:['source','dataset','definition','rowKey','rowValues'],Expressions:['expression','x','y','z','quantity','domain','coordinate','condition'],Position:['x','y','rect','boxWidth','boxHeight','dx','dy','anchorPoint'],Annotations:['label','numberFormat','annotation','caseValue','startValue','endValue']}
const allowed=new Set(['label','dimensions','projection','extent','rowValues','numberFormat','coordinate','pinSide','pinX','pinY','labelWeight','labelPosition','skipLabel','indexed','keepAspect','legend','legendSize','legendFrame','columns','orientation','anchor','logX','logY','labelFormat','interpolation','style','contentRef','boxWidth','boxHeight','opacity','bold','xticklabels','yticklabels','gap','group','groups',...Object.values(categories).flat(),'visible','parentGroup','attachTo','panelType','sweep','inheritLine','wrap','first','last','transform','cases','colors','interpolation','size','marker','startSide','endSide','route','startX','startY','endX','endY','samples','mirror','style','fill','lineWidth','usePublication','opacity','weight','scale','width','height','title','unit','align','valign','column','ticks','textColor'])
const family=(k,o)=>k+'/'+(o.kind||'')
function inherited(doc,k,o){
 const type=family(k,o),rules=doc.page[0].rules||{}
 return {...rules[type],...rules[type+'@'+o.panel],...rules[type+'@'+o.parentGroup]}
}
function compact(doc){
 for(const k of ['layers','panels','decorations'])for(const o of doc[k]){
  const generated=o.name===autoLabel(o,doc,k)
  for(const [key,v] of Object.entries(inherited(doc,k,o)))if(o[key]===v)delete o[key]
  if(generated)delete o.name
 }
 return doc
}
function restore(doc){
 for(const k of ['layers','panels','decorations'])for(const o of doc[k]){
  const keys=inherited(doc,k,o)
  for(const [key,v] of Object.entries(keys))if(!(key in o))o[key]=v
 }
 for(const k of ['panels','layers','decorations'])for(const o of doc[k])o.name??=autoLabel(o,doc,k)
 return doc
}
function autoLabel(o,doc,k){
 const text=o.title||o.label||o.path?.split('/').pop()
 if(text&&text!=='{}')return String(text).replace(/\s+/g,' ').slice(0,55)
 const target=x=>doc.layers.find(v=>v.id===x)?.label||''
 const name=types[o.kind]||kinds[o.kind]||'Panel'
 return name+' '+(o.fromBox&&target(o.fromBox)&&target(o.toBox)?target(o.fromBox)+' → '+target(o.toBox):o.dataset||o.symbol||String(doc[k].findIndex(v=>v.id===o.id)+1))
}
function suggest(doc){
 const rules={},report=[]
 for(const k of ['panels','layers','decorations']){
  const groups=new Map()
  for(const o of doc[k]){
   for(const tag of ['',o.panel&&'@'+o.panel,o.parentGroup&&'@'+o.parentGroup].filter(x=>x!=null&&x!=='@')){
    const key=family(k,o)+tag
    if(!groups.has(key))groups.set(key,new Set())
    groups.get(key).add(o)
   }
  }
  for(const [type,set] of groups){
   const rows=[...set]
   if(rows.length<2)continue
   const values={},parent=rules[type.split('@')[0]]||{}
   let saving=0
   for(const key of Object.keys(rows[0])){
    if(!allowed.has(key)||['parentGroup','attachTo'].includes(key)||!rows.every(o=>key in o&&typeof o[key]!=='object'))continue
    const freq=new Map()
    for(const o of rows)freq.set(o[key],(freq.get(o[key])||0)+1)
    const [v,n]=[...freq].sort((a,b)=>b[1]-a[1])[0]
    if(n<2||n<= (freq.get(parent[key])||0)+1)continue
    values[key]=v;saving+=n-1-(freq.get(parent[key])||0)
   }
   if(saving){rules[type]=values;report.push([type,rows,values,saving])}
  }
 }
 return {rules,report}
}
function arrangeGroups(doc){
 for(const g of doc.layers.filter(o=>o.packMode&&o.packMode!=='Free')){
  const rows=doc.layers.filter(o=>o.parentGroup===g.id&&o.visible!==false&&'boxWidth'in o)
  if(!rows.length)continue
  const w=Math.max(...rows.map(o=>o.boxWidth)),h=Math.max(...rows.map(o=>o.boxHeight)),gap=g.packGap??0
  let x=0,y=0,rowH=0
  rows.forEach((o,i)=>{
   if(g.uniformWidth)o.boxWidth=w
   if(g.uniformHeight)o.boxHeight=h
   if(g.packMode==='Flow'&&x&&x+o.boxWidth>g.packSpan){x=0;y-=rowH+gap;rowH=0}
   if(g.packMode==='Grid'){x=i%g.packColumns*(w+gap);y=-Math.floor(i/g.packColumns)*(h+gap)}
   o.x=String(x);o.y=String(y)
   if(g.packMode==='Vertical')y-=o.boxHeight+gap
   if(['Horizontal','Flow'].includes(g.packMode))x+=o.boxWidth+gap
   rowH=Math.max(rowH,o.boxHeight)
  })
 }
}


function pack(doc){
 const m=clone(doc),pg=m.page[0]
 pg.publication={}
 for(const key of Object.keys(publication)){pg.publication[key]=pg[key];delete pg[key]}
 pg.layout=JSON.parse(pg.layoutRows).map(([item,parent,type,weight,gap,start,end])=>({item,parent,type,weight:+weight,gap:+gap,start:+start,end:+end}))
 delete pg.layoutRows
 for(const o of [...m.definitions,...m.datasets]){
  o.fields=JSON.parse(o.quantities||'[]').map(([name,expression])=>({name,expression}));delete o.quantities
 }
 for(const l of m.layers)if(l.styleRef)for(const key of ['colors','cases','style','color','label'])delete l[key]
 return compact(m)
}
function unpack(input){
 const {scene:stored,svg:legacy,...page}=input.page[0]
 const m=restore(clone({...input,page:[page]})),pg=m.page[0]
 Object.assign(pg,publication,pg.publication||{});delete pg.publication
 pg.layoutRows=JSON.stringify((pg.layout||[]).map(r=>[r.item,r.parent,r.type,r.weight,r.gap,r.start,r.end].map(String)));delete pg.layout
 m.definitions??=[];m.evaluations??=[]
 for(const o of [...m.datasets,...m.definitions]){o.quantities=JSON.stringify((o.fields||[]).map(f=>[f.name,f.expression]));delete o.fields}
 return m
}

Object.assign(kinds,{callout:'Curve annotation',horizontal:'Horizontal guide'})
function extra(k,t){
 if(k==='definitions')return {symbol:'common',quantities:'[]'}
 if(k==='evaluations')return {symbol:'result',dataset:'',quantity:'',domain:'',operation:'RMS',weighting:'Area',unit:''}
 const attachment={attachTo:'',anchorPoint:'0.5,1',dx:0,dy:0}
 if(k==='datasets'&&t==='selection')return {kind:t,symbol:'selection',source:'',quantity:'',domain:'',unit:'',condition:'',rowsExpr:'',crop:'',quantities:'[]'}
 if(k==='styles'&&t==='sweep')return {...extra('styles'),dataset:'',parameterName:'',unit:'',autoCases:true,ordering:'Ascending'}
 if(k==='datasets')return {kind:t,symbol:t,source:'',definition:'',quantities:'[]',...({mesh:{xExpr:'x',yExpr:'y',previewField:'',nodes:'',connectivity:'',tags:'',domain:'',field:'',alias:'T'},matrix:{field:'',rows:1,cols:1,crop:''},derived:{condition:'',expression:''}}[t])}
 if(k==='styles'&&t==='appearance')return {symbol:'look',values:{color:'#186cc0',width:1.1}};
 if(k==='styles')return {symbol:'series',series:[{value:0,color:'#536373',line:'--',label:'{}'}]}
 if(k==='decorations')return t==='legend'?{kind:t,...attachment,panel:'',legend:'best',anchor:'[.5,.96]',columns:1,legendSize:0,legendFrame:false}:t==='scale'?{kind:t,symbol:'scale',palette:'viridis',range:'[0,1]',unit:''}:{kind:t,...attachment,scaleRef:'',orientation:'auto',visible:true,colorbar:'[.93,.15,.015,.7]',ticks:'',label:''}
}
function groupFields(form){
 const groups=new Map()
 let section
 for(const row of [...form.children]){
   const key=row.querySelector('[aria-label]')?.getAttribute('aria-label')?.replace(/^Choose /,'')
   if(key){
    const name= /^(Name|Symbol|Title|Panel|Visible|Layout mode|Dataset|Label|Color scale)$/.test(key)?'Essential':
      /^(X |Y |Equal scale|Log |Frame|Grid$)/.test(key)?'Axes':
      /^(Legend|Anchor)/.test(key)?'Legend and placement':
      /^(Sweep|Shared style|Case labels|Line styles)/.test(key)?'Series and sweep':
      /^(First row|Last row|Transform|Break at jump|Condition|Crop|Domain$)/.test(key)?'Filter and transform':
      /^(Color|Fill|Marker|Width|Style|Palette|Font|Bold|Align|Background|Label|Ink|Ticks)/.test(key)?'Appearance':
      /^(Interpolation|Samples|Mirror Y|Number format|Projection)/.test(key)?'Advanced':
      /^(Position|Grid cell|Rows spanned|Columns spanned|Row weights|Column weights)/.test(key)?'Placement':'Data and inputs'
    if(!groups.has(name)){const block=gen('details',{open:true},gen('summary',{textContent:name}));groups.set(name,block);form.append(block)}
    section=groups.get(name)
   }
   if(section)section.append(row)
 }
}
function gridRect(page,index,rs=1,cs=1){
 const {left,right,bottom,top,hgap,vgap,rows,cols}=page
 const c=index%cols,r=Math.floor(index/cols)
 if(c+cs>cols||r+rs>rows)throw Error('Panel exceeds grid')
 function sizes(n,v,space){
  const a=page.layoutMode==='Custom grid'&&v?v.split(',').map(Number):Array(n).fill(1)
  if(a.length!==n||!a.every(x=>x>0)||space<=0)throw Error('Check grid weights and gaps')
  return a.map(x=>x*space/a.reduce((x,y)=>x+y,0))
 }
 const widths=sizes(cols,page.columnWidths,1-left-right-(cols-1)*hgap),heights=sizes(rows,page.rowHeights,1-top-bottom-(rows-1)*vgap)
 const sum=(a,i,n)=>a.slice(i,i+n).reduce((x,y)=>x+y,0)
 return JSON.stringify([left+sum(widths,0,c)+c*hgap,1-top-sum(heights,0,r+rs)-(r+rs-1)*vgap,sum(widths,c,cs)+(cs-1)*hgap,sum(heights,r,rs)+(rs-1)*vgap].map(x=>+x.toFixed(7)))
}
function defaults(k,t){
 if(extra(k,t))return extra(k,t)
 if(k==='sources')return {sourceType:'File',path:'',symbol:'data',autoTable:t==='csv'}
 if(k==='variables')return {symbol:'u',unit:'',expression:'0',parameter:t==='parameter'};
 if(k==='panels')return {panelType:'Plot',visible:true,symbol:'axes',title:'',rect:'[.12,.15,.81,.73]',xlabel:'',ylabel:'',xlim:'',ylim:'',xticks:'',yticks:'',xticklabels:'',yticklabels:'',frame:'axes',grid:true,equal:false,logX:false,logY:false,background:'white'};
 if(k==='page')return {...publication,styleFile:'',layoutRows:'[]',direction:'Column',layoutMode:'Free',columnWidths:'',rowHeights:'',trim:false,padding:5,width:7,height:5,dpi:350,fontSize:8,ink:'#152f4c',rows:1,cols:1,left:.1,right:.05,top:.12,bottom:.15,hgap:.12,vgap:.18};
 const f={kind:t,visible:true,...(drawingKinds.includes(t)?{parentGroup:''}:{})},xy={x:'[0,1]',y:'[0,1]'},pen={color:'#186cc0',width:1.1},label={label:''},series={...xy,first:1,last:0,transform:'',...label,...pen},maps={z:'',extent:'[0,1,0,1]',palette:'viridis',range:'',interpolation:'bilinear'};
 if(['line','step','points'].includes(t))return {...f,...series,coordinate:'',inheritLine:false,sweep:'',cases:'',colors:'',style:'-',marker:'',size:4,fill:'',wrap:0};
 return {...f,...({bars:{...series,width:.36,groups:1,group:1,gap:.02},area:{...series,z:'0'},error:{...series,z:'[.1,.1]'},histogram:{x:'[1,2,3]',bins:15,...label,color:pen.color},map:maps,field:{...xy,cells:'',...maps,samples:'[750,750]',mirror:false},contour:{...xy,z:'',cells:'',levels:'',...pen},image:{path:'',imageCrop:'',keepAspect:true,indexed:false,opacity:1,x:'0',y:'0',boxWidth:1,boxHeight:1},junction:{x:'0',y:'0'},connector:{startX:0,startY:0,endX:0,endY:0,label:'',fromBox:'',toBox:'',startSide:'Auto',endSide:'Auto',route:'Straight',marker:'-|>',...pen},drawingGroup:{x:'0',y:'0',scale:1},rectangle:{x:'0.1',y:'0.1',boxWidth:.8,boxHeight:.5,radius:0,color:'#7299ac',width:.8,fill:'#eef6fa',label:'',textColor:'#152f4c',fontSize:0,bold:false,align:'center',valign:'center',inset:0},polygon:{x:'[0,1,1,0]',y:'[0,0,1,1]',...pen,fill:'#cee9e8'},circle:{x:'.5',y:'.5',z:'.5',...pen,fill:'none'},cuboid:{x:'0',y:'0',z:'0',dimensions:'[1,1,1]',projection:'[.1,.033,.1]',...pen,fill:'#4eaba9,#318a91,#8bcfca'},vertical:{...xy,...pen,style:'--'},callout:{annotation:'Point',curveRef:'',otherRef:'',caseValue:'',startValue:0,endValue:1,width:1.1,label:'{}',numberFormat:'.3g',color:'#152f4c',align:'center',fontSize:0},horizontal:{...xy,...pen,style:'--'},text:{attachTo:'',anchorPoint:'0.5,1',dx:0,dy:0,label:'Label',x:'.5',y:'.5',z:'',numberFormat:'',align:'center',fontSize:0,bold:false,color:'#152f4c'},arrow:{...xy,...pen,label:'',marker:'-|>',align:'center'}}[t])};
}

export async function createApplicationPackage(options={}){
 if(!options.selectedGraph) await loadModelSchema(options.schemaUrl||new URL('./plotstudio.schema.json',import.meta.url),'plotstudio');
 function blank(filename){
   return {page:[{id:id(),name:'Page',filename,...defaults('page')}],definitions:[],evaluations:[],datasets:[],decorations:[],styles:[],sources:[],variables:[],panels:[],layers:[]}
 }
 function make({modelId,folder}){
  const doc=blank(modelId.replace(/[^A-Za-z0-9_-]/g,'_')||'figure');
  return {application:'plotstudio','x-fullmeta-schema':'../'.repeat(folder.split('/').length)+'applications/plotstudio/plotstudio.schema.json',model:doc};
 }
 const model=options.model||make({modelId:'figure',folder:'figure'});
 const modelLocation=options.modelLocation||new URL('figure/plotstudio.json',workspace);
 const base=await createSchemaProjectPackage({model,modelLocation});
 const offline=globalThis.__fullmetaOffline===true
 let updatePanels,baseFigure,scene,preparedResult
 let svc,m,root,tree,editor,bar,stage,summary,note,status,css,helpItem,canvas,table,sel,preview,svg,viewBox,timer,last='',serial=0,disposed=false,auto=true,focus=false,queue=Promise.resolve(),draft,undo=[],redo=[],collapsed=new Set(),dirty=false;
 const folder=()=>svc.resolveInputs({folder:'document.folder'}).folder;
 const views=createViews(folder,(id,pose)=>{
  const panel=m.panels.find(p=>p.id===id)
  if(!panel||panel.camera3d===pose)return
  if(dirty){message('Apply or cancel the current edit before changing the camera.');drawScene();return}
  const next=clone(m)
  next.panels.find(p=>p.id===id).camera3d=pose
  commit(next)
 },message,panelId=>{
  if(!dirty&&sel&&(sel.id===panelId||sel.k==='variables'))form()
 })
 const dimensions=new WeakMap()
 async function prepareArtwork(){
  if(!m.panels.some(p=>p.panelType==='3D'&&p.visible!==false))return
  if(!scene?.matches(m)||projectKey!==fingerprint(m))throw Error('Refresh the 3D figure first.')
  const figure=composeFigure(m,scene,preparedResult)
  const key=projectKey
  const clean=await views.snapshot(figure,m.page[0].dpi)
  if(key!==fingerprint(m))throw Error('Figure changed. Please try again.')
  artwork=svgSnapshot(m,clean)
 }
 const get=(s=sel)=>m[s.k].find(r=>r.id===s.id);
 const unique=(s,rows)=>{let t=s,j=1;while(rows.some(r=>r.symbol===t))t=s+(++j);return t};
 function message(v){status.textContent=v;status.title=v}
 let searchText='',treeMode='Composition',issues=[],simple=true,onlyChanged=false,reuse=false
 function navigation(){
  const q=gen('input',{type:'search',placeholder:'Find items…',oninput:e=>{searchText=e.target.value;refresh()}})
  q.setAttribute('aria-label','Search tree')
  const v=menu(['Composition','Data dependencies','Modified settings','Warnings'],treeMode,e=>{treeMode=e.target.value;refresh()})
  v.setAttribute('aria-label','Tree view')
  tree.before(gen('div',{className:'psfind'},q,v))
 }
 function differs(k,o){
  const d=defaults(k,o.kind)||{}
  return Object.keys(o).filter(x=>!['id','name','symbol','kind','panel','parentGroup','layoutRows'].includes(x)&&o[x]!==''&&o[x]!=null&&fingerprint(o[x])!==fingerprint(d[x]))
 }
 function filtered(){
  if(!searchText&&treeMode==='Composition')return false
  const addHit=(k,o,label,depth=0)=>{
   if(![label,o.name,o.symbol,o.kind].join(' ').toLowerCase().includes(searchText.toLowerCase()))return
   const b=button(label,()=>selectTreeItem({k,id:o.id,mode:k==='page'?'Page':''}))
   b.className='pshit';b.style.paddingLeft=6+Math.min(depth,6)*10+'px'
   if(sel.id===o.id)b.classList.add('chosen')
   tree.append(b)
  }
  const all=Object.entries(m).flatMap(([k,rows])=>rows.map(o=>[k,o]))
  if(treeMode==='Warnings'){
   for(const {k,o,txt} of issues)if(o)addHit(k,o,o.name+' · '+txt)
   if(!issues.length)tree.append(gen('p',{textContent:'Use Check figure to refresh diagnostics.'}))
   tree.append(button('Check figure',checkFigure))
  }else if(treeMode==='Data dependencies'){
   const walk=(k,o,seen)=>{
    if(!o||seen.has(o.id)||seen.size>10)return
    addHit(k,o,(seen.size?'↳ ':'')+o.name,seen.size)
    const used=references(m,o)
    for(const r of used)walk(r.k,m[r.k].find(x=>x.id===r.id),new Set([...seen,o.id]))
   }
   for(const [k,o] of all)if(['sources','definitions','styles','variables'].includes(k))walk(k,o,new Set())
  }else for(const [k,o] of all){
   const keys=treeMode==='Modified settings'?differs(k,o):[]
   if(treeMode==='Modified settings'&&!keys.length)continue
   addHit(k,o,o.name+' · '+(keys.length?keys.join(', '):o.kind||k))
  }
  if(!tree.children.length)tree.append(gen('p',{textContent:'No matching items'}))
  return true
 }
 function reveal(s){
  const item=m[s.k].find(v=>v.id===s.id)
  if(!item)return
  const branch=['sources','datasets','definitions'].includes(s.k)?'Data':['evaluations','variables','styles'].includes(s.k)||item.kind==='scale'||s.mode==='Publication style'?'Definitions':'Figure'
  collapsed.delete(branch)
  const p=m.panels.find(v=>v.symbol===(item.attachTo||item.panel));if(p)collapsed.delete(p.id)
  let v=item
  const seen=new Set()
  while(v?.parentGroup&&!seen.has(v.id)){seen.add(v.id);collapsed.delete(v.parentGroup);v=m.layers.find(l=>l.id===v.parentGroup)}
  requestAnimationFrame(()=>tree.querySelector('.chosen')?.scrollIntoView({block:'nearest'}))
 }
 function scientific(warn){
  if(preview?.changed)warn('page',m.page[0],'Source or publication style changed since the last PDF')
  const runs=new Map()
  for(const o of m.sources.filter(v=>v.sourceType==='Task')){
   const key=[o.project,o.application,o.studyId].join('/')
   if(runs.has(key)&&runs.get(key)!==o.run)warn('sources',o,'Different runs of the same study')
   runs.set(key,o.run)
  }
  for(const p of m.panels){
   const ls=m.layers.filter(l=>l.panel===p.symbol||l.attachTo===p.symbol)
   for(const key of ['xUnit','yUnit']){
    const units=new Set(ls.map(o=>o[key]).filter(Boolean))
    if(units.size>1)warn('panels',p,'Check mixed '+key+' values: '+[...units].join(', '))
   }
   const fields=ls.filter(v=>v.kind==='field')
   for(const l of ls){
    if(l.overrides?.length)warn('layers',l,'Local overrides: '+l.overrides.join(', '))
    const e=m.evaluations.find(v=>v.symbol===(l.contentRef||l.z))
    if(e&&fields.length&&!fields.some(v=>v.dataset===e.dataset&&(v.domain||'')===(e.domain||'')&&v.z===e.quantity))warn('layers',l,'Check field and evaluation domain or quantity')
    const st=m.styles.find(v=>v.symbol===l.seriesInk)
    if(st&&typeof l.inkCase==='number'&&!st.series.some(r=>r.value===l.inkCase&&r.include!==false))warn('layers',l,'Colour refers to a missing or excluded case')
   }
  }
 }
 function instances(o){
  const dlg=gen('dialog',{className:'psdialog'}),rows=gen('div'),warning=gen('p')
  const sets=[...new Set(m.layers.filter(l=>l.panel===o.symbol&&l.dataset).map(l=>l.dataset))]
  const from=menu(sets)
  const make=()=>{
    const row=gen('div',{className:'psactions'})
    row.append(gen('input',{placeholder:'Instance name'}),menu(m.datasets.map(d=>[d.symbol,d.name])),gen('input',{placeholder:'X or left fraction',type:'number',step:'any'}),gen('input',{placeholder:'Y or bottom fraction',type:'number',step:'any'}),button('Remove',()=>row.remove()))
    if(o.kind)row.children[1].hidden=true
    rows.append(row)
  }
  dlg.append(gen('h3',{textContent:'Component instances'}))
  if(sets.length)dlg.append(field('Rebind dataset',from))
  dlg.append(rows,button('Add instance',make),warning,button('Create instances',()=>{
   try{
    const doc=clone(m)
    if(!o.kind&&doc.page[0].layoutMode!=='Free')throw Error('Use Free layout for the placement table')
    for(const row of rows.children){
     const [name,target,x,y]=row.children
     if(!name.value||!x.value||!y.value)throw Error('Enter a name and both coordinates')
     const cp={...o,id:id(),name:name.value}
     if(o.kind){cp.x=x.value;cp.y=y.value}
     else{
      cp.symbol=unique(o.symbol,doc.panels);const rect=JSON.parse(o.rect.replace(/(^|[\[,])\s*\./g,'$10.'))
      rect[0]=+x.value;rect[1]=+y.value;cp.rect=JSON.stringify(rect)
     }
     duplicate(doc,o,cp,{linked:true,from:from.value,to:target.value})
     if(!o.kind)doc.panels.push(cp)
    }
    commit(doc);dlg.close()
   }catch(e){warning.textContent=e.message}
  }),button('Cancel',()=>dlg.close()))
  make();root.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.showModal()
 }
 function pickQuantity(o,key,data){
  const dlg=gen('dialog',{className:'psdialog'})
  const vectors=Object.keys(data).filter(n=>data[n].shape?.length===1)
  const x=menu(vectors,vectors.find(v=>/frequency|time|^x$/i.test(v))||vectors[0])
  const panel=menu([['','New plot panel'],...m.panels.map(p=>[p.symbol,p.name])],m.panels[0]?.symbol||'')
  const run=(label,fn)=>button(label,()=>{dlg.close();fn()})
  const expr=o.symbol+'['+JSON.stringify(key)+']'
  dlg.append(gen('h3',{textContent:o.name+' / '+key}),field('Plot against',x),field('Target panel',panel))
  if(vectors.includes(key))dlg.append(run('Plot quantity',()=>{
   const doc=clone(m);let p=panel.value
   if(!p){p=unique('plot',doc.panels);doc.panels.push({...defaults('panels'),id:id(),name:key,symbol:p})}
   const l={...defaults('layers','line'),id:id(),name:key,panel:p,dataset:o.symbol,x:x.value,y:data[key].complex?'abs('+key+')':key}
   doc.layers.push(l);commit(doc,{k:'layers',id:l.id})
  }))
  dlg.append(run('Create derived quantity',()=>{add('variables');draft.expression=expr;form()}),run('Create selection',()=>{add('datasets','selection');draft.source=o.symbol;draft.quantity=key;form()}),run('Evaluate',()=>{add('evaluations');draft.dataset=o.symbol;draft.quantity=key;form()}),run('Copy expression',async()=>{try{await navigator.clipboard.writeText(expr)}catch{prompt('Copy expression',expr)}}),run('Show dependent objects',()=>{
    searchText='';tree.previousElementSibling.querySelector('input').value=''
    treeMode='Data dependencies';tree.previousElementSibling.querySelector('select').value=treeMode;refresh()
  }),run('Close',()=>{}))
  root.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.showModal()
 }
 function swatches(controls){
  const palettes={viridis:'#440154,#21918c,#fde725',plasma:'#0d0887,#cc4778,#f0f921',inferno:'#000004,#bc3754,#fcffa4',coolwarm:'#3b4cc0,#eee,#b40426',gray:'#000,#fff'}
  const icons={align:['⇤','↔','⇥'],orientation:['Auto','▬','▮'],route:['↗','└→'],marker:[],style:[],legend:[]}
  for(const [key,c] of Object.entries(controls)){
   if(!(key in icons)&&key!=='palette')continue
   const group=gen('div',{className:'psswatch'+(key==='legend'?' grid9':'')})
   const values=key==='palette'?Object.keys(palettes):[...(c.options||[])].map(v=>v.value)
   for(const [i,v] of values.entries()){
    if(key==='legend'&&!/^(upper|center|lower)/.test(v))continue
    const b=button(key==='palette'?' ':key==='legend'?({'upper left':'↖','upper center':'↑','upper right':'↗','center left':'←',center:'•','center right':'→','lower left':'↙','lower center':'↓','lower right':'↘'})[v]:icons[key][i]||c.options[i].textContent,()=>{
     c.value=v;c.dispatchEvent(new Event('change',{bubbles:true}));if(c.tagName!=='SELECT')c.dispatchEvent(new Event('input',{bubbles:true}))
     for(const node of group.children)node.setAttribute('aria-pressed',String(node===b))
    },v)
    if(key==='palette')b.style.cssText='background:linear-gradient(90deg,'+palettes[v]+');width:42px;height:18px'
    if(key==='marker'&&['arrow','connector'].includes(controls.marker?.closest('form')?draft?.kind:''))b.textContent=({'-|>':'➞','->':'→','-':'─','<-':'←','<->':'↔'})[v]||v
    b.setAttribute('aria-label','Pick '+key+' '+v);b.setAttribute('aria-pressed',String(c.value===v));group.append(b)
   }
   if(group.children.length)c.closest('label')?.after(group)
  }
 }


 let graphics;
 let viewMode='selection',completedRuns=[]
 function dropPanel(el,parent,before){
  el.ondragover=e=>e.preventDefault()
  el.ondrop=e=>{
    e.preventDefault()
    const sym=e.dataTransfer.getData('text/plotstudio-panel')
    if(!sym||sym===before||dirty)return
    const doc=clone(m),pg=doc.page[0],rows=JSON.parse(pg.layoutRows),row=rows.find(r=>r[0]===sym)
    if(!row)return
    rows.splice(rows.indexOf(row),1);row[1]=parent
    rows.splice(before?rows.findIndex(r=>r[0]===before):rows.length,0,row)
    pg.layoutRows=JSON.stringify(rows)
    try{arrangeNested(doc);commit(doc)}catch(err){message(err.message)}
  }
 }
 function layoutTree(rows,parent,draw,depth=0){
  for(const r of rows.filter(x=>x[1]===parent)){
   const [name,,kind]=r,p=m.panels.find(v=>v.symbol===name)
   if(p){draw(p,depth);continue}
   const b=button(p?'Layout / '+p.name:kind+' / '+name,()=>{select({k:'page',id:m.page[0].id,mode:'Layout'});const input=editor.querySelector('[aria-label="Layout Item '+(rows.indexOf(r)+1)+'"]');input?.focus();input?.select()})
   b.className='psitem nested';b.style.paddingLeft=20+depth*16+'px'
   b.oncontextmenu=e=>{
    e.preventDefault()
    const dlg=gen('dialog',{className:'psdialog psmenu'})
    const op=(label,fn)=>dlg.append(button(label,()=>{
     dlg.close()
     if(dirty&&!apply())return
     const doc=clone(m),all=clone(rows),index=rows.indexOf(r),row=all[index]
     fn(all,row,doc)
     doc.page[0].layoutRows=JSON.stringify(all)
     try{arrangeNested(doc);commit(doc,{k:'page',id:m.page[0].id,mode:'Layout'})}catch(err){message(err.message)}
    }))
    for(const axis of ['Row','Column'])op('Split into '+axis.toLowerCase(),(all,row,doc)=>{
     const group=unique('group',all.map(x=>({symbol:x[0]})))
     const sym=unique('panel',doc.panels)
     all.splice(all.indexOf(row),0,[group,row[1],axis,...row.slice(3)])
     row.splice(1,6,group,kind,'1','0','0','0')
     doc.panels.push({...defaults('panels'),id:id(),symbol:sym,name:sym})
     all.splice(all.indexOf(row)+1,0,[sym,group,'Panel','1','0.03','0','0'])
    })
    op('Add panel',(all,row,doc)=>{
     const sym=unique('panel',doc.panels)
     doc.panels.push({...defaults('panels'),id:id(),symbol:sym,name:sym})
     all.push([sym,kind==='Panel'?parent:name,'Panel','1','0.03','0','0'])
    })
    op('Distribute equally',all=>all.filter(v=>v[1]===(kind==='Panel'?parent:name)).forEach(v=>v[3]='1'))
    dlg.append(button('Close',()=>dlg.close()));root.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.showModal()
   }
   dropPanel(b,name);tree.append(b);if(kind!=='Panel'&&depth<24)layoutTree(rows,name,draw,depth+1)
  }
 }
 function splitHandles(){
   const page=m.page[0],rows=JSON.parse(page.layoutRows)
   function bounds(r){
    if(r[2]==='Panel'){
     const i=m.panels.findIndex(p=>p.symbol===r[0])
     return svg.querySelector('#psP'+i+' > g[id^=patch]')?.getBBox()
    }
    const a=rows.filter(x=>x[1]===r[0]).map(bounds).filter(Boolean)
    if(!a.length)return
    const x=Math.min(...a.map(b=>b.x)),y=Math.min(...a.map(b=>b.y))
    return {x,y,width:Math.max(...a.map(b=>b.x+b.width))-x,height:Math.max(...a.map(b=>b.y+b.height))-y}
   }
   for(const [parent,axis] of [['Page',page.direction],...rows.filter(r=>r[2]!=='Panel').map(r=>[r[0],r[2]])]){
    const group=rows.filter(r=>r[1]===parent),row=axis==='Row'
    for(let j=1;j<group.length;j++){
     const a=group[j-1],b=group[j],l=bounds(a),r=bounds(b)
     if(!l||!r)continue
     const h=document.createElementNS(svg.namespaceURI,'rect')
     const pos=row?{x:(l.x+l.width+r.x)/2-2,y:l.y,width:4,height:l.height}:{x:l.x,y:(l.y+l.height+r.y)/2-2,width:l.width,height:4}
     for(const [k,v] of Object.entries({...pos,fill:'#008576',opacity:'.65',class:'psguide',cursor:row?'col-resize':'row-resize'}))h.setAttribute(k,v)
     svg.append(h)
     h.onpointerdown=e=>{
      if(dirty)return message('Apply the layout before dragging')
      h.setPointerCapture(e.pointerId)
      const size=row?l.width+r.width:l.height+r.height,total=+a[3]+ +b[3],start=+a[3]
      let delta=0
      h.onpointermove=q=>{delta=(row?q.clientX-e.clientX:q.clientY-e.clientY)/svg.getScreenCTM().a;h.setAttribute('transform','translate('+(row?delta:0)+','+(row?0:delta)+')')}
      h.onpointerup=()=>{
       h.onpointermove=null
       const n=Math.min(total*.98,Math.max(total*.02,start+delta*total/size))
       a[3]=String(n);b[3]=String(total-n)
       const doc=clone(m);doc.page[0].layoutRows=JSON.stringify(rows);arrangeNested(doc);commit(doc)
      }
     }
    }
   }
 }

 function inspectPoint(e,pin=false){
  const g=e.target.closest('[id^=psL]')
  if(!g)return
  const match=g.id.match(/^psL(\d+)s(\d+)/)
  if(!match)return
  const [,i,j]=match,d=preview.probes?.[(g.dataset.rendered??i)+'s'+j],o=m.layers[i]
  if(!d||!o)return
  const p=m.panels.findIndex(t=>t.symbol===o.panel),bounds=(g.closest('[id^=psP]')?.querySelector(':scope > g[id^=patch]')||svg.querySelector('#psP'+p+' > g[id^=patch]'))?.getBBox()
  if(!bounds)return
  const q=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse())
  const [x0,x1,y0,y1]=d.limits,tx=(q.x-bounds.x)/bounds.width,ty=1-(q.y-bounds.y)/bounds.height
  const axis=(a,b,t,log)=>log?a*(b/a)**t:a+(b-a)*t
  let x=axis(x0,x1,tx,d.logX),y=axis(y0,y1,ty,d.logY),value,u
  if(d.points){
   let dist=Infinity
   for(const point of d.points){
    const [a,b]=point,dx=d.logX?Math.log(a/x0)/Math.log(x1/x0):(a-x0)/(x1-x0),dy=d.logY?Math.log(b/y0)/Math.log(y1/y0):(b-y0)/(y1-y0)
    const r=((dx-tx)*bounds.width)**2+((dy-ty)*bounds.height)**2
    if(r<dist){dist=r;[x,y,u]=point}
   }
   value=y
  }else{
   const [l,r,b,t]=d.extent
   const index=(v,n,s)=>Math.max(0,Math.min(Math.ceil(n/s)-1,Math.round((v*n-.5)/s)))
   const ii=index((x-l)/(r-l),d.shape[1],d.step[1]),jj=index((y-b)/(t-b),d.shape[0],d.step[0])
   value=d.gridValues?d.gridValues[jj*d.step[0]*d.shape[1]+ii*d.step[1]]:d.matrix[jj]?.[ii]
  }
  const f=v=>Number.isFinite(v)?Number(v.toPrecision(6)):'masked'
  note.textContent=[o.name,d.case!=null?'case '+d.case:'',d.coordinate?d.coordinate+' '+f(u):'', 'x '+f(x),'y '+f(y),(d.matrix||d.gridValues)?'sample ~ '+f(value):''].filter(Boolean).join(' / ')
  if(pin&&value!=null){
    if(d.points&&d.points.length>1&&d.points.every((v,i)=>!i||v[2]>d.points[i-1][2])){
      add('layers','callout',o.panel);Object.assign(draft,{curveRef:o.id,caseValue:String(d.case??''),startValue:u,annotation:'Value',label:'{}'})
    }else{
      add('layers','text',o.panel);Object.assign(draft,{x:String(x),y:String(y),label:String(f(value))})
    }
    dirty=true;form()
  }
 }

 function tableInput(title,headers,values,write,options={},generate){
   const box=gen('details',{open:true,className:'psgrid'},gen('summary',{textContent:title}))
   const grid=gen('table'),area=gen('textarea',{placeholder:'Paste rows separated by tabs or |',rows:2})
   area.setAttribute('aria-label',title+' rows')
   function update(){write(values)}
   function draw(){
    grid.replaceChildren(gen('tr',{},...headers.map(h=>gen('th',{textContent:h}))))
    values.forEach((row,i)=>{
     const tr=gen('tr')
     headers.forEach((h,j)=>{
       const input=options[h]?menu(options[h],row[j]):gen('input',{value:row[j]||''})
       input.setAttribute('aria-label',title+' '+h+' '+(i+1))
       input.oninput=()=>{row[j]=input.value;update()}
       if(input.tagName==='SELECT')input.onchange=input.oninput
       const td=gen('td',{},input)
       if(h==='Color')td.append(gen('input',{type:'color',value:row[j]||'#186cc0',oninput:e=>{input.value=e.target.value;input.oninput()}}))
       tr.append(td)
     })
     tr.append(gen('td',{},button('Remove row',()=>{values.splice(i,1);draw();update()})));grid.append(tr)
    })
   }
   box.append(grid,button('Add row',()=>{values.push(headers.map(h=>options[h]?.[0]?.[0]||''));draw();update()}))
   if(generate)generate(box,rows=>{values=rows;draw();update()})
   box.append(area,button('Use '+title+' rows',()=>{
     const v=area.value.trim().split(/\r?\n/).map(l=>l.split(/\t|\|/).map(x=>x.trim()))
     if(!v.every(row=>row.length===headers.length))return message('Use '+headers.length+' columns in '+title)
     values=v;draw();update()
   }))
   draw();editor.append(box)
 }
 function arrangeNested(doc){
   const pg=doc.page[0],rows=JSON.parse(pg.layoutRows||'[]'),seen=new Set()
   const visit=(id,axis,x,y,w,h)=>{
    const list=rows.filter(row=>row[1]===id)
    if(!list.length)throw Error('Empty layout group '+id)
    const span=axis==='Row'?w:h
    const free=span-list.reduce((s,r)=>s+Number(r[4]||0),0)
    const total=list.reduce((s,r)=>s+Number(r[3]),0)
    let cursor=axis==='Row'?x:y+h
    for(const [name,parent,kind,weight,gap,before,after] of list){
      if(!name||name==='Page'||seen.has(name)||!(weight>0&&free>0))throw Error('Check layout item '+name)
      seen.add(name)
      const size=free*weight/total,lo=Number(before||0),hi=Number(after||0)
      cursor+=(axis==='Row'?1:-1)*Number(gap||0)
      const rect=axis==='Row'?[cursor,y+lo,size,h-lo-hi]:[x+lo,cursor-size,w-lo-hi,size]
      if(!rect.every(Number.isFinite)||Math.min(...rect.slice(2))<=0)throw Error('Invalid insets for '+name)
      cursor+=axis==='Row'?size:-size
      if(kind==='Panel'){
       const p=doc.panels.find(p=>p.symbol===name)
       if(!p)throw Error('Missing panel '+name)
       p.rect=JSON.stringify(rect.map(x=>+x.toFixed(8)))
      }else visit(name,kind,...rect)
    }
   }
   visit('Page',pg.direction||'Column',pg.left,pg.bottom,1-pg.left-pg.right,1-pg.top-pg.bottom)
   if(seen.size!==rows.length||doc.panels.some(p=>!seen.has(p.symbol)))throw Error('Include every panel once under Page or a group')
 }
 const exprKeys=['coordinate','quantity','expression','condition','xExpr','yExpr','x','y','z','sweep','levels','dimensions','projection','extent','ticks','cases','range','samples','xlim','ylim','xticks','yticks','cells','domain','rowValues','colorbar']
 function references(doc,o,rename,includeGeometry=true){
   const result=[],s=o.symbol
   if(!s)return result
   const sub=v=>typeof v==='string'?v.replace(/'[^']*'|"[^"]*"|[a-zA-Z_]\w*/g,t=>t===s?(rename||'@'):t):v
   for(const [k,items] of Object.entries(doc))if(Array.isArray(items))for(const item of items){
     if(item.id===o.id)continue
     let used=!!(includeGeometry&&o.parameter&&k==='panels'&&item.panelType==='3D'&&views.parameters(item.id)?.has(s))
     if(o.rect!==undefined){
       if(item.panel===s){used=true;if(rename)item.panel=rename}
       if(item.attachTo===s){used=true;if(rename)item.attachTo=rename}
       if(item.layoutRows){const rows=JSON.parse(item.layoutRows);for(const row of rows)if(row[2]==='Panel'&&row[0]===s){used=true;if(rename)row[0]=rename}if(rename)item.layoutRows=JSON.stringify(rows)}
     }else{
       for(const key of ['contentRef','source','definition','scaleRef','styleRef','appearance','seriesInk','dataset'])if(item[key]===s){used=true;if(rename)item[key]=rename}
       const ds=doc.datasets.find(d=>d.symbol===item.dataset)
       const locals=ds?['x','y','cells',ds.alias,...Object.keys(preview?.data?.[ds.symbol]||{}),...JSON.parse(ds.quantities||'[]').map(r=>r[0])]:[]
       if(!locals.includes(s)&&!['scale','bar'].includes(o.kind))for(const key of exprKeys)if(sub(item[key])!==item[key]){used=true;if(rename)item[key]=sub(item[key])}
       if(item.arguments)for(const [key,v] of Object.entries(item.arguments)){
        if(key==='Right'&&v===s){used=true;if(rename)item.arguments[key]=rename}
        else if(!['Right','Statistic','Right key','Columns'].includes(key)&&!locals.includes(s)&&sub(v)!==v){used=true;if(rename)item.arguments[key]=sub(v)}
       }
       if(item.quantities){const rows=JSON.parse(item.quantities);for(const r of rows)if(sub(r[1])!==r[1]){used=true;if(rename)r[1]=sub(r[1])}if(rename)item.quantities=JSON.stringify(rows)}
     }
     if(used)result.push({k,id:item.id,name:item.name})
   }
   return result
 }
 const picked=new Set()
 let snapDraw=true
 function modal(title){
  const d=gen('dialog',{className:'psdialog'},gen('h3',{textContent:title}))
  d.style.cssText='max-height:78vh;overflow:auto;max-width:min(760px,90vw)'
  root.body.append(d);d.onclose=()=>d.remove()
  d.append(button('Dismiss',()=>d.close()));d.showModal();return d
 }
 function simplify(){
  if(dirty&&!apply())return
  const d=modal('Simplify figure'),doc=clone(m),{rules,report}=suggest(unpack(pack(doc)))
  const list=gen('div'),summary=gen('p')
  const checks=report.map(([key,rows,values,n])=>{
   const c=gen('input',{type:'checkbox',checked:true})
   list.append(gen('details',{},gen('summary',{},c,' '+key+' · '+rows.length+' items · '+n+' repeated properties'),gen('p',{textContent:rows.map(o=>o.name).join(', ')}),gen('p',{textContent:Object.entries(values).map(([k,v])=>(names[k]||k)+' = '+v).join(' · ')})))
   return c
  })
  function update(){
   doc.page[0].rules=Object.fromEntries(report.filter((r,i)=>checks[i].checked).map(([k,,v])=>[k,v]))
   const count=o=>o&&typeof o==='object'?Object.values(o).reduce((a,v)=>a+count(v),0):1
   const a=pack(m),b=pack(doc)
   summary.textContent=(count(a)-count(b))+' fewer saved properties. Check inherited values before applying. Undo restores the previous figure.'
   const left=restore(clone(a)),right=restore(clone(b))
   delete left.page[0].rules;delete right.page[0].rules
   return fingerprint(left)===fingerprint(right)
  }
  const groups=new Map()
  for(const p of m.panels){
   const signature=m.layers.filter(l=>l.panel===p.symbol).map(l=>l.kind).join(' + ')
   if(!signature)continue
   if(!groups.has(signature))groups.set(signature,[])
   groups.get(signature).push(p)
  }
  for(const [pattern,rows] of groups)if(rows.length>1){
   list.append(gen('p',{textContent:pattern+' — '+rows.map(p=>p.name).join(', ')+' share a panel structure.'}),button('Select these panels',()=>{d.close();picked.clear();rows.forEach(p=>picked.add(p.id));refresh();bulk()}))
  }
  list.onchange=update;update()
  d.append(summary,list,button('Apply simplification',()=>{if(!update())return message('Resolved values changed. Review the selected rules.');d.close();commit(doc);run('preview')}))
 }
 const selected=()=>Object.values(m).flat().filter(o=>picked.has(o.id))
 function bulk(){
  const rows=selected();if(!rows.length)return
  const d=modal('Edit '+rows.length+' items'),fields=new Map()
  for(const key of Object.keys(rows[0]).filter(k=>allowed.has(k)&&!['parentGroup','attachTo'].includes(k)&&rows.every(o=>typeof o[k]===typeof rows[0][k]))){
   const val=rows[0][key],mixed=rows.some(o=>o[key]!==val)
   const el=typeof val==='boolean'?menu(['','true','false'],mixed?'':String(val)):gen('input',{value:mixed?'':val,placeholder:mixed?'Mixed — unchanged':''})
   el.oninput=()=>fields.set(key,el);d.append(field(names[key]||key,el))
  }
  d.append(button('Apply selected fields',()=>{
   const doc=clone(m)
   for(const o of Object.values(doc).flat().filter(o=>picked.has(o.id)))for(const [key,el] of fields){
    if(typeof o[key]==='number'&&(!el.value||!Number.isFinite(+el.value)))return message('Enter a number for '+key)
    o[key]=typeof o[key]==='number'?+el.value:typeof o[key]==='boolean'?el.value==='true':el.value
   }
   d.close();commit(doc)
  }))
  if(rows.every(o=>m.panels.includes(o)))for(const [label,keys] of Object.entries({...axes,Axes:categories.Axes,Appearance:categories.Appearance,Scale:categories.Scale})){
   d.append(button('Share '+label,()=>{
    const doc=clone(m),pg=doc.page[0];pg.links??={}
    for(const key of keys)if(rows.every(o=>key in o)){
     const groups=pg.links[key]??=[]
     pg.links[key]=groups.map(g=>g.filter(x=>!picked.has(x))).filter(g=>g.length>1)
     pg.links[key].push(rows.map(o=>o.id))
     for(const o of doc.panels)if(picked.has(o.id))o[key]=rows[0][key]
    }
    if(label==='Scale')for(const l of doc.layers.filter(l=>rows.some(p=>p.symbol===l.panel)&&l.scaleRef))l.scaleRef=doc.layers.find(t=>t.panel===rows[0].symbol&&t.scaleRef)?.scaleRef||l.scaleRef
    d.close();commit(doc)
   }))
  }
 }
 function linkPanels(doc){
  for(const [key,sets] of Object.entries(doc.page[0].links||{}))for(const ids of sets){
   const rows=doc.panels.filter(p=>ids.includes(p.id)),src=rows.find(p=>p[key]!==m.panels.find(q=>q.id===p.id)?.[key])
   if(src)for(const p of rows)p[key]=src[key]
  }
 }
 function authorFields(k,obj,set,saved,actions){
  if(obj.kind==='drawingGroup'){
   editor.append(field('Arrange boxes and images',menu(['Free','Horizontal','Vertical','Grid','Overlay','Flow'],obj.packMode||'Free',e=>{set('packMode',e.target.value);form()})))
   if(obj.packMode&&obj.packMode!=='Free'){
    for(const [key,label,val] of [['packGap','Gap',0],['packColumns','Grid columns',2],['packSpan','Flow width',100]]){
     obj[key]??=val
     editor.append(field(label,gen('input',{type:'number',min:key==='packGap'?0:1,step:key==='packColumns'?1:'any',value:obj[key],oninput:e=>set(key,+e.target.value)})))
    }
    for(const key of ['Width','Height'])editor.append(field('Equal '+key,gen('input',{type:'checkbox',checked:!!obj['uniform'+key],onchange:e=>set('uniform'+key,e.target.checked)})))
   }
  }
  if(obj.kind==='derived')science(obj,set)
  if(k==='page'||k==='styles')return
  const props=gen('details',{},gen('summary',{textContent:'Defaults and property transfer'}))
  const peers=m[k].filter(o=>o.kind===obj.kind&&o.id!==obj.id)
  const src=menu(peers.map(o=>[o.id,o.name])),what=menu(Object.keys(categories))
  if(peers.length)props.append(field('Copy properties from',src),field('Category',what),button('Copy category',()=>{
   const o=peers.find(v=>v.id===src.value)
   for(const key of categories[what.value])if(key in o)set(key,o[key])
   form()
  }))
  const rules=m.page[0].rules||{},values=inherited(m,k,obj)
  for(const [key,val] of Object.entries(values)){
   const type=family(k,obj),scope=[type+'@'+obj.parentGroup,type+'@'+obj.panel,type].find(t=>rules[t]&&key in rules[t])
   const input=gen('input',{value:val})
   props.append(field((names[key]||key)+(obj[key]===val?' · inherited':' · local'),input),button('Reset '+key,()=>{set(key,val);form()}),button('Set default '+key,()=>{
    if(dirty)return message('Apply edits first')
    const doc=clone(m),v=typeof val==='number'?+input.value:typeof val==='boolean'?input.value==='true':input.value
    if(typeof v==='number'&&!Number.isFinite(v))return
    doc.page[0].rules[scope][key]=v
    for(const o of doc[k])if(o[key]===val&&inherited(doc,k,o)[key]===v&&inherited(m,k,o)[key]===val)o[key]=v
    commit(doc)
   }))
  }
  if(saved&&k==='panels'&&Object.values(m.page[0].links||{}).some(a=>a.some(b=>b.includes(obj.id))))props.append(button('Unlink axes and appearance',()=>{
   const doc=clone(m),links=doc.page[0].links
   for(const key in links)links[key]=links[key].map(a=>a.filter(x=>x!==obj.id)).filter(a=>a.length>1)
   commit(doc)
  }))
  if(props.children.length>1)editor.append(props)
  if(saved)actions.append(button('Repeat…',()=>repeat([saved])))
  if(saved&&['panels','layers','variables','evaluations','datasets'].includes(k))actions.append(button(saved.repeatBy?'Edit cases':'Repeat over cases',()=>caseEditor([saved],saved.repeatBy)))
  if(saved&&k==='layers'&&['x','y','z'].some(key=>String(saved[key]).includes('[0]')))actions.append(button('Repeat for each value',()=>vectorRepeat(saved)))
 }
 function science(o,set){
  const ops={Manual:[],Select:['Columns'],Filter:['Condition'],Sort:['Key'],Complex:['Real','Imaginary'],Normalize:['Value'],Transform:['Formula'],Aggregate:['Group','Value','Statistic'],Reshape:['Value','Rows','Columns'],Interpolate:['Key','Value','At'],Join:['Key','Right','Right key']}
  const op=o.recipe||'Manual',args=o.arguments||{},show=gen('code')
  editor.append(field('Operation builder',menu(Object.keys(ops),op,e=>{set('recipe',e.target.value);set('arguments',{});form()})))
  if(op==='Manual')return
  const update=()=>{
   const [a,b,c]=ops[op].map(k=>args[k]||'?')
   show.textContent=({Select:'select('+a+')',Filter:'rows['+a+']',Sort:'sort_by('+a+')',Complex:a+' + 1j * '+b,Normalize:'normalize('+a+')',Transform:a,Aggregate:c+'('+b+') grouped by '+a,Reshape:'reshape('+a+', ('+b+', '+c+'))',Interpolate:'interp('+c+', '+a+', '+b+')',Join:'join on '+a+' = '+b+'.'+c})[op]
  }
  for(const key of ops[op]){
   const options=key==='Statistic'?['mean','min','max','rms']:key==='Right'?m.datasets.filter(d=>d.id!==o.id).map(d=>d.symbol):[]
   const el=options.length?menu(['',...options],args[key]):gen('input',{value:args[key]||'',placeholder:key==='Columns'&&op==='Select'?'x, y, z':key})
   const cols=Object.keys(preview?.data?.[key==='Right key'?args.Right:o.source]||{})
   if(cols.length&&!options.length){const list=gen('datalist',{id:id()},...cols.map(v=>gen('option',{value:v})));editor.append(list);el.setAttribute('list',list.id)}
   el.oninput=()=>{args[key]=el.value;set('arguments',args);update()}
   editor.append(field(key,el))
  }
  update();editor.append(show)
 }
 function moveRow(o,x,y){
  for(const [key,step] of [['x',x],['y',y]])if(step&&key in o){
   const v=String(o[key]),a=v.replace(/^\[|\]$/g,'').split(',').map(Number)
   if(a.every(Number.isFinite))o[key]=v.startsWith('[')?JSON.stringify(a.map(n=>n+step)):String(a[0]+step)
   else o[key]='('+v+') + '+step
  }
 }
 function copies(rows,params){
  rows=rows.filter(o=>!rows.some(p=>p!==o&&(m.panels.includes(p)&&(o.panel===p.symbol||o.attachTo===p.symbol)||p.kind==='drawingGroup'&&inside(o,p,m.layers))))
  const doc=clone(m)
  let last
  for(const [i,param] of params.entries()){
   const map=new Map(rows.map(o=>[o.id,id()])),symbols=new Map()
   for(const o of rows){
    const k=Object.keys(m).find(k=>m[k].includes(o)),cp={...clone(o),id:map.get(o.id),name:param.name&&rows.length===1?param.name:o.name+' '+(i+2)}
    if(cp.symbol){cp.symbol=unique(o.symbol, Object.values(doc).flat());symbols.set(o.symbol,cp.symbol)}
    if(o.kind==='drawingGroup'||k==='panels'){
     if(k==='panels'){
      const pg=doc.page[0]
      if(pg.layoutMode==='Nested'){
       const layout=JSON.parse(pg.layoutRows),src=layout.find(r=>r[0]===o.symbol)
       pg.layoutRows=JSON.stringify([...layout,[cp.symbol,...src.slice(1)]])
      }else if(pg.layoutMode!=='Free'){
       const occupied=new Set()
       doc.panels.forEach((p,j)=>{for(let u=0;u<(p.rs||1);u++)for(let v=0;v<(p.cs||1);v++)occupied.add(+(p.cell||j)+u*pg.cols+v)})
       cp.cell=String(Math.max(-1,...occupied)+1)
       if(+cp.cell%pg.cols+(cp.cs||1)>pg.cols)cp.cell=String(Math.ceil(+cp.cell/pg.cols)*pg.cols)
       pg.rows=Math.max(pg.rows,Math.floor(+cp.cell/pg.cols)+(cp.rs||1))
      }
      const a=o.rect.replace(/^\[|\]$/g,'').split(',').map(Number)
      a[0]+=param.x;a[1]+=param.y;cp.rect=JSON.stringify(a)
     }else moveRow(cp,param.x,param.y)
     duplicate(doc,o,cp,{from:param.from,to:param.to,keep:[true,true,true,true,true,true,true,true]})
    }else if(k==='layers'){
     moveRow(cp,param.x,param.y)
     for(const key of ['curveRef','otherRef','parentGroup','fromBox','toBox','relativeBox','pinTo'])if(map.has(cp[key]))cp[key]=map.get(cp[key])
    }
    if(param.to&&'dataset'in cp)cp.dataset=param.to
    if(param.visible!=null)cp.visible=param.visible
    if(param.key&&typeof cp[param.key]==='number'&&!Number.isFinite(+param.value))throw Error('Check numeric override')
    if(param.key&&allowed.has(param.key)&&param.key in cp)cp[param.key]=typeof cp[param.key]==='number'?Number(param.value):typeof cp[param.key]==='boolean'?param.value==='true':param.value
    if(o.kind!=='drawingGroup')doc[k].push(cp)
    last={k,id:cp.id}
   }
   for(const o of Object.values(doc).flat().filter(v=>[...map.values()].includes(v.id)))for(const key of ['expression','quantity','condition','x','y','z','dataset','source'])if(typeof o[key]==='string')o[key]=o[key].replace(/\b[A-Za-z_]\w*\b/g,t=>symbols.get(t)||t)
  }
  if(last){
   const pg=doc.page[0]
   if(rows.some(o=>m.panels.includes(o))){
    if(pg.layoutMode==='Nested')arrangeNested(doc)
    else if(pg.layoutMode!=='Free')doc.panels.forEach((p,i)=>p.rect=gridRect(pg,+(p.cell||i),p.rs||1,p.cs||1))
   }
   picked.clear();commit(doc,last)
  }
 }
 function repeat(rows){
  const d=modal('Repeat selection'),list=gen('div'),number=(a)=>gen('input',{type:'number',step:'any',value:a}),n=number(1),dx=number(0),dy=number(0),cols=number(1),error=gen('p')
  const options=[['','Keep dataset'],...m.datasets.map(o=>[o.symbol,o.name])]
  const from=menu(options),keys=['',...Object.keys(rows[0]).filter(k=>allowed.has(k))]
  const draw=()=>{
   const total=Math.min(200,Math.max(1,Math.floor(+n.value))),w=Math.max(1,Math.floor(+cols.value))
   while(list.children.length>total)list.lastChild.remove()
   for(let i=0;i<total;i++){
    if(!list.children[i])list.append(gen('div',{className:'psactions'},gen('input',{placeholder:'Name'}),menu(options),number(0),number(0),menu(['Inherit','Show','Hide']),menu(keys),gen('input',{placeholder:'Override'})))
    const a=list.children[i].children;a[2].value=(w===1?i+1:(i+1)%w)*dx.value;a[3].value=Math.floor((i+1)/w)*dy.value
   }
  }
  for(const [label,e] of [['Copies',n],['Columns',cols],['ΔX',dx],['ΔY',dy]]){d.append(field(label,e));e.oninput=draw}
  draw();d.append(field('Replace dataset',from),gen('p',{textContent:'Name · Dataset · X and Y offsets · Visibility · Property · Override'}),list,error,button('Create copies',()=>{
   try{copies(rows,[...list.children].map(row=>{
    const [name,to,x,y,v,k,val]=row.children
    return {name:name.value,from:from.value,to:to.value,x:+x.value,y:+y.value,visible:[null,true,false][v.selectedIndex],key:k.value,value:val.value}
   }));d.close()}catch(e){error.textContent=e.message}
  }))
 }

 let clipboard=[],tool,polygon=[],autoFields=false
 function keyboard(e){
  if(dirty||root.querySelector('dialog[open]')||e.target.closest('input,textarea,select,[contenteditable=true]'))return
  const rows=picked.size?selected():sel&&get()&&sel.k==='layers'?[get()]:[]
  if(e.ctrlKey||e.metaKey){
   if(e.key==='c'&&rows.length&&!root.getSelection()?.toString()){clipboard=rows;e.preventDefault();message('Copied '+rows.length)}
   if(e.key==='v'&&clipboard.length){e.preventDefault();copies(clipboard.map(o=>Object.values(m).flat().find(x=>x.id===o.id)).filter(Boolean),[{x:1,y:1}])}
  }
  if(e.key==='Escape'){polygon=[];tool.value='Select';picked.clear();refresh()}
  if(e.key.startsWith('Arrow')&&rows.length&&rows.every(o=>shapes.includes(o.kind))){
   e.preventDefault();const d=clone(m),step=e.shiftKey?10:1
   for(const r of rows)moveRow(d.layers.find(o=>o.id===r.id),step*((e.key==='ArrowRight')-(e.key==='ArrowLeft')),step*((e.key==='ArrowUp')-(e.key==='ArrowDown')))
   commit(d)
  }
 }
 function canvasTools(){
  const target=e=>m.layers[parseInt(e.target.closest('[id^=psL]')?.id.slice(3))]
  svg.ondblclick=e=>{
   if(dirty||viewMode==='data')return
   const l=target(e),hit=e.target.closest('[id^=psP],[id^=psT],[id^=psX],[id^=psY]'),t=hit?.id[2],p=m.panels[parseInt(hit?.id.slice(3))]
   if(!l&&!p)return
   if(!l&&t==='P'&&!m.layers.some(v=>v.panel===p.symbol))return buildPlot(p)
   select(l?{k:'layers',id:l.id}:{k:'panels',id:p.id,mode:t==='T'?'Title':'XY'.includes(t)?'Axes':''})
   const name=l?(['points','line','step'].includes(l.kind)?'Color':'Label'):({T:'Title',X:'X label',Y:'Y label'})[t]||'Title'
   const a=editor.querySelector('[aria-label="'+name+'"]')||editor.querySelector('[aria-label="Name"]')
   if(a?.closest('details'))a.closest('details').open=true
   a?.focus();a?.select?.()
  }
  svg.addEventListener('pointerdown',e=>{
   if(dirty||e.button||tool.value!=='Select'||viewMode==='data')return
   const el=e.target.closest('[id^=psD]'),o=m.decorations[parseInt(el?.id.slice(3))]
   if(!o||o.kind==='scale')return
   const a=svg.getScreenCTM().inverse(),start=new DOMPoint(e.clientX,e.clientY).matrixTransform(a)
   const bb=el.getBBox()
   const end=q=>{
    root.removeEventListener('pointerup',end)
    const pt=new DOMPoint(q.clientX,q.clientY).matrixTransform(a),dx=pt.x-start.x,dy=pt.y-start.y
    if(Math.hypot(dx,dy)<2)return
    const doc=clone(m),v=doc.decorations.find(x=>x.id===o.id)
    if(v.attachTo){v.dx=(v.dx||0)+dx;v.dy=(v.dy||0)-dy}
    else if(v.kind==='bar'){
     const r=rectOf({rect:v.colorbar});r[0]+=dx/(72*m.page[0].width);r[1]-=dy/(72*m.page[0].height);v.colorbar=JSON.stringify(r)
    }else{
     const [x,y,w,h]=v.legend==='page'?[0,0,72*m.page[0].width,72*m.page[0].height]:preview.boxes[v.panel][0]
     const c=new DOMPoint(bb.x+bb.width/2,bb.y+bb.height/2).matrixTransform(el.getScreenCTM()).matrixTransform(a)
     v.anchor=JSON.stringify([(c.x+dx-x)/w,1-(c.y+dy-y)/h])
     if(v.legend!=='page')v.legend='custom'
    }
    commit(doc,{k:'decorations',id:v.id})
   }
   root.addEventListener('pointerup',end,{once:true})
   root.addEventListener('pointercancel',()=>root.removeEventListener('pointerup',end),{once:true})
  })
  svg.addEventListener('contextmenu',e=>{const l=target(e);if(l&&viewMode!=='data'){e.preventDefault();context(e,{k:'layers',id:l.id})}})
  svg.addEventListener('pointerdown',e=>{
   if(e.button||viewMode==='data'||dirty||preview.key!==fingerprint(m))return
   const l=target(e),kind=tool.value
   if(kind==='Select'&&!e.altKey&&(!e.shiftKey||e.target.classList.contains('psguide')))return
   const mat=svg.getScreenCTM().inverse(),at=q=>new DOMPoint(q.clientX,q.clientY).matrixTransform(mat),a=at(e)
   const hit=Object.entries(preview.boxes).reverse().find(([s,[[x,y,w,h]]])=>a.x>=x&&a.y>=y&&a.x<=x+w&&a.y<=y+h)
   if(!hit)return
   const [panel,[[x,y,w,h],X,Y]]=hit,p=m.panels.find(t=>t.symbol===panel)
   if(!p||p.logX||p.logY){message('Draw on a linear panel');return}
   const point=q=>[X[0]+(q.x-x)/w*(X[1]-X[0]),Y[1]-(q.y-y)/h*(Y[1]-Y[0])].map(v=>+v.toFixed(6))
   e.preventDefault();e.stopPropagation()
   const rect=root.createElementNS(svg.namespaceURI,'rect')
   rect.style.cssText='pointer-events:none;stroke:#009fbd;stroke-width:1;fill:#009fbd22'
   svg.append(rect)
   const drag=q=>{const b=at(q);for(const [k,v] of Object.entries({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)}))rect.setAttribute(k,v)}
   const clear=()=>{root.removeEventListener('pointercancel',clear);root.removeEventListener('pointermove',drag);root.removeEventListener('pointerup',end);rect.remove()}
   const end=q=>{
    clear();const b=at(q),[u,v]=point(a);let [r,s]=point(b)
    if(kind==='Select'&&Math.hypot(b.x-a.x,b.y-a.y)<3)return
    svg.addEventListener('click',z=>z.stopImmediatePropagation(),{capture:true,once:true})
    if(e.altKey&&kind==='Select'){const src=l||(sel&&get());if(m.layers.includes(src))copies([src],[{x:r-u,y:s-v}]);return}
    if(kind==='Select'){
     for(const g of svg.querySelectorAll('[id^=psL]')){
      const t=g.getBBox(),o=m.layers[parseInt(g.id.slice(3))]
      if(o&&t.x>=Math.min(a.x,b.x)&&t.y>=Math.min(a.y,b.y)&&t.x+t.width<=Math.max(a.x,b.x)&&t.y+t.height<=Math.max(a.y,b.y))picked.add(o.id)
     }
     refresh();return
    }
    if(q.shiftKey&&kind!=='polygon'){
     const size=Math.max(Math.abs(r-u),Math.abs(s-v))
     if(['line','arrow'].includes(kind)){if(Math.abs(r-u)>Math.abs(s-v))s=v;else r=u}
     else{r=u+Math.sign(r-u)*size;s=v+Math.sign(s-v)*size}
    }
    if(kind==='polygon'){polygon.push([u,v]);if(polygon.length<3||!q.shiftKey){message('Shift-click the last vertex to finish');return}}
    if(kind==='Panel'){
     add('panels');const box=svg.viewBox.baseVal
     draft.rect=JSON.stringify([(Math.min(a.x,b.x)-box.x)/box.width,1-(Math.max(a.y,b.y)-box.y)/box.height,Math.abs(b.x-a.x)/box.width,Math.abs(b.y-a.y)/box.height])
    }else{
     add('layers',kind,panel)
     if(['rectangle','image'].includes(kind))Object.assign(draft,{x:String(Math.min(u,r)),y:String(Math.min(v,s)),boxWidth:Math.abs(r-u),boxHeight:Math.abs(s-v)})
     if(kind==='text'||kind==='circle')Object.assign(draft,{x:String(u),y:String(v)})
     if(kind==='circle')draft.z=String(Math.hypot(r-u,s-v))
     if(kind==='connector'){draft.fromBox=l?.id||'';draft.toBox=target(q)?.id||''}
     if(['line','arrow','polygon'].includes(kind)){
      const pts=kind==='polygon'?polygon:[[u,v],[r,s]]
      draft.x=JSON.stringify(pts.map(t=>t[0]));draft.y=JSON.stringify(pts.map(t=>t[1]))
     }
    }
    dirty=true;polygon=[];tool.value='Select';form()
   }
   root.addEventListener('pointermove',drag);root.addEventListener('pointerup',end);root.addEventListener('pointercancel',clear,{once:true})
  },true)
 }


 const catalogRows={
   ...Object.fromEntries(Object.entries(kinds).map(([kind,label])=>[label,['layers',kind]])),
   Panel:['panels'],Parameter:['variables','parameter'],Variable:['variables'],Source:['sources'],Definition:['definitions'],Evaluation:['evaluations'],Sweep:['styles','sweep'],
   ...Object.fromEntries(['mesh','matrix','table','selection','derived'].map(t=>[types[t],['datasets',t]])),
   ...Object.fromEntries(['scale','legend','bar'].map(t=>[types[t],['decorations',t]]))
 }
 const headings={...names,caseTarget:'Attach case',repeatBy:'Repeat over',when:'Include if',rowSeries:'Repeat rows',seriesInk:'Colour from series',inkCase:'Colour case',cell:'Grid cell',cs:'Columns spanned',rs:'Rows spanned',quantities:'Quantities',columns:'Columns',definition:'Definition',domain:'Domain',quantity:'Quantity',label:'Label',scale:'Scale',suffix:'Suffix'}
 const links={panel:'panels',attachTo:'panels',source:'sources',dataset:'datasets',definition:'definitions',scaleRef:'decorations',styleRef:'styles',appearance:'styles',contentRef:'evaluations',seriesInk:'styles',parentGroup:'layers',curveRef:'layers',otherRef:'layers',fromBox:'layers',toBox:'layers',pinTo:'layers'}
 const head=k=>headings[k]||k.charAt(0).toUpperCase()+k.slice(1)
 const norm=v=>String(v).trim().replace(/\s+/g,' ').toLowerCase()
 const colKeys=[...new Set([...Object.keys(headings),...Object.values(catalogRows).flatMap(([k,t])=>Object.keys(defaults(k,t))),...Object.keys(links),'level','opacity','visible','bold','background','style','marker','frame','palette','grid','orientation','ticks','interpolation','align','transform','extent','samples','levels','columns','quantity','legend','scale','weighting','operation','panel','color','fill','artifact','project','application','run'])]
 const keyOf=(name,t)=>name==='Columns'&&t==='Legend'?'columns':name==='Quantity'&&['Field','Contour'].includes(t)?'z':colKeys.find(k=>norm(head(k))===norm(name)||norm(k)===norm(name))
 const splitTable=v=>v.replace(/\r/g,'').split('\n').filter(l=>l.trim()).map(l=>l.split('\t').map(s=>s.replace(/↵/g,'\n')))
 const joinTable=a=>a.map(r=>r.map(v=>String(v??'').replace(/\n/g,'↵')).join('\t')).join('\n')
 function choice(key,v){
  const optsFor=opts[key]||[]
  const entry=optsFor.find(x=>Array.isArray(x)&&norm(x[1])===norm(v))
  if(entry)return entry[0]
  if(key==='anchorPoint'&&Array.isArray(opts.anchorPoint))return opts.anchorPoint.find(x=>norm(x[1])===norm(v))?.[0]||v
  if(key==='marker'&&v==='Default')return ''
  if(key==='style')return ({Solid:'-',Dashed:'--',Dotted:':','Dash dot':'-.'})[v.split('  ')[0]]||v
  if(key==='legend'&&v==='Shared on page')return 'page'
  if(key==='transform'&&v==='As entered')return ''
  return v
 }
 function buildRows(input,doc,existing=[]){
  const [cols,...rows]=input
  if(!rows.length||!cols.includes('Type'))throw Error('Include a Type column and at least one row')
  if(new Set(cols).size!==cols.length)throw Error('Duplicate column name')
  let last
  const pending=[],prior={},unnamed=[]
  for(const [i,row] of rows.entries()){
   if(row.length>cols.length)throw Error('Extra cells in row '+(i+1))
   const type=row[cols.indexOf('Type')],spec=catalogRows[type]
   if(!Array.isArray(spec))throw Error('Unknown type in row '+(i+1)+' — '+type)
   const [k,t]=spec,previous=existing[i],base=defaults(k,t)
   if(previous&&previous.type!==type)throw Error('Add a new row to change the object type')
   const item=previous?doc[k].find(o=>o.id===previous.id):{...base,id:id()}
   if(!previous){
    if(k==='layers'||t==='legend'){
     item.panel=doc.panels.at(-1)?.symbol||'page'
     const v=row[cols.indexOf('Panel')]
     if(v)item.panel=v==='Page'?'page':doc.panels.find(p=>p.name===v||p.symbol===v)?.symbol||item.panel
    }
    for(const [key,val] of Object.entries(inherited(doc,k,item)))if(key in base)item[key]=val
    if(k==='datasets')item.source=(t==='selection'?doc.datasets:doc.sources).at(-1)?.symbol||''
    if(k==='panels')item.rect='[0,0,1,1]'
    if(item.symbol)item.symbol=unique(item.symbol,Object.values(doc).flat())
    if(reuse&&prior[type])for(const key of [...visual,'scaleRef','styleRef','parentGroup','appearance','levels','marker','numberFormat','interpolation','extent','sweep','coordinate','rowKey'])if(key in prior[type])item[key]=prior[type][key]
    if(reuse&&prior[type])for(const link of pending.filter(l=>l.item===prior[type]&&['scaleRef','styleRef','parentGroup','appearance'].includes(l.key))){
     if(!row[cols.indexOf(head(link.key))])pending.push({...link,item,i})
    }
    doc[k].push(item)
   }
   for(const [j,label] of cols.entries()){
    if(label==='Type'||row[j]==null||row[j]==='')continue
    let v=row[j]==='~'?'':row[j]
    const key=keyOf(label,type)
    if(!key||['id','kind','parameter','prototype','constructor','__proto__'].includes(key))throw Error('Unknown column '+label)
    if(key in links){
     pending.push({item,key,v,i});continue
    }
    if(key==='quantities'){
     item.quantities=JSON.stringify(v.split('\n').filter(Boolean).map(s=>{const p=s.indexOf('=');if(p<1)throw Error('Use name=expression');return [s.slice(0,p),s.slice(p+1)]}));continue
    }
    v=choice(key,v)
    const numeric=typeof base[key]==='number'||['labelX','labelY','cs','rs'].includes(key)
    const bool=typeof base[key]==='boolean'||['skipLabel','usePublication'].includes(key)
    if((numeric||bool)&&v.includes('{{')){(item.caseValues??={})[key]=v;continue}
    if(numeric&&!Number.isFinite(+v))throw Error('Expected a number for '+label)
    if(bool&&!/^(true|false|yes|no|0|1)$/i.test(v))throw Error('Use yes or no for '+label)
    if(previous&&key==='symbol'&&v!==item.symbol)references(doc,item,v)
    item[key]=numeric?+v:bool?/^(true|yes|1)$/i.test(v):v
   }
   if(k==='sources'&&item.sourceType==='Task'){
    const run=completedRuns.find(r=>r.project===item.project&&r.application===item.application&&(r.study===item.studyId||r.studyId===item.studyId)&&(item.run==='Latest'||item.run===r.run||item.run.endsWith(' / '+r.run)))
    if(!run||!run.files.includes(item.artifact))throw Error('Choose a completed result in the Source settings')
    item.studyId=run.studyId;if(item.run!=='Latest')item.run=run.run
   }
   if(item.repeatBy&&!doc.page[0].caseTables?.[item.repeatBy])throw Error('Create case table '+item.repeatBy+' first')
   if(!item.name){item.name=item.symbol||autoLabel(item,doc,k);if(['layers','panels','decorations'].includes(k))unnamed.push([item,k])}
   prior[type]=item;last={k,id:item.id}
  }
  for(const {item,key,v,i} of pending){
   if(!v||['None','Global expressions','Local quantities only','Local style','Local palette','Manual','No style','Local appearance','Absolute position','Local'].includes(v)){item[key]='';continue}
   if(['panel','attachTo'].includes(key)&&v==='Page'){item[key]=key==='panel'?'page':'';continue}
   const options=key==='source'?[...doc.sources,...doc.datasets]:doc[links[key]]
   const ref=options.find(x=>x.name===v||x.symbol===v)
   if(!ref)throw Error('Row '+(i+1)+' · '+head(key)+' not found — '+v)
   item[key]=links[key]==='layers'?ref.id:ref.symbol
  }
  const seen=new Set()
  for(const o of Object.values(doc).flat())if(o.symbol){
   const token=(doc.panels.includes(o)?'panel/':'data/')+o.symbol
   if(seen.has(token))throw Error('Duplicate symbol '+o.symbol)
   seen.add(token)
  }
  for(const {k,id:uid} of [last])if(!uid)throw Error('Empty selection')
  for(const o of doc.layers){
   if(o.kind==='map')o.z='matrix'
   if(['field','contour'].includes(o.kind)){
    const ds=doc.datasets.find(r=>r.symbol===o.dataset)
    if(ds){o.x='x';o.y='y';o.cells='cells';if(ds.kind==='selection')o.z='selected';else o.z||=ds.previewField||ds.alias}
   }
   if(o.sampleAnchor)o.placementMode||='Data'
   if(o.annotation==='Direction')o.label=''
   if(o.kind==='connector'&&(!o.fromBox||!o.toBox||o.fromBox===o.toBox))throw Error('Choose distinct connector endpoints')
   if(o.parentGroup&&!doc.layers.some(r=>r.id===o.parentGroup&&r.panel===o.panel&&r.kind==='drawingGroup'))throw Error('Check group for '+o.name)
   if(o.styleRef){const st=doc.styles.find(a=>a.symbol===o.styleRef);if(st?.parameterName&&o.dataset)o.sweep=st.parameterName}
  }
  for(const [o,k] of unnamed)o.name=autoLabel(o,doc,k)
  const pg=doc.page[0]
  if(pg.layoutMode==='Nested')arrangeNested(doc)
  else if(pg.layoutMode!=='Free')doc.panels.forEach((o,i)=>{o.cell=String(o.cell??i);o.rect=gridRect(pg,+o.cell,o.rs||1,o.cs||1)})
  return last
 }
 function worksheet(mode='Build',caseName=''){
  if(dirty&&!apply())return
  const dlg=modal(mode==='Cases'?'Case tables':'Worksheet')
  dlg.style.width='95vw';dlg.style.maxWidth='95vw'
  const area=gen('textarea',{rows:5,placeholder:'Paste tab-separated columns with headings',style:'width:100%;white-space:pre;overflow:auto'}),grid=gen('div',{style:'max-height:38vh;overflow:auto'}),msg=gen('p'),tools=gen('div',{className:'psactions'}),cases=mode==='Cases',title=gen('input',{placeholder:'Case table name'})
  area.setAttribute('aria-label','Spreadsheet cells')
  let existing=[],data=cases?[['Case','Value'],['A','1']]:[['Type','Name','Panel','Dataset','X','Y','Label'],['Line','','','','','','']],focusCol=0,focusRow=1
  function draw(){
   const table=gen('table',{className:'psgrid'});grid.replaceChildren(table)
   data.forEach((row,i)=>{
    const tr=gen('tr')
    data[0].forEach((label,j)=>{
     const el=gen('input',{value:row[j]??'',onfocus:()=>{focusRow=i;focusCol=j},oninput:()=>{row[j]=el.value;area.value=joinTable(data)}})
     el.setAttribute('aria-label',(i?label+' row '+i:'Column '+(j+1)))
     if(!i||label==='Type')el.setAttribute('list',i?'psTypes':'psColumns')
     el.onpaste=e=>{const v=e.clipboardData.getData('text/plain');if(!/[\t\n]/.test(v))return;e.preventDefault()
      splitTable(v).forEach((r,u)=>{data[i+u]??=[];r.forEach((c,z)=>data[i+u][j+z]=c)});draw()}
     tr.append(gen('td',{},el))
    })
    if(i&&!existing.length)tr.append(gen('td',{},button('Duplicate row',()=>{data.splice(i+1,0,[...row]);draw()})),gen('td',{},button('Remove',()=>{data.splice(i,1);draw()})))
    table.append(tr)
   })
   area.value=joinTable(data)
  }
  function load(){data=splitTable(area.value);if(data.length)draw()}
  area.onchange=load
  const menuType=menu(Object.keys(catalogRows))
  const addRow=()=>{data.push(data[0].map(x=>x==='Type'?menuType.value:''));draw()}
  if(cases){
   const saved=menu([['','New case table'],...Object.keys(m.page[0].caseTables||{})],'',e=>{
    if(!saved.value)return
    const rows=m.page[0].caseTables[saved.value];title.value=saved.value;data=[Object.keys(rows[0]),...rows.map(r=>Object.values(r))];draw()
   })
   saved.setAttribute('aria-label','Case table')
   tools.append(saved,title)
   if(caseName){saved.value=caseName;saved.onchange()}
  }else{
   tools.append(menuType,button('Choose columns',()=>{
    const [k,t]=catalogRows[menuType.value]
    const keys=['name',...(k==='layers'?['panel','dataset']:[]),...Object.keys(defaults(k,t)).filter(x=>!['kind','parameter'].includes(x))]
    data=[['Type',...new Set(keys.map(head))]];existing=[];addRow()
   }),button('Edit selection',()=>{
    try{
     const rows=picked.size?selected():[get()]
     if(!rows.length||!rows[0])throw Error('Select one or more items')
     const keys=[...new Set(rows.flatMap(o=>Object.keys(o).filter(key=>colKeys.includes(key)&&!['id','kind','parameter','quantities'].includes(key)&&typeof o[key]!=='object')))]
     existing=rows.map(o=>{
      const k=Object.keys(m).find(k=>m[k].includes(o))
      const type=Object.entries(catalogRows).find(([,spec])=>spec[0]===k&&(k==='variables'?!!o.parameter===(spec[1]==='parameter'):!o.kind||spec[1]===o.kind))?.[0]
      if(!type)throw Error('Use Settings for this item')
      return {id:o.id,type}
     })
     data=[['Type',...keys.map(head)],...rows.map((o,i)=>[existing[i].type,...keys.map(key=>Object.values(m).flat().find(v=>v.id===o[key])?.name??o[key]??'')])]
     draw()
    }catch(e){msg.textContent=e.message}
   }))
  }
  tools.append(button('Add row',addRow),button('Add column',()=>{data[0].push('');draw();grid.scrollLeft=grid.scrollWidth}),button('Fill down',()=>{for(let j=Math.max(1,focusRow)+1;j<data.length;j++)data[j][focusCol]=data[focusRow][focusCol];draw()}))
  dlg.append(tools,gen('p',{textContent:cases?'One row per case. Use {{column}} in a worksheet cell and set Repeat over to the table name.':'Paste headings and values below or edit individual cells. Use tree names or symbols for references. Blank cells use defaults. Type ~ to clear a value.'}),area,grid,msg)
  dlg.append(gen('datalist',{id:'psColumns'},...new Set(['Type',...colKeys.map(head)].map(v=>gen('option',{value:v})))),gen('datalist',{id:'psTypes'},...Object.keys(catalogRows).map(v=>gen('option',{value:v}))))
  dlg.append(button(cases?'Save cases':'Apply rows',()=>{
   try{
    load();const doc=clone(m)
    let dest={k:'page',id:doc.page[0].id,mode:'Page'}
    if(cases){
     const [cols,...rows]=data
     if(!/^[\w -]+$/.test(title.value)||!rows.length||rows.length>500||cols.some(x=>!/^[A-Za-z]\w*$/.test(x))||new Set(cols).size!==cols.length)throw Error('Check table name and distinct column names')
     const tables=doc.page[0].caseTables??={}
     if(Object.hasOwn(Object.prototype,title.value))throw Error('Choose another table name')
     tables[title.value]=rows.map(r=>Object.fromEntries(cols.map((key,i)=>[key,r[i]??''])))
    }else dest=buildRows(data,doc,existing)
    commit(doc,dest);dlg.close()
   }catch(e){msg.textContent=e.message}
  }))
  if(!cases){
   const list=menu([['','Component library'],...(preview?.library||[]).map((x,i)=>[String(i),x.title])]),vars=gen('div'),name=gen('input',{placeholder:'New component name'})
   let inputs=[]
   list.onchange=()=>{
    vars.replaceChildren();inputs=[];if(list.value==='')return
    const sheet=preview.library[+list.value].sheet
    for(const key of new Set([...sheet.matchAll(/\[\[(\w+)\]\]/g)].map(r=>r[1]))){
     const el=gen('input');inputs.push([key,el]);vars.append(field(key,el))
    }
    vars.append(button('Insert component',()=>{existing=[];area.value=sheet.replace(/\[\[(\w+)\]\]/g,(_,k)=>inputs.find(([key])=>key===k)[1].value);load()}))
   }
   dlg.append(gen('details',{},gen('summary',{textContent:'Component library'}),list,vars,gen('p',{textContent:'Use [[input]] for exposed parameters. Saved worksheets are available to other tasks on this server.'}),name,button('Save component',async()=>{
    try{
     const res=await svc.network.requestJson(svc.network.endpoint('kernelCommandRun'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({registryId:'plotRenderer',entry:'--render',args:[],cwd:folder(),stdin:JSON.stringify({model:{title:name.value,sheet:area.value},format:'component'}),expectedOutputs:[]})})
     msg.textContent=res.success?'Component saved. Refresh the preview to update the library.':res.stderr||res.error
    }catch(e){msg.textContent=e.message}
   })))
  }
  draw()
 }


 function columnsFor(ds){
  const def=m.definitions.find(v=>v.symbol===ds?.definition)
  return [...new Set([...Object.keys(preview?.data?.[ds?.symbol]||{}),... [def,ds].flatMap(d=>JSON.parse(d?.quantities||'[]').map(r=>r[0])),...m.variables.map(v=>v.symbol)])]
 }
 function picker(d,title,values,v=''){
  const list=gen('datalist',{id:id()},...values.map(x=>new Option(x,x)))
  const input=gen('input',{value:v})
  input.setAttribute('list',list.id);d.append(list,field(title,input));return input
 }
 function work(title){
  const d=modal(title),err=gen('p',{role:'alert'})
  const input=(label,v='',choices)=>{const c=choices?menu(choices,v):typeof v==='boolean'?gen('input',{type:'checkbox',checked:v}):gen('input',{value:v});d.append(field(label,c));return c}
  const finish=(label,fn)=>d.append(err,button(label,()=>{try{
   if(dirty)throw Error('Apply pending settings first')
   const doc=clone(m),s=fn(doc)
   if(s)commit(doc,s)
   d.close()
  }catch(e){err.textContent=e.message}}))
  return {d,input,finish}
 }
 const makeLayer=(doc,p,kind,v)=>{const l={...defaults('layers',kind),id:id(),panel:p.symbol,kind,...v};doc.layers.push(l);l.name??=autoLabel(l,doc,'layers');return l}
 function buildPlot(p,initial){
  const {d,input,finish}=work('Build scientific plot')
  const options=['Comparison','XY','Sweep','Complex','Field','Distribution','Grouped bars','Geometry','Image']
  const mode=input('Plot family',initial||'Comparison',options),body=gen('div');d.append(body)
  function redraw(){
   body.replaceChildren()
   const type=mode.value,fieldPlot=type==='Field',geo=type==='Geometry',image=type==='Image'
   const tables=m.datasets.filter(o=>fieldPlot?['mesh','selection'].includes(o.kind):!['mesh','matrix'].includes(o.kind))
   const cols=[...new Set(tables.flatMap(columnsFor))]
   const pick=(title,v='')=>picker(body,title,cols,v)
   const add=(title,el)=>{body.append(field(title,el));return el}
   const check=(title,checked=false)=>add(title,gen('input',{type:'checkbox',checked}))
   const multi=['Comparison','Grouped bars'].includes(type)
   const sets=multi?tables.map((o,i)=>[o,check('Include '+o.name,i===0)]):[]
   const ds=multi||geo||image?null:add('Plot dataset',menu(tables.map(o=>[o.symbol,o.name])))
   const x=fieldPlot||image?null:pick(geo?'Vertices X':'Common X',geo?'[0,1,1,0]':cols[0])
   const y=image||type==='Distribution'?null:pick(geo?'Vertices Y':'Response',geo?'[0,0,1,1]':fieldPlot?tables[0]?.alias:cols[1])
   const ref=type==='Comparison'?add('Reference dataset',menu([['','None'],...tables.map(o=>[o.symbol,o.name])])):null
   const rx=ref&&pick('Reference X'),ry=ref&&pick('Reference Y')
   const sweep=['Complex','Sweep','XY'].includes(type)?add('Series style',menu([['','None'],...m.styles.filter(r=>r.series).map(r=>[r.symbol,r.name])])):null
   const by=sweep&&pick('Sweep quantity')
   const views=type==='Complex'?['Real','Imaginary','Magnitude','Magnitude squared','Phase (degrees)','Complex plane'].map((v,i)=>[v,check(v,i<2)]):[]
   const contour=fieldPlot&&check('Add contours'),outline=fieldPlot&&check('Draw mesh boundary'),bar=fieldPlot&&check('Include colorbar',true)
   const path=image&&pick('Image path'),legend=multi&&check('Include legend',true)
   const colors=['#186cc0','#d65327','#008877','#9745a6','#e09f28']
   body.append(button('Insert plots',()=>{
    try{
     const doc=clone(m),pg=doc.page[0]
     const a=x?.value,b=y?.value
     if((x&&!a)||(y&&!b)||(ds&&!ds.value))throw Error('Choose a dataset and the required quantities.')
     const selected=sets.filter(r=>r[1].checked)
     if(multi&&!selected.length)throw Error('Select at least one dataset.')
     const insert=(kind,v,panel=p)=>makeLayer(doc,panel,kind,v)
     if(ref?.value){
      if(!ry.value)throw Error('Choose a reference response.')
      insert('line',{dataset:ref.value,x:rx.value||a,y:ry.value,label:m.datasets.find(o=>o.symbol===ref.value).name,color:'#536373'})
     }
     if(multi){
      selected.forEach(([o],i)=>{
       const prior=m.layers.findLast(l=>l.dataset===o.symbol&&l.kind===(ref?'points':'bars'))
       const style=prior?Object.fromEntries(visual.filter(k=>k in prior).map(k=>[k,prior[k]])):{color:colors[i%5]}
       insert(ref?'points':'bars',{dataset:o.symbol,x:a,y:b,label:prior?.label||o.name,...style,...(ref?{}:{group:i+1,groups:selected.length})})
      })
      if(legend.checked)doc.decorations.push({...defaults('decorations','legend'),name:p.name+' legend',panel:p.symbol,id:id()})
     }else if(geo)insert('polygon',{x:a,y:b})
     else if(image)insert('image',{path:path.value,x:'0',y:'0'})
     else if(fieldPlot){
      const props={dataset:ds.value,x:'x',y:'y',z:b,cells:'cells'}
      const scaleRef=unique('colour',doc.decorations)
      if(bar.checked){
       doc.decorations.push({...defaults('decorations','scale'),symbol:scaleRef,id:id(),name:b+' scale',range:'[min('+b+'),max('+b+')]'})
       doc.decorations.push({...defaults('decorations','bar'),scaleRef,id:id(),name:b+' bar',attachTo:p.symbol,anchorPoint:'1,0',dx:6,colorbar:JSON.stringify([0,0,.015,rectOf(p)[3]])})
      }
      insert('field',{...props,extent:'[min(x),max(x),min(y),max(y)]',...(bar.checked?{scaleRef}:{})})
      if(contour.checked)insert('contour',{...props,levels:'linspace(min('+b+'),max('+b+'),10)',color:'#283949'})
      if(outline.checked)insert('contour',{...props,levels:'',boundaryOnly:true,color:'#152f4c'})
     }else if(type==='Distribution')insert('histogram',{dataset:ds.value,x:a})
     else{
      const chosen=views.length?views.filter(v=>v[1].checked).map(v=>v[0]):['XY']
      if(type==='Sweep'&&!by.value&&!m.styles.some(st=>st.symbol===sweep.value&&st.parameterName))throw Error('Choose a sweep quantity or a sweep style.')
      if(!chosen.length)throw Error('Choose one or more views.')
      const r=chosen.length>1?rectOf(p):null
      if(chosen.length>1&&pg.layoutMode!=='Free')throw Error('Use Free layout to split this panel.')
      chosen.forEach((v,i)=>{
       const plane=v==='Complex plane'
       const target=i?{...p,id:id(),symbol:unique('plot',doc.panels),name:v}:doc.panels.find(o=>o.id===p.id)
       if(i)doc.panels.push(target)
       if(chosen.length>1)target.rect=JSON.stringify([r[0],r[1]+r[3]*(1-(i+1)/chosen.length),r[2],r[3]*.82/chosen.length])
       if(views.length){target.ylabel=plane?'Im':v;target.xlabel=plane?'Re':a;target.equal=plane}
       insert('line',{dataset:ds.value,x:plane?'real('+b+')':a,y:plane?'imag('+b+')':b,transform:({Real:'real',Imaginary:'imag',Magnitude:'absolute','Magnitude squared':'power','Phase (degrees)':'phase'})[v]||'',coordinate:plane?a:'',sweep:by.value,styleRef:sweep.value},target)
      })
     }
     commit(doc,{k:'panels',id:p.id});d.close()
    }catch(e){error.textContent=e.message}
   }))
  }
  const error=gen('p',{role:'alert'});d.append(error);mode.onchange=redraw;redraw()
 }
 function rectOf(p){
  const r=p.rect.replace(/[\[\]]/g,'').split(',').map(Number)
  if(r.length!==4||!r.every(Number.isFinite))throw Error('Use numeric panel bounds')
  return r
 }
 function arrangePanel(p){
  const {d,input,finish}=work('Arrange panel')
  const op=input('Operation','Split right',['Split right','Split below','Insert left','Insert above','Match width','Match height','Align X','Align Y','Equal widths','Equal heights','Merge','Reserve colorbar'])
  const other=input('Neighbour',null,m.panels.filter(q=>q!==p).map(q=>[q.id,q.name]))
  const gap=input('Gap fraction','0.04')
  d.append(gen('p',{textContent:'Applies to page fractions. Switches to Free layout. Merge keeps both sets of layers on the selected axes.'}))
  finish('Arrange',doc=>{
   const q=doc.panels.find(v=>v.id===other.value),a=doc.panels.find(v=>v.id===p.id)
   const r=rectOf(a),g=+gap.value,s=op.value
   doc.page[0].layoutMode='Free'
   if(!Number.isFinite(g)||g<0)throw Error('Enter a nonnegative gap.')
   if(/Split|Insert/.test(s)){
    const j=/below|above/.test(s)?1:0,n=(r[2+j]-g)/2
    if(n<=0)throw Error('Reduce gap')
    r[2+j]=n;const z=r.slice()
    ;(/right|above/.test(s)?z:r)[j]+=n+g
    const symbol=unique('plot',doc.panels)
    doc.panels.push({...defaults('panels'),symbol,name:symbol,id:id(),rect:JSON.stringify(z)})
   }else if(s==='Reserve colorbar')r[2]-=g
   else{
    if(!q||q.id===a.id)throw Error('Choose a neighbour')
    const t=rectOf(q)
    if(s==='Merge'){
     for(let j=0;j<2;j++){const left=Math.min(r[j],t[j]);r[j+2]=Math.max(r[j]+r[j+2],t[j]+t[j+2])-left;r[j]=left}
     for(const v of [...doc.layers,...doc.decorations])for(const k of ['attachTo','panel'])if(v[k]===q.symbol)v[k]=a.symbol
     doc.panels.splice(doc.panels.indexOf(q),1)
     const links=doc.page[0].links||{}
     for(const k of Object.keys(links))links[k]=links[k].map(g=>g.filter(x=>x!==q.id)).filter(g=>g.length>1)
    }else if(s.startsWith('Equal')){
     const j=s.endsWith('widths')?0:1,u=r[j]<t[j]?r:t,v=u===r?t:r
     const n=(v[j]+v[j+2]-u[j]-g)/2
     if(n<=0)throw Error('Reduce gap')
     u[j+2]=v[j+2]=n;v[j]=u[j]+n+g;q.rect=JSON.stringify(t)
    }else{const j=['Align X','Align Y','Match width','Match height'].indexOf(s);r[j]=t[j];if(j<2)r[j+2]=t[j+2]}
   }
   if(r[2]<=0)throw Error('Reduce gap')
   a.rect=JSON.stringify(r);return {k:'panels',id:p.id}
  })
 }


 function changePanel(p){
  const {d,input,finish}=work('Duplicate and change quantities')
  const position=input('Placement','Below',['Below','Right','Custom'])
  const bounds=input('Custom position',p.rect),symbol=input('New symbol',unique(p.symbol,m.panels)),title=input('New title',p.title)
  const share=input('Link horizontal axis',true),shareY=input('Link vertical axis',false)
  const layers=m.layers.filter(l=>l.panel===p.symbol)
  const quantities=[...new Set(layers.flatMap(l=>['x','y','z','coordinate','sweep'].map(k=>l[k])).filter(x=>x&&/[a-zA-Z_]/.test(x)))]
  const opts=[...new Set([...m.datasets.flatMap(columnsFor),...quantities])]
  const pairs=quantities.map(v=>{
   const users=layers.filter(l=>['x','y','z','coordinate','sweep'].some(k=>l[k]===v))
   const present=users.map(l=>m.datasets.find(ds=>ds.symbol===l.dataset)).filter(Boolean)
   const common=opts.filter(k=>present.every(ds=>!columnsFor(ds).length||columnsFor(ds).includes(k)))
   return [v,picker(d,'Replace '+v,common.length?common:opts,v)]
  })
  finish('Create copy',doc=>{
   if(!/^[a-zA-Z_]\w*$/.test(symbol.value)||doc.panels.some(o=>o.symbol===symbol.value))throw Error('Choose a unique symbol.')
   const cp={...p,id:id(),symbol:symbol.value,title:title.value,name:title.value||symbol.value}
   delete cp.instanceOf;delete cp.componentName
   const old=doc.layers.length
   duplicate(doc,p,cp,{keep:[true,true,true,true,true,true,true,true]})
   const map=new Map(pairs.map(([k,v])=>[k,v.value]))
   for(const l of doc.layers.slice(old)){
    for(const k of ['x','y','z','coordinate','sweep'])if(map.has(l[k]))l[k]=map.get(l[k])
    l.name=autoLabel(l,doc,'layers')
   }
   if(position.value==='Custom'){cp.rect=bounds.value;rectOf(cp)}
   else{
    const r=rectOf(p),i=position.value==='Below'?1:0
    r[i]+=(i?-1:1)*(r[i+2]+.05)
    if(r[i]<0||r[i]+r[i+2]>1){
     const size=(r[i+2]-.05)/2
     if(size<=0)throw Error('Choose a custom position.')
     const a=rectOf(p);a[i+2]=size;if(i)a[i]+=size+.05
     doc.panels.find(o=>o.id===p.id).rect=JSON.stringify(a)
     r[i]=a[i]+(i?-1:1)*(size+.05);r[i+2]=size
    }
    cp.rect=JSON.stringify(r)
   }
   const pg=doc.page[0];pg.layoutMode='Free'
   for(const key of [...(share.checked?axes.X:[]),...(shareY.checked?axes.Y:[])]){
    pg.links??={};const groups=pg.links[key]??=[]
    const g=groups.find(ids=>ids.includes(p.id));if(g)g.push(cp.id);else groups.push([p.id,cp.id])
   }
   doc.panels.push(cp);return {k:'panels',id:cp.id}
  })
 }
 function quantityTool(obj,set,fields){
  const {d,input}=work('Build quantity')
  const key=input('Write to',fields[0],fields.map(k=>[k,names[k]||k]))
  const list=[...new Set([...columnsFor(m.datasets.find(o=>o.symbol===obj.dataset)||obj),...Object.keys(preview?.data?.[obj.source]||{}),...m.evaluations.map(v=>v.symbol),...m.datasets.flatMap(ds=>columnsFor(ds).map(k=>ds.symbol+'['+JSON.stringify(k)+']'))])]
  const output=fields[0]==='derivedColumn'?input('Quantity name',''):null
  const shape=gen('small');d.append(shape)
  const a=picker(d,'Operand',list,obj[key.value]),b=picker(d,'Second operand',list)
  const formats={'As entered':'@','Real':'real(@)','Imaginary':'imag(@)','Phase (rad)':'angle(@)','Magnitude':'abs(@)','Squared magnitude':'power2(@)','Complex pair':'(@)+1j*(#)','Ratio':'(@)/(#)','Vector norm':'hypot(@,#)','Normalise':'normalize(@)','Running minimum':'cummin(@)','RMS':'rms(@)','Mean':'mean(@)','Integral':'integral(@)','Matrix row':'(@)[#,:]','Matrix column':'(@)[:,#]','Select sample':'(@)[#]','Maximum':'max(@)','Minimum':'min(@)'}
  const op=input('Function','As entered',Object.keys(formats)),out=input('Editable expression',a.value)
  const update=()=>{
   const meta=preview?.data?.[obj.dataset||obj.symbol]?.[a.value]||preview?.data?.[obj.source]?.[a.value]||preview?.data?.[a.value]
   shape.textContent=meta?.shape?(meta.complex?'Complex ':'Real ')+(['scalar','vector','matrix'][meta.shape.length]||'array')+' '+meta.shape.join(' × '):'Use Refresh to inspect data types and dimensions.'
   out.value=formats[op.value].replaceAll('@',()=>a.value).replaceAll('#',()=>b.value);b.closest('label').hidden=!formats[op.value].includes('#')}
  key.onchange=()=>{a.value=obj[key.value];update()};a.oninput=b.oninput=op.onchange=update;update()
  d.append(button('Use expression',()=>{if(output){
    const rows=JSON.parse(obj.quantities||'[]')
    if(!/^[A-Za-z_]\w*$/.test(output.value)||rows.some(r=>r[0]===output.value)){shape.textContent='Enter a unique quantity name.';return}
    set('quantities',JSON.stringify([...rows,[output.value,out.value]]))
   }else set(key.value,out.value)
   d.close();form()}))
 }
 function compound(p){
  const {d,input,finish}=work('Add drawing')
  const kind=input('Drawing type','Titled box',['Titled box','Text box','Code block','Flowchart','Callout','Dimension','Highlight'])
  const text=gen('textarea');d.append(field('Text or steps',text))
  const x=input('Left edge','0.1'),y=input('Lower edge','0.1'),w=input('Object width','0.8'),h=input('Object height','0.3')
  const targets=m.layers.filter(l=>l.panel===p.symbol&&['rectangle','image'].includes(l.kind)&&!l.parentGroup)
  const target=input('Highlight target','',[['','Manual'],...targets.map(l=>[l.id,l.name])])
  d.append(gen('p',{textContent:'Use axis units. Enter one flowchart step per line or put a heading on the first line.'}))
  finish('Insert drawing',doc=>{
   const a=+x.value,b=+y.value,u=+w.value,v=+h.value,t=kind.value,rows=text.value.split('\n')
   if(![a,b,u,v].every(Number.isFinite)||u<=0||v<=0)throw Error('Check the dimensions')
   const draw=(k,o)=>makeLayer(doc,p,k,o)
   const box={x:String(a),y:String(b),boxWidth:u,boxHeight:v,label:text.value}
   let l
   if(t==='Flowchart'){
    const step=v/rows.length
    for(const [i,label] of rows.entries()){
     const n=draw('rectangle',{...box,label,y:String(b+v-(i+1)*step),boxHeight:step*.75,radius:Math.min(step,u)*.04})
     if(l)draw('connector',{fromBox:l.id,toBox:n.id})
     l=n
    }
   }else if(t==='Highlight')l=draw('rectangle',{...box,fill:'none',color:'#efab00',...(target.value?{relativeBox:target.value}:{})})
   else if(t==='Dimension'||t==='Callout')l=draw('arrow',{x:JSON.stringify([a,a+u]),y:JSON.stringify([b,t==='Dimension'?b:b+v]),marker:t==='Dimension'?'<->':'-|>',label:text.value})
   else if(t==='Titled box'){
    l=draw('drawingGroup',{x:String(a),y:String(b),name:rows[0]||t})
    draw('rectangle',{...box,x:'0',y:'0',parentGroup:l.id,label:rows.slice(1).join('\n')})
    draw('text',{x:String(u/2),y:String(v*.85),label:rows[0],bold:true,parentGroup:l.id})
   }else l=draw('rectangle',{...box,...(t==='Code block'?{monospace:true,align:'left',inset:u*.05}:{})})
   return {k:'layers',id:l.id}
  })
 }
 function annotate(p,l){
  const {d,input,finish}=work('Add annotation')
  const types=['Horizontal reference','Reference circle','Shaded interval',...(l?['Minimum','Maximum','Direction','First','Last','Complex coordinates','Projection','Case trajectories']:[])]
  const kind=input('Mark',types[0],types)
  const start=input('Start or centre X','0'),end=input('End or radius','1'),y=input('Reference Y','0'),precision=input('Decimal places','1')
  const which=input('Series case','',['','Maximum','Minimum'])
  d.append(gen('p',{textContent:'Direction and projection use the curve coordinate. Trajectories join corresponding samples across cases. Complex labels use the selected case.'}))
  finish('Insert annotation',doc=>{
   const v=kind.value,x=+start.value,z=+end.value,b=+y.value
   if(![x,z,b].every(Number.isFinite))throw Error('Enter numeric coordinates.')
   const mark=(k,o)=>makeLayer(doc,p,k,o)
   let a
   if(v===types[0])a=mark('horizontal',{spanAxis:true,y:String(b),color:'#536373'})
   else if(v===types[1])a=mark('circle',{x:String(x),y:String(b),z:String(z),fill:'#e5f5f1'})
   else if(v===types[2])a=mark('area',{x:JSON.stringify([x,z]),spanAxis:true,fill:'#d6e5f4'})
   else a=mark('callout',{curveRef:l.id,annotation:v,caseValue:which.value,startValue:x,endValue:z,numberFormat:'.'+Math.max(0,Math.min(9,Math.round(+precision.value||0)))+'f',label:v==='Direction'?'':'{}',name:v+' · '+l.name})
   return {k:'layers',id:a.id}
  })
 }

 function quickPlot(ds,newTable=false){
  const dlg=modal('Plot selected columns'),data=preview?.data?.[newTable?ds.source:ds.symbol]||{},cols=Object.keys(data).filter(k=>!['tags','cells'].includes(k))
  const mesh=ds.kind==='mesh',x=menu(cols),y=menu(cols,mesh?ds.alias:cols[1]),kind=menu(mesh?['Field','Contour','Field with contours']:['Line','Points','Real and imaginary','Magnitude and phase','Complex plane','Squared magnitude'])
  if(!cols.length)dlg.append(gen('p',{textContent:'Refresh after selecting a data source to discover its columns.'}))
  if(!mesh)dlg.append(field('Horizontal column',x))
  dlg.append(field('Quantity column',y),field('Plot type',kind),button('Create plot',()=>{
   if(!y.value)return
   const doc=clone(m),pg=doc.page[0],target=unique('plot',doc.panels),mode=kind.value,q=y.value
   if(newTable)doc.datasets.push(ds)
   const panel={...defaults('panels'),name:target,id:id(),symbol:target,xlabel:mesh?'x':x.value,ylabel:mesh?'y':q,rect:gridRect({...pg,rows:1,cols:1},0)}
   const items=mode==='Real and imaginary'?['real('+q+')','imag('+q+')']:mode==='Magnitude and phase'?['abs('+q+')','angle('+q+')']:mode==='Squared magnitude'?['abs('+q+')**2']:mode==='Complex plane'?['imag('+q+')']:[q]
   if(mode==='Complex plane')panel.xlabel='real('+q+')'
   if(!mesh&&items.length===1)panel.ylabel=items[0]
   if(doc.panels.length&&pg.layoutMode==='Free'){
    const shift=Math.max(...doc.panels.map(p=>+p.rect.split(',')[0].replace('[','')||0))
    panel.rect=JSON.stringify([Math.min(.55,shift+.1),.15,.36,.73])
   }
   doc.panels.push(panel)
   if(pg.layoutMode==='Nested'){pg.layoutRows=JSON.stringify([...JSON.parse(pg.layoutRows),[target,'Page','Panel','1','0','0','0']]);arrangeNested(doc)}
   else if(pg.layoutMode!=='Free'){pg.rows=Math.max(pg.rows,Math.ceil(doc.panels.length/pg.cols));doc.panels.forEach((p,i)=>p.rect=gridRect(pg,i))}
   const addLayer=(t,props)=>doc.layers.push({...defaults('layers',t),panel:target,dataset:ds.symbol,id:id(),name:props.label||q,...props})
   if(mesh){
    if(mode!=='Contour')addLayer('field',{x:'x',y:'y',z:q,cells:'cells'})
    if(mode!=='Field')addLayer('contour',{x:'x',y:'y',z:q,cells:'cells',levels:'linspace(min('+q+'),max('+q+'),10)',color:'#23374b'})
   }else{
    items.forEach((v,i)=>addLayer(mode==='Points'?'points':'line',{x:panel.xlabel,y:v,label:v,color:i?'#da6034':'#186cc0'}))
    if(items.length>1)doc.decorations.push({...defaults('decorations','legend'),id:id(),name:q+' legend',panel:target})
   }
   commit(doc,{k:'panels',id:panel.id});dlg.close()
  }))
 }
 function creationOptions(k,o,set,actions,saved){
  if(saved&&k==='sources'&&o.path?.toLowerCase().endsWith('.csv'))actions.append(button('Plot CSV columns',()=>{
   const table=m.datasets.find(t=>t.kind==='table'&&t.source===saved.symbol)
   if(table)return quickPlot(table)
   quickPlot({...defaults('datasets','table'),source:o.symbol,symbol:unique(o.symbol+'Data',Object.values(m).flat()),name:o.name+' table',id:id()},true)
  }))
  if(k==='datasets'&&saved&&['mesh','table'].includes(o.kind))actions.append(button('Plot selected columns',()=>quickPlot(saved)))
  if(k!=='page'&&k!=='styles'){
   actions.append(button('Add another',()=>{
    if(!apply())return
    add(k,o.parameter?'parameter':o.kind||'',o.panel,o.parentGroup)
   }))
  }
  if(!['layers','panels','evaluations','datasets','decorations','variables'].includes(k))return
  const box=gen('details',{},gen('summary',{textContent:'Construction and repetition'}))
  box.append(field('Repeat over',menu([['','Once'],...Object.keys(m.page[0].caseTables||{})],o.repeatBy||'',e=>set('repeatBy',e.target.value))))
  if(o.repeatBy)box.append(field('Include if',menu([['','Always'],...Object.keys(m.page[0].caseTables?.[o.repeatBy]?.[0]||{})],o.when||'',e=>set('when',e.target.value))))
  const attachment=m.panels.find(p=>p.symbol===o.attachTo)
  if(attachment?.repeatBy)box.append(field('Attach case',menu([['','First'],'Last',...m.page[0].caseTables[attachment.repeatBy].map((_,i)=>String(i+1))],o.caseTarget||'',e=>set('caseTarget',e.target.value))))
  if(o.rowSeries)box.append(button('Stop repeating '+o.rowSeries,()=>{
   for(const key of ['x','y','z','label'])if(typeof o[key]==='string')set(key,o[key].replaceAll('{{index}}','0').replaceAll('{{value}}',o.rowSeries+'[0]'))
   set('rowSeries','');form()
  }))
  if(k==='layers'||k==='panels'){
   const fields=[...new Set([...categories.Appearance,...categories.Scale,'interpolation','align','valign'])].filter(x=>x in o)
   const peers=m[k].filter(v=>v.id!==o.id&&v.kind===o.kind)
   const type=family(k,o)
   const rule=menu([['','Figure defaults'],['last','Match previous'],...peers.map(v=>[v.id,v.name])])
   box.append(field('Start from',rule),button('Use appearance',()=>{
    const src=rule.value==='last'?peers.at(-1):peers.find(p=>p.id===rule.value)||{...defaults(k,o.kind),...inherited(m,k,o)}
    for(const key of fields)if(src&&key in src)set(key,src[key])
    form()
   }),button('Use as default for new objects',()=>{
    if(!apply())return
    const doc=clone(m),rules=doc.page[0].rules??={}
    rules[type]={...rules[type],...Object.fromEntries(fields.filter(x=>typeof o[x]!=='object').map(x=>[x,o[x]]))}
    commit(doc)
   }))
  }
  editor.append(box)
 }
 function containers(doc){
  const pg=doc.page[0]
  for(const c of pg.stacks||[]){
   const members=c.members.map(x=>[...doc.panels,...doc.layers].find(o=>o.id===x)).filter(Boolean)
   const n=members.length
   if(!n||c.mode==='Free')continue
   const columns=c.mode==='Horizontal'?n:c.mode==='Grid'?Math.max(1,c.cols):1,rows=c.mode==='Vertical'?n:c.mode==='Grid'?Math.ceil(n/columns):1
   const rects=members.map(o=>o.rect?o.rect.slice(1,-1).split(',').map(Number):[+o.x,+o.y,o.boxWidth||0,o.boxHeight||0])
   if(rects.some(r=>r.some(v=>!Number.isFinite(v))))throw Error('Use literal coordinates for automatic layout')
   const sizes=(j,count,span)=>{
    const available=span-2*c.pad-(count-1)*c.gap
    const natural=Array.from({length:count},(_,i)=>Math.max(...rects.filter((_,k)=>(j===2?k%columns:Math.floor(k/columns))===i).map(r=>r[j]),0))
    const weights=natural.map((v,i)=>c.spacing==='Weighted'?(c.weights[i]||1):c.spacing==='Content'?v||1:1)
    const sum=weights.reduce((a,b)=>a+b,0)
    if(available<=0)throw Error('Increase the span or reduce padding')
    return weights.map(v=>available*v/sum)
   }
   const xs=sizes(2,columns,c.w),ys=sizes(3,rows,c.h)
   const offset=(a,i)=>a.slice(0,i).reduce((a,b)=>a+b+c.gap,c.pad)
   members.forEach((o,i)=>{
    const col=i%columns,row=Math.floor(i/columns),w=xs[col],h=ys[row],z=c.align==='End'?1:c.align==='Centre'?.5:0
    const dim=(mode,size,slot,native)=>mode==='Fixed'?size:mode==='Relative'?size*slot:mode==='Fill'||c.align==='Stretch'?slot:native||slot
    const width=dim(c.widthMode,c.widthValue,w,rects[i][2]),height=dim(c.heightMode,c.heightValue,h,rects[i][3])
    const x=c.x+offset(xs,col)+(w-width)*z,y=c.y+c.h-offset(ys,row)-height-(h-height)*z
    if(o.rect)o.rect=JSON.stringify([x,y,width,height])
    else{ o.x=String(x);o.y=String(y);if('boxWidth'in o)Object.assign(o,{boxWidth:width,boxHeight:height})}
   })
  }
 }
 function stack(rows,prior){
  const panels=rows.every(o=>m.panels.includes(o))
  if(!panels&&!rows.every(o=>o.panel===rows[0].panel&&o.parentGroup===rows[0].parentGroup&&['drawingGroup','rectangle','image','text','circle'].includes(o.kind)))return message('Choose panels or drawings with a common parent')
  if(panels&&m.page[0].layoutMode!=='Free')return message('Use Free page layout for an independent container')
  const dlg=modal('Layout container'),n=panels?1:100,c=clone(prior||{members:rows.map(o=>o.id),mode:'Horizontal',spacing:'Equal',align:'Stretch',widthMode:'Auto',heightMode:'Auto',widthValue:1,heightValue:1,weights:[],x:0,y:0,w:n,h:n,gap:0,pad:0,cols:2})
  for(const [key,label,list] of [['mode','Layout',['Horizontal','Vertical','Grid','Overlay','Free']],['spacing','Distribution',['Equal','Weighted','Content']],['align','Alignment',['Start','Centre','End','Stretch']],['widthMode','Width',['Auto','Fill','Fixed','Relative']],['heightMode','Height',['Auto','Fill','Fixed','Relative']]])dlg.append(field(label,menu(list,c[key],e=>c[key]=e.target.value)))
  for(const [key,label] of Object.entries({x:'Left',y:'Bottom',w:'Container width',h:'Container height',gap:'Gap',pad:'Padding',cols:'Columns',widthValue:'Item width',heightValue:'Item height'}))dlg.append(field(label,gen('input',{type:'number',value:c[key],step:'any',oninput:e=>c[key]=+e.target.value})))
  dlg.append(field('Weights',gen('input',{value:c.weights.join(','),oninput:e=>c.weights=e.target.value.split(',').map(Number)})),button('Apply container',()=>{
   const doc=clone(m),stacks=doc.page[0].stacks??=[]
   if(prior)stacks[m.page[0].stacks.indexOf(prior)]=c;else stacks.push(c)
   try{if(!(Number.isInteger(c.cols)&&c.cols>0&&c.cols<=100)||c.weights.some(v=>!(v>0)))throw Error('Check columns and weights');commit(doc);dlg.close()}catch(e){message(e.message)}
  }))
 }


 function caseEditor(roots=[],existing=''){
  if(dirty&&!apply())return
  const doc=clone(m),pg=doc.page[0],tables=pg.caseTables||{}
  const all=Object.values(doc).flat(),scope=new Set()
  function include(o){
   if(!o||scope.has(o))return
   scope.add(o)
   if(doc.panels.includes(o)){
    for(const l of doc.layers)if(l.panel===o.symbol||l.attachTo===o.symbol)include(l)
    for(const l of doc.decorations)if(l.kind==='legend'&&l.panel===o.symbol)include(l)
   }
   if(o.kind==='drawingGroup')for(const l of doc.layers)if(l.parentGroup===o.id)include(l)
   for(const ref of [o.dataset,o.contentRef,o.source])if(ref)include([...doc.datasets,...doc.evaluations].find(v=>v.symbol===ref))
  }
  if(existing)all.filter(o=>o.repeatBy===existing).forEach(o=>scope.add(o))
  else for(const root of roots)include(all.find(v=>v.id===root.id))
  if(!scope.size)return message('Choose a panel, group or plot first')
  if(!existing&&[...scope].some(o=>o.repeatBy))return message('Edit the existing cases from the tree or choose an independent dataset.')
  if(!existing&&pg.layoutMode!=='Free'&&[...scope].some(o=>o.rect))return message('Set page layout to Free before repeating panels')
  const d=modal(existing?'Edit cases':'Repeat over cases')
  d.style.maxWidth='94vw';d.style.width='850px'
  const title=gen('input',{value:existing||'Cases',disabled:!!existing})
  const count=gen('input',{type:'number',min:1,max:500,value:existing?tables[existing].length:2})
  const grid=gen('div',{className:'pscasegrid'}),note=gen('p',{role:'status'}),fields=[],plans=[]
  const rows=existing?clone(tables[existing]):[{},{}]
  const label=o=>o.name||o.symbol
  function offer(name,key,val,bind,kind='text',hint=''){
   if(val==null||String(val).includes('{{'))return
   fields.push({name,key,val,bind,kind,hint})
  }
  const panels=[...scope].filter(o=>o.rect)
  if(panels.length){
   const coords=panels.map(o=>o.rect.slice(1,-1).split(','))
   for(const [i,key] of ['Left','Bottom','Width','Height'].entries()){
    const same=coords.every(a=>a[i]===coords[0][i])
    for(const [j,p] of panels.entries()){
     if(same&&j)continue
     offer((same?'Panels':label(p))+' · '+key,key,coords[j][i],(token)=>{
      for(const q of same?panels:[p]){
       const a=q.rect.slice(1,-1).split(',');a[i]=token;q.rect='['+a.join(',')+']'
      }
     },'number')
    }
   }
  }
  const colours=new Map()
  for(const o of scope){
   if(o.kind==='mesh'){
    const keys=['nodes','connectivity','tags','field'].filter(k=>o[k])
    let prefix=o.nodes||''
    while(prefix&&!keys.every(k=>o[k].startsWith(prefix)))prefix=prefix.slice(0,-1)
    prefix=prefix.replace(/[_-]+$/,'')
    if(prefix)offer(label(o)+' · Mesh prefix','Prefix',prefix,t=>{for(const k of keys)o[k]=t+o[k].slice(prefix.length)},'text',keys.map(k=>o[k]).join(', '))
   }
   if(o.color&&!o.color.includes('{{')){if(!colours.has(o.color))colours.set(o.color,[]);colours.get(o.color).push(o)}
   for(const key of ['label','title','x','y','z','quantity','domain','expression','xlim','ylim','levels','width','boxWidth','boxHeight','fontSize','fill','field','nodes','connectivity','tags','color','dx','dy']){
    if(o[key]==null||o[key]===''&&key!=='label'||key==='label'&&o.contentRef)continue
    const number=typeof o[key]==='number'
    offer(label(o)+' · '+head(key),key.charAt(0).toUpperCase()+key.slice(1),o[key],token=>{
     if(number)(o.caseValues??={})[key]=token
     else o[key]=token
    },number?'number':key==='label'||key==='title'?'label':'text')
   }
   if('visible'in o&&!o.when)offer(label(o)+' · Include','Include',true,t=>o.when=t.slice(2,-2),'check')
  }
  for(const [ink,items] of colours)if(items.length>1)offer('Colour '+ink+' · '+items.length+' objects','Ink',ink,t=>items.forEach(o=>o.color=t),'text',items.map(label).join(', '))
  let choice=menu([['','Choose a varying setting'],...fields.map((v,i)=>[String(i),v.name])])
  const columns=existing?Object.keys(rows[0]).map(key=>({key,kind:[...scope].some(o=>o.when===key)?'check':rows.some(r=>String(r[key]).includes('\n'))?'label':'text'})):[]
  const link=menu([['','New column']])
  function draw(){
   grid.replaceChildren()
   const table=gen('table',{className:'psgrid'}),tr=gen('tr',{},gen('th',{textContent:'Case'}))
   link.replaceChildren(new Option('New column',''))
   for(const c of columns){
    tr.append(gen('th',{textContent:c.caption||c.key,title:c.hint||c.key}))
    link.add(new Option(c.caption||c.key,c.key))
   }
   table.append(tr)
   rows.forEach((r,i)=>{
    const line=gen('tr',{},gen('td',{textContent:i+1}))
    for(const c of columns){
     const box=c.kind==='label'?gen('textarea',{rows:3,value:r[c.key]}):gen('input',{type:c.kind==='check'?'checkbox':c.kind==='number'?'number':'text',step:'any',value:r[c.key],checked:!['false','0','no',''].includes(String(r[c.key]).toLowerCase())})
     box.setAttribute('aria-label',c.key+' case '+(i+1));box.oninput=()=>r[c.key]=c.kind==='check'?Number(box.checked):box.value
     line.append(gen('td',{},box))
    }
    line.append(gen('td',{},button('Duplicate',()=>{rows.splice(i+1,0,clone(r));count.value=rows.length;draw()})),gen('td',{},button('Remove',()=>{if(rows.length>1){rows.splice(i,1);count.value=rows.length;draw()}})))
    table.append(line)
   })
   grid.append(table)
   note.textContent=rows.length+' cases · '+scope.size+' linked items'+(panels.length?' · '+panels.length*rows.length+' panels':'')
  }
  count.onchange=count.oninput=()=>{
   if(!Number.isInteger(+count.value)||+count.value<1||+count.value>500)return
   while(rows.length<+count.value)rows.push(clone(rows.at(-1)))
   rows.length=+count.value;draw()
  }
  const add=button('Vary setting',()=>{
   if(!choice.value)return
   const v=fields[+choice.value]
   if(plans.some(p=>p.v===v))return
   let key=link.value
   if(!key){
    key=v.key;let n=1;while(columns.some(c=>c.key===key))key=v.key+(++n)
    columns.push({key,kind:v.kind,caption:v.name,hint:v.hint})
    rows.forEach(r=>r[key]=v.val)
   }else if((columns.find(c=>c.key===key).kind==='check')!==(v.kind==='check')){note.textContent='Choose a matching value type';return}
   plans.push({key,v});choice.selectedOptions[0].disabled=true;choice.value='';draw()
  })
  d.append(field('Case name',title),field('Number of cases',count),gen('details',{},gen('summary',{textContent:'Included items'}),gen('p',{textContent:[...scope].map(label).join(' · ')})),field('Vary',choice),field('Use values from',link),add,note,grid)
  d.append(button('Apply cases',()=>{
   const name=title.value.trim()
   if(!/^[\w -]+$/.test(name)||!existing&&name in tables||!columns.length||rows.length>500||+count.value!==rows.length){note.textContent='Choose a unique name, a valid count and at least one setting';return}
   if(rows.some(r=>columns.some(c=>c.kind==='number'&&(!String(r[c.key]).trim()||!Number.isFinite(+r[c.key]))))){note.textContent='Enter numbers in every numeric cell';return}
   for(const {key,v} of plans)v.bind('{{'+key+'}}')
   for(const item of scope)item.repeatBy=name
   ;(pg.caseTables??={})[name]=rows
   picked.clear()
   try{commit(doc);d.close();run('preview')}catch(err){note.textContent=err.message}
  }))
  draw()
 }
 function vectorRepeat(o){
  const d=modal('Repeat for each value'),select=menu([...m.variables.map(v=>[v.symbol,v.name]),...Object.keys(preview?.data?.[o.dataset]||{}).map(key=>[key,key])]),hint=gen('p')
  const keys=['x','y','z','expression','quantity','label'].filter(k=>typeof o[k]==='string'&&o[k].includes('[0]'))
  d.append(field('Vector',select),gen('p',{textContent:'Choose the coordinates that should follow each entry of the vector. Begin with the first sample.'}))
  const checks=keys.map(k=>{const c=gen('input',{type:'checkbox',checked:true});d.append(field(head(k)+' · '+o[k],c));return c})
  d.append(hint,button('Repeat values',()=>{
   if(!select.value||!checks.some(c=>c.checked)){hint.textContent='Choose a vector and at least one expression containing [0]';return}
   const doc=clone(m),v=doc.layers.find(l=>l.id===o.id)
   v.rowSeries=select.value
   keys.forEach((k,i)=>{if(checks[i].checked)v[k]=v[k].replaceAll('[0]','[{{index}}]')})
   commit(doc);d.close()
  }))
 }


 function groupActions(){
  if(!picked.size)return
  tree.append(button('Repeat selected over cases',()=>caseEditor(selected())),button('Layout container',()=>stack(selected())),button('Edit together',bulk),button('Repeat selection',()=>repeat(selected())))
  if(selected().some(o=>!shapes.includes(o.kind))){tree.append(button('Clear selection',()=>{picked.clear();refresh()}));return}
  const selectAction=menu([['','Edit selection ('+picked.size+')'],'Group','Ungroup','Left','Centre X','Right','Top','Centre Y','Bottom','Space X','Space Y','Match width','Match height','Front','Back','Clear'],'',e=>{
   const action=e.target.value;e.target.value=''
   if(action==='Clear'){picked.clear();refresh();return}
   if(dirty&&!apply())return
   try{
    const doc=clone(m),uid=organise(doc,picked,action,id())
    picked.clear();commit(doc,uid?{k:'layers',id:uid}:{k:'page',id:doc.page[0].id,mode:'Page'})
   }catch(err){message(err.message)}
  })
  selectAction.setAttribute('aria-label','Edit selection');selectAction.className='psadd';tree.append(selectAction)
 }
 function pick(o){
  
  if(picked.has(o.id))picked.delete(o.id);else picked.add(o.id)
  refresh()
 }
 function duplicatePanel(o,linked=false){
  const dlg=gen('dialog',{className:'psdialog'}),sets=[...new Set(m.layers.filter(l=>l.panel===o.symbol&&l.dataset).map(l=>l.dataset))]
  const from=menu(sets),to=menu(m.datasets.map(d=>[d.symbol,d.name]),sets[0])
  const names=['Keep axes','Keep colour scale','Keep annotations','Rebind evaluations','Rebind derived quantities','Share colour scale','Copy attached colour bar','Share styles']
  const settings=names.map((n,i)=>gen('input',{type:'checkbox',checked:i!==6}))
  const warning=gen('p',{role:'alert'})
  const hint=gen('p')
  const check=()=>{
   const a=m.datasets.find(v=>v.symbol===from.value),b=m.datasets.find(v=>v.symbol===to.value)
   const missing=Object.keys(preview?.data?.[a?.symbol]||{}).filter(k=>!(k in (preview?.data?.[b?.symbol]||{})))
   hint.textContent=missing.length?'Check missing columns: '+missing.join(', '):'Review the copy in Preview before saving. Attached labels follow the new panel.'
  }
  from.onchange=to.onchange=check;check()
  dlg.append(field('Source dataset',from),field('Replace with',to),hint,...settings.map((el,i)=>field(names[i],el)),warning,button('Duplicate panel',()=>{
   try{
    if(preview?.key===fingerprint(m)&&preview.data?.[to.value]){
     const a=preview.data[from.value],b=preview.data[to.value]
     for(const l of m.layers.filter(v=>v.panel===o.symbol&&v.dataset===from.value))for(const key of exprKeys)
      for(const x of String(l[key]||'').match(/[a-zA-Z_]\w*/g)||[])if(a&&Object.hasOwn(a,x)&&!Object.hasOwn(b,x))throw Error('Missing column '+x+' on destination')
    }
    mutate('Duplicate',{from:from.value,to:to.value,keep:settings.map(x=>x.checked),linked});dlg.close()
   }catch(e){warning.textContent=e.message}
  }),button('Cancel',()=>dlg.close()))
  root.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.showModal()
 }
 function quantityBrowser(el){
  const dlg=gen('dialog',{className:'psdialog'}),value=gen('input',{value:el.value,style:'width:100%'}),op=menu([['','As selected'],['real','Real part'],['imag','Imaginary part'],['abs','Magnitude'],['power2','Magnitude squared'],['angle','Phase (rad)'],['normalize','Normalize by peak magnitude'],['min','Minimum'],['max','Maximum'],['integral','Integral (unit spacing)'],['rms','RMS (samples)']])
  function use(){
   el.value=op.value?op.value+'('+value.value+')':value.value;el.dispatchEvent(new Event('input',{bubbles:true}));dlg.close()
  }
  dlg.append(field('Operation',op),field('Expression to insert',value),button('Insert',use),button('Cancel',()=>dlg.close()))
  if(!preview?.browser||preview.key!==fingerprint(m))dlg.append(gen('p',{textContent:'Refresh after applying changes to list available quantities.'}))
  for(const [key,list] of Object.entries(preview?.browser||{})){
   const group=gen('details',{},gen('summary',{textContent:key}))
   for(const path of list){
    const b=button(path,()=>value.value=path);b.ondblclick=use;b.style.display='block';group.append(b)
   }
   dlg.append(group)
  }
  root.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.showModal()
 }
 function checkFigure(){
  if(dirty&&!apply())return
  const dlg=gen('dialog',{className:'psdialog'}),body=gen('div')
  dlg.append(gen('h3',{textContent:'Publication checks'}),body,button('Close',()=>dlg.close()))
  root.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.showModal()
  body.textContent='Checking data and rendering…'
  run('preview')
  const rev=serial
  queue.then(()=>{
   body.replaceChildren()
   let count=0
   issues=[];const warn=(k,o,txt)=>{issues.push({k,o,txt});count++;const b=button((o?.name||'Page')+' — '+txt,()=>{dlg.close();if(o)select({k,id:o.id});else select({k:'page',id:m.page[0].id,mode:'Page'})});b.style.display='block';body.append(b)}
   if(!svg||preview?.key!==fingerprint(m)||rev!==serial){
    const err=status.textContent
    const candidates=['layers','sources','datasets','variables','evaluations'].flatMap(k=>m[k].map(o=>[k,o])).sort((a,b)=>b[1].name.length-a[1].name.length)
    const match=candidates.find(([k,o])=>err.includes(o.name+' /')||err.includes(o.name+' :'))
    warn(match?.[0],match?.[1],err||'Refresh required')
   }else for(const [i,msg] of preview.warnings||[])warn('layers',m.layers[preview.origins?.layers?.[i]??i],msg)
   for(const k of ['sources','datasets','variables','styles','evaluations','definitions'])for(const o of m[k])if(!references(m,o).length&&!m.datasets.some(x=>x.definition===o.symbol))warn(k,o,'Check unused definition')
   for(const o of m.layers){
    if(o.scaleRef&&!m.decorations.some(d=>d.symbol===o.scaleRef))warn('layers',o,'Missing colour scale')
    if(['field','map'].includes(o.kind)&&!o.scaleRef&&m.layers.some(l=>l!==o&&l.kind===o.kind&&l.z===o.z&&!l.scaleRef&&(l.range!==o.range||l.palette!==o.palette)))warn('layers',o,'Check different scales for the same quantity')
    if(o.kind==='image'&&o.path&&!o.keepAspect)warn('layers',o,'Image may be stretched')
   }
   scientific(warn);if(treeMode==='Warnings')refresh();if(!count)body.textContent='No issues detected. Review the final PDF at print size.'
  })
 }


 function context(e,s){
   e.preventDefault();select(s)
   const o=get(s),p=s.k==='panels',dlg=gen('dialog',{className:'psdialog psmenu'})
   function action(title,fn){dlg.append(button(title,()=>{dlg.close();fn()}))}
   if(['panels','layers','datasets','evaluations','variables'].includes(s.k))action(o.repeatBy?'Edit cases':'Repeat over cases',()=>caseEditor([o],o.repeatBy))
   if(s.k==='layers'&&['x','y','z'].some(k=>String(o[k]).includes('[0]')))action('Repeat for each value',()=>vectorRepeat(o))
   if(s.k==='layers'&&['line','points','step'].includes(o.kind))action('Annotate curve',()=>annotate(m.panels.find(p=>p.symbol===o.panel),o))
   for(const name of ['Create component','Insert component','Edit component','Detach instance']){
     const target=[...editor.querySelectorAll('.psactions button')].find(el=>el.textContent===name)
     if(target)action(name,()=>target.click())
   }
   if(p){
    action('Build plot',()=>buildPlot(o));action('Arrange panel',()=>arrangePanel(o))
    const pick=menu([['','Add plot'],...Object.entries(kinds)],'',ev=>{dlg.close();add('layers',ev.target.value,o.symbol)})
    dlg.append(pick)
    if(m.layers.some(r=>r.panel===o.symbol&&r.dataset))action('Duplicate and replace dataset',()=>duplicatePanel(o))
    action('Add annotation',()=>add('layers','text',o.symbol))
    action('Add legend',()=>add('decorations','legend',o.symbol))
    action('Add colorbar',()=>{const l=m.layers.find(v=>v.panel===o.symbol&&v.scaleRef);add('decorations','bar');if(l){Object.assign(draft,{scaleRef:l.scaleRef,attachTo:o.symbol,anchorPoint:'1,0',dx:6});form()}})
   }
   if(shapes.includes(o.kind)){
    action('Select multiple',()=>pick(o))
    if(o.kind==='drawingGroup')action('Ungroup',()=>{picked.clear();picked.add(o.id);try{const doc=clone(m);organise(doc,picked,'Ungroup');picked.clear();commit(doc,{k:'page',id:m.page[0].id,mode:'Page'})}catch(e){message(e.message)}})
   }
   action('Rename',()=>editor.querySelector('[aria-label="Name"]')?.select())
   for(const name of ['Duplicate','Up','Down','Remove'])action(name,()=>mutate(name))
   if(p||s.k==='layers'||o.kind==='bar')action(o.visible===false?'Show':'Hide',()=>{const next=clone(m);next[s.k].find(v=>v.id===s.id).visible=o.visible===false;commit(next)})
   action('Close',()=>{});root.body.append(dlg);dlg.onclose=()=>dlg.remove()
   dlg.style.cssText='margin:0;position:fixed;left:'+Math.min(e.clientX,innerWidth-240)+'px;top:'+Math.max(0,Math.min(e.clientY,innerHeight-420))+'px'
   dlg.showModal()
 }

 let editing=false;
 function commit(next,selection=sel,history=true){
  try{views.validate(next);if(history)linkPanels(next);arrangeGroups(next);containers(next);if(history&&next.page[0].id===m.page[0].id)propagate(next,m,changes=>confirm('Update component membership?\n'+changes));sync(next)}catch(e){message(e.message);throw e}
  const old=clone(m),prior=draft,wasDirty=dirty;
  if(history){undo.push([old,sel]);if(undo.length>60)undo.shift();redo=[]}
  sel=selection;dirty=false;draft=null;
  try{editing=true;svc.document.editProject(value=>Object.assign(value,pack(next)))}
  catch(e){draft=prior;dirty=wasDirty;message(e.message);if(history)undo.pop();throw e}finally{editing=false}
  closeSource();m=next;refresh()
  if(!m.panels.length&&!m.layers.length&&!m.decorations.length)drawScene()
  else if(viewMode==='graphics'&&scene&&drawScene())clearTimeout(timer)
  else if(auto&&offline&&(updatePanels||scene))localPreview()
  else if(auto&&scene&&drawScene())clearTimeout(timer)
 }
 function revert(src,dest){if(src.length){dest.push([clone(m),sel]);const [doc,s]=src.pop();commit(doc,s,false)}}
 const layout=gridRect;






 function apply(arrange=false){
  if(!draft)return true;
  const {k,id:uid}=sel,doc=clone(m),item=clone(draft);
  const idx=doc[k].findIndex(v=>v.id===uid);
  try{
   for(const el of editor.querySelectorAll(':invalid'))if(el.closest('details'))el.closest('details').open=true;   if(!editor.reportValidity())return false;
   if(k==='panels'&&item.panelType==='3D'&&item.glbFile===doc.panels[idx]?.glbFile){
    for(const [symbol,expression] of dimensions.get(draft)||[]){
     const param=views.parameters(item.id)?.get(symbol)
     if(!param)continue
     let variable=doc.variables.find(v=>v.symbol===symbol)
     if(!variable){
      if([doc.datasets,doc.sources,doc.definitions,doc.evaluations,doc.styles].some(rows=>rows.some(o=>o.symbol===symbol)))throw Error(symbol+' is already used.')
      variable={id:id(),name:symbol,symbol,parameter:true};doc.variables.push(variable)
     }
     if(!variable.parameter)throw Error(symbol+' must be a parameter.')
     variable.expression=expression;variable.unit=param.unit||''
    }
   }
   if(k==='variables'&&item.parameter&&item.expression.trim()==='')throw Error('Enter a parameter value');
   if(k==='styles'&&!item.values&&(!item.series.length||item.series.some(r=>!Number.isFinite(r.value))))throw Error('Add numeric series cases')
   if(item.kind==='callout'&&item.annotation==='Intersection'&&!item.otherRef)throw Error('Choose a second curve')
   if(item.kind==='image'&&(!item.path||item.opacity<0||item.opacity>1))throw Error('Choose an image and opacity between 0 and 1')
   if(item.kind==='connector'&&(!item.fromBox||!item.toBox||item.fromBox===item.toBox))throw Error('Choose two different endpoints')
   if(item.kind==='drawingGroup'&&doc.layers.some(l=>l.parentGroup===uid&&l.panel!==item.panel))throw Error('Move the children out of this group before changing panels')
   if(item.parentGroup&&!doc.layers.some(l=>l.kind==='drawingGroup'&&l.panel===item.panel&&l.id===item.parentGroup))throw Error('Choose a drawing group in the same panel')
   if(item.kind==='rectangle'&&(item.boxWidth<=0||item.boxHeight<=0||Math.max(item.radius,item.inset)*2>Math.min(item.boxWidth,item.boxHeight)))throw Error('Check positive dimensions, corner radius and padding')
   if(item.kind==='bar'&&!item.scaleRef)throw Error('Choose a color scale first')
   if(item.kind==='legend'&&doc.decorations.some(r=>r.kind==='legend'&&r.id!==uid&&r.panel===item.panel))throw Error('A legend already exists on this panel')
   if(k==='datasets'&&!item.source)throw Error('Select a source')
   if(k==='sources'&&item.sourceType==='Task'&&!item.artifact)throw Error('Choose a completed result')
   if(item.kind==='callout'&&!item.curveRef)throw Error('Choose a reference curve')
   if(k==='sources'&&item.sourceType==='File'&&item.autoTable&&idx<0){
    if(!item.path.toLowerCase().endsWith('.csv'))throw Error('Choose a CSV file')
    doc.datasets.push({...defaults('datasets','table'),id:id(),symbol:unique(item.symbol+'Data',[...doc.datasets,...doc.sources]),name:item.name+' table',source:item.symbol})
    if(!doc.panels.length)doc.panels.push({...defaults('panels'),id:id(),name:'Plot',symbol:'plot'})
   }
   if(idx>=0&&item.symbol&&item.symbol!==doc[k][idx].symbol)references(doc,doc[k][idx],item.symbol)
   if(k==='datasets'&&idx>=0&&item.quantities){
    const prev=JSON.parse(doc[k][idx].quantities||'[]'),now=JSON.parse(item.quantities)
    const used=doc.layers.filter(l=>l.dataset===item.symbol)
    for(const [i,[name]] of prev.entries()){
     if(now.some(r=>r[0]===name))continue
     const dest=now.length===prev.length?now[i][0]:null
     const replace=value=>typeof value==='string'?value.replace(/'[^']*'|"[^"]*"|[a-zA-Z_]\w*/g,t=>{if(t!==name)return t;if(!dest)throw Error(name+' is still in use');return dest}):value
     for(const l of used)for(const key of exprKeys)if(key in l)l[key]=replace(l[key])
     for(const r of now)r[1]=replace(r[1])
     if(item.previewField===name)item.previewField=dest||''
     for(const r of doc.variables){
      for(const q of ['"',"'"]){
       const token=item.symbol+'['+q+name+q+']'
       if(r.expression.includes(token)){if(!dest)throw Error(name+' is used by '+r.name);r.expression=r.expression.split(token).join(item.symbol+'['+q+dest+q+']')}
      }
     }
    }
    item.quantities=JSON.stringify(now)
   }
   if(k==='page'&&item.layoutMode==='Nested'&&doc.panels.some(p=>p.symbol==='Page'))throw Error('Page is reserved for the root layout')
   if(k==='panels'&&item.panelType==='3D'&&!item.glbFile?.toLowerCase().endsWith('.glb'))throw Error('Enter a project-relative GLB filename.')
   if(k==='panels'&&['page','Page'].includes(item.symbol))throw Error('Page is reserved');
   if(item.symbol&&(k==='panels'?doc.panels:[...doc.definitions,...doc.evaluations,...doc.datasets,...doc.styles,...doc.decorations,...doc.sources,...doc.variables]).some(v=>v.id!==uid&&v.symbol===item.symbol))throw Error('Symbol already used');
   if(k==='panels'&&idx<0&&doc.page[0].layoutMode!=='Nested'){
     const grid={...defaults('page'),...doc.page[0]};
     if(doc.panels.length>=grid.rows*grid.cols&&doc.panels.some(p=>p.rect===item.rect)){
       grid.cols=Math.ceil(Math.sqrt(doc.panels.length+1));grid.rows=Math.ceil((doc.panels.length+1)/grid.cols);
       if(!confirm('This panel overlaps another one. Arrange all panels in a '+grid.rows+' by '+grid.cols+' grid? Cancel keeps your custom positions.')){}else{
         doc.page[0]=grid;doc.panels.forEach((p,i)=>p.rect=layout(grid,i));item.rect=layout(grid,doc.panels.length)
       }
     }
   }




   if(k==='panels'&&doc.page[0].layoutMode&&doc.page[0].layoutMode!=='Free'&&item.cell==null)item.cell=String(idx<0?doc.panels.length:idx)
   if(k==='panels'&&doc.page[0].layoutMode!=='Nested'&&item.cell==='')doc.page[0].layoutMode='Free'

   if(k==='panels'&&item.panelType==='3D'&&!doc.panels.length&&doc.page[0].dpi===350)doc.page[0].dpi=600
   if(idx>=0)doc[k][idx]=item;else doc[k].push(item);
   if(idx<0&&item.name===proposedName&&item.symbol&&!['panels','decorations'].includes(k))item.name=item.symbol
   if(idx<0&&['panels','layers','decorations'].includes(k)&&item.name===proposedName)item.name=autoLabel(item,doc,k)
   if(arrange&&item.layoutMode==='Free')item.layoutMode='Grid'
   const pg=doc.page[0]
   if((offline||scene)&&k==='panels'&&idx>=0){
     // A manual position overrides the frozen layout for this session.
     if(item.rect!==m.panels[idx].rect){
       const [x,y,w,h]=rectOf(item)
       if(w<=0||h<=0)throw Error('Panel width and height must be positive.')
     }
   }else if(pg.layoutMode==='Nested'&&(k==='page'||k==='panels')){
     if(k==='panels'&&idx<0)pg.layoutRows=JSON.stringify([...JSON.parse(pg.layoutRows),[item.symbol,'Page','Panel','1','0','0','0']])
     arrangeNested(doc)
   }else    if(pg.layoutMode&&pg.layoutMode!=='Free'&&(k==='page'||k==='panels')){
     const occupied=new Set()
     doc.panels.forEach((p,i)=>{
      const cell=p.cell==null||p.cell===''?i:+p.cell
      p.cell=String(cell)
      p.rect=layout(pg,cell,p.rs||1,p.cs||1)
      for(let x=0;x<(p.cs||1);x++)for(let y=0;y<(p.rs||1);y++){
        const j=cell+x+y*pg.cols
        if(occupied.has(j))throw Error('Overlapping cells. Choose another cell or Free mode.')
        occupied.add(j)
      }
     })
   }
   commit(doc);return true;
  }catch(e){message(e.message);return false}
 }
 let sourceTable
 function closeSource(){
  sourceTable?.close();sourceTable=null
 }
 async function command(payload,cwd=folder(),expectedOutputs=[]){
  const request={registryId:'plotRenderer',entry:'--render',args:[],cwd,
    stdin:JSON.stringify(payload),expectedOutputs}
  const result=await svc.network.requestJson(svc.network.endpoint('kernelCommandRun'),{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(request)})
  if(!result.success)throw Error(result.stderr||result.error||'Rendering failed')
  return result.stdout
 }
 async function readMemory(payload,signal){
  const chunks=[]
  let digest
  for(let part=0;;part++){
   signal?.throwIfAborted()
   const result=JSON.parse(await command({...payload,part}))
   signal?.throwIfAborted()
   if(part&&digest!==result.digest)throw Error('Inputs changed during transfer. Refresh again.')
   digest=result.digest
   chunks.push(Uint8Array.from(atob(result.data),c=>c.charCodeAt(0)))
   if(!result.more)break
  }
  const blob=new Blob(chunks)
  if(payload.format==='source')return new Response(blob)
  return new Response(blob.stream().pipeThrough(new DecompressionStream('deflate'))).json()
 }
 function showSource(item){
  closeSource()
  if(item.sourceType==='Task'&&!completedRuns.length){
   const current=m
   readMemory({format:'catalog'}).then(({runs})=>{
    if(!disposed&&current===m&&get()?.id===item.id){
     completedRuns=runs
     if(runs.length)showSource(item)
     else message('No completed task results.')
    }
   }).catch(e=>message(e.message))
   return
  }
  sourceTable=openSourceTable(stage,item,folder(),completedRuns,(path,signal)=>readMemory({format:'source',path},signal),closeSource)
 }
 function showDataset(item){
  closeSource()
  const doc=m,path=folder(),cases=datasetCases(item,doc)
  async function load(id,signal){
   const job=queue.then(()=>readMemory({format:'dataset',model:pack(doc),id},signal))
   queue=job.then(()=>{},()=>{})
   return job
  }
  sourceTable=openDatasetTable(stage,item,cases,load,closeSource)
 }
 function selectTreeItem(s){
  select(s)
  if(sel?.k!==s.k||sel.id!==s.id||dirty)return
  if(offline&&['sources','datasets'].includes(s.k))return message('Data tables are available on the server.')
  if(s.k==='sources')showSource(get())
  if(s.k==='datasets')showDataset(get())
 }
 function select(s){
  closeSource()
  if(viewMode==='graphics'){
   viewMode='selection';bar.querySelector('select').value=viewMode;graphics.clear();drawScene()
  }
  if(dirty&&!apply())return;
  if(viewMode==='page'||viewMode==='layout'||viewMode==='data'){
   if(s.k!=='page'||s.mode!=='Page'){
    viewMode=s.mode==='Layout'?'layout':'selection'
    bar.querySelector('select').value=viewMode
   }
  }
  sel=s;draft=null;reveal(s);refresh()
 }
 let proposedName=''
 function add(k,kind='',panel='',parent=''){
  closeSource()
  if(dirty&&!apply())return;
  const uid=id(),row={id:uid,...defaults(k,kind)};
  if(k==='layers'){
   if(reuse){
    const prior=m.layers.findLast(l=>l.kind===kind)
    if(prior)for(const key of [...visual,'appearance','scaleRef','styleRef','levels','numberFormat','marker','interpolation','extent','startSide','endSide','route','sweep','coordinate','rowKey','parentGroup'])if(key in prior&&(key!=='parentGroup'||prior.panel===panel))row[key]=prior[key]
   }
   row.panel=panel
   if(parent)row.parentGroup=parent
   const p=m.panels.find(a=>a.symbol===panel)
   if(p?.panelType==='Drawing'){
    const span=v=>Math.abs(Number(v.split(',')[1]?.replace(']',''))-Number(v.split(',')[0]?.replace('[','')))||1
    const w=span(p.xlim),h=span(p.ylim)
    if(['rectangle','image'].includes(kind))Object.assign(row,{x:'0',y:'0',boxWidth:w*(kind==='image'?1:.3),boxHeight:h*(kind==='image'?1:.14)})
    if(kind==='text')Object.assign(row,{x:String(w/2),y:String(h/2)})
    if(kind==='circle')Object.assign(row,{x:String(w/2),y:String(h/2),z:String(w/10)})
    if(kind==='arrow')Object.assign(row,{x:'[0,'+w/3+']',y:'[0,'+h/3+']'})
   }
  }
  if(k==='layers'&&kind==='line'&&m.datasets.length===1&&m.datasets[0].kind==='table'&&m.sources.some(s=>s.autoTable)){row.dataset=m.datasets[0].symbol;row.x='';row.y=''}
  if(k==='evaluations')row.dataset=m.datasets[0]?.symbol||''
   if(k==='datasets')row.source=(kind==='selection'?m.datasets:m.sources)[0]?.symbol||''
   if(k==='decorations'&&kind==='legend')row.panel=panel||m.panels[0]?.symbol||''
   if(kind==='bar')row.scaleRef=m.decorations.find(r=>r.kind==='scale')?.symbol||''
  if(row.symbol)row.symbol=unique(row.symbol,[...m.definitions,...m.evaluations,...m.datasets,...m.styles,...m.decorations,...m.sources,...m.variables,...m.panels]);
  if(k==='panels'){
    if(kind==='3d')Object.assign(row,{panelType:'3D',glbFile:'',projection3d:'Orthographic',grid:false,frame:'off',xlim:'[0,1]',ylim:'[0,1]'})
    if(kind==='drawing'){
     Object.assign(row,{panelType:'Drawing',grid:false,frame:'off',xlim:'[0,'+m.page[0].width*100+']',ylim:'[0,'+m.page[0].height*100+']'})
    }
    try{row.rect=layout({...defaults('page'),...m.page[0]},m.panels.length)}
    catch{row.rect=m.panels.at(-1)?.rect||'[.12,.15,.81,.73]'}
  }
  if(['drawing','3d'].includes(kind)&&!m.panels.length&&m.page[0].layoutMode==='Free')row.rect='[0,0,1,1]'
  row.name=({evaluations:'Evaluation',definitions:'Definition',datasets:types[kind],decorations:types[kind],styles:'Style',sources:'Source',variables:kind==='parameter'?'Parameter':'Variable',panels:'Panel',layers:kinds[kind]})[k]+' '+(m[k].length+1);
  if(reuse){
   const last=m[k].findLast(o=>o.kind===row.kind)
   if(k==='layers'&&last){
    const same=m.layers.findLast(o=>o.panel===panel&&o.kind===kind)
    for(const key of ['x','y','boxWidth','boxHeight','dimensions','projection','align','valign','radius','inset','wrap','mirror','samples','fontSize','bold','first','last','marker','z']){
     if(key in row&&key in last&&(!['x','y','z'].includes(key)||same||['line','points','field','map'].includes(kind)))row[key]=(same||last)[key]
    }
    if(['points','line','bars','step'].includes(kind)&&last.dataset)row.dataset=last.dataset
   }
   if(k==='panels'&&last?.panelType===row.panelType)for(const key of ['grid','frame','equal','xlim','ylim','xticks','yticks','xlabel','ylabel'])row[key]=last[key]
   if(k==='datasets'&&last){
    if(last.definition)row.definition=last.definition
    const src=(kind==='selection'?m.datasets:m.sources).find(s=>!m.datasets.some(x=>x.source===s.symbol))
    if(src)row.source=src.symbol
   }
  }
  proposedName=row.name
  for(const [key,v] of Object.entries(inherited(m,k,row)))if(key in row||['dataset','appearance','scaleRef','styleRef'].includes(key))row[key]=v
  draft=row;dirty=false;sel={k,id:uid};refresh();
 }
 function refresh(){
  if(!tree||!m)return;
  if(!sel||(!draft&&!get()))sel={k:'page',id:m.page[0].id};
  const old=tree.parentElement.scrollTop;
  tree.replaceChildren();if(filtered()){form();highlight();return}
  const branch=(name,body)=>{
    const open=!collapsed.has(name);
    const b=button((open?'▾  ':'▸  ')+name,()=>{open?collapsed.add(name):collapsed.delete(name);refresh()});
    b.className='psbranch';tree.append(b);if(open)body()
  };
  for(const uid of picked)if(!Object.values(m).some(a=>a.some(l=>l.id===uid)))picked.delete(uid)
  groupActions()
  for(const [name,rows] of Object.entries(m.page[0].caseTables||{}))tree.append(button(name+' · '+rows.length+' cases',()=>caseEditor([],name)))
  for(const [i,c] of (m.page[0].stacks||[]).entries())tree.append(button(c.mode+' container '+(i+1),()=>stack(Object.values(m).flat().filter(o=>c.members.includes(o.id)),c)))
  function row(k,item,child=false,mode='',depth=0){
    const s={k,id:item.id,mode};
    const label=mode||item.name.replace(/\{\{(\w+)\}\}/g,'$1')+(item.repeatBy?'   × '+(m.page[0].caseTables?.[item.repeatBy]?.length||'?'):item.rowSeries?'   × rows':'');
    const el=button(label,()=>select(s),item.kind?(types[item.kind]||kinds[item.kind])+' / '+label:label);
    el.className='psitem'+(child?' nested':'')+(sel.id===item.id&&(sel.mode||'')===mode?' chosen':'');
    if(!mode&&k!=='page'){
      el.onclick=e=>{if(e.shiftKey||e.ctrlKey||e.metaKey)pick(item);else selectTreeItem(s)}
      if(picked.has(item.id))el.style.outline='2px solid orange'
    }
    if(k==='panels'&&!mode&&m.page[0].layoutMode==='Nested'){
      el.draggable=true;el.ondragstart=e=>e.dataTransfer.setData('text/plotstudio-panel',item.symbol)
      dropPanel(el,JSON.parse(m.page[0].layoutRows).find(r=>r[0]===item.symbol)?.[1]||'Page',item.symbol)
      el.style.paddingLeft=12+depth*12+'px'
    }
    if(item.repeatBy||item.rowSeries)el.title+=' · repeated over '+(item.repeatBy||item.rowSeries)
    if(item.parentGroup)el.style.paddingLeft=(26+depth*13)+'px';if(item.visible===false)el.style.opacity='.52';
    if(item.color)el.style.borderLeft='3px solid '+item.color.split(',')[0];
    if(!mode&&k!=='page')el.oncontextmenu=e=>context(e,s)
    if((k==='panels'||item.kind==='drawingGroup')&&!mode){
      const toggle=button(collapsed.has(item.id)?'+':'-',()=>{collapsed.has(item.id)?collapsed.delete(item.id):collapsed.add(item.id);refresh()})
      toggle.setAttribute('aria-label',(collapsed.has(item.id)?'Expand ':'Collapse ')+item.name)
      tree.append(gen('div',{className:'pspanel'},toggle,el))
    }else tree.append(el)
  }
  function plus(name,fn){const b=button('+ '+name,fn);b.className='psplus';tree.append(b)}
  function layerAdd(p,parent){
   const draw=m.panels.find(o=>o.symbol===p)?.panelType==='Drawing'
   const allowed=Object.entries(kinds).filter(([k])=>parent?drawingKinds.includes(k):p!=='page'||k==='text')
   const preferred=allowed.filter(([k])=>draw?drawingKinds.includes(k)||k==='connector':!['drawingGroup','junction','connector'].includes(k))
   const selKind=menu([['',draw?'+ Add drawing':'+ Add plot or annotation'],...preferred],'',e=>add('layers',e.target.value,p,parent?.id));
   if(allowed.length!==preferred.length){
    const more=gen('optgroup',{label:'All elements'})
    for(const [k,v] of allowed)if(!preferred.some(t=>t[0]===k))more.append(new Option(v,k))
    selKind.append(more)
   }
   selKind.setAttribute('aria-label','Add to '+(parent?.name||p));selKind.className='psadd';tree.append(selKind)
  }
  const heading=t=>tree.append(gen('small',{textContent:t,className:'pssub'}))
  branch('Data',()=>{
    heading('Sources');for(const r of m.sources)row('sources',r);plus('CSV',()=>add('sources','csv'));plus('Source',()=>add('sources'))
    heading('Datasets');for(const r of m.datasets.filter(o=>o.kind!=='selection'))row('datasets',r);for(const t of ['table','mesh','matrix','derived'])plus(types[t],()=>add('datasets',t))
    heading('Selections');for(const r of m.datasets.filter(o=>o.kind==='selection'))row('datasets',r);plus('Selection',()=>add('datasets','selection'))
    heading('Derived quantities');for(const r of m.definitions)row('definitions',r);plus('Definition',()=>add('definitions'))
  })
  branch('Definitions',()=>{
    for(const t of ['Parameter','Variable']){for(const r of m.variables.filter(x=>!!x.parameter===(t==='Parameter')))row('variables',r);plus(t,()=>add('variables',t==='Parameter'?'parameter':''))}
    for(const r of m.evaluations)row('evaluations',r);plus('Evaluation',()=>add('evaluations'))
    const masters=[...m.panels,...m.layers].filter(o=>o.componentName)
    if(masters.length){heading('Components');for(const o of masters)row(m.panels.includes(o)?'panels':'layers',o,false,'Edit '+o.componentName)}
    heading('Sweeps');for(const r of m.styles.filter(o=>o.parameterName))row('styles',r);plus('Sweep',()=>add('styles','sweep'))
    heading('Styles');row('page',m.page[0],false,'Publication style');for(const r of m.styles.filter(o=>!o.parameterName))row('styles',r);plus('Style',()=>add('styles'));plus('Appearance',()=>add('styles','appearance'));for(const r of m.decorations.filter(d=>d.kind==='scale'))row('decorations',r);plus('Color scale',()=>add('decorations','scale'))
  })
  const owner=d=>d.kind==='bar'?d.attachTo:d.legend==='page'?'':d.panel
  function children(p,parent,accept=()=>true){
   for(const l of m.layers.filter(l=>accept(l)&&l.panel===p&&!l.parentGroup===!parent&&(!parent||l.parentGroup===parent.id))){
    row('layers',l,true,'',parent?1:0)
    if(l.kind==='drawingGroup'&&!collapsed.has(l.id)){children(p,l);layerAdd(p,l)}
   }
  }
  branch('Figure',()=>{
    row('page',m.page[0],false,'Page');row('page',m.page[0],false,'Layout');
    function draw(p,depth=0){
      row('panels',p,false,'',depth);if(collapsed.has(p.id))return;row('panels',p,true,p.panelType==='Drawing'?'Canvas':'Axes');
      const annotation=l=>['text','callout','arrow','connector','junction'].includes(l.kind)
      const notes=m.layers.filter(l=>l.panel==='page'&&l.attachTo===p.symbol)
      if(p.panelType==='Drawing'){heading('Drawings');children(p.symbol)}
      else{
        heading('Plots');children(p.symbol,null,l=>!annotation(l))
        if(notes.length||m.layers.some(l=>l.panel===p.symbol&&!l.parentGroup&&annotation(l)))heading('Annotations')
        children(p.symbol,null,annotation)
      }
      for(const l of notes)row('layers',l,true)
      if(p.panelType!=='Drawing'){
        const tools=gen('div',{className:'psactions'})
        if(!m.decorations.some(d=>d.kind==='legend'&&d.panel===p.symbol))tools.append(button('Add panel legend',()=>add('decorations','legend',p.symbol)))
        const scale=m.layers.find(l=>l.panel===p.symbol&&l.scaleRef)?.scaleRef
        if(scale)tools.append(button('Add panel colorbar',()=>{add('decorations','bar');Object.assign(draft,{attachTo:p.symbol,scaleRef:scale,anchorPoint:'1,0',dx:6});form()}))
        if(tools.children.length)tree.append(tools)
      }
      for(const r of m.decorations.filter(l=>owner(l)===p.symbol))row('decorations',r,true)
      layerAdd(p.symbol)
    }
    const rows=m.page[0].layoutMode==='Nested'?JSON.parse(m.page[0].layoutRows):[]
    if(rows.length)layoutTree(rows,'Page',draw)
    for(const p of m.panels)if(!rows.some(r=>r[0]===p.symbol))draw(p)
    plus('Plot panel',()=>add('panels'));plus('Drawing panel',()=>add('panels','drawing'));plus('3D panel',()=>add('panels','3d'))
    heading('Page annotations')
    for(const r of m.decorations.filter(d=>d.kind!=='scale'&&!owner(d)))row('decorations',r)
    for(const t of ['legend','bar'])plus(types[t],()=>add('decorations',t))
    for(const l of m.layers.filter(l=>l.panel==='page'&&!l.attachTo))row('layers',l,true);
    layerAdd('page');

  });
  row('page',m.page[0],false,'Export')
  tree.parentElement.scrollTop=old;
  form();highlight()
 }
 function mutate(action,rebind){
  const doc=clone(m),a=doc[sel.k],i=a.findIndex(x=>x.id===sel.id),o=a[i],key=sel.k;
  if(i<0)return;
  if(action==='Remove'){
   if(a.some(v=>v.instanceOf===o.id))return message('Detach component instances before removing the source.');if(o.kind==='drawingGroup'&&a.some(l=>l.parentGroup===o.id))return message('Unlink the drawing group members first');const used=references(doc,o)
   if(key==='layers'&&doc.layers.some(v=>v.relativeBox===o.id||v.pinTo===o.id||v.fromBox===o.id||v.toBox===o.id||v.curveRef===o.id||v.otherRef===o.id))return message('Remove linked annotations first')
   if(key!=='panels'&&used.length)return message('Used by '+used.map(x=>x.name).join(', ')+'. Unlink first.')
   if(!confirm('Remove '+o.name+(key==='panels'?' and its plots':'')+' from this draft?'))return;
   a.splice(i,1);
   if(key==='panels')doc.layers=doc.layers.filter(l=>l.panel!==o.symbol);
   if(key==='panels')doc.decorations=doc.decorations.filter(l=>l.panel!==o.symbol)
   if(key==='panels'){
    for(const v of [...doc.layers,...doc.decorations])if(v.attachTo===o.symbol)v.attachTo=''
    if(doc.page[0].layoutMode==='Nested'){
     const pg=doc.page[0];let rows=JSON.parse(pg.layoutRows).filter(r=>r[0]!==o.symbol)
     while(rows.some(r=>r[2]!=='Panel'&&!rows.some(x=>x[1]===r[0])))rows=rows.filter(r=>r[2]==='Panel'||rows.some(x=>x[1]===r[0]))
     pg.layoutRows=JSON.stringify(rows);if(rows.length)arrangeNested(doc);else pg.layoutMode='Free'
    }
   }
   if(o.symbol&&[...doc.layers,...doc.datasets].some(l=>[l.dataset,l.scaleRef,l.styleRef,l.source].includes(o.symbol)))return message('Unlink this item before removing it')
   commit(doc,{k:'page',id:m.page[0].id});return
  }
  if(action==='Duplicate'){
   const cp={...o,id:id(),name:o.name+' copy'};
   if(cp.symbol)cp.symbol=unique(cp.symbol,[...m.definitions,...m.evaluations,...m.datasets,...m.styles,...m.decorations,...m.sources,...m.variables,...m.panels]);
   delete cp.componentName;delete cp.instanceOf;delete cp.instanceRoot;delete cp.originId
   if(o.kind==='drawingGroup'||key==='panels')duplicate(doc,o,cp,rebind)
   if(o.kind!=='drawingGroup')
   a.splice(i+1,0,cp)
   if(key==='panels'){
    const pg=doc.page[0]
    if(pg.layoutMode==='Nested'){
     const rows=JSON.parse(pg.layoutRows),n=rows.findIndex(r=>r[0]===o.symbol),r=rows[n]
     rows.splice(n+1,0,[cp.symbol,r[1],'Panel',r[3],'0.02',r[5],r[6]])
     pg.layoutRows=JSON.stringify(rows);arrangeNested(doc)
    }else if(pg.layoutMode!=='Free'){
      cp.cell=String(pg.rows*pg.cols);pg.rows++
      doc.panels.forEach(p=>p.rect=layout(pg,+p.cell,p.rs||1,p.cs||1))
    }
   }
   commit(doc,{k:key,id:cp.id});return
  }
  const step=action==='Up'?-1:1;let j=i+step
  while(a[j]&&key==='layers'&&(a[j].panel!==o.panel||(a[j].parentGroup||'')!==(o.parentGroup||'')))j+=step
  if(a[j]){
   if(key==='layers'){
    const siblings=a.filter(l=>l.panel===o.panel&&(l.parentGroup||'')===(o.parentGroup||''))
    const t=siblings.indexOf(o);siblings.splice(t,1);siblings.splice(t+step,0,o)
    const sorted=siblings.flatMap(g=>[g,...a.filter(l=>inside(l,g,a))]),set=new Set(sorted)
    let at=0;doc.layers=a.map(l=>set.has(l)?sorted[at++]:l)
   }else{a.splice(i,1);a.splice(j,0,o)}
   commit(doc)
  }
 }
 function columns(){
  const list=[];
  for(const [s,o] of Object.entries(preview?.data||{})){
   if(o.shape)list.push(s);
   else for(const [k,a] of Object.entries(o))if(a.shape)list.push(s+'['+JSON.stringify(k)+']')
  }
  return list
 }
 async function browse(done){
  const dlg=gen('dialog',{className:'psdialog'}),box=gen('div');dlg.append(button('Close',()=>dlg.close()),box);document.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.showModal();
  async function open(path,offset=0){
   const r=await fetch('/api/workspace/files?folder='+encodeURIComponent(path)+'&extensions=*&offset='+offset+'&limit=200');
   const files=await r.json();box.replaceChildren(gen('h3',{textContent:path}));
   if(path!==".")box.append(button('↑ Parent',()=>open(path.split('/').slice(0,-1).join('/')||'.')));
   for(const d of files.directories)box.append(button('▸ '+d.name,()=>open(d.path)));
   for(const f of files.files.filter(f=>/\.(csv|npz|json|jpg|jpeg|png|svg)$/i.test(f.name)))box.append(button(f.name,()=>{
     const parts=folder().split('/'),target=f.path.split('/');
     while(parts.length&&parts[0]===target[0]){parts.shift();target.shift()}
     done('../'.repeat(parts.length)+target.join('/'));dlg.close()
   }));
   if(offset)box.append(button('Previous',()=>open(path,Math.max(0,offset-200))));
   if(files.nextOffset!=null)box.append(button('Next',()=>open(path,files.nextOffset)))
  }
  await open(folder())
 }

 function extras({obj,k,mode,controls,set,editor,actions,targets,ds,form,refs,saved}){
  const section=(label,open=false)=>{
   const el=gen('details',{open},gen('summary',{textContent:label}));editor.append(el);return el
  }
  const input=(v,cb,type='text')=>gen('input',{type,value:v,step:'any',oninput:e=>cb(type==='number'?Number(e.target.value):e.target.value)})
  if(k==='styles'&&obj.values){
    const block=section('Appearance properties',true)
    const available=visual.filter(x=>!(x in obj.values)),choice=menu(available)
    const init={width:1,color:'#186cc0',fill:'none',fontSize:0,textColor:'#152f4c',radius:0,inset:0,marker:'',size:4,style:'-',align:'center',valign:'center',opacity:1,bold:false}
    for(const [key,v] of Object.entries(obj.values)){
     const update=x=>set('values',{...obj.values,[key]:x})
     const el=key==='bold'?menu(['true','false'],String(v),e=>update(e.target.value==='true')):input(v,update,typeof v==='number'?'number':'text')
     block.append(field('Shared '+key,el),button('Remove '+key,()=>{const a={...obj.values};delete a[key];set('values',a);form()}))
    }
    if(available.length)block.append(field('New property',choice),button('Add property',()=>{const key=choice.value;set('values',{...obj.values,[key]:init[key]});form()}))
  }
  if(k==='layers'&&visual.some(x=>x in obj)&&!obj.originId){
    const looks=m.styles.filter(v=>v.values)
    const box=section('Appearance style',!!obj.appearance)
    box.append(field('Appearance',menu(refs(looks,'Local'),obj.appearance||'',e=>{set('appearance',e.target.value);set('overrides',[]);form()})))
    const look=looks.find(x=>x.symbol===obj.appearance)
    if(look){
     for(const [key,v] of Object.entries(look.values))if(key in obj){
      const current=obj.overrides||[]
      box.append(field('Override '+key+' ('+v+')',gen('input',{type:'checkbox',checked:current.includes(key),onchange:e=>{if(e.target.checked)set(key,v);set('overrides',e.target.checked?[...current,key]:current.filter(x=>x!==key));form()}})))
     }
     box.append(button('Reset overrides',()=>{set('overrides',[]);form()}))
    }
    if(saved&&!look)box.append(button('Make appearance style',()=>{
     if(dirty)return message('Apply settings first')
     const doc=clone(m),symbol=unique('look',[...doc.styles,...doc.variables,...doc.datasets,...doc.sources,...doc.evaluations,...doc.decorations,...doc.definitions])
     const values=Object.fromEntries(visual.filter(k=>k in obj).map(k=>[k,obj[k]]))
     doc.styles.push({name:obj.name+' style',symbol,id:id(),values})
     doc.layers.find(l=>l.id===obj.id).appearance=symbol;commit(doc)
    }))
  }
  if(k==='panels'&&controls.rect){
   const nums=obj.rect.replace(/[\[\]]/g,'').split(',').map(Number)
   if(nums.length===4&&nums.every(Number.isFinite)){
    const box=section('Page fractions',true)
    for(const [i,key] of ['Left fraction','Bottom fraction','Width fraction','Height fraction'].entries())box.append(field(key,input(nums[i],v=>{nums[i]=v;set('rect',JSON.stringify(nums));obj.cell=''},'number')))
    const advanced=section('Position expression');advanced.append(controls.rect.closest('label'))
   }
  }
  if(controls.anchorPoint){
   const opts=[['0,0','Lower left'],['0.5,0','Lower centre'],['1,0','Lower right'],['0,0.5','Left'],['0.5,0.5','Centre'],['1,0.5','Right'],['0,1','Upper left'],['0.5,1','Upper centre'],['1,1','Upper right']]
   controls.anchorPoint.closest('label').before(field('Reference point',menu(opts,obj.anchorPoint,e=>set('anchorPoint',e.target.value))))
  }
  if(['text','arrow','callout','connector'].includes(obj.kind)&&m.styles.some(v=>v.series)){
   const box=section('Match series colour',!!obj.seriesInk)
   const styles=m.styles.filter(v=>v.series)
   box.append(field('Colour from series',menu(refs(styles,'Own colour'),obj.seriesInk||'',e=>{
    set('seriesInk',e.target.value);set('inkCase',styles.find(v=>v.symbol===obj.seriesInk)?.series[0]?.value??0);form()
   })))
   const style=styles.find(v=>v.symbol===obj.seriesInk)
   if(style)box.append(field('Colour case',menu(['Maximum','Minimum',...style.series.map(r=>String(r.value))],String(obj.inkCase),e=>set('inkCase',isNaN(+e.target.value)?e.target.value:Number(e.target.value)))))
  }
  if(obj.kind==='text'){
   const choices=[['page','Page'],...m.panels.flatMap(p=>[[p.symbol,'Data / '+p.name],['panel:'+p.symbol,'Panel / '+p.name]])]
   const relative=obj.attachTo?'panel:'+obj.attachTo:obj.panel
   actions.after(field('Coordinate system',menu(choices,relative,e=>{
     const v=e.target.value,anchor=v.startsWith('panel:')
     set('panel',anchor?'page':v);set('parentGroup','');set('pinTo','');set('attachTo',anchor?v.slice(6):'');form()
   })))
  }
  if(['text','rectangle','circle','drawingGroup','image','junction','cuboid'].includes(obj.kind)&&obj.panel!=='page'&&!obj.relativeBox){
   const box=section('Position relative to',!!obj.pinTo)
   box.append(field('Reference object',menu([['',obj.parentGroup?'Parent group':'Data coordinates'],...targets.slice(1).filter(([key])=>!inside(m.layers.find(l=>l.id===key),obj,m.layers))],obj.pinTo||'',e=>{set('pinTo',e.target.value);form()})))
   if(obj.pinTo){
    box.append(field('Object anchor',menu(['Centre','Left','Right','Top','Bottom'],obj.pinSide||'Centre',e=>set('pinSide',e.target.value))))
    for(const key of ['pinX','pinY'])box.append(field(key.slice(-1)+' offset (data)',input(obj[key]||0,v=>set(key,v),'number')))
   }
  }
  if(ds&&['line','points','step','bars','contour','field'].includes(obj.kind)){
   const data=preview?.data?.[ds.symbol]||{},cols=Object.keys(data).filter(key=>data[key].shape?.length===1)
   if(!cols.length)return
   const box=section('Build expression')
   for(const key of ['x','y','z'])if(controls[key]){
    const col=menu([['','Choose quantity'],...cols]),op=menu([['','Direct'],['abs','Magnitude'],['abs2','Magnitude squared'],['real','Real part'],['imag','Imaginary part'],['angle','Phase'],['normalize','Normalized']])
    const sample=gen('p'),write=()=>{if(!col.value)return;const a=data[col.value];sample.textContent=col.value+' / '+a.shape.join(' × ')+' / '+(a.limits?.join(' to ')||a.values.join(', '));set(key,op.value==='abs2'?'abs('+col.value+')**2':op.value?op.value+'('+col.value+')':col.value)}
    col.onchange=op.onchange=write;box.append(field(key.toUpperCase()+' quantity',col),field(key.toUpperCase()+' operation',op),sample)
   }
  }
 }

 function form(){
  if(viewMode==='graphics'){graphics.render();return}
  const {k,mode}=sel,saved=get();
  if(!draft)draft={...defaults(k,saved.values?'appearance':saved.kind),...clone(saved)};
  const obj=draft;
  const head=root.querySelector('#selection-title');head.textContent=mode||((saved?'':'New ')+((types[obj.kind]||kinds[obj.kind])||obj.name));
  root.querySelector('#editor-note').textContent=offline?'Apply appearance changes locally. New data requires server rendering. Download JSON to keep edits.':'Choose values or enter expressions. Apply updates the draft. File → Save keeps it.';
  editor.replaceChildren();editor.parentElement.scrollTop=0;
  const actions=gen('div',{className:'psactions'});
  const save=button('Apply',()=>apply());
  actions.append(save,button('Cancel',()=>{draft=null;dirty=false;refresh()}));
  if(mode==='Layout')actions.append(button('Arrange panels',()=>apply(true)));
  if(mode==='Page'||mode==='Export')actions.append(button('Check figure',checkFigure))
  if(saved&&k==='panels'){
   const act=fn=>()=>{if(!dirty||apply())fn(get())}
   actions.append(button('Build plot',act(v=>buildPlot(v))),button('Add drawing',act(compound)),button('Arrange panel',act(arrangePanel)),button('Add reference',act(v=>annotate(v))))
   if(m.layers.some(l=>l.panel===saved.symbol))actions.append(button('Duplicate and change quantities',act(changePanel)))
  }
  if(saved&&['line','points','step'].includes(obj.kind))actions.append(button('Annotate curve',()=>{if(!dirty||apply())annotate(m.panels.find(p=>p.symbol===get().panel),get())}))
  if(saved&&k==='panels'&&m.layers.some(l=>l.panel===saved.symbol&&l.dataset))actions.append(button('Duplicate and replace dataset',()=>duplicatePanel(saved)))
  if(saved&&(k==='panels'||obj.kind==='drawingGroup')&&!obj.instanceOf&&!obj.originId){
    if(!obj.componentName)actions.append(button('Create component',()=>{if(dirty)return message('Apply settings first');const doc=clone(m);doc[k].find(x=>x.id===obj.id).componentName=obj.name;commit(doc)}))
    else actions.append(button('Insert component',()=>k==='panels'&&m.layers.some(l=>l.panel===obj.symbol&&l.dataset)?duplicatePanel(saved,true):mutate('Duplicate',{linked:true})))
  }
  if(saved&&(obj.instanceOf||obj.originId)){
    const src=obj.originId||obj.instanceOf
    actions.append(button('Edit component',()=>select({k,id:src})),button('Detach instance',()=>{const doc=clone(m);detach(doc,obj.instanceRoot||obj.id);commit(doc)}))
  }
  if(saved?.componentName)actions.append(button('Instance table',()=>instances(saved)))
  if(saved&&shapes.includes(obj.kind))actions.append(button(picked.has(obj.id)?'Deselect':'Select multiple',()=>pick(saved)))
  if(saved&&k!=='page')for(const a of ['Duplicate','Up','Down','Remove'])actions.append(button(a,()=>mutate(a)));
  actions.append(button('Help · F1',help));editor.append(actions);
  const list=gen('datalist',{id:'ps-fields'});
  const available=columns();
  for(const value of available)list.append(new Option(value,value));
  editor.append(list);
  let keys=Object.keys(obj).filter(v=>!['id','kind','parameter','quantities','packMode','packGap','packColumns','packSpan','uniformWidth','uniformHeight','recipe','arguments','repeatBy','rowSeries','caseValues','caseTarget'].includes(v));
  if(k==='page')keys=mode==='Layout'?['layoutMode','columnWidths','rowHeights','rows','cols','left','right','bottom','top','hgap','vgap']:mode==='Export'?['filename','exportName','dpi']:['width','height','fontSize','ink','trim','padding'];
  if(mode==='Export')obj.exportName??=''
  if(mode==='Page'){
    obj.labelWeight??='';obj.labelFormat??='';obj.labelOrder??='Rows';obj.labelPosition??='Title'
    keys.push('labelFormat','labelOrder','labelPosition','labelWeight')
  }
  if(mode==='Publication style')keys=obj.styleFile?['styleFile']:['styleFile',...Object.keys(publication)]
  if(mode==='Layout'){
    if(obj.layoutMode==='Nested')keys=['layoutMode','direction','left','right','bottom','top']
    else if(obj.layoutMode!=='Custom grid')keys=keys.filter(x=>!['columnWidths','rowHeights'].includes(x))
  }
  if(k==='styles')keys='parameterName'in obj?['name','symbol','dataset','parameterName','unit','autoCases','ordering']:['name','symbol'];if(k==='datasets'&&obj.kind==='mesh')keys=keys.filter(x=>x!=='domain')
  if(k==='layers')keys=['name','panel',...keys.filter(v=>!['panel','name'].includes(v))];
  if(k==='sources')keys=['name','symbol','sourceType','path',...(saved?[]:['autoTable'])]
  if(k==='variables'){obj.parameter??=false;keys=['name','symbol','parameter','expression','unit']}
  if(k==='panels'){
   keys=keys.filter(key=>!['camera3d','glbFile','projection3d'].includes(key))
   if(obj.panelType==='3D'){
    obj.glbFile??='';obj.projection3d??='Orthographic'
    keys.splice(keys.indexOf('panelType')+1,0,'glbFile','projection3d')
   }
  }
  const controls={};
  function set(key,v){obj[key]=v;dirty=true;save.textContent='Apply';save.classList.add('pending');if(controls[key])controls[key].value=v}
  const plotData=['x','y','z','cells','expression','sweep','domain','rowKey','previewField']
  const ds=m.datasets.find(v=>v.symbol===obj.dataset)
  const data=preview?.data?.[ds?.symbol]||{}
  const selection=ds?.kind==='selection'?ds:null
  const base=selection?m.datasets.find(v=>v.symbol===selection.source):ds
  const mesh=base?.kind==='mesh'&&['field','contour'].includes(obj.kind)
  if(mesh){obj.x='x';obj.y='y';obj.cells='cells';if(!obj.z)obj.z=ds.previewField||ds.alias||'';keys=keys.filter(x=>!['x','y','cells'].includes(x));if(!keys.includes('domain'))keys.push('domain')}
  if(base?.kind==='matrix'&&obj.kind==='map'){obj.z='matrix';keys=keys.filter(x=>x!=='z')}
  if(ds?.kind==='table'&&'x' in obj)for(const key of ['rowKey','rowValues'])if(!keys.includes(key))keys.push(key)
  const refs=(rows,label)=>[['',label],...rows.map(r=>[r.symbol,r.name.replace(/\{\{(\w+)\}\}/g,'$1')])]
  if(k==='layers'){
    if(['line','step','points'].includes(obj.kind))keys.splice(2,0,'styleRef')
    if(['map','field'].includes(obj.kind))keys.splice(2,0,'scaleRef')
    if(drawingKinds.includes(obj.kind)&&obj.panel!=='page'&&!keys.includes('parentGroup'))keys.push('parentGroup')
    if(obj.panel==='page')keys=keys.filter(k=>k!=='parentGroup')
    if(!['junction','connector','image','drawingGroup','rectangle','callout','horizontal','text','arrow','circle','cuboid','polygon','vertical'].includes(obj.kind))keys.splice(2,0,'dataset')
    keys=[...new Set(keys)]
    if(obj.scaleRef)keys=keys.filter(x=>!['colorbar','range','ticks','palette','label'].includes(x))
    if(obj.styleRef)keys=keys.filter(x=>!['cases','colors','style','label','color'].includes(x))
    if(!mesh)keys=keys.filter(x=>x!=='domain')
  }
  if(k==='panels'){
    keys=keys.filter(x=>!['cell','rs','cs'].includes(x))
    if(!offline&&!scene&&m.page[0].layoutMode==='Nested')keys=keys.filter(x=>x!=='rect')
    if(mode==='Canvas')keys=['xlim','ylim','equal','background']
    if(m.page[0].labelFormat){obj.skipLabel??=false;if(!keys.includes('skipLabel'))keys.push('skipLabel')}
    if(!obj.legend)keys=keys.filter(x=>!['legend','anchor','columns','legendSize','legendFrame'].includes(x))
  }
  const targets=[['','Choose object'],...m.layers.filter(v=>v.panel===obj.panel&&v.id!==obj.id&&['text','rectangle','image','drawingGroup','junction','circle','polygon'].includes(v.kind)).map(v=>[v.id,v.name])],sides=['Auto','Top','Bottom','Left','Right','Centre']
  const linkOptions={headingWeight:['Bold','Normal'],labelWeight:[['','Publication'],'Bold','Normal'],labelFormat:[['','Manual'],'(a)','(A)','(1)','a.','A.'],labelOrder:['Rows','Columns','Tree'],labelPosition:['Title','Upper left','Upper right'],panelType:['Plot','Drawing','3D'],projection3d:['Orthographic','Perspective'],fromBox:targets,toBox:targets,startSide:sides,endSide:sides,route:['Straight','Orthogonal'],valign:['top','center','bottom'],parentGroup:[['','None'],...m.layers.filter(l=>l.kind==='drawingGroup'&&l.id!==obj.id&&!inside(l,obj,m.layers)&&l.panel===obj.panel).map(l=>[l.id,l.name])],source:refs([...m.sources,...m.datasets.filter(x=>x.id!==obj.id)],'Select data'),dataset:refs(m.datasets,'Global expressions'),styleRef:refs(m.styles.filter(s=>!s.values),'Local style'),scaleRef:refs(m.decorations.filter(x=>x.kind==='scale'),'Local palette')}
  for(const key of ['nodes','connectivity','field','tags']){
    const names=Object.keys(preview?.data?.[obj.source]||{})
    if(names.length&&preview.key===fingerprint(m))linkOptions[key]=['',...names]
  }
  const showLink=key=>{
    const r=key==='scaleRef'?m.decorations.find(d=>d.symbol===obj.scaleRef):key==='styleRef'?m.styles.find(d=>d.symbol===obj.styleRef):m.datasets.find(d=>d.symbol===obj.dataset)
    if(!r)return
    editor.append(button('Edit '+r.name,()=>select({k:key==='scaleRef'?'decorations':key==='styleRef'?'styles':'datasets',id:r.id})))
    if(key==='dataset'){


    }
  }
  if(obj.kind==='derived'&&obj.recipe&&obj.recipe!=='Manual')keys=['name','symbol','source']
  if(k==='definitions')keys=['name','symbol']
  if(obj.kind==='connector'&&!keys.includes('parentGroup'))keys.push('parentGroup')
  if(k==='layers'&&obj.kind==='callout'&&obj.annotation==='Direction'){obj.label='';keys=keys.filter(x=>!['label','numberFormat','fontSize','align'].includes(x))}
  if(k==='datasets'&&obj.kind==='selection'){
   linkOptions.source=refs(m.datasets.filter(d=>d.id!==obj.id&&d.kind!=='selection'),'Choose dataset')
   const parent=m.datasets.find(d=>d.symbol===obj.source)
   keys=['name','symbol','source','unit',...(parent?.kind==='mesh'?['quantity','domain']:parent?.kind==='matrix'?['crop']:['quantity','condition','rowsExpr'])]
  }
  if(k==='styles'&&'parameterName'in obj)linkOptions.ordering=['Ascending','Descending','As entered']
  if(k==='datasets'&&['mesh','table'].includes(obj.kind))linkOptions.definition=refs(m.definitions,'Local quantities only')
  if(k==='evaluations'){
   const data=preview?.data?.[obj.dataset]||{}
   linkOptions.dataset=refs(m.datasets,'Select dataset')
   if(Object.values(data).length)linkOptions.quantity=['',...Object.keys(data).filter(n=>data[n].shape?.length===1&&!['cells','tags'].includes(n))]
  }
  if(k==='sources'&&obj.sourceType==='Task'){
    keys=['name','symbol','sourceType','project','application','studyId','run','artifact']
    let runs=completedRuns
    if(!runs.length)editor.append(gen('p',{textContent:'Refresh the figure to discover completed FullMeta studies.'}))
    for(const key of ['project','application','studyId','run']){
      const entries=[...new Map(runs.map(r=>[r[key],[r[key],key==='studyId'?r.study:key==='run'?r.completed+' / '+r.run:r[key]]])).values()]
      if(key==='run'&&entries.length)entries.push(['Latest','Latest completed run'])
      if(!obj[key])obj[key]=entries[0]?.[0]||''
      linkOptions[key]=entries
      if(obj[key]!=='Latest')runs=runs.filter(r=>r[key]===obj[key])
    }
    linkOptions.artifact=runs[0]?.files||[]
    if(!obj.artifact)obj.artifact=linkOptions.artifact[0]||''
  }
  if(k==='layers'&&obj.kind==='callout'){
    const curves=m.layers.filter(l=>l.panel===obj.panel&&['line','step','points'].includes(l.kind)).map(l=>[l.id,l.name])
    linkOptions.curveRef=linkOptions.otherRef=[['','Choose curve'],...curves]
    const ref=m.layers.find(l=>l.id===obj.curveRef)
    if(ref?.styleRef)linkOptions.caseValue=[['','First case'],...(m.styles.find(v=>v.symbol===ref.styleRef)?.series||[]).map(r=>String(r.value))]
    if(obj.annotation!=='Intersection')keys=keys.filter(x=>x!=='otherRef')
    if(!['Direction','Distance'].includes(obj.annotation))keys=keys.filter(x=>x!=='endValue')
    if(['First','Last','Complex coordinates','Case trajectories','Intersection','Minimum','Maximum'].includes(obj.annotation))keys=keys.filter(x=>x!=='startValue')
    if(ref)editor.append(gen('p',{textContent:'Coordinate: '+(ref.coordinate||ref.x)}))
  }
  if(k==='layers'&&!obj.appearance&&['text','arrow','connector','rectangle','polygon','circle','field','map'].includes(obj.kind)&&!obj.scaleRef&&!obj.originId){
    if(!keys.includes('usePublication'))keys.push('usePublication')
    obj.usePublication??=false
    if(obj.usePublication)keys=keys.filter(v=>!['color','width','fontSize','palette'].includes(v))
  }
  if(k==='layers'&&obj.kind==='text'&&m.evaluations.length){
   linkOptions.contentRef=refs(m.evaluations,'Manual')
   keys=[...new Set([...keys,'contentRef'])]
   if(obj.contentRef)keys=keys.filter(x=>!['label','z'].includes(x))
  }
  if(k==='layers'&&obj.kind==='arrow'){
   const lines=m.layers.filter(v=>v.panel===obj.panel&&['line','points','step'].includes(v.kind))
   if(lines.length){
    linkOptions.sampleAnchor=[['','Manual'],'First','Last']
    keys=[...new Set([...keys,'sampleAnchor'])]
    if(obj.sampleAnchor){
     obj.labelX??=0;obj.labelY??=0;obj.placementMode??='Data';obj.suffix??='';obj.curveRef||=lines[0].id
     linkOptions.curveRef=lines.map(v=>[v.id,v.name]);linkOptions.placementMode=['Data','Offset']
     keys=[...new Set([...keys,'curveRef','caseValue','suffix','numberFormat','placementMode','labelX','labelY'])].filter(x=>!['x','y','label'].includes(x))
    }
   }
  }
  if(obj.curveRef&&['arrow','callout'].includes(obj.kind)){
    const st=m.styles.find(v=>v.symbol===m.layers.find(o=>o.id===obj.curveRef)?.styleRef)
    if(st)linkOptions.caseValue=['','Maximum','Minimum',...st.series.map(r=>String(r.value))]
  }
  if(selection){
   if(k==='evaluations'){obj.quantity='selected';obj.domain='';obj.unit=selection.unit;keys=keys.filter(x=>!['unit','quantity','domain'].includes(x))}
   if(k==='layers'){
    if(mesh){obj.z='selected';obj.domain='';keys=keys.filter(x=>!['domain','z'].includes(x))}
    else if(['line','step','points','bars'].includes(obj.kind)){obj.y='selected';keys=keys.filter(x=>x!=='y')}
   }
   editor.append(gen('p',{textContent:'Selection · '+selection.name+' / '+(selection.quantity||'matrix')+' '+selection.unit}))
  }
  if(k==='layers'&&m.styles.some(v=>v.symbol===obj.styleRef&&v.parameterName)&&obj.dataset){obj.sweep=m.styles.find(v=>v.symbol===obj.styleRef).parameterName;keys=keys.filter(x=>x!=='sweep')}
  if(obj.kind==='text'&&obj.panel==='page'||obj.kind==='bar'||obj.kind==='legend'&&obj.legend==='page'){
    linkOptions.attachTo=refs(m.panels,'Absolute position')
    if(!obj.attachTo)keys=keys.filter(x=>!['anchorPoint','dx','dy'].includes(x))
    else keys=keys.filter(x=>!['x','y','anchor'].includes(x))
  }else keys=keys.filter(x=>!['attachTo','anchorPoint','dx','dy'].includes(x))
  if(obj.inheritLine)keys=keys.filter(x=>!['width','size','color'].includes(x))


  keys=keys.filter(x=>!['componentName','originId','instanceRoot','instanceOf','values','appearance','overrides','seriesInk','inkCase','pinTo','pinSide','pinX','pinY'].includes(x))
  if(obj.appearance)keys=keys.filter(x=>!Object.hasOwn(m.styles.find(v=>v.symbol===obj.appearance)?.values||{},x)||obj.overrides?.includes(x))
  if(obj.seriesInk)keys=keys.filter(x=>x!=='color')
  if(obj.relativeBox)linkOptions.relativeBox=m.layers.filter(l=>l.id!==obj.id&&l.panel===obj.panel&&['rectangle','image'].includes(l.kind)).map(l=>[l.id,l.name])
  if(obj.relativeBox)keys=keys.filter(k=>!['x','y','boxWidth','boxHeight'].includes(k))
  if(obj.spanAxis)keys=keys.filter(k=>obj.kind==='horizontal'?k!=='x':!['y','z'].includes(k))
  if(obj.pinTo)keys=keys.filter(x=>x!=='x'&&x!=='y')
  if(obj.instanceOf||obj.originId)keys=keys.filter(x=>!visual.includes(x)&&!['grid','frame','background','levels','palette','styleRef','scaleRef'].includes(x))
  for(const key of keys){
    const label=mesh&&key==='z'?'Quantity':names[key]||key.charAt(0).toUpperCase()+key.slice(1);
    const v=obj[key]??'',bool=typeof v==='boolean',num=typeof v==='number';
    const choices=key==='panel'?[...m.panels.map(p=>[p.symbol,p.name]),...(obj.kind==='text'?[['page','Page']]:[])]:key==='marker'&&['arrow','connector'].includes(obj.kind)?['-|>','->','<->','-','<-']:linkOptions[key]||opts[key];
    const el=choices?menu(choices,v):key==='label'&&['text','rectangle'].includes(obj.kind)?gen('textarea',{rows:4,value:v,style:'white-space:pre;min-width:0;width:100%;resize:vertical'}):gen('input',{type:bool?'checkbox':num?'number':'text',value:v,checked:bool&&v,step:'any'});
    if(['name','symbol','filename','path','expression'].includes(key)&&!(key==='expression'&&obj.kind==='derived')||num)el.required=true;
    if(num&&['rows','cols','group','groups','first','last','bins','columns'].includes(key)){el.min=key==='last'?'0':'1';el.step='1';el.max=k==='page'&&['rows','cols'].includes(key)?'100':'100000000'}
    if(key==='symbol')el.pattern='[A-Za-z_][A-Za-z0-9_]*';
    if(key==='filename')el.pattern='[A-Za-z0-9_\\-]+';
    if(['boxWidth','boxHeight','scale'].includes(key)&&num)el.min='0.000001'
    if(['radius','inset'].includes(key))el.min='0'
    controls[key]=el;
    el.oninput=()=>{obj[key]=bool?el.checked:num?Number(el.value):el.value;dirty=true;save.classList.add('pending')};
    if(choices)el.onchange=el.oninput;
    if(['usePublication','contentRef','sampleAnchor','panel','dataset','styleRef','scaleRef','source','layoutMode','sourceType','project','application','studyId','run','annotation','curveRef','attachTo','inheritLine','legend','definition'].includes(key))el.onchange=()=>{
      el.oninput()
      if(key==='panel'){obj.parentGroup='';if(obj.pinTo)obj.pinTo='';if(obj.kind==='text'){obj.pinTo='';obj.attachTo=''}}const cascade=['project','application','studyId','run','artifact']
      if(cascade.includes(key))for(const child of cascade.slice(cascade.indexOf(key)+1))obj[child]=''
      form()
    }
    if(simple&&['marker','sweep','rowKey'].includes(key))el.onchange=()=>{el.oninput();form()}
    if(key==='rect')el.oninput=()=>{obj.rect=el.value;obj.cell='';dirty=true;save.classList.add('pending')}
    const row=field(label,el,tips[key]);
    editor.append(row);
    if(key==='styleFile'){row.after(button('Choose style task',()=>browse(v=>{set(key,v);form()})));if(v)editor.append(button('Use local style',()=>{set(key,'');form()}))}
    if(key==='panelType'||key==='projection3d')el.onchange=()=>{
     el.oninput();delete obj.camera3d
     if(key==='panelType'&&obj.panelType==='3D')Object.assign(obj,{frame:'off',grid:false,equal:false})
     form()
    }
    if(key==='glbFile'){
     row.after(button('Reset camera',()=>{obj.camera3d='';dirty=true;apply()}))
     el.addEventListener('input',()=>{obj.camera3d=''})
    }
    if(key==='path')row.after(button('Browse files',()=>browse(v=>set(key,v))));
    if(['expression','x','y','z','sweep','quantity','coordinate','condition'].includes(key)&&el.tagName==='INPUT'&&!shapes.includes(obj.kind))row.append(button('ƒ',()=>quantityBrowser(el),'Browse quantities and operations'))
    if(plotData.includes(key)&&el.tagName==='INPUT'){
      let values=available
      if(ds){
       values=Object.entries(data).filter(([name,v])=>v.shape?.length===1&&!['tags','cells'].includes(name)).map(([name])=>name)
       if(mesh)values=[...new Set([ds.alias,...JSON.parse(m.definitions.find(r=>r.symbol===ds.definition)?.quantities||'[]').map(a=>a[0]),...JSON.parse(ds.quantities||'[]').map(a=>a[0]),...values].filter(Boolean))]
       if(key==='domain')values=(preview?.thumbs?.[ds.symbol]?.domains||[]).map(String)
      }
      if(key==='previewField')values=[obj.alias,...JSON.parse(obj.quantities||'[]').map(a=>a[0])].filter(Boolean)
      const list=gen('datalist',{id:'choices-'+key})
      for(const val of values)list.append(new Option(val,val))
      el.setAttribute('list',list.id);el.placeholder=key==='domain'?'All domains':'Select or enter expression';row.append(list)
      if(key!=='rowKey'&&key!=='domain'){
       const orig=el.oninput,warn=gen('small',{className:'pswarn'})
       row.append(warn)
       el.oninput=()=>{
        orig()
        const v=el.value.trim().replace(/'[^']*'|"[^"]*"/g,'0'),stack=[]
        let problem=''
        for(const char of v){
          if('(['.includes(char))stack.push(char)
          if(')]'.includes(char)&&stack.pop()!==(char===')'?'(': '['))problem='Mismatched brackets'
        }
        if(stack.length)problem='Unclosed bracket'
        if(/[+*/%<>=&|,-]$/.test(v))problem='Missing operand'
        el.setCustomValidity(problem)
        if(!problem&&v&&preview?.key===fingerprint(m)&&['x','y','z','sweep','expression'].includes(key)){
          const known=new Set([...Object.keys(preview.data),...Object.keys(data),'matrix','case','pi','real','imag','abs','angle','hypot','exp','log','sqrt','sin','cos','min','max','power2','rms','normalize','integral','cummin','column','array','reshape','mean','where','linspace'])
          const unknown=(v.replace(/\b\d*\.?\d+(?:[Ee][+-]?\d+)?j?/g,'0').match(/\b[A-Za-z_]\w*/g)||[]).find(x=>!known.has(x))
          if(unknown)problem='Unknown quantity '+unknown
          if(['x','y'].includes(key)&&['line','points','bars','step'].includes(obj.kind)){
            const length=k=>(data[obj[k]]||preview.data[obj[k]])?.shape?.[0]
            if(length('x')&&length('y')&&length('x')!==length('y'))problem='X and Y lengths differ'
          }
        }
        warn.textContent=problem;row.classList.toggle('psinvalid',!!problem)
       }
      }
    }



    if(['color','fill','ink','background','lineColor','gridColor'].includes(key)){
      const input=gen('input',{type:'color',value:/^#[0-9a-f]{6}$/i.test(v)?v:v==='white'?'#ffffff':'#186cc0',oninput:e=>set(key,e.target.value)});
      input.setAttribute('aria-label',label+' picker');row.append(input)
    }
    if(key==='palette'){
      const palettes={viridis:'#440154,#228c8d,#fde725',plasma:'#0d0887,#cc4778,#f0f921',inferno:'#000004,#bb3754,#fcffa4',gray:'#000,#fff',coolwarm:'#3b4cc0,#ddd,#b40426',RdBu_r:'#2166ac,#fff,#b2182b'};
      const sw=gen('div',{className:'psactions'});
      for(const [name,c] of Object.entries(palettes)){const b=button(name,()=>set(key,name));b.style.backgroundImage='linear-gradient(90deg,'+c+')';b.style.textShadow='0 0 4px black,0 0 3px black';sw.append(b)}
      editor.append(sw)
    }
    if(key==='legend'){
      const compass=gen('div',{className:'pscompass'});
      ['upper left','upper center','upper right','center left','center','center right','lower left','lower center','lower right'].forEach((v,i)=>compass.append(button('↖↑↗←●→↙↓↘'[i],()=>set(key,v),v)));
      editor.append(compass)
    }
    if(key==='rect'&&m.page[0].layoutMode!=='Free'){
      const page={...defaults('page'),...m.page[0]};
      const choices=[['','Custom position']];
      for(let i=0;i<Math.min(100,page.rows*page.cols);i++)choices.push([String(i),'Row '+(1+Math.floor(i/page.cols))+' / Column '+(1+i%page.cols)]);
      const cell=menu(choices,''),span=n=>menu(Array.from({length:Math.max(1,Math.min(n,100))},(_,i)=>String(i+1)),'1');
      const rs=span(page.rows),cs=span(page.cols);cell.value=obj.cell??'';rs.value=obj.rs||1;cs.value=obj.cs||1;
      cell.onchange=rs.onchange=cs.onchange=()=>{Object.assign(obj,{cell:cell.value,rs:+rs.value,cs:+cs.value});dirty=true;if(cell.value!==''){try{set('rect',layout(page,+cell.value,+rs.value,+cs.value))}catch(err){message(err.message)}}};
      editor.append(field('Grid cell',cell),field('Rows spanned',rs),field('Columns spanned',cs))
    }
  }











  if(!mesh&&k==='layers'&&['field','contour'].includes(obj.kind)){
   const cols=Object.entries(preview?.data||{}).flatMap(([s,o])=>Object.entries(o).filter(([,a])=>a.shape?.length===2&&[2,3].includes(a.shape[1])).map(([name])=>s+'['+JSON.stringify(name)+']'));
   editor.insertBefore(field('Node coordinates',menu([['','Choose node matrix'],...cols],'',e=>{const v=e.target.value;if(v){set('x',v+'[:,0]');set('y',v+'[:,1]')}})),actions.nextSibling)
  }
  if(k==='layers'&&['field','map','contour'].includes(obj.kind)){
    const quick=gen('div',{className:'psactions'});
    if(obj.kind==='contour')quick.append(button('11 levels across Z',()=>set('levels','linspace(min('+obj.z+'),max('+obj.z+'),11)')));
    if(obj.kind==='field')quick.append(button('Fit extent to nodes',()=>set('extent','[min('+obj.x+'),max('+obj.x+'),min('+obj.y+'),max('+obj.y+')]')));
    editor.append(quick)
  }
  if(mode==='Publication style'){
   if(obj.styleFile)actions.append(button('Edit shared style',()=>{
    if(!preview?.publication||preview.key!==fingerprint(m))return message('Refresh first')
    Object.assign(obj,preview.publication,{styleFile:''});dirty=true;form()
   }))
   else actions.append(button('Save shared style',()=>{
    if(!apply())return
    if(confirm('Write publication.style.json in this task folder? Figures linked to this file will use these settings.'))run('style.json')
   }))
   actions.append(button('Link publication style',()=>{set('styleFile','publication.style.json');form()}))
  }
  if(mode==='Export')for(const fmt of ['pdf','svg','png'])editor.append(button('Export '+fmt.toUpperCase()+' file',()=>{if(apply())run(fmt)}));
  if(mode==='Layout')editor.append(gen('p',{textContent:'Custom grid uses comma-separated weights. Drag an outline or resize at its lower right to switch to Free. Apply numeric positions in Panel.'}))
  if(k==='layers')for(const x of ['dataset','styleRef','scaleRef'])showLink(x)

  if(k==='decorations'||k==='styles')for(const l of m.layers.filter(l=>linked(obj,l)))editor.append(button('Linked plot: '+l.name,()=>select({k:'layers',id:l.id})))
  if(k!=='page'||mode==='Layout')groupFields(editor)
  const params=k==='panels'&&obj.panelType==='3D'&&obj.glbFile===saved?.glbFile&&views.parameters(obj.id)
  if(params?.size&&mode!=='Axes'){
   const box=gen('details',{open:true},gen('summary',{textContent:'Geometry parameters'}))
   const edits=dimensions.get(obj)||new Map()
   dimensions.set(obj,edits)
   for(const [symbol,param] of params){
    const variable=m.variables.find(v=>v.symbol===symbol&&v.parameter)
    const label=symbol+(param.unit?' ('+param.unit+')':'')
    const input=gen('input',{type:'number',step:'any',min:'0',required:true,value:edits.get(symbol)??variable?.expression??param.base})
    input.oninput=()=>{edits.set(symbol,input.value);dirty=true;save.classList.add('pending')}
    box.append(field(label,input,'Original dimension: '+param.base+' '+(param.unit||'')))
   }
   box.append(button('Restore original dimensions',()=>{
    for(const [name,p] of params)edits.set(name,String(p.base))
    dirty=true;form()
   }))
   actions.after(box)
  }
  const builderFields=['expression','quantity','y','z','x','domain','condition','levels','xExpr','yExpr'].filter(v=>controls[v]?.tagName==='INPUT')
  if(builderFields.length)actions.append(button('Build quantity',()=>quantityTool(obj,set,builderFields)))
  extras({obj,k,mode,controls,set,editor,actions,targets,ds,form,refs,saved})
  authorFields(k,obj,set,saved,actions);creationOptions(k,obj,set,actions,saved)
  if(obj.repeatBy||obj.rowSeries){
   const sample=m.page[0].caseTables?.[obj.repeatBy]?.[0]||{}
   for(const [key,c] of Object.entries(controls)){
    const v=obj.caseValues?.[key]??obj[key]
    if(typeof v!=='string'||!v.includes('{{'))continue
    c.value=v.replace(/\{\{(\w+)\}\}/g,(_,name)=>String(sample[name]??(name==='index'?0:'first value')))
    c.disabled=true
    const line=c.closest('label')
    if(line)line.title='First value shown. Change the varying values in '+(obj.repeatBy||obj.rowSeries)
   }
  }
  if(mode==='Axes')for(const d of editor.querySelectorAll('details'))d.open=d.firstChild.textContent==='Axes'
  if(mode==='Title')controls.title?.focus()
  if(k==='definitions'||k==='datasets'&&['mesh','table'].includes(obj.kind)){
    actions.append(button('Derive quantity',()=>quantityTool(obj,set,['derivedColumn'])))
    const rows=JSON.parse(obj.quantities||'[]')
    tableInput('Quantities',['Name','Expression'],rows,v=>set('quantities',JSON.stringify(v)),{},(box,replace)=>{
      if(k==='definitions')return
      const columns=Object.keys(preview?.data?.[obj.source]||{})
      const real=menu(columns),imag=menu(columns),sym=gen('input',{placeholder:'Complex quantity name'})
      box.append(field('Real column',real),field('Imaginary column',imag),field('Complex name',sym),button('Add complex quantity',()=>{
       if(!sym.value||!real.value||!imag.value)return message('Select real and imaginary columns and a name')
       const col=v=>obj.kind==='mesh'?obj.source+'['+JSON.stringify(v)+']':v
       replace([...JSON.parse(obj.quantities||'[]'),[sym.value,col(real.value)+'+1j*'+col(imag.value)]])
      }))
    })
  }
  if(k==='styles'&&!obj.values){
   if('parameterName'in obj){
     const values=preview?.data?.[obj.dataset]?.[obj.parameterName]?.cases
     editor.append(button('Read sweep cases',()=>{
      if(!values?.length)return message('Refresh and select a discrete column')
      set('series',values.map((value,i)=>obj.series.find(v=>v.value===value)||{value,color:['#186cc0','#008576','#a141ae','#dc4c15'][i%4],line:'-',label:'{}'}));form()
     }))
     for(const r of obj.series)editor.append(field('Include '+r.value,gen('input',{type:'checkbox',checked:r.include!==false,onchange:e=>{r.include=e.target.checked;set('series',obj.series)}})))
   }
   const rows=obj.series.map(r=>[String(r.value),r.color,r.line,r.label])

   tableInput('Series',['Case','Color','Line','Label'],rows,v=>{
     set('series',v.map(([value,color,line,label])=>({value:Number(value),color,line,label,...(obj.series.find(s=>s.value===Number(value))?.include===false?{include:false}:{})})))



   },{Line:opts.style},(box,replace)=>{
     const choices=[]
     for(const [s,x] of Object.entries(preview?.data||{}))for(const [name,v] of Object.entries(x))if(v.cases)choices.push([s+' / '+name,v.cases])
     const choice=menu(choices.map(([name])=>name))
     box.append(field('Generate from dataset',choice),button('Generate cases',()=>{
       const vals=choices.find(r=>r[0]===choice.value)?.[1]
       if(!vals)return message('Refresh a dataset with a discrete numeric column first')
       replace(vals.map((v,i)=>[String(v),['#536373','#186cc0','#008576','#9a43ad','#dc4c15'][i%5],'-','{}']))
     }))
   })
  }
  if(mode==='Layout'&&obj.layoutMode==='Nested'){
   const values=JSON.parse(obj.layoutRows||'[]')
   const rows=values.length?values:m.panels.map(p=>[p.symbol,'Page','Panel','1','0','0','0'])
   if(!values.length)obj.layoutRows=JSON.stringify(rows)
   editor.append(gen('p',{textContent:'Arrange children in order. Use Page as the root. Gap before and side insets are page fractions. Row runs left to right, Column runs top to bottom.'}))
   tableInput('Layout',['Item','Parent','Type','Weight','Gap','Start inset','End inset'],rows,v=>set('layoutRows',JSON.stringify(v)),{Type:[['Panel','Panel'],['Row','Row'],['Column','Column']]})
  }
  if(k==='panels'||obj.kind==='scale'||obj.kind==='bar'||['polygon','arrow','line','bars'].includes(obj.kind)){
    function pairs(title,keys){
      const split=v=>(v||'').trim().replace(/^\[|\]$/g,'').split(',').filter(Boolean)
      const a=keys.map(key=>split(obj[key]))
      if(a.some(v=>v.some(x=>isNaN(Number(x)))))return
      const rows=Array.from({length:Math.max(...a.map(v=>v.length))},(_,i)=>a.map(col=>col[i]||''))
      const index=editor.children.length
      tableInput(title,keys,rows,rs=>keys.forEach((key,i)=>set(key,rs.length?'['+rs.map(r=>r[i]).join(',')+']':'')))
      editor.children[index].open=false
    }
    for(const key of ['xticks','yticks','ticks'])if(controls[key])pairs(key+' table',[key])
    if(controls.x&&controls.y)pairs('Coordinates',['x','y'])
    if(controls.palette){
     tableInput('Palette',['Color'],obj.palette.startsWith('#')?obj.palette.split(',').map(c=>[c]):[],v=>set('palette',v.map(r=>r[0]).join(',')))
     editor.lastChild.open=false
    }
  }
  if(k==='decorations'&&obj.kind==='scale')editor.append(button('Add linked colorbar',()=>{if(!apply())return;add('decorations','bar');draft.scaleRef=obj.symbol;form()}))
  if(saved&&obj.symbol){
    const refs=references(m,saved)
    editor.append(gen('h4',{textContent:'Used by ('+refs.length+')'}))
    for(const r of refs)editor.append(button('Go to '+r.name,()=>select(r)))
    if(!refs.length&&['sources','variables','datasets','styles'].includes(k))editor.append(gen('p',{textContent:'Unused definition'}))
  }
  swatches(controls)
  const baseline=defaults(k,obj.kind)||{}
  const minimal=['Name','Symbol','Dataset','X','Y','Z','Quantity','Panel','Label','Title','Operation','Sweep by','Shared style','File','Source','Source type','Expression','Parameter','Color scale','Width','Height','Panel type','Content','Parameter column','Visible','Unit','Layout mode','Filename','Resolution','Anchor sample']
  if(k==='layers'&&['line','step','points','bars'].includes(obj.kind)){
    const units=gen('details',{},gen('summary',{textContent:'Declared units'}))
    for(const key of ['xUnit','yUnit'])units.append(field(key[0].toUpperCase()+' unit',gen('input',{value:obj[key]||'',oninput:e=>set(key,e.target.value)})))
    editor.append(units)
  }
  actions.append(button(simple?'All settings':'Basic settings',()=>{simple=!simple;form()}),button(onlyChanged?'Show all fields':'Modified only',()=>{onlyChanged=!onlyChanged;form()}))
  for(const [key,c] of Object.entries(controls)){
   const label=c.closest('label')
   if(!label)continue
   const mod=key==='name'||key==='symbol'||fingerprint(obj[key])!==fingerprint(baseline[key])
   if(onlyChanged&&!mod)label.hidden=true
   if(simple&&k==='layers'&&['line','points','step','bars'].includes(obj.kind)&&!minimal.includes(c.getAttribute('aria-label'))&&!mod&&label.closest('details')&&!label.closest('details').querySelector('[aria-label="X"],[aria-label="Y"],[aria-label="Name"],[aria-label="Dataset"]'))label.closest('details').open=false
  }
  if(simple)for(const block of editor.querySelectorAll('details')){
    if(['Appearance','Advanced','Filter and transform'].includes(block.querySelector('summary')?.textContent))block.open=false
  }
  if(mode==='Layout'){
    for(const [r,c] of [[1,1],[1,2],[2,1],[2,2],[2,3]])actions.append(button('▦ '+r+' × '+c,()=>{set('layoutMode','Grid');set('rows',r);set('cols',c);form()}))
  }
  if(mode==='Export'||mode==='Page'){
    const unused=['sources','datasets','variables','styles'].flatMap(key=>m[key].filter(v=>!references(m,v).length).map(v=>v.name))
    if(unused.length)editor.append(gen('p',{textContent:'Unused definitions: '+unused.join(', ')}))
  }

 }
 function linked(o,l){return o&&(o.kind==='legend'?l.panel===o.panel:o.kind==='bar'?l.scaleRef===o.scaleRef:o.symbol&&(l.scaleRef===o.symbol||l.styleRef===o.symbol||l.appearance===o.symbol||l.seriesInk===o.symbol))}
 function inspect(data){
  const entries=data?.shape?[['Value',data]]:Object.entries(data||{}).filter(([,a])=>a.shape);
  if(!entries.length)return;
  const part=gen('div',{className:'psdata'}),tbl=gen('table');
  tbl.append(gen('tr',{},...['Quantity','Shape','Sample values'].map(s=>gen('th',{textContent:s}))));
  for(const [key,v] of entries){
    const tr=gen('tr'),owner=get(),mini=gen('canvas',{width:76,height:24})
    const values=(v.spark||[]).filter(Number.isFinite)
    if(values.length){
     const ctx=mini.getContext('2d'),lo=Math.min(...values),hi=Math.max(...values)
     ctx.strokeStyle='#56dae0';ctx.beginPath();values.forEach((t,i)=>ctx.lineTo(i*74/Math.max(1,values.length-1),22-(t-lo)*19/(hi-lo||1)));ctx.stroke()
    }
    const choose=()=>pickQuantity(owner,key,data)
    const cell=gen('td',{},sel.k==='datasets'&&key!=='Value'?button(key,choose):key)
    if(sel.k==='datasets')cell.oncontextmenu=e=>{e.preventDefault();choose()}
    tr.append(cell,gen('td',{textContent:(v.complex?'Complex ':'')+(v.shape.join(' × ')||'scalar')+(v.limits?' / '+v.limits.map(x=>x.toPrecision(4)).join(' to '):'')}),gen('td',{},mini,' '+v.values.slice(0,4).join(' ')));tbl.append(tr)
  }
  const t=preview.thumbs?.[get()?.symbol]
  if(t&&/^[A-Za-z0-9+/=]+$/.test(t.png)){
    const image=gen('img',{src:'data:image/png;base64,'+t.png,alt:'Dataset preview'});part.append(image)
    if(t.hits&&sel.k==='datasets'){
     image.style.cursor='crosshair';image.title='Click an element to select its domain'
     image.onclick=e=>{
      const b=image.getBoundingClientRect(),i=Math.floor((e.clientX-b.left)*320/b.width),j=Math.floor((e.clientY-b.top)*320/b.height)
      const tag=t.domains[atob(t.hits).charCodeAt(j*320+i)-1]
      if(tag==null)return message('Choose a point inside the mesh')
      const ds=get();add('datasets','selection');Object.assign(draft,{domain:String(tag),source:ds.symbol,quantity:ds.previewField||ds.alias});form()
     }
    }
    if(sel.k==='datasets')for(const tag of t.domains)part.append(button('Domain '+tag,()=>{const ds=get();add('datasets','selection');Object.assign(draft,{domain:String(tag),source:ds.symbol,quantity:ds.previewField||ds.alias});form()}))
    if(t.domains.length)part.append(gen('p',{textContent:'Domains '+t.domains.join(', ')+' / Select a domain in the plot.'}))
  }
  if(get()?.unit)part.append(gen('p',{textContent:'Unit: '+get().unit}))
  part.append(tbl);stage.append(part)
 }
 function highlight(){
  if(viewMode==='graphics')return
  stage?.querySelector('.psdata')?.remove();
  if(!svg||!sel)return;
  if(preview.key!==fingerprint(m)){note.textContent='Changes pending. Refresh to inspect the latest figure.';return}
  const o=get(),byData=['evaluations','variables','sources','datasets'].includes(sel.k),index=m.layers.indexOf(o);
  const byLink=sel.k==="styles"||sel.k==="decorations";
  const panel=sel.k==='panels'?o?.symbol:o?.attachTo||o?.panel;
  svg.setAttribute('viewBox',viewBox);
  svg.querySelectorAll('[id^=psX],[id^=psY]').forEach(v=>v.style.filter='')
  const zoom=!byLink&&focus&&panel&&panel!=='page';
  for(const child of svg.querySelectorAll(':scope > #figure_1 > g')){
    if(!child.dataset.display)child.dataset.display=child.style.display||'inline';
    const target=child.id==='psP'+m.panels.findIndex(p=>p.symbol===panel);
    child.style.display=zoom&&!target?'none':child.dataset.display
  }
  svg.querySelector('.pspaper')?.remove();
  if(zoom){
    svg.style.overflow='hidden'
  }
  svg.querySelectorAll('[id^=psP]').forEach(el=>{
   const p=m.panels[parseInt(el.id.slice(3))];
   el.style.opacity=panel&&panel!=='page'&&p?.symbol!==panel?'.29':'1';
   if(p&&zoom&&p.symbol===panel){
    const b=el.getBBox();const shift=el.transform.baseVal[0]?.matrix;if(shift){b.x=b.x*shift.a+shift.e;b.y=b.y*shift.d+shift.f;b.width*=shift.a;b.height*=shift.d}if(b.width>0&&b.height>0)svg.setAttribute('viewBox',[b.x-9,b.y-9,b.width+18,b.height+18].join(' '));
   }
  });
  svg.querySelectorAll('[id^=psL]').forEach(el=>{
    const i=Number(el.id.match(/^psL(\d+)/)[1]);
    const related=sel.k==="evaluations"&&m.layers[i]?.dataset===o?.dataset||byData&&preview.links[el.dataset.rendered??i]?.includes(o?.symbol),chosen=[o?.fromBox,o?.toBox,o?.pinTo].includes(m.layers[i]?.id)&&!!m.layers[i]?.id||picked.has(m.layers[i]?.id)||i===index||(o?.kind==='drawingGroup'&&inside(m.layers[i],o,m.layers))||related||byLink&&linked(o,m.layers[i]);
    const associated=sel.k==='panels'&&m.layers[i]?.attachTo===o?.symbol
    el.style.opacity=(index>=0||byData||byLink)&&!chosen?'.26':'1';
    el.style.filter=chosen||associated?'drop-shadow(0 0 1px #009fbd)':'';
  });
  if(zoom){
    const [x,y,width,height]=svg.getAttribute('viewBox').split(/[, ]+/);
    const paper=document.createElementNS(svg.namespaceURI,'rect');
    for(const [k,v] of Object.entries({x,y,width,height,fill:'white',class:'pspaper'}))paper.setAttribute(k,v);
    svg.prepend(paper)
  }
  stage.querySelectorAll('.psguide').forEach(g=>g.remove());
  if(index>=0&&!o.pinTo&&!o.relativeBox&&!o.originId&&viewMode==='selection'&&!dirty)handles(svg,m,o,preview,d=>commit(d),message,snapDraw)
  if((sel.mode==='Layout'||sel.k==='panels')&&viewMode!=='data'){
   for(const [i,p] of m.panels.entries()){
    const el=svg.querySelector('#psP'+i+' > g[id^=patch]')||svg.querySelector('#psP'+i);if(!el)continue;
    if(sel.k==='panels'&&p!==o)continue;
    const box=preview.boxes?.[p.symbol]?.[0],b=box?{x:box[0],y:box[1],width:box[2],height:box[3]}:el.getBBox(),r=document.createElementNS(svg.namespaceURI,'rect');
    for(const [key,v] of Object.entries({x:b.x,y:b.y,width:b.width,height:b.height,fill:'none',stroke:'#0aa4aa','stroke-dasharray':'4 2','pointer-events':'none',class:'psguide'}))r.setAttribute(key,v);
    svg.append(r);if(((offline||scene)&&sel.k==='panels')||((sel.mode==='Layout'||m.page[0].layoutMode==='Free')&&m.page[0].layoutMode!=='Nested'))dragGuide(r,b,i)
   }

  }
  if(sel.mode==='Layout'&&m.page[0].layoutMode==='Nested')splitHandles()
  if(byData&&o&&sel.k!=='sources')inspect(preview.data[o.symbol]);
  for(const el of svg.querySelectorAll('[id^=psD]')){
    const d=m.decorations[Number(el.id.slice(3))]
    if(d)el.style.filter=sel.k==='panels'&&(d.panel===o?.symbol||d.attachTo===o?.symbol)||byLink&&(d===o||o?.symbol&&o.symbol===d.scaleRef)?'drop-shadow(0 0 2px #009fbd)':''
  }
  if(sel.mode==='Layout'){
    const bounds=[...svg.querySelectorAll('rect.psguide')].filter(r=>r.getAttribute('fill')==='none').map(r=>r.getBBox())
    const [x,y,w,h]=viewBox.split(/[ ,]+/).map(Number)
    for(const axis of ['x','y']){
     const edges=bounds.flatMap(b=>[b[axis],b[axis]+(axis==='x'?b.width:b.height)])
     for(const val of new Set(edges.map(x=>+x.toFixed(1)))){
      if(edges.filter(n=>Math.abs(n-val)<.2).length<2)continue
      const line=document.createElementNS(svg.namespaceURI,'line')
      const points=axis==='x'?{x1:val,x2:val,y1:y,y2:y+h}:{y1:val,y2:val,x1:x,x2:x+w}
      for(const [key,v] of Object.entries({...points,class:'psguide',stroke:'#0088af','stroke-width':.45,'stroke-dasharray':'2 2','pointer-events':'none'}))line.setAttribute(key,v)
      svg.append(line)
     }
    }
   }
  if(o)note.textContent=byData?o.symbol+'  /  '+preview.links.filter(a=>a.includes(o.symbol)).length+' dependent layers':index>=0?o.name+'   /   Inputs: '+(preview.links[index]?.join(', ')||'literal values'):'Select a plot in the figure or tree. Click Page to see the clean export.';
  if(index>=0){
   const ds=m.datasets.find(d=>d.symbol===o.dataset),p=m.panels.find(v=>v.symbol===o.panel)
   note.replaceChildren()
   for(const [key,r,title] of [['datasets',ds,ds?.name],['variables',m.variables.find(v=>v.symbol===(o.z||o.y)),o.z||o.y],['layers',o,kinds[o.kind]],['panels',p,p?.title||p?.name]]){
    if(!title)continue
    if(note.childNodes.length)note.append(' → ')
    note.append(button(title,()=>select(r?{k:key,id:r.id}:{k:ds?'datasets':'layers',id:ds?.id||o.id})))
   }
  }
  if(sel.mode==='Axes')svg.querySelectorAll('#psX'+m.panels.indexOf(o)+',#psY'+m.panels.indexOf(o)).forEach(v=>v.style.filter='drop-shadow(0 0 2px #00bbbf)')
 }
 function dragGuide(r,b,i){
   const h=document.createElementNS(svg.namespaceURI,'rect')
   for(const [k,v] of Object.entries({x:b.x+b.width-4,y:b.y+b.height-4,width:8,height:8,fill:'#008576',class:'psguide'}))h.setAttribute(k,v)
   svg.append(h)
   // Enlarge the hit area without obscuring the plotted curves.
   const edge=offline&&sel.k==='panels'?r.cloneNode(false):r
   if(edge!==r){
    edge.setAttribute('stroke','transparent')
    edge.setAttribute('stroke-width','10')
    edge.removeAttribute('stroke-dasharray')
    edge.setAttribute('vector-effect','non-scaling-stroke')
    svg.insertBefore(edge,h)
   }
   for(const el of [edge,h]){
    el.style.cssText='pointer-events:'+(el===edge&&sel.mode!=='Layout'?'stroke':'all')+';touch-action:none;cursor:'+(el===h?'nwse-resize':'move')
    el.onclick=e=>e.stopPropagation()
    el.onpointerdown=e=>{
     if(dirty)return message('Apply the settings before dragging')
     const vals=m.panels[i].rect.replace(/[\[\]]/g,'').split(',').map(Number)
     if(vals.length!==4||!vals.every(Number.isFinite))return message('Use numeric positions to drag')
     const [x,y,w,t]=vals,page=m.page[0],s=svg.getScreenCTM().a
     el.setPointerCapture(e.pointerId)
     let next
     el.onpointermove=q=>{
       const dx=(q.clientX-e.clientX)/s,dy=(q.clientY-e.clientY)/s,u=dx/(72*page.width),v=dy/(72*page.height)
       next=el===h?[x,y-v,w+u,t+v]:[x+u,y-v,w,t]
       if(el===h){r.setAttribute('width',Math.max(1,b.width+dx));r.setAttribute('height',Math.max(1,b.height+dy))}
       else r.setAttribute('transform','translate('+dx+','+dy+')')
       h.setAttribute('transform','translate('+dx+','+dy+')')
       note.textContent=m.panels[i].name+'  '+next.map(x=>x.toFixed(3)).join(' / ')
     }
     el.onpointercancel=()=>{el.onpointermove=null;highlight()}
     el.onpointerup=()=>{
       el.onpointermove=null
       if(!next||next[2]<.01||next[3]<.01)return highlight()
       const doc=clone(m);if(!offline&&!scene)doc.page[0].layoutMode='Free'
       doc.panels[i].rect=JSON.stringify(next.map(x=>+x.toFixed(6)))
       doc.panels[i].cell=''
       commit(doc)
     }
    }
   }
 }

 function show(result){
  const doc=new DOMParser().parseFromString(result.svg,'image/svg+xml');
  const el=doc.documentElement;
  if(el.localName!=='svg')throw Error('Invalid preview');
  for(const n of [el,...el.querySelectorAll('*')]){
   if(!['svg','g','defs','path','use','rect','image','clipPath','line','polygon','circle'].includes(n.localName)){n.remove();continue}
   for(const attr of [...n.attributes]){
    const v=attr.value;
    if(attr.localName.startsWith('on')||attr.localName==='href'&&!/^#[\w.-]+$|^data:image\/png;base64,/.test(v)||/url\((?!#)/i.test(v))n.removeAttributeNode(attr)
   }
  }
  const usedIds=new Set()
  if(result.origins)for(const g of el.querySelectorAll('[id]')){
   const match=g.id.match(/^ps([PLDXYT])(\d+)(.*)$/)
   if(match){
    const group=match[1]==='L'?'layers':match[1]==='D'?'decorations':'panels'
    const i=result.origins[group]?.[+match[2]]
    if(i!=null){
     const uid='ps'+match[1]+i+match[3]
     g.dataset.rendered=match[2]
     g.id=usedIds.has(uid)?uid+'-case'+match[2]:uid
     usedIds.add(uid)
    }
   }
  }
  mountFigure(result,document.importNode(el,true))
 }
 function mountFigure(result,element){
  svg=element;viewBox=svg.getAttribute('viewBox');
  svg.setAttribute('width','100%');svg.setAttribute('height','100%');
  svg.style.background='transparent';svg.setAttribute('aria-label','Interactive figure');
  if(viewMode==='graphics'){
   if(element.dataset.renderer==='scene'){
    stage.replaceChildren(svg);preview=result;preview.key=fingerprint(m);
    root.querySelector('#selection-title').textContent='SVG graphics'
    graphics.mount(svg);return
   }
   viewMode='selection';bar.querySelector('select').value=viewMode;graphics.clear();refresh()
  }
  svg.onclick=e=>{
   if(viewMode==='data')return
   if(preview.key!==fingerprint(m))return
   const g=e.target.closest('[id^=psL],[id^=psP],[id^=psD],[id^=psX],[id^=psY],[id^=psT]');if(!g)return;
   const t=g.id[2],k=t==='L'?'layers':t==='D'?'decorations':'panels',o=m[k][parseInt(g.id.slice(3))];if(t==='L'){const l=m.layers[parseInt(g.id.slice(3))];if(l&&(e.shiftKey||e.ctrlKey||e.metaKey))pick(l);else if(l)select({k,id:l.id})}else if(o)select({k,id:o.id,mode:t==='T'?'Title':'XY'.includes(t)?'Axes':''})
  };
  svg.onpointermove=e=>{if(viewMode==='data'&&preview?.key===fingerprint(m))inspectPoint(e)}
  svg.oncontextmenu=e=>{if(viewMode==='data'&&preview?.key===fingerprint(m)){e.preventDefault();inspectPoint(e,true)}}
  canvasTools();stage.replaceChildren(svg);preview=result;preview.key=fingerprint(m)
  if(!dirty&&(!sel||!get())&&!draft){sel=null;refresh()}else highlight();
  if(!dirty&&draft&&get()&&!editor.contains(root.activeElement))form()
  if(draft?.sourceType==='Task'&&!draft.project&&completedRuns.length)form()
 }
 function drawScene(savedText=''){
  const empty=!m.panels.length&&!m.layers.length&&!m.decorations.length
  if(!empty&&!scene?.matches(m))return false
  try{
   const rendered=composeFigure(m,empty?{}:scene,empty?{}:preparedResult)
   const {boxes,probes}=rendered
   // Capture the clean tree once, before the editor installs any guides.
   currentProject={...model,model:pack(m)}
   artwork=typeof savedText==='string'&&savedText||svgSnapshot(m,rendered.svg)
   projectKey=fingerprint(m)
   mountFigure({...preparedResult,boxes,probes},rendered.svg)
   views.mount(rendered.svg,rendered.panels3d,savedText,m.variables)
   message(rendered.svg.dataset.unmatched?rendered.svg.dataset.unmatched+' graphics edits skipped because their objects are missing':offline?'Offline preview · Download JSON to keep edits':'Interactive preview')
   return true
  }catch(error){
   console.warn('Using prepared preview:',error.message)
   return false
  }
 }
 function sceneKey(doc){
  const copy=clone(doc)
  copy.panels=copy.panels.map(panel=>{
   const p={...defaults('panels'),...panel}
   for(const key of ['title','rect','cell','name'])delete p[key]
   return p
  })
  return fingerprint(copy)
 }
 function localPreview(){
  if(drawScene())return
  if(!updatePanels){
   message('These inputs require server rendering. Showing the last preview.')
   return
  }
  updatePanels(m)
  if(sceneKey(m)!==baseFigure){
   message('Other changes need server rendering. Showing the saved plots.')
   return
  }
  preview.key=fingerprint(m)
  highlight()
  message('Offline preview · edits stay in this tab')
 }
 let savedSvg='',snapshotUrl='',currentProject,projectKey='',artwork='',savedHash=''
 function currentSvg(){
  return projectKey===fingerprint(m)?artwork:''
 }
 async function hash(text){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
 }
 function svgName(file){return file.replace(/\.(?:json|module|method|task)$/i,'.svg')}
 async function paired(value){
  const text=currentSvg()
  if(!text||fingerprint(unpack(value.model))!==projectKey)throw Error('Refresh the figure before saving.')
  const {svg:oldSvg,scene:oldScene,...page}=value.model.page[0]
  const {svg:markup,key,library,runs,...state}=preparedResult||{}
  // Link embedded raster artwork by SVG ID instead of copying it into JSON.
  if(state.prepared){
   const images=new Map()
   if(Object.values(state.prepared).some(r=>r.png)){
    for(const el of new DOMParser().parseFromString(text,'image/svg+xml').querySelectorAll('image'))
     images.set(el.getAttribute('href'),el.id)
   }
   state.prepared=Object.fromEntries(Object.entries(state.prepared).map(([id,r])=>{
    if(!r.png)return [id,r]
    const {png,...rest}=r
    return [id,{...rest,image:images.get('data:image/png;base64,'+png)}]
   }))
  }
  if(state.probes&&state.prepared){
   state.probes=Object.fromEntries(Object.entries(state.probes).map(([id,p])=>{
    const record=state.prepared[id]||state.prepared[m.layers[parseInt(id)]?.id]
    if(!record?.grid)return [id,p]
    const {matrix,...mapping}=p
    return [id,mapping]
   }))
  }
  if(state.instances&&scene?.project){
   const resolved=scene.project(m)
   state.instances=Object.fromEntries(['panels','layers','decorations'].map(k=>[k,resolved[k]]))
  }
  page.scene={version:1,svgHash:await hash(text),modelHash:await hash(projectKey),state}
  return {...value,model:{...value.model,page:[page]}}
 }
 async function saveDocument(args){
  await prepareArtwork()
  const text=currentSvg(),value=await paired(args.value)
  const file=args.copyName||args.file
  const result=await base.saveDocument({...args,value})
  try{
   await command({format:'save-svg',file,svg:text,previous:args.copyName?'':savedHash},args.folder,[svgName(file)])
   savedSvg=text;savedHash=value.model.page[0].scene.svgHash
  }catch(e){alert('Task JSON saved. SVG write failed. '+e.message)}
  return result
 }
 async function loadPair(info,input,path){
  const name=svgName(decodeURIComponent(new URL(modelLocation,workspace).pathname.split('/').pop()))
  const r=await fetch('/api/kernel/artifact?path='+encodeURIComponent(path+'/'+name),{cache:'no-store'})
  if(!r.ok)throw Error('Missing companion SVG')
  const text=await r.text()
  if(await hash(text)!==info.svgHash)throw Error('Companion SVG has changed')
  savedSvg=text;savedHash=info.svgHash
  if(await hash(fingerprint(input))!==info.modelHash)throw Error('Figure settings have changed')
  const state=clone(info.state)
  let xml
  for(const record of Object.values(state.prepared||{}))if(record.image){
   xml??=new DOMParser().parseFromString(text,'image/svg+xml')
   const url=xml.getElementById(record.image)?.getAttribute('href')
   if(!url?.startsWith('data:image/png;base64,'))throw Error('Missing SVG image')
   record.png=url.slice(22)
  }
  return {...state,svg:text,library:[],runs:[]}
 }
 function showSnapshot(){
  if(!savedSvg||!stage)return
  // Image mode keeps scripts, markup and external resources out of the editor.
  if(snapshotUrl)URL.revokeObjectURL(snapshotUrl)
  snapshotUrl=URL.createObjectURL(new Blob([savedSvg],{type:'image/svg+xml'}))
  const image=gen('img',{alt:'Saved SVG snapshot',src:snapshotUrl})
  image.style.cssText='width:100%;height:100%;object-fit:contain'
  stage.replaceChildren(image)
  note.textContent='Saved SVG snapshot · Refresh with the original data for interactive editing.'
 }
 async function downloadLocal(format,stem){
  try{
   await prepareArtwork()
   if(format==='pdf'){
    message('Choose Save as PDF, no margins and no headers or footers.')
    await printFigure(artwork)
    return
   }
   const file=format==='svg'
    ?new Blob([artwork],{type:'image/svg+xml'})
    :format==='json'
    ?new Blob([JSON.stringify(await paired(currentProject))],{type:'application/json'})
    :await figureFile(m,scene,preparedResult,format,m.panels.some(p=>p.panelType==='3D')?artwork:null)
   const a=document.createElement('a')
   const base=decodeURIComponent(new URL(modelLocation,workspace).pathname.split('/').pop()).replace(/\.(?:json|module|method|task)$/i,'')
   a.download=format==='json'?stem+'-edited.json':(m.page[0].exportName||base||stem)+'.'+format
   a.href=URL.createObjectURL(file);a.click()
   setTimeout(()=>URL.revokeObjectURL(a.href),60000)
   message('Downloaded '+a.download)
  }catch(error){message(error.message)}
 }
 function run(format,stored=null){
  if(format==='svg'||format==='pdf'){
   if(!currentSvg())return message('Wait for the current preview or refresh before exporting.')
   return downloadLocal(format,m.page[0].filename)
  }
  if(format==='json')return downloadLocal(format,m.page[0].filename)
  clearTimeout(timer);
  const version=++serial,input=clone(m),path=folder(),stem=input.page[0].filename;
  if(!/^[\w-]{1,80}$/.test(stem)||!path)return message('Check the output filename and task folder.');
  const isView=format==='preview',name=format==='style.json'?'publication.style.json':stem+'.'+format;
  if(format==='png'&&scene?.matches(m))return downloadLocal(format,stem)
  if(!isView&&format==='png'&&m.page[0].graphicsOverrides?.length)return message('Refresh the interactive scene before exporting graphics edits.')
  if(offline&&!isView){
   return message('This export requires the FullMeta server.')
  }
  if(offline&&isView&&(updatePanels||scene))return localPreview()
  message(isView?'Rendering…':'Exporting…');
  queue=queue.then(async()=>{
    if(disposed||isView&&version!==serial)return;
    const url='/api/kernel/artifact?path='+encodeURIComponent(path+'/'+name)
    if(isView){
      let result
      if(stored?.version===1){
       try{result=await loadPair(stored,input,path)}
       catch(e){if(offline)throw e; console.warn('Rebuilding figure:',e.message)}
      }
      if(!result){
       if(offline)throw Error('Save the figure and reload before exporting.')
       result=await readMemory({format,model:pack(input)})
      }
      if(version!==serial||disposed)return
      completedRuns=result.runs||[]
      if(sourceTable?.waiting&&sel?.k==='sources'&&completedRuns.length)showSource(get())
      let nextScene=null
      try{nextScene=await prepareScene(result,input,fingerprint)}
      catch(error){console.warn('Using saved SVG:',error.message)}
      if(disposed||version!==serial)return
      if(nextScene&&input.panels.some(p=>p.panelType==='3D')){
       // Only a dimension with no scientific consumers may reuse prepared data.
       // Leave every other part of the normal dependency check intact.
       const matches=nextScene.matches
       nextScene.matches=doc=>{
        if(matches(doc))return true
        const variables=doc.variables.map((v,i)=>{
         const prev=input.variables[i]
         if(!v.parameter||prev?.id!==v.id||prev.symbol!==v.symbol)return v
         if(!doc.panels.some(p=>p.panelType==='3D'&&views.parameters(p.id)?.has(v.symbol)))return v
         if(references(doc,v,null,false).length)return v
         return {...v,expression:prev.expression,unit:prev.unit}
        })
        return matches({...doc,variables})
       }
      }
      scene=nextScene
      preparedResult=result
      updatePanels=null
      if(drawScene(stored&&result.svg===savedSvg?savedSvg:""))return
      scene=null
      if(!result.svg&&!offline)result=await readMemory({format,model:pack(input),fallback:true})
      if(disposed||version!==serial)return
      show(result)
      artwork=result.svg;projectKey=fingerprint(m);currentProject={...model,model:pack(m)}
      if(offline){
       baseFigure=sceneKey(input)
       updatePanels=panelPreview(svg,result,input)
      }
      message((result.panelCount??input.panels.length)+' panels · '+(result.layerCount??input.layers.length)+' layers');
    }else{await command({model:pack(input),format},path,[name]);message('');status.append(gen('a',{href:url,download:name,textContent:'Download '+name}))}
  }).catch(e=>{if(!disposed&&version===serial){message(e.message.trim().split('\n').pop());note.textContent='Preview unavailable for current inputs. Check the selected expressions.';stage.replaceChildren();svg=null;if(isView)showSnapshot()}})
 }
 function help(){
   const topic=sel?.mode==='Layout'?'layout':sel?.mode==='Publication style'?'styles':sel?.k||'README';
   window.open(documentationViewerUrl('applications/plotstudio/docs/'+topic+'.md',workspace.href),'_blank','noopener')
 }
 function guard(e){
  if(dirty&&e.target.closest('#file-menu')&&!apply()){e.preventDefault();e.stopImmediatePropagation();return}

  if(dirty&&e.target.closest('button')?.textContent.trim().startsWith('Save')&&!apply()){e.preventDefault();e.stopImmediatePropagation()}
 }
 function keys(e){
  if(viewMode==='graphics'){
   if(e.key==='Enter'&&editor.contains(e.target)){e.preventDefault();editor.querySelector('button[title="Apply graphics"]')?.click()}
   else graphics.key(e)
   return
  }
  if(e.key==='Enter'&&editor?.contains(e.target)&&e.target.matches('input:not([type=checkbox])')&&!root.querySelector('dialog[open]')){
   const key=e.target.getAttribute('aria-label')
   e.preventDefault()
   if(apply()){
    const els=[...editor.querySelectorAll('input,select,textarea')].filter(n=>n.offsetWidth)
    els[els.findIndex(n=>n.getAttribute('aria-label')===key)+1]?.focus()
   }
   return
  }
  keyboard(e);if(e.key==='F1'){e.preventDefault();help()}if((e.ctrlKey||e.metaKey)&&e.key==='s'&&dirty){if(!apply()){e.preventDefault();e.stopImmediatePropagation()}}}
 function setup(args){
  canvas=args.previewCanvas;root=canvas.ownerDocument;
  css=gen('link',{rel:'stylesheet',href:new URL('./studio.css',import.meta.url).href});root.head.append(css);
  root.body.classList.add('psstudio');
  summary=args.getElement('#preview-summary');note=args.getElement('#geometry-note');
  tree=gen('div',{className:'pstree'});args.getElement('#tree-content').after(tree);navigation()
  editor=gen('form',{className:'psform',onsubmit:e=>{e.preventDefault();apply()}});args.getElement('#settings-view').append(editor);
  status=gen('span',{className:'psstatus'});stage=gen('div',{className:'psstage'});canvas.after(stage);
  graphics=graphicsEditor({commit,getModel:()=>m,editor,button,field,gen,note,message})
  const view=menu([['selection','Selection'],['graphics','SVG graphics'],['page','Publication'],['layout','Layout'],['data','Data'],['focus','Focus selection']],'selection',e=>{
   if(dirty&&!apply()){view.value=viewMode;return}
   closeSource()
   const prior=viewMode
   viewMode=e.target.value;focus=viewMode==='focus'
   if(viewMode==='graphics'){
     if(scene?.matches(m)&&drawScene()){draft=null;return}
     view.value=viewMode=prior;message('Wait for an interactive preview before editing SVG objects.');return
   }
   if(prior==='graphics'){graphics.clear();drawScene()}

   select({k:'page',id:m.page[0].id,mode:viewMode==='layout'?'Layout':'Page'})
   if(viewMode==='data')note.textContent='Hover over a curve or image. Right-click a sample to annotate.'
  });
  view.setAttribute('aria-label','View');
  const toggle=button('Live ✓',()=>{auto=!auto;toggle.textContent=auto?'Live ✓':'Paused';if(auto)run('preview')},'Pause automatic rendering while assembling a figure');
  bar=gen('div',{className:'psactions'},view,button('Enlarge',()=>{
    if(!svg)return;
    const dlg=gen('dialog',{className:'psdialog'}),copy=svg.cloneNode(true);
    for(const c of copy.querySelectorAll('foreignObject canvas')){
     const original=svg.querySelector('#'+c.parentNode.parentNode.id+' canvas')
     c.width=original.width;c.height=original.height;c.getContext('2d').drawImage(original,0,0)
    }
    copy.style.cssText='display:block;background:transparent;width:88vw;height:78vh;cursor:zoom-in';
    copy.onclick=()=>{copy.style.width=copy.style.width==='88vw'?'176vw':'88vw';copy.style.height=copy.style.width==='88vw'?'78vh':'156vh'};
    dlg.append(button('Close',()=>dlg.close()),copy);root.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.showModal()
  }),toggle,button('Repeat style',e=>{reuse=!reuse;e.target.textContent=reuse?'Repeat style ✓':'Repeat style'},'Reuse the last appearance, dimensions and plot inputs. Check the suggested values before applying.'),button('Snap ✓',e=>{snapDraw=!snapDraw;e.currentTarget.textContent=snapDraw?'Snap ✓':'Snap off';highlight()}),button('Check figure',checkFigure),button('Refresh',()=>{if(!dirty||apply())run('preview')}),button('Undo',()=>revert(undo,redo)),button('Redo',()=>revert(redo,undo)),button('New composition',()=>{
   const dialog=gen('dialog',{className:'psdialog'});
   dialog.append(gen('p',{textContent:'Start with an empty figure? Save replaces this task. Undo restores the previous draft.'}),button('Cancel',()=>dialog.close()),button('Start empty',()=>{dialog.close();
    const doc=blank(m.page[0].filename);commit(doc,{k:'page',id:doc.page[0].id,mode:'Page'})
   }));dialog.onclose=()=>dialog.remove();root.body.append(dialog);dialog.showModal()
  }),...['pdf','svg','png'].map(f=>button('Export '+f.toUpperCase(),()=>{if(!dirty||apply())run(f)})),status);
  bar.insertBefore(button('Download JSON',()=>{if(!dirty||apply())run('json')},'Save edits as a PlotStudio document. Keep it with the original data sources.'),status)
  tool=menu(['Select',['text','Text'],['rectangle','Rectangle'],['circle','Circle'],['line','Line'],['arrow','Arrow'],['polygon','Polygon'],['connector','Connector'],['image','Image'],'Panel'],'Select',()=>{polygon=[];if(tool.value==='Panel'&&!m.panels.length){add('panels');tool.value='Select'}else message('Drag in a panel and apply settings. Shift constrains. Shift-drag selects. Alt-drag copies.')})
  tool.setAttribute('aria-label','Canvas tool')
  bar.insertBefore(tool,status);bar.insertBefore(button('Simplify figure',simplify),status)
  bar.insertBefore(button('Auto apply',e=>{autoFields=!autoFields;e.currentTarget.textContent=autoFields?'Auto apply ✓':'Auto apply'},'Commit valid edits on leaving a field. Pause Live to defer rendering.'),status)
  editor.addEventListener('focusout',e=>{
   if(!autoFields||!dirty||!get()||!e.target.matches('input,textarea')||e.relatedTarget?.closest('button')||!editor.checkValidity())return
   const target=e.relatedTarget?.getAttribute('aria-label')
   if(apply()&&target)editor.querySelector('[aria-label="'+CSS.escape(target)+'"]')?.focus()
  })
  const advanced=gen('details',{},gen('summary',{textContent:'Advanced'}),button('Worksheet',()=>worksheet()),button('Case tables',()=>worksheet('Cases')))
  bar.insertBefore(advanced,status)
  summary.parentElement.after(bar);
  helpItem=button('Selected item · F1',help);helpItem.className='button';helpItem.setAttribute('role','menuitem');args.getElement('#help-documentation')?.after(helpItem);
  root.addEventListener('keydown',keys,true);root.addEventListener('click',guard,true);
  refresh()
 }
 function renderPreview(args){
  if(!args.previewCanvas||!args.model?.model)return;
  const next=unpack(args.model.model)
  if(!editing&&(!m||m.page[0].id!==next.page[0].id||args.model.model.page[0].svg))savedSvg=args.model.model.page[0].svg||''
  const changed=!editing&&m&&m.page[0].id!==next.page[0].id
  m=next
  if(changed){
    draft=null;dirty=false;sel=null;undo=[];redo=[];picked.clear();collapsed.clear()
    if(!m.sources.length&&!m.datasets.length)collapsed.add('Data')
    if(!m.variables.length&&!m.styles.length&&!m.evaluations.length)collapsed.add('Definitions')
    views.clear();scene=preparedResult=updatePanels=null;svg=null;preview=null;stage?.replaceChildren();last='';focus=false
    closeSource();completedRuns=[];graphics?.clear();const picker=bar?.querySelector('select');if(picker)picker.value='selection';viewMode='selection'
  }
  if(!editing&&args.model.model.page[0].svg){
   artwork=savedSvg;currentProject=args.model;projectKey=fingerprint(m)
  }
  if(!canvas)setup(args)
  else if(changed)refresh();
  if(!last&&savedSvg)showSnapshot()
  summary.textContent='PlotStudio';
  const key=fingerprint(m);
  if(last!==key){
   last=key;serial++;clearTimeout(timer);
   if(!m.panels.length&&!m.layers.length&&!m.decorations.length){if(!editing){drawScene();savedHash=args.model.model.page[0].scene?.svgHash||''}}
   else if(auto&&offline&&(updatePanels||scene)){if(!editing)localPreview()}
   else if(auto)timer=setTimeout(()=>{if(!drawScene())run('preview',args.model.model.page[0].scene)},330);else {message('Paused · Refresh for latest data');if(!m.panels.length){stage.replaceChildren();svg=null;preview=null}}
  }
 }
 function clear(){
  views.clear();closeSource();disposed=true;serial++;clearTimeout(timer);
  if(snapshotUrl)URL.revokeObjectURL(snapshotUrl)
  for(const el of [tree,editor,bar,stage,css,helpItem])el?.remove();
  root?.removeEventListener('keydown',keys,true);root?.removeEventListener('click',guard,true);root?.body.classList.remove('psstudio')
 }
 return {...base,saveDocument,createModelDocument:make,manifest:{...base.manifest,name:'PlotStudio'},actions(s){svc=s;return {'document.validate':()=>{if(!dirty||apply())return s.validate()}}},renderPreview,mountEditorPanels(){return clear}};
}
