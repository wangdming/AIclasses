import sharp from 'sharp';
import {rotateTimedViewAnchor} from '../server/src/answer-ink.js';
import {validAnchor,timedQuestionKey} from '../server/src/answer-ink.js';

// Project a validated, normalized blank region through the measured homography.
export function projectAnswerZones(layout,page,{width,height}){
  const form=layout?.pages?.[page?.printedPage-1];
  const paired=page?.method==='verified_spread'&&page.panelMatrices?.length===2&&page.proof?.length===2&&
    page.panelMatrices.every(m=>Array.isArray(m)&&m.length===3&&m.every(r=>Array.isArray(r)&&r.length===3&&r.every(Number.isFinite)))&&
    page.proof.every(row=>Array.isArray(row)&&row.length===4&&row.every(Number.isFinite)&&
      row[0]>=20&&row[1]>=.04&&row[2]>=.65&&row[3]>=.15&&(row[1]>=.07||row[2]>=.85&&row[3]>=.30));
  if(!form||form.printedPage!==page.printedPage||(!paired&&(!/^verified_orb(?:_|$)/.test(page.method)||
    !(page.inliers>=40&&page.inlierRatio>=.25&&page.coverage>=.3))))return null;
  const {sourceScale:s,templateSize:size,templateToPhoto:m}=page;
  if(!(width>0&&height>0&&s>0&&size?.length===2&&size.every(v=>Number.isFinite(v)&&v>0)&&
    m?.length===3&&m.every(r=>r?.length===3&&r.every(Number.isFinite))))return null;
  function point(u,v,panel){
    const a=u*size[0],b=v*size[1];
    const [x,y,z]=(paired?page.panelMatrices[panel]:m).map(([i,j,k])=>i*a+j*b+k);
    return [x/z/Math.round(width*s),y/z/Math.round(height*s)];
  }
  const zones={};
  for(const {number,areas:boxes,stem,kind} of form.questions){
    const key=timedQuestionKey(number);
    const projected=[];
    for(const {x:u,y:v,w,h,panel,partial} of boxes){
      // Panel identity is geometric. Do not let an erroneous column label
      // apply the other half's transform or project a box across the seam.
      if(paired&&(panel!==0&&panel!==1||u<panel/2||u+w>(panel+1)/2))continue;
      const corners=[point(u,v,panel),point(u+w,v,panel),point(u+w,v+h,panel),point(u,v+h,panel)];
      const xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1]);
      const x=Math.min(...xs),y=Math.min(...ys);
      const box={x,y,panel,...(partial?{partial:true}:{}),w:Math.max(...xs)-x,h:Math.max(...ys)-y};
      if(validAnchor(box)&&box.w*box.h<.08&&box.w*box.h>.00004)projected.push(box);
    }
    if(projected.length&&projected.length===boxes.length){
      if(new Set(projected.map(b=>b.panel)).size>1)for(const b of projected)b.continuation=true;
      if(!projected.some(b=>b.partial)&&projected.length>1&&kind==='written'&&/填空|填入|填上|看拼音|写词语|补充完整|写汉字|写字词/.test(stem||'')&&
        !/仿写|仿照|改写|写句|语段|短文/.test(stem))for(const [i,b] of projected.entries())b.slot=i+1;
      zones[key]=projected;
    }
  }
  return Object.keys(zones).length?zones:null;
}

// A form may give only the rule under a handwritten line, or the lower
// half of each parenthesis. Search once in upright coordinates. Never infer
// the answer/score, move a teacher box or borrow another row's ink.
function recoverRows(zones,questions,degrees,data,width,height){
  const upright=b=>rotateTimedViewAnchor(b,degrees);
  const overlap=(a,b)=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;
  for(const [key,boxes] of Object.entries(zones)){
    if(boxes.length<2||boxes.length>12||boxes.some(b=>b.calibrated||b.partial||b.slot||b.inkPixels))continue;
    const matches=questions.filter(q=>timedQuestionKey(q.number)===key);
    const q=matches[0];
    if(matches.length!==1||q.continuesNextSheet||!['written','graphic'].includes(q.kind))continue;
    const judgment=/判断.{0,16}(?:正误|对错|是否正确)|对的.{0,12}错的/.test(q.stem);
    const continuation=!judgment&&q.kind==='written'&&q.crossColumn;
    if(!judgment&&!continuation)continue;
    const rows=boxes.map(b=>({b,a:upright(b)}));
    const other=Object.entries(zones).filter(([k])=>k!==key).flatMap(([,v])=>v.map(upright));
    const hits=[];
    for(const {a,b} of rows){
      const same=rows.filter(r=>r.b!==b&&r.a.panel===a.panel&&
        Math.min(r.a.x+r.a.w,a.x+a.w)-Math.max(a.x,r.a.x)>.65*Math.max(a.w,r.a.w));
      if(!same.length||a.h>.04||(judgment?a.w>.09:a.w<.11||a.h>.025))continue;
      const pitch=Math.min(...same.map(r=>Math.abs(r.a.y-a.y)));
      if(pitch<a.h*1.2||pitch>.065)continue;
      // The rule itself can have a long blue fringe after registration.
      // Stop at the previous line, and discard broad horizontal strokes.
      const above=same.filter(r=>r.a.y<a.y);
      const rise=judgment?Math.min(.012,pitch*.43,a.h):
        Math.min(.025,pitch*.8,...above.map(r=>a.y-r.a.y-r.a.h-1/height));
      if(rise<=0)continue;
      const band={...a,y:a.y-rise,h:a.h+rise};
      if(!validAnchor(band)||other.some(r=>overlap(r,band))||
        rows.some(r=>r.b!==b&&overlap(r.a,band)))continue;
      const left=Math.ceil(a.x*width),right=Math.floor((a.x+a.w)*width);
      const top=Math.ceil(band.y*height),end=Math.floor((band.y+band.h)*height);
      let n=0,x0=right,x1=left,y0=end,y1=top,lines=0;
      for(let y=top;y<end;y++){
        let count=0,first=right,last=left;
        for(let x=left;x<right;x++){
          const i=(y*width+x)*3;
          if(data[i+2]<110||data[i+2]-data[i]<72||data[i+2]-data[i+1]<44)continue;
          count++;first=Math.min(x,first);last=x;
        }
        if(continuation&&count>.45*(right-left))continue;
        if(count){x0=Math.min(first,x0);x1=Math.max(last,x1);n+=count;y0=Math.min(y0,y);y1=y;lines++;}
      }
      if(continuation){
        if(n<Math.max(30,.012*(right-left)*(end-top))||lines<6||y1-y0<5||
          x1-x0<14||y0>=Math.floor(a.y*height)-2||lines<.55*(y1-y0+1))continue;
      }else if(n<12||n>(right-left)*(end-top)*.4||lines<5||x1-x0<4||y1-y0<4||
        lines<.65*(y1-y0+1)||x1-x0>1.95*(y1-y0)||x1-x0>.8*(right-left))continue;
      hits.push({b,band,n});
    }
    // A single isolated stroke above the box could belong to printed text.
    if(judgment&&hits.length<2)continue;
    for(const {b,band,n} of hits){
      Object.assign(b,rotateTimedViewAnchor(band,(360-degrees)%360),{inkPixels:n,inkRecovery:judgment?'judgment':'continuation'});
    }
  }
}

// The alignment overlay is upright. Only count compact blue difference pixels
// within independently projected answer spaces. This is never scoring evidence.
export async function locateInk(zones,image,degrees=0,questions=[]){
  const groups=Object.values(zones||{}).filter(a=>a.length>1||a[0]?.calibrated||a[0]?.partial);
  if(!groups.length)return;
  try{
    const {data,info:{width,height}}=await sharp(image,{limitInputPixels:40000000})
      .resize({width:1500,height:1500,fit:'inside',withoutEnlargement:true})
      .removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
    for(const boxes of groups)for(const b of boxes){
      const a=rotateTimedViewAnchor(b,degrees);
      const l=Math.ceil(a.x*width),r=Math.floor((a.x+a.w)*width);
      const t=Math.ceil(a.y*height),bottom=Math.floor((a.y+a.h)*height);
      let n=0,minX=r,maxX=l,minY=bottom,maxY=t;
      for(let y=t;y<bottom;y++)for(let x=l;x<r;x++){
        const i=(y*width+x)*3;
        if(data[i+2]<110||data[i+2]-data[i]<72||data[i+2]-data[i+1]<44)continue;
        n++;minX=Math.min(x,minX);maxX=Math.max(x,maxX);minY=Math.min(y,minY);maxY=Math.max(y,maxY);
      }
      const area=(bottom-t)*(r-l);
      if(n>=Math.max(12,area*.003)&&n<area*.55&&maxX-minX>=4&&maxY-minY>=3)b.inkPixels=n;
    }
    if(questions.length)recoverRows(zones,questions,degrees,data,width,height);
  }catch{} // A failed overlay check cannot change the student's score.
}

// Only unique printed questions on the matching sheet can use teacher boxes.
// Leave reliable automatic anchors unchanged if alignment or ink verification fails.
export async function applyCalibration({boxes,layout,page,photo,image,zones}){
  const form=layout?.pages?.[page.printedPage-1];
  if(!form||!Array.isArray(boxes)||!boxes.length)return {zones};
  const result={...zones},decisions=[];
  const sheet=boxes.filter(b=>b.sheet===page.printedPage);
  for(const key of new Set(sheet.map(b=>timedQuestionKey(b.number)))){
    const hits=form.questions.filter(q=>timedQuestionKey(q.number)===key),q=hits[0];
    const decision={key,state:'unmatched'};decisions.push(decision);
    if(hits.length!==1||q.kind==='essay'||q.continuesNextSheet)continue;
    const areas=sheet.filter(b=>timedQuestionKey(b.number)===key).map(({x,y,w,h})=>({
      x,y,w,h,panel:Math.floor((x+w/2)*form.columns)}));
    const pages=[];pages[page.printedPage-1]={...form,questions:[{...q,areas}]};
    if(areas.some(b=>!validAnchor(b)||b.w*b.h>.08||b.panel>=form.columns||
      (!q.crossColumn&&b.panel!==q.column-1))){decision.state='panel';continue;}
    const projected=projectAnswerZones({pages},page,photo)?.[key];
    if(!projected){decision.state='alignment';continue;}
    for(const b of projected)b.calibrated=true;
    await locateInk({[key]:projected},image,page.orientationDegrees);
    if(!projected.some(b=>b.inkPixels>0)){decision.state='no_ink';continue;}
    if(projected.some(b=>!b.inkPixels))for(const b of projected)delete b.slot;
    result[key]=projected;
    decision.state='verified';
  }
  return {zones:Object.keys(result).length?result:null,decisions};
}
