import sharp from 'sharp';

export function normalizeCompositionScoreMark(mark){
  if(!mark||typeof mark!=='object'||Array.isArray(mark)||mark.page!==1)return null;
  const {x,y,rotation,titleAnchor}=mark;
  if(![x,y,rotation].every(Number.isFinite)||x<.02||x>.98||y<.02||y>.98||rotation < -180||rotation > 180)return null;
  if(!titleAnchor||typeof titleAnchor!=='object'||Array.isArray(titleAnchor)||
    !['x','y','w','h'].every(key=>Number.isFinite(titleAnchor[key]))||
    titleAnchor.x<0||titleAnchor.y<0||titleAnchor.w<=0||titleAnchor.h<=0||
    titleAnchor.x+titleAnchor.w>1||titleAnchor.y+titleAnchor.h>1||
    titleAnchor.w>.6||titleAnchor.h>.4)return null;
  const titleCenterX=titleAnchor.x+titleAnchor.w/2,titleCenterY=titleAnchor.y+titleAnchor.h/2;
  if(Math.hypot(x-titleCenterX,y-titleCenterY)>.45)return null;
  const angleDistance=target=>Math.abs(((rotation-target+540)%360)-180);
  const vertical=titleAnchor.h>titleAnchor.w*1.35;
  const horizontal=titleAnchor.w>titleAnchor.h*1.35;
  if(vertical&&titleCenterX>.6){
    if(angleDistance(90)>25||y<titleAnchor.y+titleAnchor.h+.025||x<titleAnchor.x-.16)return null;
  }else if(vertical&&titleCenterX<.4){
    if(angleDistance(-90)>25||y>titleAnchor.y-.025||x>titleAnchor.x+titleAnchor.w+.16)return null;
  }else if(horizontal&&titleCenterY<.4){
    if(angleDistance(0)>25||x<titleAnchor.x+titleAnchor.w+.025||
      y<titleAnchor.y-.2||y>titleAnchor.y+titleAnchor.h+.15)return null;
  }else if(horizontal&&titleCenterY>.6){
    if(angleDistance(180)>25||x>titleAnchor.x-.025||
      y<titleAnchor.y-.15||y>titleAnchor.y+titleAnchor.h+.2)return null;
  }
  return {page:1,x,y,rotation:Math.round(rotation*10)/10,titleAnchor:{
    x:titleAnchor.x,y:titleAnchor.y,w:titleAnchor.w,h:titleAnchor.h}};
}

export function compositionGrade(total){
  const score=Number(total);
  return Number.isFinite(score)&&score>=0&&score<=40?(score>=10?'优秀':'良好'):null;
}

export function scoreMarkSvg(total,mark,width,height){
  const score=Number(total);
  if(!Number.isInteger(score)||score<0||score>40||!mark||
    ![mark.x,mark.y,mark.rotation].every(Number.isFinite))return '';
  const grade=compositionGrade(score),scale=Math.max(58,Math.min(90,Math.min(width,height)*.06))/90;
  const totalWidth=150;
  const angle=mark.rotation,radians=angle*Math.PI/180;
  const halfW=(totalWidth*Math.abs(Math.cos(radians))+90*Math.abs(Math.sin(radians)))*scale/2+5;
  const halfH=(totalWidth*Math.abs(Math.sin(radians))+90*Math.abs(Math.cos(radians)))*scale/2+5;
  const x=Math.round(Math.max(halfW,Math.min(width-halfW,mark.x*width)));
  const y=Math.round(Math.max(halfH,Math.min(height-halfH,mark.y*height)));
  return `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${scale.toFixed(3)})" opacity=".96"><text x="0" y="31" text-anchor="middle" font-family="KaiTi,STKaiti,Noto Serif CJK SC,WenQuanYi Zen Hei Mono,sans-serif" font-size="72" font-weight="600" fill="#c63434">${grade}</text></g>`;
}

export async function placeCompositionScoreMark(original,total,mark,notes=[]){
  if(!normalizeCompositionScoreMark(mark))return null;
  const {data,info}=await sharp(original,{limitInputPixels:40000000}).autoOrient()
    .resize({width:1500,height:3200,fit:'inside',withoutEnlargement:true})
    .greyscale().raw().toBuffer({resolveWithObject:true});
  const width=info.width,height=info.height;
  const sample=[];
  for(let y=0;y<height;y+=37)for(let x=0;x<width;x+=37)sample.push(data[y*width+x]);
  sample.sort((a,b)=>a-b);
  const darkBelow=Math.max(75,Math.min(170,sample[Math.floor(sample.length/2)]-45));
  const scale=Math.max(58,Math.min(90,Math.min(width,height)*.06))/90;
  const radians=mark.rotation*Math.PI/180;
  const numeralWidth=150*scale,numeralHeight=90*scale;
  const halfW=(numeralWidth*Math.abs(Math.cos(radians))+numeralHeight*Math.abs(Math.sin(radians)))/2+8;
  const halfH=(numeralWidth*Math.abs(Math.sin(radians))+numeralHeight*Math.abs(Math.cos(radians)))/2+8;
  const title=mark.titleAnchor;
  const occupied=(x,y)=>{
    const left=Math.floor(x*width-halfW),right=Math.ceil(x*width+halfW);
    const top=Math.floor(y*height-halfH),bottom=Math.ceil(y*height+halfH);
    if(left<8||top<8||right>width-8||bottom>height-8)return Infinity;
    if(left/width<title.x+title.w+.008&&right/width>title.x-.008&&
      top/height<title.y+title.h+.008&&bottom/height>title.y-.008)return Infinity;
    for(const note of notes){
      if(note.page!==1||!note.anchor)continue;
      const centerX=(note.anchor.x+note.anchor.w/2)*width,centerY=(note.anchor.y+note.anchor.h/2)*height;
      if(centerX>=left-23&&centerX<=right+23&&centerY>=top-23&&centerY<=bottom+23)return Infinity;
    }
    let count=0,dark=0;
    for(let py=top;py<bottom;py+=3)for(let px=left;px<right;px+=3){count++;if(data[py*width+px]<darkBelow)dark++;}
    return dark/count;
  };
  let best=null;
  for(let radius=0;radius<=.18;radius+=.02){
    for(let dx=-radius;dx<=radius+.0001;dx+=.02)for(let dy=-radius;dy<=radius+.0001;dy+=.02){
      if(radius&&Math.max(Math.abs(dx),Math.abs(dy))<radius-.001)continue;
      const candidate=normalizeCompositionScoreMark({...mark,x:Math.round((mark.x+dx)*1000)/1000,y:Math.round((mark.y+dy)*1000)/1000});
      if(!candidate)continue;
      const titleCenterX=title.x+title.w/2,titleCenterY=title.y+title.h/2;
      if(Math.abs(mark.rotation-90)<25&&candidate.x<titleCenterX-.03)continue;
      if(Math.abs(mark.rotation+90)<25&&candidate.x>titleCenterX+.03)continue;
      if(Math.abs(mark.rotation)<25&&candidate.y>titleCenterY+.07)continue;
      const darkness=occupied(candidate.x,candidate.y);
      if(darkness>.012)continue;
      const cost=Math.hypot(dx,dy)+darkness*2;
      if(!best||cost<best.cost)best={mark:candidate,cost};
    }
    if(best)break;
  }
  return best?.mark||null;
}
