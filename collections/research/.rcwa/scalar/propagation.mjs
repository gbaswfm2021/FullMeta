import {zeros} from '../acoustic/matrix.js';
export {propagate} from '../acoustic/2d/js/slab.js';

export const interval=(h,f)=>h===0?f:f===1?0:Math.sin(Math.PI*h*f)/(Math.PI*h);
export const reciprocal=([a,b])=>[a/(a*a+b*b),-b/(a*a+b*b)];

// Even, centred strip. Both real and complex Fourier matrices are symmetric.
export function convolution(n,fill,a,b){
  const H=zeros(n);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const f=interval(i-j,fill);
    for(let k=0;k<2;k++)H[2*(i*n+j)+k]=(i===j?b[k]:0)+(a[k]-b[k])*f;
  }
  return H;
}
