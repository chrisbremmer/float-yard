import * as T from 'three'

// A continuous painted desert panorama. Periodic value noise keeps the join invisible.
export function panorama(){
  const c=document.createElement('canvas'), w=c.width=3072, h=c.height=1024
  const ctx=c.getContext('2d')!, image=ctx.createImageData(w,h)
  const grid=new Float32Array(65536)
  let seed=489
  for(let i=0;i<grid.length;i++){seed=Math.imul(1664525,seed)+1013904223|0;grid[i]=seed/2147483648}
  function noise(x:number,y:number,n:number){
    const i=Math.floor(x),j=Math.floor(y), a=x-i,b=y-j
    const l=(i%n+n)%n,r=(l+1)%n
    const row=(k:number)=>grid[(l+k*179)&65535]*(1-a)+grid[(r+k*179)&65535]*a
    return row(j)*(1-b)+row(j+1)*b
  }
  for(let i=0;i<w;i++){
    const u=i/w
    const n=(f:number,y:number)=>noise(u*f,y,f)
    const crest=500+8*n(12,7)+6*n(40,1)+Math.round(n(32,2)*2)*3+1.1*n(160,0)
    for(let j=0;j<h;j++){
      let r=0,g=0,b=0
      if(j<crest){
        const t=Math.min(1,Math.max(0,(j-298)/210))
        const cloud=Math.max(0,n(25,j/7)+.26*n(270,j/2)+.5*n(55,j/3)+.27*n(140,j/2)-.40)*30
        r=72+89*t+cloud;g=118+70*t+cloud;b=232+21*t+cloud
      }else{
        const blend=Math.min(1,(j-crest)/52)
        const v=j+4*n(60,2)
        const pigment=(18*n(175,v/14)+30*n(440,v/6)+36*n(830,v/3)+12*n(90,j/4)+22*n(1290,j))
        const k=pigment*(1-.78*blend)+9*n(230,j/2)
        const rust=22*n(265,v/5)+12*n(951,j/3)
        r=151+39*blend+k+rust;g=127+32*blend+k;b=120+15*blend+k-rust*.65
      }
      const p=(j*w+i)*4
      image.data.set([r,g,b,255],p)
    }
  }
  ctx.putImageData(image,0,0)
  ctx.filter='blur(0.52px)';ctx.drawImage(c,0,0)
  const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace
  return new T.Mesh(new T.SphereGeometry(115,96,48),new T.MeshBasicMaterial({map,side:T.BackSide,depthWrite:false}))
}
