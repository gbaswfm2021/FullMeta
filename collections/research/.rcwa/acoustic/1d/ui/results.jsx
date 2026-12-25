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
  return <section className="field-settings" aria-label="声学 RCWA 结果">
    <div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
      <strong style={{color:'#72deca'}}>RCWA · {s?Number(s.hz.toPrecision(7))+' Hz':status}</strong>
      {samples.length>1 && <select aria-label="查看频点" value={index} onChange={e=>select(Number(e.target.value))}>
        {samples.map((v,i)=><option key={i} value={i}>{Number(v.hz.toPrecision(7))} Hz</option>)}
      </select>}
      {s && <><span>R {percent(s.R)}　T {percent(s.T)}</span><span> |1 − R − T| = {s.error.toExponential(2)}</span>
        <button type="button" onClick={()=>download(samples)}>导出 CSV</button></>}
      <button type="button" onClick={toggle}>{status?.startsWith('计算中')||status==='正在计算…'?'停止':'重新计算'}</button>
    </div>
    {s && <>
      <p className="field-info">沿 +x 入射 · y 周期 · 两侧为相同环境流体。相位相对源平面，按 e⁺ⁱωᵗ 约定。CSV 含全部频点和倏逝级。</p>
      {model.study.method==='SlicedImpedance' && <p className="field-info">FullMeta FEM 局部阻抗端口 · Z = ρc · 两侧各留 {model.source.distance} m 空气层。功率在端面计算，包含所有傅里叶分量。表中只列传播级。</p>}
      {model.study.method==='Circular' ?
        <p className="field-info">Circular · 圆柱谐波与傅里叶衍射级次耦合，M = {model.study.order}。高密度对比按压力声学处理，不使用切片。</p> :
        <p className="field-info">Sliced · 傅里叶切片 RCWA，M = {model.study.order}，共 {model.layers.reduce((n,l)=>n+(l.shape==='Strip'?1:l.slices),0)} 片。请分别加密阶数和切片，检查各级功率与相位。</p>}
      {model.layers.filter(l=>l.shape==='Polygon').map(l=>
        <div key={l.id} className="field-info">
          <strong>{l.name}</strong>　{Array.from(parseContours(l,model.cell.period).materials.values()).filter(Boolean).map(m=>
            <span key={m.name} style={{marginRight:14}}><span style={{color:materialColor(m.name)}}>■</span> {m.name}　{m.density} kg/m³ · {m.speed} m/s</span>)}
          <div>每行填写“材料名 密度 声速”或“材料名 x,y x,y x,y …”。坐标单位 m，x 自层入口起算，y 以周期中心为零。后画覆盖先画，air 挖孔。</div>
        </div>)}
      <div style={{overflowX:'auto'}}><table className="settings-table" style={{minWidth:380,textAlign:'right'}}>
        <thead><tr>{['级次 m','角度 °','反射 R','透射 T','∠r °','∠t °'].map(x=><th key={x}>{x}</th>)}</tr></thead>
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
