import {manualGlyph,glyphSvg} from './answer-ink.js';
export const markKinds=new Set(['wave','line','double','circle','check','partial','cross','caret','strike','pen']);
const round=n=>Math.round(n*100000)/100000;
export function cleanMark(value){
  if(!value||!markKinds.has(value.kind))throw new Error('标记类型无效');
  const geometry={};
  if(value.kind==='pen'){
    const input=value.geometry?.points;
    if(!Array.isArray(input)||input.length<1||input.length>1200)throw new Error('笔迹点数无效（每笔最多 1200 点）');
    geometry.points=input.map(point=>{
      if(!Array.isArray(point)||point.length!==2)throw new Error('笔迹坐标无效');
      return point.map(raw=>{const n=Number(raw);if(!Number.isFinite(n)||n<0||n>1)throw new Error('笔迹须在照片范围内');return round(n);});
    });
    const size=Number(value.geometry?.size);
    if(!Number.isFinite(size)||size<.001||size>.03)throw new Error('画笔粗细无效');
    geometry.size=round(size);
    [geometry.x1,geometry.y1]=geometry.points[0];
    [geometry.x2,geometry.y2]=geometry.points[geometry.points.length-1];
  }else{
    for(const key of ['x1','y1','x2','y2']){
      const n=Number(value.geometry?.[key]);
      if(!Number.isFinite(n)||n<0||n>1)throw new Error('标记位置须在照片范围内');
      geometry[key]=round(n);
    }
    if(Math.hypot(geometry.x2-geometry.x1,geometry.y2-geometry.y1)<.004)throw new Error('请拖出至少几个像素的标记');
  }
  const color=String(value.color||'#d94e4c').toLowerCase();
  if(!/^#[0-9a-f]{6}$/.test(color))throw new Error('标记颜色无效');
  return {kind:value.kind,geometry,color};
}
export function rotateMark(geometry,direction){
  const point=(x,y)=>direction==='cw'?[1-y,x]:[y,1-x];
  const [x1,y1]=point(geometry.x1,geometry.y1),[x2,y2]=point(geometry.x2,geometry.y2);
  const result=Object.fromEntries(Object.entries({x1,y1,x2,y2}).map(([k,v])=>[k,round(v)]));
  if(Array.isArray(geometry.points)){
    result.points=geometry.points.map(([x,y])=>point(x,y).map(round));
    result.size=geometry.size;
  }
  return result;
}
export function markShapes(mark,width,height,offsetX=0,offsetY=0){
  const {kind,geometry:g,color}=mark;
  const x1=offsetX+g.x1*width,y1=offsetY+g.y1*height,x2=offsetX+g.x2*width,y2=offsetY+g.y2*height;
  const dx=x2-x1,dy=y2-y1,length=Math.hypot(dx,dy),nx=-dy/length,ny=dx/length;
  const stroke=Math.max(2.4,Math.min(4.2,width/410));
  const path=d=>`<path d="${d}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const line=(ax,ay,bx,by)=>path(`M ${ax} ${ay} L ${bx} ${by}`);
  if(kind==='pen'){
    const points=g.points.map(([x,y])=>[offsetX+x*width,offsetY+y*height]);
    const first=points[0],d=`M ${first[0]} ${first[1]} `+(points.length===1?`L ${first[0]+.01} ${first[1]}`:points.slice(1).map(([x,y])=>`L ${x} ${y}`).join(' '));
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${Math.max(1,g.size*Math.min(width,height))}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  if(kind==='line'||kind==='strike')return line(x1,y1,x2,y2);
  if(kind==='double')return line(x1-3*nx,y1-3*ny,x2-3*nx,y2-3*ny)+line(x1+3*nx,y1+3*ny,x2+3*nx,y2+3*ny);
  if(kind==='wave'){
    const steps=Math.max(12,Math.ceil(length/3)),amp=Math.max(3,Math.min(5,width/270)),period=Math.max(12,Math.min(18,width/85));
    let d=`M ${x1} ${y1}`;
    for(let i=1;i<=steps;i++){const t=i/steps,a=Math.sin(t*length/period*2*Math.PI)*amp;d+=` L ${x1+dx*t+nx*a} ${y1+dy*t+ny*a}`;}
    return path(d);
  }
  const left=Math.min(x1,x2),right=Math.max(x1,x2),top=Math.min(y1,y2),bottom=Math.max(y1,y2);
  const w=right-left,h=bottom-top;
  if(kind==='circle')return `<ellipse cx="${(left+right)/2}" cy="${(top+bottom)/2}" rx="${Math.max(3,w/2)}" ry="${Math.max(3,h/2)}" fill="none" stroke="${color}" stroke-width="${stroke}"/>`;
  const glyph=manualGlyph(kind,left,top,w,h);
  if(glyph)return glyphSvg(glyph);
  return path(`M ${left} ${bottom} L ${left+w*.5} ${top} L ${right} ${bottom}`);
}
