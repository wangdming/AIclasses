export function sidewaysCompositionRotation(scoreMark){
  const box=scoreMark?.titleAnchor;
  if(!box||!['x','y','w','h'].every(key=>Number.isFinite(box[key]))||box.h<=box.w*1.35)return 0;
  const center=box.x+box.w/2;
  return center>.6?90:center<.4?-90:0;
}

const backPoint=(x,y,rotation)=>rotation===90?{x:1-y,y:x}:{x:y,y:1-x};
const backBox=(box,rotation)=>{
  if(!box||!['x','y','w','h'].every(key=>Number.isFinite(box[key])))return box;
  return rotation===90?
    {x:1-box.y-box.h,y:box.x,w:box.h,h:box.w}:
    {x:box.y,y:1-box.x-box.w,w:box.h,h:box.w};
};

export function restoreSidewaysCompositionResult(result,rotation){
  if(rotation!==90&&rotation!==-90)return result;
  const scoreMark=result.scoreMark;
  return {...result,
    annotations:result.annotations?.map(note=>({...note,anchor:backBox(note.anchor,rotation)})),
    scoreMark:scoreMark?{
      ...scoreMark,...backPoint(scoreMark.x,scoreMark.y,rotation),
      rotation:scoreMark.rotation+rotation,
      titleAnchor:backBox(scoreMark.titleAnchor,rotation)
    }:null};
}
