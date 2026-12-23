import sharp from 'sharp';

// Suggest close-up regions only. A long dark stroke is evidence to inspect, not
// proof that a student drew it or that it earns a point.
export async function timedHorizontalMarkRegions(image,{maxRegions=4}={}){
  const {data,info}=await sharp(image).rotate().greyscale().raw().toBuffer({resolveWithObject:true});
  const {width,height}=info;
  if(width<500||height<650)return [];
  const left=Math.round(width*.07),right=Math.round(width*.93);
  const minRun=Math.max(70,Math.round(width*.075));
  const lastRow=Math.round(height*.64);
  const rows=[];
  for(let y=Math.round(height*.05);y<lastRow;y++){
    let length=0,longest=0,start=0,bestX=0;
    for(let x=left;x<right;x++){
      if(data[y*width+x]<110){
        length++;
        if(length>longest){longest=length;bestX=x-length+1;}
      }else length=0;
    }
    if(longest>=minRun)rows.push({y,x:bestX,length:longest});
  }
  const peaks=[];
  for(const row of rows){
    const previous=peaks.at(-1);
    if(previous&&row.y-previous.lastY<=8){
      previous.lastY=row.y;
      if(row.length>previous.length)Object.assign(previous,{y:row.y,x:row.x,length:row.length});
    }else peaks.push({...row,lastY:row.y});
  }
  const windows=[];
  for(const peak of peaks){
    const top=Math.max(0,peak.y-Math.round(height*.048));
    const bottom=Math.min(lastRow,peak.y+Math.round(height*.048));
    const previous=windows.at(-1);
    if(previous&&top<=previous.bottom){
      previous.bottom=Math.max(previous.bottom,bottom);
      previous.strength=Math.max(previous.strength,peak.length);
      previous.lineCount++;
    }else windows.push({top,bottom,strength:peak.length,lineCount:1});
  }
  return windows.sort((a,b)=>b.strength-a.strength).slice(0,maxRegions)
    .sort((a,b)=>a.top-b.top).map(({top,bottom,strength,lineCount})=>({
      top,height:bottom-top,width,strength,lineCount}));
}
