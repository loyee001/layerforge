import { randomInt } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

// A small server-rendered, raster-only number challenge. Nothing in the
// returned PNG, filename or component tree describes the answer as text.
const digits:number[][] = [
  [5,0,8,1,10,5,10,12,8,16,5,17,2,16,0,12,0,5,2,1,5,0],
  [1,4,6,0,6,17,1,17,10,17],
  [0,4,2,1,5,0,8,1,10,4,9,7,0,17,10,17],
  [0,2,4,0,8,1,10,4,8,7,4,8,8,9,10,12,9,15,6,17,2,16,0,14],
  [8,17,8,0,0,11,11,11],
  [10,0,1,0,0,8,4,7,7,7,10,9,10,13,8,16,4,17,0,15],
  [9,1,6,0,3,1,0,6,0,13,2,16,5,17,8,16,10,13,9,9,6,7,3,7,0,10],
  [0,0,10,0,4,10,2,17],
  [5,8,2,7,0,4,2,1,5,0,8,1,10,4,8,7,5,8,1,10,0,13,2,16,5,17,8,16,10,13,9,10,5,8],
  [1,16,4,17,7,16,10,11,10,4,8,1,5,0,2,1,0,4,1,8,4,10,7,10,10,7],
];
function chunk(name:string,value:Buffer) {
  const bytes=Buffer.alloc(12+value.length);
  bytes.writeUInt32BE(value.length,0);
  bytes.write(name,4,4,"ascii");
  value.copy(bytes,8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4,-4)),bytes.length-4);
  return bytes;
}

export function challengeImage(answer:string) {
  const w=240,h=90, stride=w*3+1, pixels=Buffer.alloc(stride*h);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    pixels.writeUIntBE(0xe8f5ef,y*stride+x*3+1,3);
  }
  function dot(px:number,py:number,r:number,color:number) {
    for(let y=Math.max(0,Math.floor(py-r));y<=Math.min(h-1,py+r);y++)
      for(let x=Math.max(0,Math.floor(px-r));x<=Math.min(w-1,px+r);x++)
        if((px-x)**2+(py-y)**2<=r*r) pixels.writeUIntBE(color,y*stride+3*x+1,3);
  }
  for(let i=0;i<190;i++) dot(randomInt(w),randomInt(h),randomInt(1,3),0xadd5ca);
  for(let i=0;i<3;i++) {
    const phase=randomInt(w), offset=randomInt(18,72);
    for(let x=0;x<w;x++) dot(x,offset+13*Math.sin((x+phase)/29),1.4,0x8bbcae);
  }
  const colors=[0x16487b,0x00624d,0x303c75,0x185260];
  for(let n=0;n<answer.length;n++) {
    const points=digits[Number(answer[n])], angle=randomInt(-20,21)/100;
    const start=36+56*n+randomInt(-4,5),top=45+randomInt(-5,6);
    const sx=randomInt(29,35)/10,sy=randomInt(30,35)/10,phase=randomInt(100);
    const ink=colors[randomInt(colors.length)];
    for(let i=2;i<points.length;i+=2) {
      const dx=points[i]-points[i-2],dy=points[i+1]-points[i-1];
      for(let t=0;t<=1;t+=0.01) {
        const u=(points[i-2]+t*dx-5)*sx,v=(points[i-1]+t*dy-8.5)*sy;
        dot(start+u-angle*v+1.9*Math.sin((v+phase)/10), top+v+angle*u, 3.7, ink);
      }
    }
  }
  const header=Buffer.alloc(13);
  header.writeUInt32BE(w); header.writeUInt32BE(h,4); header[8]=8;header[9]=2;
  const png=Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),chunk("IHDR",header),
    chunk("IDAT",deflateSync(pixels)),chunk("IEND",Buffer.alloc(0))]);
  return "data:image/png;base64,"+png.toString("base64");
}
