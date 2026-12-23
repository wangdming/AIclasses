import sharp from 'sharp';

// Normalize the ink footprint, without storing thumbnails or interpreting identity.
export async function layoutVector(file,rotation){
  const size=256;
  const raw=await sharp(file).rotate(rotation).resize(size,size,{fit:'fill'}).greyscale().raw().toBuffer();
  const xs=[],ys=[];
  for(let i=0;i<raw.length;i++){
    const x=i%size,y=Math.floor(i/size);
    if(raw[i]<215&&x>5&&x<250&&y>5&&y<250){xs.push(x);ys.push(y);}
  }
  if(xs.length<100)return null;
  const bounds=a=>{
    a.sort((a,b)=>a-b);
    return [a[Math.floor(a.length*.01)],a[Math.floor(a.length*.99)]];
  };
  const [x0,x1]=bounds(xs),[y0,y1]=bounds(ys);
  if(x1-x0<32||y1-y0<32)return null;
  const pixels=await sharp(raw,{raw:{width:size,height:size,channels:1}})
    .extract({left:x0,top:y0,width:x1-x0,height:y1-y0}).resize(20,16,{fit:'fill'}).greyscale().raw().toBuffer();
  const avg=pixels.reduce((s,v)=>s+v,0)/pixels.length;
  const norm=Math.sqrt(pixels.reduce((s,v)=>s+(v-avg)**2,0));
  return norm?Array.from(pixels,v=>(v-avg)/norm):null;
}
export const similarity=(a,b)=>a&&b?a.reduce((s,v,i)=>s+v*b[i],0):-1;

export async function englishLayout(files,angles){
  const pages=[];
  for(const [i,file] of files.entries()){
    const rotation=angles[i]||0;
    const data=await sharp(file).rotate(rotation).resize(32,40,{fit:'fill'}).greyscale().raw().toBuffer();
    const pixels=data.map((v,i)=>i%32<2||i%32>=30||i<64||i>=1216?255:Math.max(205,v));
    const avg=pixels.reduce((s,v)=>s+v,0)/pixels.length;
    const norm=Math.sqrt(pixels.reduce((s,v)=>s+(v-avg)**2,0));
    const ink=await layoutVector(file,rotation);
    if(!ink||!norm)return null;
    pages.push({ink,sheet:Array.from(pixels,v=>(v-avg)/norm),rotation});
  }
  return repeatedLayout(pages);
}

export function repeatedLayout(pages){
  const match=(a,b)=>a.rotation!==b.rotation?similarity(a.ink,b.ink):
    (similarity(a.sheet,b.sheet)+similarity(a.ink,b.ink))/2;
  const options=[];
  for(let n=2;n<=10&&3*n<=pages.length;n++){
    if(pages.length%n)continue;
    const sample=pages.slice(0,n);
    if(pages.every((page,i)=>{
      const scores=sample.map(first=>match(page,first)),best=scores[i%n];
      return best>=.35&&scores.every((v,j)=>j===i%n||best-v>=.1);
    }))options.push(n);
  }
  return options.length===1?options[0]:null;
}
