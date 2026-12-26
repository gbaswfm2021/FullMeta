// Dense square complex matrices, interleaved real/imaginary, row major.
export const zeros = n => new Float64Array(2*n*n);
export const size = a => Math.sqrt(a.length/2);
export function identity(n) {
  const a=zeros(n);
  for(let i=0;i<n;i++) a[2*i*(n+1)]=1;
  return a;
}
export function add(a,b,s=1) {
  const c=a.slice();
  for(let i=0;i<c.length;i++) c[i]+=s*b[i];
  return c;
}
export function mul(a,b) {
  const n=size(a), c=zeros(n);
  for(let i=0;i<n;i++) for(let k=0;k<n;k++) {
    const r=a[2*(i*n+k)], t=a[2*(i*n+k)+1];
    if(!r&&!t) continue;
    for(let j=0,u=2*i*n,v=2*k*n;j<n;j++,u+=2,v+=2) {
      c[u]+=r*b[v]-t*b[v+1];
      c[u+1]+=r*b[v+1]+t*b[v];
    }
  }
  return c;
}
// Solve AX=B with partial pivoting. B may contain just one column.
export function solve(A,B) {
  const a=A.slice(), b=B.slice(), n=size(a), cols=b.length/(2*n);
  for(let k=0;k<n;k++) {
    let pivot=k, best=0;
    for(let i=k;i<n;i++){
      const p=2*(i*n+k), v=a[p]**2+a[p+1]**2;
      if(v>best){best=v;pivot=i;}
    }
    if(!(best>1e-28)) throw Error('Singular matrix. Avoid exact cutoff frequencies or adjust the truncation order.');
    for(const [m,w] of [[a,n],[b,cols]]) for(let j=0;j<2*w;j++){
      const u=2*k*w+j,v=2*pivot*w+j,tmp=m[u]; m[u]=m[v];m[v]=tmp;
    }
    const d=2*k*(n+1), r=a[d]/best,t=-a[d+1]/best;
    for(const [m,w] of [[a,n],[b,cols]]) for(let j=2*k*w;j<2*(k+1)*w;j+=2){
      const x=m[j],y=m[j+1];m[j]=x*r-y*t;m[j+1]=x*t+y*r;
    }
    for(let i=0;i<n;i++) if(i!==k){
      const p=2*(i*n+k), x=a[p], y=a[p+1];
      if(!x&&!y) continue;
      for(const [m,w] of [[a,n],[b,cols]]) for(let j=0;j<2*w;j+=2){
        const u=2*i*w+j,v=2*k*w+j;
        m[u]-=x*m[v]-y*m[v+1];m[u+1]-=x*m[v+1]+y*m[v];
      }
    }
  }
  return b;
}
