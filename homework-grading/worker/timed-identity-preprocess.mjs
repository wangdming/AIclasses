import sharp from 'sharp';

// Only the tested printed form is supported. All uncertain layouts fail closed.
const CANONICAL_WIDTH=1280;
const CANONICAL_HEIGHT=1707;

function nearestDark(data,width,x,y){
  const xc=Math.round(x);let minimum=255;
  for(let dx=-2;dx<=2;dx++){
    const xx=xc+dx;if(xx>=0&&xx<width)minimum=Math.min(minimum,data[y*width+xx]);
  }
  return minimum<75?1:0;
}

function horizontalBands(gray,width,height,fit,frameStart){
  const rows=[];
  for(let y=80;y<Math.min(1100,height);y++){
    const left=fit.x0+fit.slope*(y-500);
    let count=0,total=0;
    for(let dx=1;dx<fit.separation;dx++){
      const x=Math.round(left+dx);
      if(x<0||x>=width)continue;
      count+=gray[y*width+x]<75;total++;
    }
    rows.push({y,ratio:count/Math.max(1,total)});
  }
  const bands=[];let current=[];
  for(const row of rows){
    if(row.ratio>=.8)current.push(row);
    else if(current.length){if(current.length>=2)bands.push(current);current=[];}
  }
  if(current.length>=2)bands.push(current);
  const hits=bands.map(band=>({start:band[0].y,end:band.at(-1).y,
    center:Math.round((band[0].y+band.at(-1).y)/2),
    strength:band.reduce((sum,row)=>sum+row.ratio,0)/band.length}));
  if(hits.length<3)return null;
  // A dark page registration block can cross the narrow strip above its frame.
  // Anchor the first horizontal frame line to the sustained vertical borders;
  // their 40-row detection window starts about 20 px before that line.
  const top=hits.filter(hit=>Math.abs(hit.center-(frameStart+20))<=18)
    .sort((a,b)=>Math.abs(a.center-(frameStart+20))-Math.abs(b.center-(frameStart+20)))[0];
  if(!top)return null;
  const bottom=hits.at(-1),span=bottom.center-top.center;
  if(span<480||span>950)return null;
  const middle=hits.filter(hit=>hit.center>top.center+.38*span&&hit.center<top.center+.62*span)
    .sort((a,b)=>Math.abs(a.center-(top.center+span/2))-Math.abs(b.center-(top.center+span/2)))[0];
  if(!middle)return null;
  return {top:Math.max(0,top.start-2),bottom:Math.min(height,bottom.end+3),mid:middle.center,
    bands:[top,middle,bottom]};
}

function detectBorder(gray,width,height){
  let best={score:-1};
  for(let slopeStep=-40;slopeStep<=20;slopeStep++){
    const slope=slopeStep/200;
    for(let x0=60;x0<=350;x0+=2){
      for(let separation=46;separation<=78;separation+=2){
        let score=0;
        for(let y=150;y<Math.min(1000,height);y+=5){
          const left=x0+slope*(y-500);
          score+=nearestDark(gray,width,left,y)+nearestDark(gray,width,left+separation,y);
        }
        if(score>best.score)best={score,slope,x0,separation};
      }
    }
  }
  const signals=[];
  for(let y=80;y<Math.min(1100,height);y++){
    const left=best.x0+best.slope*(y-500);
    signals.push(nearestDark(gray,width,left,y)+nearestDark(gray,width,left+best.separation,y));
  }
  const runs=[];let start=null;
  for(let index=0;index<signals.length-40;index++){
    let sum=0;for(let k=0;k<40;k++)sum+=signals[index+k];
    if(sum>=40&&start===null)start=index+80;
    if(sum<40&&start!==null){runs.push([start,index+80]);start=null;}
  }
  if(start!==null)runs.push([start,Math.min(1100,height)]);
  runs.sort((a,b)=>(b[1]-b[0])-(a[1]-a[0]));
  if(!runs.length||runs[0][1]-runs[0][0]<450||best.score<180)
    throw new Error('Printed strip not reliably detected: '+JSON.stringify({best,topRuns:runs.slice(0,3)}));
  const boundaries=horizontalBands(gray,width,height,best,runs[0][0]);
  if(!boundaries)throw new Error('Printed strip lacks three verified horizontal frame bands');
  const top=boundaries.top;
  const bottom=boundaries.bottom;
  if(bottom-top<500||bottom-top>950)throw new Error('Printed strip bounds implausible');
  return {...best,top,bottom,mid:boundaries.mid,
    boundarySource:'horizontal-frame',bands:boundaries.bands};
}

function sampleBilinear(rgb,width,height,x,y,channel){
  const x0=Math.max(0,Math.min(width-2,Math.floor(x)));
  const y0=Math.max(0,Math.min(height-2,Math.floor(y)));
  const fx=Math.max(0,Math.min(1,x-x0));
  const fy=Math.max(0,Math.min(1,y-y0));
  const idx=(y0*width+x0)*3+channel;
  const a=rgb[idx]*(1-fx)+rgb[idx+3]*fx;
  const b=rgb[idx+width*3]*(1-fx)+rgb[idx+width*3+3]*fx;
  return Math.round(a*(1-fy)+b*fy);
}

function readFillCandidate(crop){
  const {data,width,height}=crop;
  const start=Math.round(width*.17),end=width-4,step=(end-start)/10;
  const rows=[];
  for(const row of [0,1]){
    const y0=Math.round(height*(row===0?.14:.61));
    const y1=Math.round(height*(row===0?.39:.86));
    const scores=[];
    for(let digit=0;digit<10;digit++){
      const x0=Math.round(start+(digit+.22)*step);
      const x1=Math.round(start+(digit+.78)*step);
      let dark=0,total=0;
      for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
        dark+=data[y*width+x]<95;total++;
      }
      scores.push(Number((dark/total).toFixed(4)));
    }
    const ranked=scores.map((score,digit)=>({digit,score})).sort((a,b)=>b.score-a.score);
    const margin=Number((ranked[0].score-ranked[1].score).toFixed(4));
    rows.push({top:ranked[0],second:ranked[1],margin,
      candidate:ranked[0].score>=.34&&margin>=.08?String(ranked[0].digit):null});
  }
  return {rows,value:rows.every(row=>row.candidate!==null)?rows.map(row=>row.candidate).join(''):null};
}

export async function preprocessTimedIdentity(input){
  let metadata;
  try{metadata=await sharp(input).metadata();}
  catch{return {status:'review',reason:'图片格式损坏或无法读取'};}
  const rotatedByExif=[5,6,7,8].includes(metadata.orientation);
  const sourceWidth=rotatedByExif?metadata.height:metadata.width;
  const sourceHeight=rotatedByExif?metadata.width:metadata.height;
  // Browser split pages may crop unequal outer margins. The printed two-row
  // frame detector below remains the decisive layout check.
  if(!sourceWidth||!sourceHeight||Math.abs(sourceWidth/sourceHeight-CANONICAL_WIDTH/CANONICAL_HEIGHT)>.12)
    return {status:'review',reason:'图片不是此版式的正向竖页或比例不符'};
  const oriented=await sharp(input).autoOrient().resize(CANONICAL_WIDTH,CANONICAL_HEIGHT,{fit:'fill'}).removeAlpha().png().toBuffer();
  const {data:gray,info}=await sharp(oriented).greyscale().raw().toBuffer({resolveWithObject:true});
  let fit;
  try{fit=detectBorder(gray,info.width,info.height);}
  catch(error){return {status:'review',reason:error.message};}
  const {data:rgb}=await sharp(oriented).raw().toBuffer({resolveWithObject:true});
  const outWidth=fit.separation+8;
  const outHeight=fit.bottom-fit.top;
  const result=Buffer.alloc(outWidth*outHeight*3);
  for(let row=0;row<outHeight;row++){
    const y=fit.top+row;
    const left=fit.x0+fit.slope*(y-500)-4;
    for(let col=0;col<outWidth;col++){
      const x=left+col;
      for(let ch=0;ch<3;ch++)result[(row*outWidth+col)*3+ch]=
        sampleBilinear(rgb,info.width,info.height,x,y,ch);
    }
  }
  const strip=await sharp(result,{raw:{width:outWidth,height:outHeight,channels:3}}).png().toBuffer();
  const mid=fit.mid-fit.top;
  const studentCrop=await sharp(strip).extract({left:0,top:0,width:outWidth,height:mid}).rotate(90).png().toBuffer();
  const classCrop=await sharp(strip).extract({left:0,top:mid,width:outWidth,height:outHeight-mid}).rotate(90).png().toBuffer();
  const {data:studentGray,info:studentInfo}=await sharp(studentCrop).greyscale().raw().toBuffer({resolveWithObject:true});
  const fillCandidate=readFillCandidate({data:studentGray,width:studentInfo.width,height:studentInfo.height});
  const xTop=fit.x0+fit.slope*(fit.top-500)-4;
  const xBottom=fit.x0+fit.slope*(fit.mid-500)-4;
  const x=Math.max(0,Math.min(xTop,xBottom))/CANONICAL_WIDTH;
  const right=Math.min(CANONICAL_WIDTH,Math.max(xTop,xBottom)+outWidth)/CANONICAL_WIDTH;
  return {status:'candidate',templateId:'timed-homework-2026-grade4',
    studentCrop,classCrop,fillCandidate,
    studentBox:{x,y:fit.top/CANONICAL_HEIGHT,w:right-x,h:(fit.mid-fit.top)/CANONICAL_HEIGHT},
    geometry:{...fit,canonicalWidth:CANONICAL_WIDTH,canonicalHeight:CANONICAL_HEIGHT,
      sourceWidth,sourceHeight}};
}
