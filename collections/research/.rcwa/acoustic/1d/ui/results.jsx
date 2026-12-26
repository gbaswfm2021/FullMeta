import {parseContours,materialColor} from '../js/polygon.js';
import React from '@fullmeta/module/shared/react/react-runtime.js';
import {mountReactComponent} from '@fullmeta/module/shared/react/mount.js';

const percent=x=>(100*x).toFixed(3)+'%';
const phase=a=>Math.hypot(...a)<1e-10?'':(Math.atan2(a[1],a[0])*180/Math.PI).toFixed(3);
function download(samples) {
  const lines=['Hz,m,angle_deg,R,T,r_real,r_imag,t_real,t_imag,r_phase_deg,t_phase_deg,R_total,T_total,balance_error'];
  for(const s of samples) for(const o of s.orders)
    lines.push([s.hz,o.m,o.angle,o.R,o.T,...o.r,...o.t,phase(o.r),phase(o.t),s.R,s.T,s.error].join(','));
  const url=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/csv'}));
  const a=document.createElement('a');a.href=url;a.download='acoustic-rcwa.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

/** @param {{data:any, select:(i:number)=>void, toggle:()=>void}} props */
function Results({data,select,toggle}){
  if(!data) return null;
  const {model,samples,index,status}=data, s=samples[index];
  return <section className="field-settings" aria-label="Acoustic RCWA results">
    <div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
      <strong style={{color:'#72deca'}}>RCWA · {s?Number(s.hz.toPrecision(7))+' Hz':status}</strong>
      {samples.length>1 && <select aria-label="View frequency" value={index} onChange={e=>select(Number(e.target.value))}>
        {samples.map((v,i)=><option key={i} value={i}>{Number(v.hz.toPrecision(7))} Hz</option>)}
      </select>}
      {s && <><span>R {percent(s.R)}　T {percent(s.T)}</span><span> |1 − R − T| = {s.error.toExponential(2)}</span>
        <button type="button" onClick={()=>download(samples)}>Export CSV</button></>}
      <button type="button" onClick={toggle}>{status?.startsWith('Computing')?'Stop':'Recalculate'}</button>
    </div>
    {s && <>
      <p className="field-info">Incidence along +x · Periodic in y · Same ambient fluid on both sides. Phases refer to the source plane using the e⁺ⁱωᵗ convention. The CSV includes all frequencies and evanescent orders.</p>
      {model.study.method==='SlicedImpedance' && <p className="field-info">FullMeta FEM local impedance ports · Z = ρc · {model.source.distance} m of air on each side. Port power includes every Fourier component. The table lists only propagating orders.</p>}
      {model.study.method==='Circular' ?
        <p className="field-info">Circular · Couples cylindrical harmonics to Fourier diffraction orders with M = {model.study.order}. The pressure acoustics model handles high density contrasts without slicing.</p> :
        <p className="field-info">Sliced · Fourier RCWA with M = {model.study.order} and {model.layers.reduce((n,l)=>n+(l.shape==='Strip'?1:l.slices),0)} slices. Increase the order and slice count independently to check power and phase for each order.</p>}
      {model.layers.filter(l=>l.shape==='Polygon').map(l=>
        <div key={l.id} className="field-info">
          <strong>{l.name}</strong>　{Array.from(parseContours(l,model.cell.period).materials.values()).filter(Boolean).map(m=>
            <span key={m.name} style={{marginRight:14}}><span style={{color:materialColor(m.name)}}>■</span> {m.name}　{m.density} kg/m³ · {m.speed} m/s</span>)}
          <div>Enter “material density speed” or “material x,y x,y x,y …” on each line. Coordinates are in metres. Measure x from the layer entrance and y from the centre of the period. Later shapes override earlier ones. Use air for holes.</div>
        </div>)}
      <div style={{overflowX:'auto'}}><table className="settings-table" style={{minWidth:380,textAlign:'right'}}>
        <thead><tr>{['Order m','Angle (°)','Reflectance R','Transmittance T','∠r °','∠t °'].map(x=><th key={x}>{x}</th>)}</tr></thead>
        <tbody>{s.orders.filter(o=>o.angle!==null).map(o=><tr key={o.m}>
          <td>{o.m}</td><td>{o.angle.toFixed(2)}</td><td>{percent(o.R)}</td><td>{percent(o.T)}</td>
          <td>{phase(o.r)||'—'}</td><td>{phase(o.t)||'—'}</td></tr>)}</tbody>
      </table></div>
    </>}
  </section>;
}
export function mountResults(parent,select,toggle){
  const host=parent.ownerDocument.createElement('div');parent.append(host);
  const root=mountReactComponent(host,Results,{data:null,select,toggle});
  return {update:data=>root.update({data,select,toggle}),dispose(){root.dispose();host.remove();}};
}
