const deg=180/Math.PI;
export const wavelength=s=>299792458e9/s.frequencyHz;
export const orderLabel=o=>o.n===undefined?String(o.m):'('+o.m+','+o.n+')';

export function angles(s,o){
  const y=o.ky??0,k=Math.hypot(o.kx,y);
  const polar=(open,port)=>open?Math.asin(Math.min(1,k/port))*deg:null;
  return {thetaR:polar(o.reflectedOpen,s.kIn),thetaT:polar(o.transmittedOpen,s.kOut),
    phi:(o.reflectedOpen||o.transmittedOpen)&&k>1e-12*s.kIn?Math.atan2(y,o.kx)*deg:null};
}

export function phaseDegrees(pair){
  return Math.hypot(...pair)<1e-12?null:Math.atan2(pair[1],pair[0])*deg;
}

// Unwrap in ascending frequency order, restarting at every gap and evaluation.
export function unwrap(value,last){
  if(value==null||last==null)return value;
  return value+360*Math.round((last-value)/360);
}

export function channel(s,o,side,output){
  const open=side==='R'?o.reflectedOpen:o.transmittedOpen;
  const pair=s.polarization?o['jones'+side][output==='p'?1:0][s.polarization==='p'?1:0]:o[side.toLowerCase()];
  return {pair,power:o[side+(s.polarization?output:'')],amplitude:open?Math.hypot(...pair):null,
    phase:open?phaseDegrees(pair):null};
}

export function spectrum(samples,label,output){
  const previous={};
  return samples.map((s,index)=>{
    const o=s.orders.find(q=>orderLabel(q)===label);
    const row={index,f:s.frequencyHz,lambda:wavelength(s)};
    if(!o){previous.R=previous.T=null;return row;}
    const a=angles(s,o);
    for(const side of ['R','T']){
      const v=channel(s,o,side,output);
      v.unwrapped=previous[side]=unwrap(v.phase,previous[side]);
      v.theta=a['theta'+side];
      row[side]=v;
    }
    return row;
  });
}

export function extraColumns(em){
  const keys=em?['r_s','r_p','t_s','t_p']:['r','t'];
  return ['incident_theta_deg','incident_phi_deg','wavelength_vacuum_nm','k_in_rad_m','k_out_rad_m',
    'R_open','T_open','theta_R_deg','theta_T_deg','phi_deg','period_x_m','period_y_m','order_sign','field',
    ...(em?['R_cross','T_cross']:[]),...keys.flatMap(k=>[k+'_abs',k+'_phase_deg',k+'_unwrapped_deg'])];
}
export function extraValues(result,s,o,state){
  const a=angles(s,o),em=!!s.polarization;
  const cross=s.polarization==='s'?'p':'s';
  const values=[s.angleDeg,s.azimuthDeg,s.optical?wavelength(s):null,s.kIn,s.kOut,
    +o.reflectedOpen,+o.transmittedOpen,a.thetaR,a.thetaT,a.phi,result.period,result.periodY,result.orderSign,result.field];
  if(em)values.push(o['R'+cross],o['T'+cross]);
  for(const side of ['R','T'])for(const out of em?['s','p']:['']){
    const v=channel(s,o,side,out),key=orderLabel(o)+side+out;
    const phase=unwrap(v.phase,state.get(key));
    state.set(key,phase);
    values.push(v.amplitude,v.phase,phase);
  }
  return values;
}
