import {parseContours,materialColor} from '../js/geometry.js';
import React from '@fullmeta/module/shared/react/react-runtime.js';
import {mountReactComponent} from '@fullmeta/module/shared/react/mount.js';

const percent=x=>(100*x).toFixed(3)+'%';
const phase=a=>Math.hypot(...a)<1e-10?'':(Math.atan2(a[1],a[0])*180/Math.PI).toFixed(3);
import {pressure} from '../js/solver.js';
function field(s,cell){
  const lines=['Hz,x_m,y_m,z_m,p_real,p_imag,amplitude'];
  for(let j=0;j<64;j++) for(let i=0;i<64;i++){
    const x=i*cell.periodX/64,y=j*cell.periodY/64,p=pressure(s,x,y);
    lines.push([s.hz,x,y,s.z,...p,Math.hypot(...p)].join(','));
  }
  save(lines,'pressure-xy.csv');
}
function download(samples) {
  const lines=['Hz,m,n,kx,ky,z_m,p_real,p_imag,theta_deg,phi_deg,R,T,r_real,r_imag,t_real,t_imag,r_phase_deg,t_phase_deg,R_total,T_total,balance_error'];
  for(const s of samples) for(const o of s.orders)
    lines.push([s.hz,o.m,o.n,o.kx,o.ky,s.z,...o.p,o.angle,o.azimuth,o.R,o.T,...o.r,...o.t,phase(o.r),phase(o.t),s.R,s.T,s.error].join(','));
  save(lines,'acoustic-rcwa-2d.csv');
}
function save(lines,name){
  const url=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/csv'}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

/** @param {{data:any, select:(i:number)=>void, toggle:()=>void}} props */
function Results({data,select,toggle}){
  if(!data) return null;
  const {model,samples,index,status}=data, s=samples[index];
  return <section className="field-settings" aria-label="声学 RCWA 结果">
    <div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
      <strong style={{color:'#72deca'}}>RCWA · {s?Number(s.hz.toPrecision(7))+' Hz':status}</strong>
      {samples.length>1 && <select aria-label="查看频点" value={index} onChange={e=>select(Number(e.target.value))}>
        {samples.map((v,i)=><option key={i} value={i}>{Number(v.hz.toPrecision(7))} Hz</option>)}
      </select>}
      {s && <><span>R {percent(s.R)}　T {percent(s.T)}</span><span> |1 − R − T| = {s.error.toExponential(2)}</span>
        <button type="button" onClick={()=>download(samples)}>导出 CSV</button><button type="button" onClick={()=>field(s,model.cell)}>导出切面 CSV</button></>}
      <button type="button" onClick={toggle}>{status?.startsWith('计算中')||status==='正在计算…'?'停止':'重新计算'}</button>
    </div>
    {s && <>
      {model.study.port==='Impedance' && <p className="field-info">局部阻抗 Z = ρc · R、T 包含全部端面谐波，表中只列传播级。</p>}
      <p className="field-info">沿 +z 入射 · x/y 双周期 · e⁺ⁱωᵗ · 入射声压 1 Pa。r、t 分别取入口和出口相位。级次 CSV 含全部频点及倏逝级。</p>
      <p className="field-info">M × N = {model.study.mx} × {model.study.my}　·　{s.orders.length} 个谐波　·　z = {Number(s.z.toPrecision(7))} m　·　切面 CSV 为当前频点 64 × 64 个复声压采样点。</p>
      {model.layers.map(l=>
        <div key={l.id} className="field-info">
          <strong>{l.name}</strong>　{Array.from(parseContours(l,model.cell).materials.values()).filter(Boolean).map(m=>
            <span key={m.name} style={{marginRight:14}}><span style={{color:materialColor(m.name)}}>■</span> {m.name}　{m.density} kg/m³ · {m.speed} m/s</span>)}
          <div>每行填写“材料名 密度 声速”或“材料名 x,y x,y x,y …”。独立圆柱用“材料名 circle x y 半径”。坐标单位 m，原点在周期单元左下角。后画覆盖先画，air 挖孔。</div>
        </div>)}
      <div style={{overflowX:'auto'}}><table className="settings-table" style={{minWidth:380,textAlign:'right'}}>
        <thead><tr>{['(m, n)','θ °','φ °','|p| Pa','反射 R','透射 T','∠r °','∠t °'].map(x=><th key={x}>{x}</th>)}</tr></thead>
        <tbody>{s.orders.filter(o=>o.angle!==null).map(o=><tr key={[o.m,o.n].join(',')}>
          <td>({o.m}, {o.n})</td><td>{o.angle.toFixed(2)}</td><td>{o.azimuth?.toFixed(2)??'—'}</td><td>{Math.hypot(...o.p).toPrecision(4)}</td><td>{percent(o.R)}</td><td>{percent(o.T)}</td>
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
