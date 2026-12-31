// u_tt - c^2 laplacian(u) + (2 pi fc)^2 u = 0.
export const id='cutoff';
export function coefficients({speed,cutoff},hz){
  if(!Number.isFinite(speed)||speed<=0||!Number.isFinite(cutoff)||cutoff<0)
    throw Error('Require positive speed and nonnegative cutoff');
  return {A:[1,0],B:[(1-(cutoff/hz)**2)/speed**2,0]};
}
