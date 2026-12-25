#!/usr/bin/env -S python3 -I
"""PlotStudio batch renderer. Expressions operate on data, never Python globals."""
import ast,json,sys,os,re,tempfile,operator as op
from pathlib import Path
import numpy as np
import matplotlib as mpl
mpl.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.tri as tri
from matplotlib.colors import LinearSegmentedColormap
from matplotlib.patches import Circle
root=Path(__file__).resolve().parents[1]
def numeric(a):
    return np.array(a,dtype=float)
def column(rows,key):
    return numeric([r[key] for r in rows])
funcs=dict(power2=lambda x:abs(x)**2,normalize=lambda x:x/(np.max(abs(x)) or 1),integral=lambda x:np.trapezoid(x) if hasattr(np,'trapezoid') else np.trapz(x),rms=lambda x:np.sqrt(np.mean(abs(x)**2)),real=np.real,imag=np.imag,abs=np.abs,angle=np.angle,hypot=np.hypot,
 exp=np.exp,log=np.log,sqrt=np.sqrt,sin=np.sin,cos=np.cos,min=np.min,max=np.max,
 cummin=np.minimum.accumulate,column=column,array=numeric,reshape=np.reshape,
 mean=np.mean,where=np.where,linspace=np.linspace)
ops={ast.Add:op.add,ast.Sub:op.sub,ast.Mult:op.mul,ast.Div:op.truediv,ast.Mod:op.mod,
 ast.Pow:op.pow,ast.BitAnd:op.and_,ast.BitOr:op.or_,ast.Gt:op.gt,ast.Lt:op.lt,
 ast.GtE:op.ge,ast.LtE:op.le,ast.Eq:op.eq,ast.NotEq:op.ne}
def evaluate(s,env):
    def ev(n):
        if n is None:return None
        if isinstance(n,ast.Constant):return n.value
        if isinstance(n,ast.Name):return env[n.id]
        if isinstance(n,ast.List):return [ev(x) for x in n.elts]
        if isinstance(n,ast.Tuple):return tuple(ev(x) for x in n.elts)
        if isinstance(n,ast.Slice):return slice(ev(n.lower),ev(n.upper),ev(n.step))
        if isinstance(n,ast.Subscript):return ev(n.value)[ev(n.slice)]
        if isinstance(n,ast.BinOp):return ops[type(n.op)](ev(n.left),ev(n.right))
        if isinstance(n,ast.Compare) and len(n.ops)==1:return ops[type(n.ops[0])](ev(n.left),ev(n.comparators[0]))
        if isinstance(n,ast.UnaryOp) and isinstance(n.op,ast.USub):return -ev(n.operand)
        if isinstance(n,ast.Call) and isinstance(n.func,ast.Name) and not n.keywords:
            return funcs[n.func.id](*(ev(a) for a in n.args))
        raise ValueError('Unsupported expression')
    try:return ev(ast.parse(str(s).strip(),mode='eval').body)
    except Exception as e:raise ValueError(str(s)+' : '+str(e)) from e

def read(path):
    p=Path(path).resolve()
    if not p.is_relative_to(root):raise ValueError('Choose a file inside FullMeta')
    if p.suffix=='.json':return json.loads(p.read_text())
    if p.suffix=='.npz':
        with np.load(p,allow_pickle=False) as f:return dict(f)
    if p.suffix=='.csv':
        a=np.genfromtxt(p,delimiter=',',names=True,ndmin=1)
        return {k:a[k] for k in a.dtype.names}
    raise ValueError('Expected CSV, JSON or NPZ')

def paths(v,expr,depth=0):
    if depth>8:return
    if isinstance(v,dict):
        for key,child in list(v.items())[:100]:
            yield from paths(child,expr+'['+repr(key)+']',depth+1)
    elif isinstance(v,list) and v and isinstance(v[0],dict):
        for k,x in v[0].items():
            if isinstance(x,(int,float)):yield "column("+expr+","+repr(k)+")"
        for i,item in enumerate(v[:8]):yield from paths(item,expr+'['+str(i)+']',depth+1)
    elif isinstance(v,(float,int,complex,list,np.ndarray)):yield expr

def drawing_image(o):
    from PIL import Image
    path=Path(o['path']).resolve()
    if not path.is_relative_to(root) or path.suffix.lower() not in ('.png','.jpg','.jpeg','.svg'):raise ValueError('Choose a PNG, JPEG or SVG file inside FullMeta')
    if path.suffix.lower()=='.svg':
        import subprocess,io
        # Decode unbased SVG bytes so external file references cannot resolve.
        if path.stat().st_size>8000000:raise ValueError('SVG too large')
        script="""import gi,sys
gi.require_version('Rsvg','2.0')
from gi.repository import Rsvg
h=Rsvg.Handle.new_from_data(sys.stdin.buffer.read())
d=h.get_dimensions()
if not 0<d.width*d.height<=16000000:raise ValueError('Invalid dimensions')
sys.stdout.buffer.write(h.get_pixbuf().save_to_bufferv('png',[],[])[1])"""
        path=io.BytesIO(subprocess.run(['/usr/bin/python3','-I','-c',script],input=path.read_bytes(),stdout=subprocess.PIPE,check=True,timeout=10).stdout)
    with Image.open(path) as im:
        if im.width*im.height>32000000:raise ValueError('Image too large')
        if o.get('imageCrop'):
            left,top,right,bottom=map(int,evaluate(o['imageCrop'],{}))
            if not (0<=left<right<=im.width and 0<=top<bottom<=im.height):raise ValueError('Crop exceeds image bounds')
            im=im.crop((left,top,right,bottom))
        if o.get('indexed'):
            im=im.convert('RGB').quantize(colors=256,dither=Image.Dither.NONE)
            return np.array(im.convert('RGB'))
        return np.array(im.convert('RGBA'))

def describe(v):
    if isinstance(v,dict):
        return {k:describe(a) for k,a in list(v.items())[:100] if isinstance(a,(int,float,complex,list,np.ndarray))}
    if isinstance(v,list) and v and all(isinstance(r,dict) for r in v):
        return {k:describe([r.get(k) for r in v]) for k in v[0] if isinstance(v[0][k],(int,float))}
    try:a=np.asarray(v)
    except ValueError:return dict(shape=[len(v)],values=['nested data'])
    sample=a.ravel()[:12]
    out=dict(shape=list(a.shape),values=[str(x)[:45] for x in sample])
    if a.size and a.dtype.kind in 'fiuc':
        vals=np.abs(a) if np.iscomplexobj(a) else a
        vals=vals[np.isfinite(vals)]
        if vals.size:out['limits']=[float(vals.min()),float(vals.max())]
        if a.ndim==1 and a.dtype.kind in 'ifu' and len(vals):
            cases=np.unique(vals)
            if len(cases)<=100:out['cases']=cases.tolist()
    if a.ndim==1 and a.size and a.dtype.kind in 'iufc':
        out['complex']=bool(np.iscomplexobj(a))
        out['spark']=[float(v) if np.isfinite(v) else None for v in np.abs(a if out['complex'] else a.real)[::max(1,a.size//48)][:50]] if out['complex'] else [float(v) if np.isfinite(v) else None for v in a[::max(1,a.size//48)][:50]]
    return out
def series(layer,E):
    l=layer.copy()
    if l.get('sweep'):
        col=E(l['sweep'])
        values=E(l['cases']) if l.get('cases') else np.unique(col)
        colors=(l.get('colors') or '#186cc0,#008576,#9a43ad,#dc4c15,#536373').split(',')
        for i,v in enumerate(values):
            mask=col==v
            if not np.any(mask):raise ValueError('No samples for '+str(v))
            item=dict(l,caseValue=float(v),color=colors[i%len(colors)].strip(),label=(l.get('label') or '{}').replace('{}',str(v)))
            for key in ['x','y']:
                a=np.asarray(E(l[key]))
                if a.shape!=np.shape(col):raise ValueError('Sweep and axis lengths differ')
                item[key]=a[mask]
            yield item
    else:yield l
def packed_grid(v):
    """Group like-significance bytes for lossless compression of float32 samples."""
    import base64,zlib
    raw=v.astype('<f4').tobytes()
    shuffled=b''.join(raw[offset::4] for offset in range(4))
    return base64.b64encode(zlib.compress(shuffled)).decode('ascii')


def preview_palettes(prepared):
    if not any('grid' in r for r in prepared.values()):return {}
    return {name:mpl.colormaps[name](np.linspace(0,1,256),bytes=True).tolist()
            for name in ('viridis','plasma','inferno','gray','coolwarm','RdBu_r')}


def draw_layer(l,i,a,E,fig,ink,size,probe,prepared=None):
    t=l['kind']
    def val(k,d=None):
        if isinstance(l.get(k),np.ndarray):return l[k]
        return E(l[k]) if l.get(k) else d
    x,y,z=val('x'),val('y'),val('z')
    if t in ('line','points','bars','step','error','area'):
        if np.shape(x)!=np.shape(y) or np.ndim(x)!=1:raise ValueError('X and Y must be equal length vectors')
        x,y=np.array(x),np.array(y)
        sl=slice(int(l.get('first') or 1)-1,int(l.get('last') or 0) or None)
        x,y=x[sl],y[sl]
        if not len(x):raise ValueError('No rows selected')
        op=l.get('transform')
        if op:y=({'minimum':np.minimum.accumulate,'maximum':np.maximum.accumulate,'absolute':np.abs,'power':lambda a:abs(a)**2,'real':np.real,'imag':np.imag,'phase':lambda a:np.angle(a,deg=True),'unwrap':lambda a:np.unwrap(np.angle(a))*180/np.pi})[op](y)
        if l.get('wrap'):
            idx=np.flatnonzero(np.abs(np.diff(y))>float(l['wrap']))+1
            x,y=np.insert(x.astype(float),idx,np.nan),np.insert(y.astype(float),idx,np.nan)
    # Presentation-independent samples, separate from decimated hover probes.
    if prepared is not None and t in ('line','points','step','bars'):
        prepared['points']=[[float(u),float(v)] if np.isfinite(u) and np.isfinite(v) else None for u,v in zip(x,y)]
    c=l.get('color') or ink
    lw=float(l.get('width',1.1))
    ms=float(l.get('size',4))
    label=l.get('label','')
    fill=l.get('fill') or c
    style=l.get('style','-')
    order=i+2
    scale,ox,oy=l.get('_placement',(1,0,0))
    if prepared is not None and t in ('text','circle','vertical','polygon','arrow','rectangle','image'):
        prepared.update(x=np.asarray(x).tolist(),y=np.asarray(y).tolist())
        if t=='circle':prepared['z']=float(z)
    if '_placement' in l:
        x,y=np.asarray(x)*scale+ox,np.asarray(y)*scale+oy
        lw*=scale
        l=dict(l,fontSize=(l.get('fontSize') or size)*scale)
        size*=scale
        if t=='circle':z*=scale
    if t=='image':
        pixels=drawing_image(l)
        if prepared is not None:
            from PIL import Image
            import io,base64
            output=io.BytesIO()
            Image.fromarray(pixels).save(output,format='PNG')
            prepared.update(png=base64.b64encode(output.getvalue()).decode('ascii'),
                            shape=list(pixels.shape[:2]))
        w,h=scale*l['boxWidth'],scale*l['boxHeight']
        if l.get('keepAspect'):
            ratio=min(w/pixels.shape[1],h/pixels.shape[0])
            w,h=ratio*pixels.shape[1],ratio*pixels.shape[0]
        a.imshow(pixels[::-1],origin='lower',extent=[x,x+w,y,y+h],interpolation='nearest',alpha=l['opacity'],aspect='equal' if a.get_aspect()==1 else 'auto',zorder=order)
        return
    if t=='junction':return
    if t=='connector' and len(x)==2 and not label:t='arrow'
    if t=='connector':
        if label:
            j=(len(x)-1)//2
            a.text((x[j]+x[j+1])/2,(y[j]+y[j+1])/2,label,ha='center',va='bottom',color=c,fontsize=size,zorder=order)
        if len(x)>2:a.plot(x[:-1],y[:-1],color=c,lw=lw,zorder=order)
        a.annotate('',(x[-1],y[-1]),(x[-2],y[-2]),arrowprops=dict(arrowstyle=l.get('marker') or '-|>',color=c,lw=lw,shrinkA=0,shrinkB=0),zorder=order)
        return
    if t=='rectangle':
        w,h,rad,pad=[float(l[k])*scale for k in ('boxWidth','boxHeight','radius','inset')]
        if min(w,h)<=0 or min(rad,pad)<0 or max(rad,pad)*2>min(w,h):raise ValueError('Invalid rectangle size, radius or padding')
        a.add_patch(mpl.patches.FancyBboxPatch((x,y),w,h,boxstyle='round,pad=0,rounding_size='+str(rad),fc=fill,ec=c,lw=lw,zorder=order))
        if label:
            ha,va=l['align'],l['valign']
            tx=x+{'left':pad,'center':w/2,'right':w-pad}[ha]
            ty=y+{'bottom':pad,'center':h/2,'top':h-pad}[va]
            a.text(tx,ty,label,color=l['textColor'],ha=ha,va=va,fontsize=l.get('fontSize') or size,weight='bold' if l.get('bold') else 'normal',parse_math=False,**({'family':'DejaVu Sans Mono'} if l.get('monospace') else {}),zorder=order+.1)
        return
    if t in ('line','points','step'):
        a.plot(x,y,color=c,lw=lw,ls='none' if t=='points' else style,
            marker=l.get('marker') or ('o' if t=='points' else ''),ms=ms,mfc=fill,mew=lw,
            drawstyle='steps-post' if t=='step' else 'default',label=label,zorder=order)
    elif t=='bars':
        n=int(l.get('groups',1));ix=int(l.get('group',1))
        if not 1<=ix<=n:raise ValueError('Invalid bar group')
        a.bar(x+(ix-(n+1)/2)*(lw+float(l.get('gap',0))),y,width=lw,color=c,label=label,zorder=order)
    elif t=='area':a.fill_between(x,y,np.asarray(z)[sl] if np.ndim(z) else (z or 0),color=c,alpha=.35,label=label,zorder=order)
    elif t=='error':a.errorbar(x,y,yerr=np.asarray(z)[sl] if np.ndim(z) else z,color=c,label=label,capsize=3,zorder=order)
    elif t=='histogram':a.hist(x,bins=int(l.get('bins',15)),color=c,label=label,zorder=order)
    elif t=='cuboid':
        w,d,h=val('dimensions')
        X,Y,Z=x,y,z
        u,v,s=val('projection',[.1,.033,.1])
        corners=np.array([[0,0],[1,0],[1,1],[0,1]])-.5
        def project(i,t):
            xx,yy=corners[i]*[w,d]+[X,Y]
            return (u*(xx-yy),v*(xx+yy)+s*(Z+t))
        for j,face in enumerate([[(0,0),(1,0),(1,h),(0,h)],[(0,0),(3,0),(3,h),(0,h)],[(0,h),(1,h),(2,h),(3,h)]]):
            vertices=[project(*pt) for pt in face]
            if prepared is not None:prepared.setdefault('faces',[]).append(vertices)
            a.fill(*zip(*vertices),fc=fill.split(',')[j%len(fill.split(','))],ec=c,lw=lw,zorder=order)
    elif t=='text':
        text=label.replace('\\n','\n') if z is None else label.replace('{}',format(z,l.get('numberFormat','')))
        if np.iscomplexobj(z):text=text.replace('j','i')
        if prepared is not None:prepared['label']=text
        if l.get('annotation'):
            a.plot([x],[y],marker='o',color=c,ms=3,ls='none',zorder=order)
            a.annotate(text,(x,y),xytext=(0,6),textcoords='offset points',ha=l.get('align','center'),color=c,fontsize=l.get('fontSize') or size,zorder=order)
            return
        a.text(x,y,text,color=c,fontsize=l.get('fontSize') or size,ha=l.get('align','center'),va='center',
            weight='bold' if l.get('bold') else 'normal',zorder=order)
    elif t=='arrow':
        a.annotate(label,(x[1],y[1]),(x[0],y[0]),color=c,fontsize=size*.86,ha=l.get('align','center'),
            arrowprops=dict(arrowstyle=l.get('marker') or '-|>',color=c,lw=lw,shrinkA=0,shrinkB=0),zorder=order)
    elif t=='polygon':a.fill(x,y,facecolor=fill,edgecolor=c,lw=lw,zorder=order)
    elif t=='circle':a.add_patch(Circle((x,y),z,facecolor=fill,edgecolor=c,lw=lw,zorder=0))
    elif t=='vertical':a.vlines(x,*y,color=c,lw=lw,ls=style,zorder=order)
    elif t=='contour':
        if l.get('boundaryOnly'):
            from matplotlib.collections import LineCollection
            triangles=np.asarray(val('cells'),int)
            pairs=np.concatenate([triangles[:,[j,(j+1)%3]] for j in range(3)])
            edges,counts=np.unique(np.sort(pairs,axis=1),axis=0,return_counts=True)
            segments=np.column_stack([x,y])[edges[counts==1]]
            if prepared is not None:prepared['paths']=[segments.tolist()]
            a.add_collection(LineCollection(segments,colors=c,linewidths=lw,zorder=order))
            return
        contours=a.tricontour(tri.Triangulation(x,y,val('cells')),z,levels=val('levels'),colors=c.split(','),linewidths=lw,zorder=order)
        if prepared is not None:
            prepared['paths']=[[path.tolist() for path in group if len(path)] for group in contours.allsegs]
    elif t in ('map','field'):
        extent=val('extent')
        if t=='field':
            mesh=tri.Triangulation(x,y,val('cells'))
            nx,ny=val('samples',[750,750])
            if not (2<=nx<=6000 and 2<=ny<=6000 and nx*ny<=12000000):raise ValueError('Field grid too large or too small')
            xx,yy=np.meshgrid(np.linspace(*extent[:2],nx),np.linspace(*extent[2:],ny))
            z=tri.LinearTriInterpolator(mesh,z)(xx,abs(yy) if l.get('mirror') else yy)
        cmap=l.get('palette') or 'viridis'
        if ',' in cmap:cmap=LinearSegmentedColormap.from_list('custom',cmap.split(','))
        lo,hi=val('range',[None,None])
        im=a.imshow(z,extent=extent,vmin=lo,vmax=hi,cmap=cmap,origin='lower',aspect='equal' if a.get_aspect()==1 else 'auto',interpolation=l.get('interpolation','bilinear'),zorder=order)
        if probe is not None or prepared is not None:
            v=np.ma.asarray(z,dtype=float).filled(np.nan)
        if probe is not None:
            sy,sx=[max(1,int(np.ceil(n/400))) for n in v.shape]
            sub=v[::sy,::sx]
            probe.update(matrix=np.where(np.isfinite(sub),sub,None).tolist(),step=[sy,sx],shape=list(v.shape),extent=list(map(float,extent if extent is not None else [-.5,v.shape[1]-.5,-.5,v.shape[0]-.5])))
        if prepared is not None and v.ndim==2 and v.size<=2000000:
            # Preserve masked pixels and the original sample grid for recolouring.
            prepared.update(shape=list(v.shape), extent=list(map(float,im.get_extent())),
                limits=list(map(float,im.get_clim())),palette=l.get('palette') or 'viridis',
                rgba=im.get_cmap()(np.linspace(0,1,256),bytes=True).tolist(),
                grid=packed_grid(v))
        bars=l.get('bars',[])
        for number,bar in bars:
            rect=E(bar['colorbar'])
            orientation=bar.get('orientation','auto')
            if orientation=='auto':orientation='horizontal' if rect[2]>rect[3] else 'vertical'
            cb=fig.colorbar(im,cax=fig.add_axes(rect),orientation=orientation,ticks=E(bar['ticks']) if bar.get('ticks') else None,label=bar.get('label',''))
            if number is not None:cb.ax.set_gid('psD'+str(number))



    else:raise ValueError(t)

def quantities(o,data,env):
    data=dict(data)
    for row in o.get('quantities',[]):
        name,expr=row['name'],row['expression']
        if not name.isidentifier() or name in data:raise ValueError('Invalid or duplicate quantity '+name)
        data[name]=evaluate(expr,{**env,**data,'raw':env[o['source']]})
        if o['kind']=='mesh' and np.ndim(data[name]) and len(data[name])!=len(data['x']):
            raise ValueError(name+' must have one value per node')
    return data
def restore(m):
    rules=m['page'][0].get('rules',{})
    for k in ('panels','layers','decorations'):
        for o in m.get(k,[]):
            t=k+'/'+o.get('kind','')
            for tag in (t+'@'+str(o.get('parentGroup')),t+'@'+str(o.get('panel')),t):
                for key,v in rules.get(tag,{}).items():o.setdefault(key,v)
            o.setdefault('name',o.get('title') or o.get('label') or o.get('symbol') or o.get('kind',k))
    return m

def transform_table(o,env,src):
    op=o['recipe']
    if not isinstance(src,dict):raise ValueError('Select a table dataset')
    a=o['arguments']
    def expr(key):return np.asarray(evaluate(a[key],{**env,**src}))
    def rows(ix):return {k:np.asarray(v)[ix] for k,v in src.items()}
    if op=='Select':return {k.strip():src[k.strip()] for k in a['Columns'].split(',')}
    if op=='Filter':
        ix=expr('Condition')
        if ix.dtype!=bool or ix.ndim!=1:raise ValueError('Expected a row condition')
        return rows(ix)
    if op=='Sort':return rows(np.argsort(expr('Key'),kind='stable'))
    if op=='Complex':return expr('Real')+1j*expr('Imaginary')
    if op=='Normalize':return funcs['normalize'](expr('Value'))
    if op=='Transform':return expr('Formula')
    if op=='Reshape':return expr('Value').reshape(int(a['Rows']),int(a['Columns']))
    if op=='Aggregate':
        g,v=expr('Group'),expr('Value')
        u=np.unique(g)
        if a['Statistic'] not in ('min','max','mean','rms'):raise ValueError('Choose a statistic')
        return dict(group=u,value=np.array([funcs[a['Statistic']](v[g==i]) for i in u]))
    if op=='Interpolate':
        x=expr('Key')
        if not np.all(np.diff(x)>0):raise ValueError('Sort by increasing key first')
        return np.interp(expr('At'),x,expr('Value'))
    if op=='Join':
        other=env[a['Right']]
        keys=other[a['Right key']]
        lookup={v:i for i,v in enumerate(keys)}
        if len(lookup)!=len(keys):raise ValueError('Duplicate right key')
        x=expr('Key')
        ix=np.array([v in lookup for v in x],bool)
        dest=rows(ix)
        for k,v in other.items():
            name='right_'+k if k in dest else k
            if name in dest:raise ValueError('Duplicate output column')
            dest[name]=np.asarray(v)[[lookup[i] for i in x[ix]]]
        return dest
    raise ValueError('Unknown table operation')

def dataset(o,env):
    src=env[o['source']]
    def col(k):return np.asarray(src[o[k]])
    kind=o['kind']
    if kind=='selection':
        if isinstance(src,dict):
            if 'cells' in src:
                out=dict(src)
                if o.get('domain'):
                    ix=np.isin(src['tags'],np.atleast_1d(evaluate(o['domain'],env)))
                    if not ix.any():raise ValueError('Empty domain')
                    out.update(cells=src['cells'][ix],tags=src['tags'][ix])
                if not o.get('quantity'):raise ValueError('Choose a nodal quantity')
                out['selected']=evaluate(o['quantity'],{**env,**out})
                if np.shape(out['selected'])!=np.shape(out['x']):raise ValueError('Choose a nodal quantity')
                return out
            local={**env,**src}
            z=np.asarray(evaluate(o['quantity'],local))
            if z.ndim!=1:raise ValueError('Select a vector')
            ix=np.arange(len(z))
            if o.get('condition'):
                mask=np.asarray(evaluate(o['condition'],local))
                if mask.dtype!=bool or mask.shape!=z.shape:raise ValueError('Check selection condition')
                ix=ix[mask]
            if o.get('rowsExpr'):
                numbers=np.atleast_1d(evaluate(o['rowsExpr'],local))
                if numbers.ndim!=1 or not np.all((numbers>=1)&(numbers<=len(ix))&(numbers==numbers.astype(int))):raise ValueError('Choose valid one-based row numbers')
                ix=ix[numbers.astype(int)-1]
            if not len(ix):raise ValueError('No samples in selection')
            out={k:np.asarray(v)[ix] for k,v in src.items() if np.shape(v)==z.shape}
            out['selected']=z[ix]
            return out
        return evaluate('z['+(o.get('crop') or ':,:')+']',dict(z=src))
    if kind=='mesh':
        xy=col('nodes')
        cells=col('connectivity')
        if xy.ndim!=2 or xy.shape[1]<2 or cells.ndim!=2 or cells.shape[1]!=3 or cells.min()<0 or cells.max()>=len(xy):
            raise ValueError('Check node coordinates and zero-based triangle indices')
        tags=col('tags') if o.get('tags') else None
        if tags is not None and len(tags)!=len(cells):raise ValueError('Expected one tag per element')
        if o.get('tags') and o.get('domain'):
            mask=np.isin(tags,np.atleast_1d(evaluate(o['domain'],env)))
            cells,tags=cells[mask],tags[mask]
        if not len(cells):raise ValueError('No triangles in selected domain')
        x,y=xy[:,0],xy[:,1]
        dims={**env,'x':x,'y':y}
        out=dict(x=evaluate(o.get('xExpr') or 'x',dims),y=evaluate(o.get('yExpr') or 'y',dims),cells=cells)
        if tags is not None:out['tags']=tags
        if o.get('field'):
            out[o['alias']]=col('field')
            if len(out[o['alias']])!=len(x):raise ValueError('Expected one field value per node')
        return quantities(o,out,env)
    if kind=='matrix':
        z=numeric(src[o['field']]).reshape(int(o['rows']),int(o['cols']))
        return evaluate('z['+(o.get('crop') or ':,:')+']',dict(z=z))
    if kind=='derived':
        if o.get('recipe','Manual')!='Manual':return transform_table(o,env,src)
        local={**env,**src} if isinstance(src,dict) else env
        if o.get('expression'):return evaluate(o['expression'],local)
        mask=np.asarray(evaluate(o['condition'],local))
        if mask.dtype!=bool or mask.ndim!=1:raise ValueError('Expected a row condition')
        return {k:np.asarray(v)[mask] for k,v in src.items() if np.shape(v)[:1]==mask.shape}
    return quantities(o,src,env) if o.get('quantities') else src

def thumbnail(o,data,env):
    import base64,io
    f,ax=plt.subplots(figsize=(2.8,1.7),dpi=96)
    ax.set_axis_off()
    domains=[];hits=None
    if o['kind']=='mesh':
        q=o.get('previewField') or o.get('alias')
        if q in data:ax.tripcolor(data['x'],data['y'],data['cells'],np.real(data[q]))
        ax.triplot(data['x'],data['y'],data['cells'],lw=.12,color='#243a50',alpha=.35)
        if 'tags' in data:
            for tag in np.unique(data['tags'])[:30]:
                nodes=data['cells'][data['tags']==tag].ravel()
                xy=np.column_stack([data[k][nodes] for k in ('x','y')])
                pt=xy[np.argmin(np.sum((xy-xy.mean(axis=0))**2,axis=1))]
                ax.text(*pt,str(tag),fontsize=7,bbox=dict(facecolor='white',alpha=.8,pad=1))
        ax.set_aspect('equal')
        if o.get('tags'):domains=np.unique(env[o['source']][o['tags']])[:60].tolist()
    else:
        src=numeric(env[o['source']][o['field']]).reshape(int(o['rows']),int(o['cols']))
        ax.imshow(src,origin='lower')
        if o.get('crop'):
            yy,xx=np.indices(src.shape)
            xx,yy=[evaluate('z['+o['crop']+']',dict(z=z)) for z in (xx,yy)]
            ax.add_patch(mpl.patches.Rectangle((xx.min()-.5,yy.min()-.5),np.ptp(xx)+1,np.ptp(yy)+1,fill=False,edgecolor='#f44336',lw=1))
    b=io.BytesIO()
    if domains:
        f.canvas.draw()
        box=f.get_tightbbox(f.canvas.get_renderer()).padded(.02).transformed(f.dpi_scale_trans)
        points=ax.transData.transform(np.column_stack((data['x'],data['y'])))
        points[:,0]=(points[:,0]-box.x0)/box.width
        points[:,1]=(box.y1-points[:,1])/box.height
        from PIL import Image,ImageDraw
        mask=Image.new('L',(320,320))
        pen=ImageDraw.Draw(mask)
        for vertices,tag in zip(points[data['cells']],data['tags']):
            if tag in domains:pen.polygon([tuple(x) for x in (vertices*320).astype(int)],fill=domains.index(tag)+1)
        hits=base64.b64encode(mask.tobytes()).decode()
    f.savefig(b,format='png',bbox_inches='tight',pad_inches=.02)
    plt.close(f)
    return dict(png=base64.b64encode(b.getvalue()).decode(),domains=domains,hits=hits)

def expand(l,env,style):
    E=lambda s:evaluate(s,env)
    if not style:
        yield from series(l,E)
        return
    col=E(l['sweep']) if l.get('sweep') else None
    for row in style['series']:
        v=row['value']
        item=dict(l,color=row['color'],style=row['line'],label=row['label'].replace('{}',str(v)),caseValue=v)







        for k in ('x','y'):
            a=np.asarray(evaluate(l[k],dict(env,case=v)))
            if col is not None:
                if a.shape!=np.shape(col) or not np.any(col==v):raise ValueError('Check sweep case '+str(v))
                a=a[col==v]
            item[k]=a
        yield item

def run_catalog():
    runs=[]
    for base,dirs,files in os.walk(root):
        dirs[:]=[n for n in dirs if n not in ('node_modules','target') and not n.startswith('.') and not (Path(base)/n).is_symlink()]
        if not base.endswith('_runs'):continue
        for name in dirs:
            folder=Path(base)/name
            try:
                meta=read(folder/'run.json')
                if meta.get('state')!='completed':continue
                study=meta.get('study') or {}
                files=[p for p in meta.get('artifacts',[]) if isinstance(p,str) and Path(p).suffix in ('.json','.csv','.npz') and (folder/p).resolve().is_relative_to(folder) and (folder/p).is_file()]
                if files:runs.append(dict(project=Path(os.path.relpath(folder.parent.parent)).as_posix(),application=meta['application'],study=study.get('name','Study'),studyId=study.get('id',''),run=name,completed=meta.get('completedAt',''),files=files,path=os.path.relpath(folder)))
            except (ValueError,KeyError,OSError,AttributeError,TypeError):continue
        dirs.clear()
    return sorted(runs,key=lambda r:r['completed'],reverse=True)

def source_data(item,catalog):
    if item.get('sourceType')!='Task':return read(item['path'])
    run=next((r for r in catalog if all(item[k]==r[k] for k in ('project','application','studyId')) and (item['run']=='Latest' or r['run']==item['run'])),None)
    if not run or item['artifact'] not in run['files']:raise ValueError('Selected completed result is unavailable')
    return read(Path(run['path'])/item['artifact'])

def measure(o,env):
    data=env[o['dataset']]
    if not isinstance(data,dict):data={'selected':np.asarray(data).ravel()}
    z=np.asarray(evaluate(o['quantity'],{**env,**data}))
    key=o['operation']
    if z.ndim!=1:raise ValueError('Choose a scalar field or column')
    if 'cells' in data:
        cells=data['cells']
        if o.get('domain'):cells=cells[np.isin(data['tags'],np.atleast_1d(evaluate(o['domain'],env)))]
        if not len(cells):raise ValueError('Empty selection')
        if o.get('weighting')=='Area' and key in ('Mean','RMS','Integral'):
            a,b,c=np.stack([data['x'],data['y']],axis=1)[cells].transpose(1,0,2)
            area=np.abs(np.linalg.det(np.stack([b-a,c-a],axis=1)))/2
            if not area.sum():raise ValueError('Zero area')
            u=z[cells]
            if key=='RMS':return np.sqrt(np.average(((abs(u)**2).sum(1)+abs(u.sum(1))**2)/12,weights=area))
            if key=='Integral':return area@u.mean(1)
            return np.average(u.mean(1),weights=area)
        z=z[np.unique(cells)]
    if key=='Integral':raise ValueError('Integral requires area weighting on a mesh')
    return {'Mean':np.mean,'Maximum':np.max,'Minimum':np.min,'RMS':lambda x:np.sqrt(np.mean(abs(x)**2))}[key](z)

def point_on_curve(o,curves):
    def get(uid):
        opts=curves.get(uid,[])
        return next((c for c in opts if not str(o.get('caseValue','')) or float(o['caseValue'])==c['case']),None)
    c=get(o['curveRef'])
    if c is None:raise ValueError('Choose a preceding curve and an available case')
    x,y,u=c['x'],c['y'],c['u']
    mode=o['annotation']
    def at(s):
        v=float(s)
        if np.all(np.diff(u)<0):a,b,d=u[::-1],x[::-1],y[::-1]
        else:a,b,d=u,x,y
        if np.any(np.diff(a)<=0) or not a[0]<=v<=a[-1]:raise ValueError('Select a monotone coordinate and a value in range')
        return [np.interp(v,a,b),np.interp(v,a,d)]
    if mode in ('First','Last'):
        j=0 if mode=='First' else -1
        return [x[j],y[j]],None
    if mode in ('Minimum','Maximum'):
        j=(np.nanargmax if mode=='Maximum' else np.nanargmin)(y)
        return [x[j],y[j]],None
    if mode=='Intersection':
        other=get(o['otherRef'])
        if not other or np.any(np.diff(x)<=0) or np.any(np.diff(other['x'])<=0):raise ValueError('Choose two increasing X curves')
        xx=np.union1d(x,other['x'])
        xx=xx[(xx>=max(x[0],other['x'][0]))&(xx<=min(x[-1],other['x'][-1]))]
        delta=np.interp(xx,x,y)-np.interp(xx,other['x'],other['y'])
        hits=np.where(delta[1:]*delta[:-1]<=0)[0]
        if not len(hits):raise ValueError('No crossing in common range')
        j=hits[0];v=xx[j] if delta[j]==0 else xx[j]-delta[j]*np.diff(xx)[j]/np.diff(delta)[j]
        return [v,np.interp(v,x,y)],None
    return at(o['startValue']),at(o['endValue']) if mode in ('Direction','Distance') else None

def resolve_annotation(o,curves):
    p,q=point_on_curve(o,curves)
    label=o.get('label','')
    if q is not None:
        text=label
        if o['annotation']=='Distance':
            text=(text or '{}').replace('{}',format(np.linalg.norm(np.subtract(q,p)),o.get('numberFormat') or '.3g'))
        return dict(o,kind='arrow',x=str([float(p[0]),float(q[0])]),y=str([float(p[1]),float(q[1])]),label=text,marker='<->' if o['annotation']=='Distance' else '-|>')
    if o['annotation']=='Projection':
        return dict(o,kind='line',x=str([float(p[0])]*2),y=str([0,float(p[1])]),marker='',label='')
    if o['annotation'] in ('Point','First','Last') and label in ('','{}'):
        label='('+format(p[0],o.get('numberFormat') or '.3g')+', '+format(p[1],o.get('numberFormat') or '.3g')+')'
    return dict(o,kind='text',x=str(float(p[0])),y=str(float(p[1])),z=str(float(p[1])),label=label or '{}')

def attach(o,rect,page,field):
    if not o.get('attachTo'):return o
    x,y,w,h=rect
    u,v=map(float,o['anchorPoint'].split(','))
    pos=[x+u*w+float(o.get('dx',0))/(72*page['width']),y+v*h+float(o.get('dy',0))/(72*page['height'])]
    if field=='text':return dict(o,x=str(pos[0]),y=str(pos[1]),panel='page')
    if field=='colorbar':
        dims=evaluate(o['colorbar'],{})
        pos.extend(dims[2:])
    return dict(o,**{field:str(pos)})

import copy,itertools

def cases(m):
    """Resolve case templates in tree order, retaining links within each case."""
    pg=m['page'][0]
    tables=pg.get('caseTables',{})
    if not tables:return
    refs={}
    for name,rows in tables.items():
        if not isinstance(rows,list) or not 1<=len(rows)<=500:raise ValueError('Use 1–500 case rows')
        members=[o for group in m.values() for o in group if o.get('repeatBy')==name]
        refs[name]=({o['id'] for o in members},{o['symbol'] for o in members if o.get('symbol')})
    for k,items in list(m.items()):
        if k=='page':continue
        expanded=[]
        for table,group in itertools.groupby(enumerate(items),lambda p:p[1].get('repeatBy')):
            group=list(group)
            if table and table not in tables:raise ValueError('Unknown case table '+table)
            for i,row in enumerate(tables[table] if table else [{}]):
                suffix='__'+str(i+1) if i else ''
                def sub(v):
                    if isinstance(v,str):
                        return re.sub(r'\{\{(\w+)\}\}',lambda a:str(i if a[1]=='index' else row[a[1]]),v)
                    if isinstance(v,list):return [sub(x) for x in v]
                    if isinstance(v,dict):return {a:sub(x) for a,x in v.items()}
                    return v
                for j,t in group:
                    o=copy.deepcopy(t)
                    if table:
                        ids,syms=refs[table]
                        if o.get('when') and str(row[o['when']]).lower() in ('false','0','no',''):continue
                        for key in ('id','curveRef','otherRef','fromBox','toBox','parentGroup','relativeBox','pinTo','instanceRoot','instanceOf','originId'):
                            if o.get(key) in ids:o[key]+=suffix
                        for key in ('symbol','source','panel','contentRef','dataset','definition','appearance','styleRef','scaleRef','seriesInk','attachTo'):
                            if o.get(key) in syms:o[key]+=suffix
                        for key in ('expression','quantity','condition','coordinate','x','y','z','levels','domain','xExpr','yExpr','rect','xlim','ylim'):
                            if key in o and isinstance(o[key],str):
                                o[key]=re.sub(r"""'[^']*'|"[^"]*"|\{\{\w+\}\}|\b[A-Za-z_]\w*\b""",lambda a:a[0]+suffix if a[0] in syms else a[0],o[key])
                        o=sub(o)
                        if k in ('panels','layers','decorations'):o['_caseIndex']=i
                        for key,val in o.pop('caseValues',{}).items():
                            if key not in ('id','kind','symbol','source','dataset','panel','parentGroup','fromBox','toBox'):
                                o[key]=str(val).lower() in ('true','1','yes') if isinstance(o.get(key),bool) else float(val)
                        o.pop('repeatBy',None)
                    if o.get('caseTarget') and o.get('attachTo'):
                        tableName=next(n for n,(_,symbols) in refs.items() if o['attachTo'] in symbols)
                        pos=len(tables[tableName]) if o['caseTarget']=='Last' else int(o['caseTarget'])
                        if not 1<=pos<=len(tables[tableName]):raise ValueError('Invalid attachment case')
                        if pos>1:o['attachTo']+='__'+str(pos)
                    o['_prototype']=j
                    expanded.append(o)
        if len(expanded)>10000:raise ValueError('Too many generated items')
        keys=[o['symbol'] for o in expanded if o.get('symbol')]
        if len(set(keys))!=len(keys):raise ValueError('Repeated symbol conflicts in '+k)
        m[k]=expanded

def by_rows(m,env):
    expanded=[]
    for j,o in enumerate(m['layers']):
        if not o.get('rowSeries'):
            o.setdefault('_prototype',j)
            expanded.append(o);continue
        data=env.get(o.get('dataset'),{})
        local={**env,**data} if isinstance(data,dict) else env
        a=np.asarray(evaluate(o['rowSeries'],local))
        if a.ndim!=1 or len(a)>2000:raise ValueError('Choose a vector of at most 2000 samples')
        for i,v in enumerate(a):
            def replace(s):
                return s.replace('{{index}}',str(i)).replace('{{value}}',str(v)) if isinstance(s,str) else s
            cp={key:replace(val) for key,val in o.items()}
            cp['_prototype']=o.get('_prototype',j)
            cp['_rowIndex']=i
            if i:cp['id']+='__r'+str(i)
            expanded.append(cp)
            if len(expanded)>10000:raise ValueError('Too many generated layers')
    m['layers']=expanded

def library(m):
    directory=root/'.plotstudio-library'
    if directory.is_symlink():raise ValueError('Invalid component directory')
    directory.mkdir(exist_ok=True)
    name=m['title']
    if not re.fullmatch(r'[A-Za-z0-9 _-]{1,60}',name):raise ValueError('Use letters, digits, spaces or dashes')
    if not isinstance(m['sheet'],str) or len(m['sheet'])>200000:raise ValueError('Invalid worksheet')
    with (directory/(name+'.json')).open('x') as f:json.dump(m,f)

def components():
    result=[]
    for p in sorted((root/'.plotstudio-library').glob('*.json')):
        if p.is_symlink():continue
        try:
            value=read(p)
            if isinstance(value.get('sheet'),str):result.append(value)
        except (ValueError,OSError,AttributeError):pass
    return result


def prepare(m):
    restore(m)
    cases(m)
    for item in [*m.get('definitions',[]),*m.get('datasets',[])]:
        item['quantities']=item.get('fields',[])
    page,=m['page']
    style=page.get('publication',{})
    if page.get('styleFile'):
        ref=read(page['styleFile'])
        if ref.get('application')=='plotstudio-style':style=ref['publication']
        elif ref.get('application')=='plotstudio':style=ref['model']['page'][0]['publication']
        else:raise ValueError('Select a PlotStudio publication style')
    page={**page,**style}
    page['publication']=style
    defs={d['symbol']:d for d in m.get('definitions',[])}
    data=[]
    for ds in m.get('datasets',[]):
        base=defs[ds['definition']]['quantities'] if ds.get('definition') else []
        data.append(dict(ds,quantities=base+ds.get('quantities',[])))
    rects={p['symbol']:evaluate(p['rect'],{}) for p in m['panels'] if any(o.get('attachTo')==p['symbol'] for o in [*m['layers'],*m.get('decorations',[])])}
    layers=[]
    looks={s['symbol']:s['values'] for s in m.get('styles',[]) if 'values' in s}
    for original in m['layers']:
        if original.get('usePublication'):
            if original['kind'] in ('map','field'):original=dict(original,palette=style.get('defaultPalette','viridis'))
            elif original['kind']=='text':original=dict(original,color=style.get('annotationInk','#152f4c'),fontSize=style.get('annotationSize',0))
            else:original=dict(original,color=style.get('drawingInk','#186cc0'),width=style.get('drawingWidth',1.1))
        if original.get('appearance'):
            overrides=original.get('overrides',[])
            original=dict(original,**{k:v for k,v in looks[original['appearance']].items() if k in original and k not in overrides})
        o=attach(original,rects.get(original.get('attachTo')),page,'text')
        if o.get('seriesInk') and o.get('inkCase') not in ('Maximum','Minimum'):
            series_style=next(v for v in m['styles'] if v['symbol']==o['seriesInk'])
            case=next((v for v in series_style['series'] if v['value']==o['inkCase']),None)
            if not case:raise ValueError(o['name']+' needs a valid colour case')
            o=dict(o,color=case['color'])
        if o.get('inheritLine') and not o.get('styleRef'):
            o=dict(o,width=page.get('lineWidth',1.1),color=page.get('lineColor','#186cc0'),size=page.get('markerSize',4))
        layers.append(o)
    dec=[attach(o,rects.get(o.get('attachTo')),page,'colorbar' if o['kind']=='bar' else 'anchor') for o in m.get('decorations',[])]
    return dict(m,page=[page],layers=layers,datasets=data,decorations=dec)

def placement(l,groups,E):
    scale,x,y=1,0,0
    seen=set()
    while l.get('parentGroup'):
        g=groups[l['parentGroup']]
        if g['id'] in seen or g['panel']!=l['panel'] or g['scale']<=0:raise ValueError('Invalid group hierarchy')
        seen.add(g['id'])
        if not g.get('visible',True):return None
        scale,x,y=g['scale']*scale,g['scale']*x+E(g['x']),g['scale']*y+E(g['y'])
        l=g
    return scale,x,y

def object_box(o,objects,groups,E,seen=()):
    if o['id'] in seen:raise ValueError('Circular anchor')
    pos=placement(o,groups,E)
    if pos is None or not o.get('visible',True):return
    if o.get('pinTo'):
        return pinned_box(o,objects,groups,E,seen+(o['id'],))
    if o['kind']=='drawingGroup':
        parts=[object_box(v,objects,groups,E,seen+(o['id'],)) for v in objects.values() if v.get('parentGroup')==o['id'] and v['kind'] in ('rectangle','text','image','circle','polygon','drawingGroup')]
        parts=[v for v in parts if v is not None]
        if parts:return min(v[0] for v in parts),min(v[1] for v in parts),max(v[2] for v in parts),max(v[3] for v in parts)
    s,x,y=pos
    u=x+s*np.asarray(E(o['x']));v=y+s*np.asarray(E(o['y']))
    r=s*float(E(o['z'])) if o['kind']=='circle' else 0
    return float(u.min()-r),float(v.min()-r),float(u.max()+r+s*o.get('boxWidth',0)),float(v.max()+r+s*o.get('boxHeight',0))

def anchor(box,side):
    x,y,u,v=box
    return {'Top':((x+u)/2,v),'Bottom':((x+u)/2,y),'Left':(x,(y+v)/2),'Right':(u,(y+v)/2),'Centre':((x+u)/2,(y+v)/2)}[side]

def pinned_box(o,objects,groups,E,seen):
    target=objects[o['pinTo']]
    if target['panel']!=o['panel']:raise ValueError('Anchor must be in this panel')
    bb=object_box(target,objects,groups,E,seen)
    if bb is None:return
    x,y=anchor(bb,o.get('pinSide','Centre'))
    x+=o.get('pinX',0);y+=o.get('pinY',0)
    return x,y,x+o.get('boxWidth',0),y+o.get('boxHeight',0)

def route_line(l,objects,groups,E):
    l=dict(l)
    boxes=[]
    for key in ('fromBox','toBox'):
        o=dict(objects[l[key]],id=l[key])
        if o['panel']!=l['panel']:raise ValueError('Choose endpoints in the same panel')
        bb=object_box(o,objects,groups,E)
        if bb is None:return
        boxes.append(bb)
    p,q=[anchor(bb,'Centre') for bb in boxes]
    dx,dy=q[0]-p[0],q[1]-p[1]
    auto=('Right','Left') if abs(dx)>=abs(dy) else ('Top','Bottom')
    if (dx if abs(dx)>=abs(dy) else dy)<0:auto=auto[::-1]
    for k,v in zip(('startSide','endSide'),auto):
        if l[k]=='Auto':l[k]=v
    a,b=anchor(boxes[0],l['startSide']),anchor(boxes[1],l['endSide'])
    if a is None or b is None:return
    a=(a[0]+l.get('startX',0),a[1]+l.get('startY',0))
    b=(b[0]+l.get('endX',0),b[1]+l.get('endY',0))
    pts=[a]
    if l['route']=='Orthogonal' and a[0]!=b[0] and a[1]!=b[1]:
        vert=l['startSide'] in ('Top','Bottom')
        if vert!=(l['endSide'] in ('Top','Bottom')):pts.append((a[0],b[1]) if vert else (b[0],a[1]))
        else:
            mid=(a[1]+b[1])/2 if vert else (a[0]+b[0])/2
            pts.extend([(a[0],mid),(b[0],mid)] if vert else [(mid,a[1]),(mid,b[1])])
    pts.append(b)
    return dict(l,x=str([float(x) for x,y in pts]),y=str([float(y) for x,y in pts]))

def input_stamp(m,catalog):
    import hashlib
    files={}
    for o in [*m.get('sources',[]),*m['layers'],dict(path=m['page'][0].get('styleFile'))]:
        path=o.get('path')
        if o.get('sourceType')=='Task':
            run=next((r for r in catalog if all(r.get(k)==o.get(k) for k in ('project','application','studyId')) and o.get('run') in ('Latest',r['run'])),None)
            if run:path=Path(run['path'])/o['artifact']
        if not path:continue
        f=Path(path).resolve()
        if f.is_relative_to(root) and f.is_file():
            with f.open('rb') as fp:files[str(f.relative_to(root))]=hashlib.file_digest(fp,'sha256').hexdigest()
    return files

def data_value(kind,item,env,catalog):
    if kind=='sources':return source_data(item,catalog)
    if kind=='datasets':return dataset(item,env)
    if kind=='evaluations':return measure(item,env)
    return evaluate(item['expression'],env)

def table_resolver(m):
    """Resolve just this dataset and the dependencies requested by its expressions."""
    items={(o['symbol']):(k,o) for k in ('sources','datasets','variables','evaluations') for o in m.get(k,[])}
    env={'pi':np.pi}
    catalog=None
    def resolve(key,stack):
        nonlocal catalog
        if key in stack:raise ValueError('Circular dependency at '+key)
        kind,item=items[key]
        if kind=='sources' and item.get('sourceType')=='Task' and catalog is None:
            catalog=run_catalog()
        # Missing names may be wrapped by evaluate(). Retry only when a
        # declared dependency can be added. Local columns retain precedence.
        while True:
            try:
                env[key]=data_value(kind,item,env,catalog)
                return
            except (KeyError,ValueError) as error:
                cause=error
                while cause.__cause__ is not None:cause=cause.__cause__
                if not isinstance(cause,KeyError):raise
                dep=cause.args[0]
                if dep not in items or dep in env:raise
                resolve(dep,stack+(key,))
    def lookup(symbol):
        if symbol not in items or items[symbol][0]!='datasets':raise ValueError('Unknown dataset')
        if symbol not in env:resolve(symbol,())
        return env[symbol]
    return lookup

def resolve_table(m,symbol):
    return table_resolver(m)(symbol)

def table_values(value):
    if isinstance(value,dict):return {k:table_values(v) for k,v in value.items()}
    if isinstance(value,np.ndarray):return table_values(value.tolist())
    if isinstance(value,(tuple,list)):return [table_values(v) for v in value]
    if isinstance(value,np.generic):value=value.item()
    if isinstance(value,complex) or isinstance(value,float) and not np.isfinite(value):return str(value)
    if isinstance(value,int) and abs(value)>2**53-1:return str(value)
    return value

def dataset_table(model,identifier):
    m=prepare(model)
    item=next((o for o in m['datasets'] if o['id']==identifier),None)
    if not item:raise ValueError('Dataset unavailable for this case')
    value=resolve_table(m,item['symbol'])
    if isinstance(value,dict) and 'cells' in value and 'x' in value and 'y' in value:
        groups={'Nodes':{k:v for k,v in value.items() if k not in ('cells','tags')},
                'Elements':{'Node '+str(j+1):column for j,column in enumerate(np.asarray(value['cells']).T)}}
        if 'tags' in value:groups['Elements']['tags']=value['tags']
    else:groups={'Data':value}
    # Scalar reductions such as a peak are not an extra node or row.
    primary=next(iter(groups.values()))
    if isinstance(primary,dict) and any(isinstance(v,list) or isinstance(v,np.ndarray) and v.ndim for v in primary.values()):
        constants={k:v for k,v in primary.items() if np.isscalar(v) or isinstance(v,np.ndarray) and not v.ndim}
        if constants:
            groups[next(iter(groups))]={k:v for k,v in primary.items() if k not in constants}
            groups['Constants']=constants
    return table_values(groups)

def send_result(value,part):
    # FullMeta keeps the last 4 MiB of stdout. Return bounded, verifiable
    # sections of a deterministic response, without persistent transfer files.
    import zlib,hashlib,base64
    data=zlib.compress(json.dumps(value,allow_nan=False,separators=(',',':')).encode(),3)
    size=3000000
    if not 0<=part*size<len(data):raise ValueError('Invalid response offset')
    print(json.dumps(dict(digest=hashlib.sha256(data).hexdigest(),more=(part+1)*size<len(data),
                          data=base64.b64encode(data[part*size:(part+1)*size]).decode())))

def render(m,fmt):
    if fmt=='component':return library(m)
    if fmt=='style.json':
        dest=Path('publication.style.json')
        if dest.exists() and json.loads(dest.read_text()).get('application')!='plotstudio-style':raise ValueError('Unrelated file at style destination')
        with tempfile.NamedTemporaryFile(dir='.',mode='w',delete=False) as f:
            json.dump(dict(application='plotstudio-style',publication=m['page'][0]['publication']),f,indent=2)
        os.replace(f.name,dest)
        return
    m=prepare(m)
    catalog=run_catalog() if fmt=='preview' or any(o.get('sourceType')=='Task' for o in m.get('sources',[])) else []
    stamp=input_stamp(m,catalog)
    import hashlib
    last=root/'.plotstudio-checks'/(hashlib.sha256(str(Path(m['page'][0]['filename']+'.pdf').resolve()).encode()).hexdigest()+'.json')
    changed=last.exists() and json.loads(last.read_text())!=stamp
    curves={};probes={}
    prepared={}
    # Only supply a scene for primitives the browser can compose independently.
    compose=fmt=='preview' and all(l['kind'] in ('line','points','step','bars','field','map','text','polygon','arrow','circle','rectangle','vertical','horizontal','drawingGroup','image')
        and '_prototype' not in l and not l.get('sampleAnchor')
        and not any(l.get(k) for k in ('sweep','styleRef','rowSeries','repeatBy','annotation','contentRef','pinTo'))
        for l in m['layers'])
    m={**m,'panels':[dict(p) for p in m['panels']],'layers':[dict(l) for l in m['layers']]}
    # Expanded instances keep template indices for editing. Numeric geometry
    # stays separate from presentation so the browser can recompose it.
    instances=None
    if fmt=='preview' and not compose and all(
        l['kind'] in ('line','points','step','bars','field','map','text','polygon','arrow','circle','rectangle','vertical','drawingGroup','image','connector','contour','callout','cuboid')
        and not (l.get('pinTo') or l.get('relativeBox') or l.get('spanAxis') or (l.get('sampleAnchor') and l.get('placementMode')=='Offset'))
        and l.get('annotation') not in ('Case trajectories','Complex coordinates','Projection')
        for l in m['layers']):
        instances=dict(panels=copy.deepcopy(m['panels']),layers=[],decorations=m.get('decorations',[]))
    thumbs={}
    styles={s['symbol']:s for s in m.get('styles',[])}
    deco=m.get('decorations',[])
    for b in deco:
        if b['kind']=='bar' and not any(d['kind']=='scale' and d['symbol']==b['scaleRef'] for d in deco):raise ValueError('Select a scale for '+b['name'])
    for l in m['layers']:
        if l.get('scaleRef') and not any(b.get('symbol')==l['scaleRef'] and b['kind']=='scale' for b in deco):raise ValueError('Unknown color scale on '+l['name'])
    for n,d in enumerate(deco):
        gid='psD'+str(n)
        if d['kind']=='bar':continue
        if d['kind']=='legend':
            p=next(p for p in m['panels'] if p['symbol']==d['panel'])
            if p.get('visible',True):p.update(d,decoration=gid,symbol=p['symbol'])
        else:
            linked=[l for l in m['layers'] if l.get('scaleRef')==d['symbol'] and l.get('visible',True) and any(p['symbol']==l['panel'] and p.get('visible',True) for p in m['panels'])]
            for l in linked:l.update(range=d['range'],palette=d['palette'],colorbar='')
            bars=[(i,b) for i,b in enumerate(deco) if b['kind']=='bar' and b['scaleRef']==d['symbol'] and b.get('visible',True)]
            if linked:linked[-1]['bars']=bars
    page,=m['page']
    w,h,dpi,size=[float(page[k]) for k in ('width','height','dpi','fontSize')]
    if not(1<=w<=24 and 1<=h<=24 and 50<=dpi<=1200 and max(w,h)*dpi<=14000):raise ValueError('Page dimensions or resolution out of range')
    ink=page['ink']
    plt.rcParams.update({'font.family':page.get('family','DejaVu Sans'),'pdf.fonttype':42,'font.size':size,'text.color':ink,'axes.labelcolor':ink,
      'axes.edgecolor':ink,'axes.linewidth':page.get('axisWidth',.6),'xtick.color':ink,'ytick.color':ink,
      'xtick.labelsize':size*page.get('tickRatio',.86),'ytick.labelsize':size*page.get('tickRatio',.86),'axes.labelpad':2,
      'xtick.major.pad':2,'ytick.major.pad':2,'xtick.major.size':2,'ytick.major.size':2})
    fig=plt.figure(figsize=(w,h))
    env={'pi':np.pi}
    E=lambda s:evaluate(s,env)
    info={};deps={};browser={}
    def uses(values):
        names=set()
        for v in values:
            if not isinstance(v,str) or not v:continue
            try:tree=ast.parse(v,mode='eval')
            except SyntaxError:continue
            for node in ast.walk(tree):
                if isinstance(node,ast.Name) and node.id in env:
                    names.add(node.id);names.update(deps.get(node.id,[]))
        return sorted(names)
    pending=[(k,o) for k in ('sources','datasets','variables','evaluations') for o in m.get(k,[])]
    while pending:
        failed=[]
        for k,item in pending:
            name=item['symbol']
            if not name.isidentifier() or name in env:raise ValueError('Invalid or duplicate symbol '+name)
            try:
                result=data_value(k,item,env,catalog)
                if fmt=='preview' and item.get('kind') in ('mesh','matrix'):thumbs[name]=thumbnail(item,result,env)
                if fmt=='preview' and k=='evaluations' and isinstance(env[item['dataset']],dict) and 'cells' in env[item['dataset']]:
                    data=dict(env[item['dataset']])
                    field=np.asarray(evaluate(item['quantity'],{**env,**data}))
                    if item.get('domain'):
                        mask=np.isin(data['tags'],np.atleast_1d(E(item['domain'])))
                        for key in ('cells','tags'):data[key]=data[key][mask]
                    if field.shape==data['x'].shape and np.isfinite(field).all():data['_measure']=field
                    thumbs[name]=thumbnail(dict(kind='mesh',previewField='_measure'),data,env)
            except Exception as exc:
                failed.append((k,item))
                if len(failed)==1:msg=item['name']+' / '+str(exc)
                continue
            if fmt=='preview' and item.get('kind')=='selection' and isinstance(result,dict) and 'cells' in result:
                thumbs[name]=thumbnail(dict(kind='mesh',previewField='selected'),result,env)
            deps[name]=uses([item.get(x) for x in ('dataset','quantity','expression','condition','source','xExpr','yExpr','domain')]+[r['expression'] for r in item.get('quantities',[])])
            env[name]=result
            if fmt=='preview':
                import itertools
                info[name]=describe(result)
                browser[name]=list(itertools.islice(paths(result,name),400))
        if len(failed)==len(pending):raise ValueError(msg)
        pending=failed







    for st in styles.values():
        if not st.get('parameterName'):continue
        arr=np.asarray(env[st['dataset']][st['parameterName']])
        found=np.unique(arr[np.isfinite(arr)]).tolist()
        if len(found)>256:raise ValueError('Choose a discrete sweep column')
        configured={v['value']:v for v in st['series']}
        vals=found if st.get('autoCases',True) else list(configured)
        if st.get('ordering')!='As entered':vals=sorted(vals,reverse=st.get('ordering')=='Descending')
        rows=[]
        for i,v in enumerate(vals):
            if float(v).is_integer():v=int(v)
            row=configured.get(v,dict(value=v,label='{}',line='-',color=['#186cc0','#008576','#a141ae','#dc4c15'][i%4]))
            if row.get('include',True):rows.append(row)
        if not rows:raise ValueError('No enabled sweep cases')
        st['series']=rows
        env[st['symbol']]=np.asarray([r['value'] for r in rows])
        deps[st['symbol']]=[st['dataset']]
        if fmt=='preview':
            info[st['symbol']]=describe(env[st['symbol']]);browser[st['symbol']]=[st['symbol']]
    by_rows(m,env)
    axes={};links=[]
    if instances is not None:
        for p in instances['panels']:
            for k in ('rect','xlim','ylim','xticks','yticks'):
                if p.get(k):p[k]=np.asarray(E(p[k])).tolist()
    auto_panels=[p for p in m['panels'] if p.get('visible',True) and not p.get('skipLabel')]
    if page.get('labelOrder') in ('Rows','Columns'):
        def order(p):
            x,y,w,h=E(p['rect'])
            return (-round(y+h,4),x) if page['labelOrder']=='Rows' else (round(x,4),-y-h)
        auto_panels.sort(key=order)
    for p in m['panels']:
        if not p.get('visible',True):continue
        key=p['symbol']
        if key in axes or key=='page':raise ValueError('Duplicate or reserved panel '+key)
        ax=axes[key]=fig.add_axes(E(p['rect']),facecolor=p.get('background','white'))
        ax.set_gid('psP'+str(m['panels'].index(p)))
        if p.get('logX'):ax.set_xscale('log')
        ax.set_axisbelow(True)
        if p.get('grid'):ax.grid(color=page.get('gridColor','#dbe5ed'),lw=.45)
        if p.get('equal'):ax.set_aspect('equal')
        if p.get('logY'):ax.set_yscale('log')
        if p.get('frame')=='off':ax.set_axis_off()
        elif p.get('frame')!='box':ax.spines[['top','right']].set_visible(False)
        ax.xaxis.set_gid('psX'+str(m['panels'].index(p)))
        ax.yaxis.set_gid('psY'+str(m['panels'].index(p)))
        title=p.get('title','')
        if page.get('labelFormat') and p in auto_panels:
            i=auto_panels.index(p)
            token=str(i+1) if '1' in page['labelFormat'] else chr((65 if 'A' in page['labelFormat'] else 97)+i%26)+('' if i<26 else str(i//26+1))
            prefix=re.sub('[aA1]',token,page['labelFormat'])
            title=re.sub(r'^[(][A-Za-z0-9]+[)] +','',title)
            if page.get('labelPosition','Title')=='Title':title=prefix+('  '+title if title else '')
            else:
                right=page['labelPosition']=='Upper right'
                ax.text(.98 if right else .02,.98,prefix,ha='right' if right else 'left',va='top',transform=ax.transAxes,weight=(page.get('labelWeight') or page.get('headingWeight','Bold')).lower(),zorder=10000)
        ax.set_title(title,loc='left',fontsize=size*page.get('titleRatio',1.08),weight=(page.get('labelWeight') or page.get('headingWeight','Bold')).lower(),pad=6).set_gid('psT'+str(m['panels'].index(p)))
        ax.set(xlabel=p.get('xlabel',''),ylabel=p.get('ylabel',''))
        for k in ('xticks','yticks','xticklabels','yticklabels','xlim','ylim'):
            if p.get(k):ax.set(**{k:E(p[k])})
    objects={v['id']:v for v in m['layers'] if 'id' in v}
    groups={g['id']:g for g in m['layers'] if g['kind']=='drawingGroup'}
    pending=[g for g in groups.values() if g.get('pinTo')]
    while pending:
        for g in list(pending):
            ref=objects[g['pinTo']]
            chain=set()
            while ref.get('parentGroup'):
                if ref['id'] in chain:raise ValueError('Circular group')
                chain.add(ref['id'])
                ref=groups[ref['parentGroup']]
            if ref in pending:continue
            bb=object_box(g,objects,groups,E)
            if bb is None:g['visible']=False
            else:g.update(x=str(bb[0]),y=str(bb[1]),parentGroup='')
            del g['pinTo']
            pending.remove(g)
            break
        else:raise ValueError('Circular group anchors')
    for i,l in enumerate(m['layers']):
        links.append(uses(l.get(k) for k in ['contentRef','dataset','x','y','z','extent','range','sweep','cases','cells','levels','dimensions','projection','ticks','samples','colorbar']))
        if not l.get('visible',True) or (l['panel']!='page' and l['panel'] not in axes):continue
        try:
            if instances is not None and l['kind']=='drawingGroup':
                instances['layers'].append(dict(l,_rendered=i,x=float(E(l['x'])),y=float(E(l['y']))))
            if l['kind'] in ('drawingGroup','junction'):continue
            if l.get('relativeBox'):
                bb=object_box(objects[l['relativeBox']],objects,groups,E)
                if bb is None:continue
                l=dict(l,x=str(bb[0]),y=str(bb[1]),boxWidth=bb[2]-bb[0],boxHeight=bb[3]-bb[1])
            if l.get('pinTo'):
                box=object_box(l,objects,groups,E)
                if box is None:continue
                l=dict(l,x=str(box[0]),y=str(box[1]),parentGroup='')
            if l['kind']=='connector':
                if l.get('parentGroup') and placement(l,groups,E) is None:continue
                l=route_line(l,objects,groups,E)
                if l is None:continue
            elif l.get('parentGroup'):
                pos=placement(l,groups,E)
                if pos is None:continue
                l=dict(l,_placement=pos)
            if l.get('contentRef'):
                value=next(e for e in m['evaluations'] if e['symbol']==l['contentRef'])
                l=dict(l,z=value['symbol'],label='{}'+(' '+value['unit'] if value.get('unit') else ''))
            if l.get('seriesInk') and l.get('inkCase') in ('Maximum','Minimum'):
                fun=max if l['inkCase']=='Maximum' else min
                l=dict(l,color=fun(styles[l['seriesInk']]['series'],key=lambda r:r['value'])['color'])
            if l.get('caseValue') in ('Maximum','Minimum'):
                values=[c['case'] for c in curves[l['curveRef']] if c['case'] is not None]
                l=dict(l,caseValue=(max if l['caseValue']=='Maximum' else min)(values))
            if l.get('sampleAnchor'):
                opts=curves[l['curveRef']]
                c=next(v for v in opts if not str(l.get('caseValue','')) or float(l['caseValue'])==v['case'])
                j=0 if l['sampleAnchor']=='First' else -1
                x,y=float(c['x'][j]),float(c['y'][j])
                u=float(c['u'][j])
                label=format(u,l.get('numberFormat') or 'g')+l.get('suffix','')
                if l.get('placementMode')=='Offset':
                    axes[l['panel']].annotate(label,(x,y),xytext=(l['labelX'],l['labelY']),textcoords='offset points',color=l['color'],fontsize=size*.86,ha=l.get('align','center'),arrowprops=dict(arrowstyle=l['marker'],color=l['color'],lw=l['width'],shrinkA=0,shrinkB=0)).set_gid('psL'+str(i)+'s0a0')
                    continue
                l=dict(l,x=str([l['labelX'],x]),y=str([l['labelY'],y]),label=label)
            if l.get('annotation') in ('Case trajectories','Complex coordinates'):
                ax=axes[l['panel']]
                run=curves[l['curveRef']]
                if l['annotation']=='Case trajectories':
                    if len(run)<2 or len({len(v['x']) for v in run})!=1:raise ValueError('Choose equal-length series across at least two cases')
                    lines=ax.plot(np.stack([c['x'] for c in run]),np.stack([c['y'] for c in run]),color=l['color'],lw=l['width'],zorder=i+2)
                    for j,line in enumerate(lines):line.set_gid('psL'+str(i)+'s0a'+str(j))
                else:
                    c=next(c for c in run if l.get('caseValue','')=='' or c['case']==float(l['caseValue']))
                    if len(c['x'])>150:raise ValueError('Select up to 150 samples for coordinate labels')
                    used=[]
                    for j,(x,y) in enumerate(zip(c['x'],c['y'])):
                        if not np.isfinite(x+y):continue
                        precision=l.get('numberFormat') or '.2f'
                        text=format(x,precision)+(' − ' if y<0 else ' + ')+format(abs(y),precision)+'i'
                        u,v=ax.transData.transform((x,y))*72/fig.dpi
                        h=l.get('fontSize') or size
                        dy=5
                        while any(abs(u-a)<len(text)*h*.6 and abs(v+dy-b)<h*1.2 for a,b in used):dy+=h*1.2
                        used.append((u,v+dy))
                        ax.annotate(text,(x,y),xytext=(0,dy),textcoords='offset points',ha='center',fontsize=h,color=l['color']).set_gid('psL'+str(i)+'s0a'+str(j))
                continue
            if l.get('spanAxis'):
                ax=axes[l['panel']]
                if l['kind']=='horizontal':artist=ax.axhline(E(l['y']),color=l['color'],lw=l['width'],ls=l['style'],zorder=i+2)
                else:artist=ax.axvspan(*E(l['x']),facecolor=l['fill'],zorder=0)
                artist.set_gid('psL'+str(i)+'s0a0')
                continue
            if l.get('annotation'):l=resolve_annotation(l,curves)
            if l.get('kind')=='horizontal':
                obj=axes[l['panel']].hlines(E(l['y']),*E(l['x']),color=l['color'],lw=l['width'],ls=l['style'],zorder=i+2)
                obj.set_gid('psL'+str(i)+'s0a0')
                continue
            a=fig if l['panel']=='page' else axes[l['panel']]
            artists=[]
            data=env[l['dataset']] if l.get('dataset') else {}
            local={**env,**data} if isinstance(data,dict) else dict(env,matrix=data)
            if l.get('domain'):
                mask=np.isin(local['tags'],np.atleast_1d(E(l['domain'])))
                local['cells']=local['cells'][mask]
                if not len(local['cells']):raise ValueError('Empty domain')
            if l.get('rowKey') and l.get('rowValues'):
                col=local[l['rowKey']]
                ix=[]
                for v in E(l['rowValues']):
                    hit=np.flatnonzero(col==v)
                    if len(hit)!=1:raise ValueError('Expected one matching row for '+str(v))
                    ix.append(hit[0])
                for key,v in data.items():
                    if np.shape(v)==np.shape(col):local[key]=np.asarray(v)[ix]
            style=styles[l['styleRef']] if l.get('styleRef') else None
            if style and style.get('parameterName') and l.get('dataset'):
                if style['dataset']!=l['dataset']:raise ValueError('Sweep dataset differs from plotted dataset')
                l=dict(l,sweep=style['parameterName'])
            for j,item in enumerate(expand(l,local,style)):
                before=set(a.get_children())

                probe={}
                record=None
                if compose and item.get('id') and item['kind'] in ('field','map','line','points','step','bars','image'):
                    record=prepared[item['id']]={}
                if instances is not None:
                    key=f'{i}s{j}'
                    record=prepared[key]={}
                    visual={k:v for k,v in item.items() if k not in ('x','y','z','_placement','bars')}
                    if item['kind']=='connector':
                        for k in ('startSide','endSide'):visual[k]=m['layers'][i][k]
                    instances['layers'].append(dict(visual,_rendered=i,_series=j,_key=key))
                draw_layer(item,i,a,lambda s:evaluate(s,local),fig,ink,size,probe,record)
                if item['kind'] in ('line','step','points'):
                    x,y=[np.asarray(t,dtype=float) for t in a.lines[-1].get_data()]
                    u=x
                    if item.get('coordinate'):
                        u=np.asarray(evaluate(item['coordinate'],local))
                        if l.get('sweep'):u=u[np.asarray(evaluate(l['sweep'],local))==item.get('caseValue')]
                        u=u[int(item.get('first') or 1)-1:int(item.get('last') or 0) or None]
                        if u.shape!=x.shape:raise ValueError('Coordinate does not match the curve samples')
                    case=item.get('caseValue')
                    curves.setdefault(l.get('id',i),[]).append(dict(x=x,y=y,u=u,case=case))
                    if fmt=='preview':
                        values=np.column_stack((x,y,u))
                        valid=values[np.isfinite(values).all(axis=1)]
                        probe=dict(points=valid[::max(1,int(np.ceil(len(valid)/10000)))].tolist(),case=case,coordinate=item.get('coordinate',''))
                if probe:probes[str(i)+'s'+str(j)]=probe
                for obj in a.get_children():
                    if obj not in before:
                        obj.set_gid('psL'+str(i)+'s'+str(j)+'a'+str(len(artists)))
                        artists.append(obj)
        except Exception as e:raise ValueError(l['name']+' : '+str(e)) from e
    for p in m['panels']:
        if not p.get('visible',True):continue
        for spine in axes[p['symbol']].spines.values():spine.set_zorder(len(m["layers"])+5)
        loc=p.get('legend')
        if loc:
            a=axes[p['symbol']]
            kw=dict(frameon=p.get('legendFrame',False),fontsize=p.get('legendSize') or size*page.get('legendRatio',.88),ncol=int(p.get('columns',1)),columnspacing=1.3)
            if loc=='page':
                handles,labels=a.get_legend_handles_labels()
                legend=fig.legend(handles,labels,loc='center',bbox_to_anchor=E(p['anchor']),**kw)
            elif loc=='custom':legend=a.legend(loc='center',bbox_to_anchor=E(p['anchor']),**kw)
            elif loc=='outside':legend=a.legend(loc='center left',bbox_to_anchor=(1,.5),**kw)
            else:legend=a.legend(loc=loc,**kw)
            if p.get('decoration'):legend.set_gid(p['decoration'])
    name=page['filename']
    if not re.fullmatch('[A-Za-z0-9_-]{1,80}',name):raise ValueError('Use a simple output name without extension')
    if fmt not in ('pdf','svg','png','preview'):raise ValueError('Unknown format')
    crop=dict(bbox_inches='tight',pad_inches=page.get('padding',5)/72) if page.get('trim') else {}
    if fmt=='preview':
        from io import StringIO
        stream=StringIO()
        with mpl.rc_context({'svg.hashsalt':'plotstudio'}):
            fig.savefig(stream,format='svg',dpi=140,metadata={'Date':None},**crop)
        # Geometry in exported SVG points, including the tight crop offset.
        fig.canvas.draw()
        renderer=fig.canvas.get_renderer()
        from matplotlib.transforms import Bbox
        import re as rx
        base=fig.bbox
        if crop:base=fig.get_tightbbox(renderer).padded(crop['pad_inches']).transformed(fig.dpi_scale_trans)
        sw,sh=map(float,rx.search('viewBox="0 0 ([.0-9]+) ([.0-9]+)"',stream.getvalue()).groups())
        def bounds(bb):
            return [(bb.x0-base.x0)*sw/base.width,(base.y1-bb.y1)*sh/base.height,bb.width*sw/base.width,bb.height*sh/base.height]
        boxes={};warnings=[];texts=[];seen=[]
        def warn(i,msg):warnings.append([i,msg])
        for k,ax in axes.items():
            boxes[k]=[bounds(ax.bbox),list(ax.get_xlim()),list(ax.get_ylim())]
            for art in ax.get_children():
                match=rx.match(r'psL([0-9]+)',art.get_gid() or '')
                if not match:continue
                idx=int(match[1])
                obj=m['layers'][idx]
                if obj['kind']=='image' and isinstance(art,mpl.image.AxesImage):
                    bounds_px=art.get_window_extent(renderer)
                    h,w=art.get_array().shape[:2]
                    dpi=min(w/max(bounds_px.width,1),h/max(bounds_px.height,1))*fig.dpi
                    if dpi<150:warn(idx,'Raster source below 150 dpi at print size')
                if not isinstance(art,mpl.text.Text) or not art.get_text():continue
                bb=art.get_window_extent(renderer)
                if obj['kind']=='rectangle':
                    frame=next((p for p in ax.patches if (p.get_gid() or '').startswith('psL'+str(idx)+'s')),None)
                    if frame and not all(frame.get_window_extent(renderer).padded(1).fully_contains(*pt) for pt in bb.get_points()):warn(idx,'Text extends beyond box')
                for old,other in texts:
                    if bb.overlaps(old) and idx!=other:warn(idx,'Text overlaps '+m['layers'][other]['name'])
                texts.append((bb,idx))
                if art.get_fontsize()<page['fontSize']*.75:warn(idx,'Small font relative to page')
        for art in fig.findobj():
            match=rx.match(r'psL([0-9]+)',art.get_gid() or '')
            if not match:continue
            bb=art.get_window_extent(renderer)
            if not np.isfinite(bb.extents).all() or bb.width+bb.height==0:continue
            seen.append(bb)
            if not all(base.padded(2).contains(*pt) for pt in bb.get_points()):warn(int(match[1]),'Object reaches outside page')
        if seen:
            span=Bbox.union(seen)
            if span.width<base.width*.65 or span.height<base.height*.65:warn(-1,'Check page whitespace')
        for key,probe in probes.items():
            ax=axes[m['layers'][int(key.split('s')[0])]['panel']]
            probe.update(limits=[*ax.get_xlim(),*ax.get_ylim()],logX=ax.get_xscale()=='log',logY=ax.get_yscale()=='log')
        plt.close(fig)
        return dict(palettes=preview_palettes(prepared),instances=instances,prepared=prepared if compose or instances else None,panelCount=len(axes),layerCount=sum(bool(l.get('visible',True)) for l in m['layers']),library=components(),origins={k:[o.get('_prototype',i) for i,o in enumerate(m[k])] for k in ('panels','layers','decorations')},changed=changed,stamp=stamp,publication=m['page'][0].get('publication',{}) if not m['page'][0].get('styleFile') else {k:m['page'][0][k] for k in m['page'][0]['publication']},svg=stream.getvalue(),browser=browser,boxes=boxes,warnings=warnings,data=info,links=links,deps=deps,thumbs=thumbs,probes=probes,runs=catalog)
    dest=Path(name+'.'+fmt)
    with tempfile.NamedTemporaryFile(dir='.',suffix=dest.suffix,delete=False) as f:
        try:fig.savefig(f.name,dpi=dpi,format=dest.suffix[1:],**crop)
        except Exception:
            Path(f.name).unlink(missing_ok=True)
            raise
        os.replace(f.name,dest)
    plt.close(fig)
    if fmt=='pdf':
        import hashlib
        base=root/'.plotstudio-checks'
        base.mkdir(exist_ok=True)
        (base/(hashlib.sha256(str(dest.resolve()).encode()).hexdigest()+'.json')).write_text(json.dumps(stamp))
    print(dest)
def save_svg(request):
    import hashlib,xml.etree.ElementTree as ET
    project=Path(request['file'])
    if project.name!=str(project) or project.suffix.lower() not in ('.json','.task') or project.is_symlink():
        raise ValueError('Choose a task in this folder')
    document=json.loads(project.read_text())
    if document.get('application')!='plotstudio':raise ValueError('Choose a PlotStudio task')
    info=document['model']['page'][0]['scene']
    data=request['svg'].encode()
    if hashlib.sha256(data).hexdigest()!=info['svgHash']:raise ValueError('The saved task has changed')
    dest=project.with_suffix('.svg')
    if dest.is_symlink():raise ValueError('Choose a regular SVG file')
    if dest.exists():
        previous=hashlib.sha256(dest.read_bytes()).hexdigest()
        if previous==info['svgHash']:return
        if previous!=request.get('previous'):raise ValueError('SVG changed externally. Preserve it or choose a new name.')
    tree=ET.fromstring(data)
    if tree.tag!='{http://www.w3.org/2000/svg}svg':raise ValueError('Invalid figure')
    for node in tree.iter():
        if node.tag.split('}')[-1] in ('script','foreignObject','iframe','animate','set'):raise ValueError('Active content')
        for key,value in node.attrib.items():
            k=key.split('}')[-1].lower()
            if k.startswith('on') or k=='href' and not value.strip().startswith(('#','data:image/png;base64,')):
                raise ValueError('Unexpected SVG link')
    with tempfile.NamedTemporaryFile(dir='.',delete=False) as f:f.write(data)
    os.replace(f.name,dest)

if __name__=='__main__':
    if sys.argv[1:]!=['--render'] or not Path.cwd().is_relative_to(root):sys.exit('Use --render from a task folder')
    request=json.load(sys.stdin)
    fmt=request['format']
    if fmt=='catalog':send_result(dict(runs=run_catalog()),request['part'])
    elif fmt=='source':
        import base64
        src=(root/request['path']).resolve()
        if not src.is_relative_to(root) or src.suffix.lower() not in ('.csv','.npz','.json'):raise ValueError('Invalid data source')
        with src.open('rb') as f:
            f.seek(3000000*request['part'])
            chunk=f.read(3000001)
            print(json.dumps(dict(data=base64.b64encode(chunk[:3000000]).decode(),more=len(chunk)>3000000,digest=str(src.stat().st_mtime_ns))))
    elif fmt=='save-svg':save_svg(request)
    elif fmt in ('dataset','preview'):
        value=dataset_table(request['model'],request['id']) if fmt=='dataset' else render(request['model'],fmt)
        if fmt=='preview' and value['prepared'] is not None and not request.get('fallback'):value.pop('svg')
        send_result(value,request.get('part',0))
    else:render(request['model'],fmt)
