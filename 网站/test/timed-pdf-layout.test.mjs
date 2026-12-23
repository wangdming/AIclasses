import test from 'node:test';
import assert from 'node:assert/strict';
import {timedPdfRegions} from '../src/grading/timed-pdf-layout.js';
import fs from 'node:fs/promises';

function sample(width,height,rects){
  const data=new Uint8ClampedArray(width*height*4);
  data.fill(255);
  for(const [left,top,right,bottom] of rects)
    for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
      const offset=(y*width+x)*4;
      data[offset]=data[offset+1]=data[offset+2]=30;
    }
  return {data,width,height};
}

test('一张 PDF 页内的两张原试卷页按左右拆成两张照片',()=>{
  const regions=timedPdfRegions(sample(200,280,[[15,80,92,190],[108,80,185,190]]),
    2000,2800);
  assert.equal(regions.length,2);
  assert.ok(regions[0].left+regions[0].width<=regions[1].left);
  assert.ok(regions.every(region=>region.width>700&&region.height>1000));
});

test('中缝有少量笔迹时仍识别为双页',()=>{
  const regions=timedPdfRegions(sample(200,280,[[15,80,92,190],[108,80,185,190],
    [98,110,103,115]]),2000,2800);
  assert.equal(regions.length,2);
});

test('三栏扫描页按印刷分隔线拆为三张作业',()=>{
  const page=sample(240,320,[]);
  const dot=(x,y)=>{const offset=(y*page.width+x)*4;
    page.data[offset]=page.data[offset+1]=page.data[offset+2]=30;};
  for(const left of [20,78,136])for(let y=90;y<210;y+=7)
    for(let x=left;x<left+49;x++)dot(x,y);
  for(const x of [75,133])for(let y=90;y<210;y+=3)dot(x,y);
  // Dense writing beside the printed gutter is darker in total, but the
  // narrow gutter line has much stronger contrast to its neighboring columns.
  for(let x=82;x<91;x++)for(let y=100;y<190;y++)dot(x,y);
  const regions=timedPdfRegions(page,2400,3200);
  assert.equal(regions.length,3);
  assert.ok(regions.every(region=>!region.rotation));
  assert.ok(regions[0].left<regions[1].left&&regions[1].left<regions[2].left);
  assert.ok(regions[0].left+regions[0].width<=770);
  assert.equal(timedPdfRegions(page,2400,3200,{requireTripleGutters:true}).length,3);
});

test('略弯曲的点状黑线与越线笔迹仍支持三栏',()=>{
  const page=sample(240,320,[]);
  const dot=(x,y)=>{const offset=(y*page.width+x)*4;
    page.data[offset]=page.data[offset+1]=page.data[offset+2]=30;};
  for(const left of [20,80,140])for(let y=90;y<210;y+=7)
    for(let x=left;x<left+48;x++)dot(x,y);
  for(let y=90;y<210;y++){
    if(y%5===0)continue;
    const bend=Math.round(2*Math.sin(y/18));
    for(const x of [76+bend,136+bend])dot(x,y);
  }
  for(let x=69;x<98;x++)dot(x,155);
  for(let x=130;x<155;x++)dot(x,176);
  assert.equal(timedPdfRegions(page,2400,3200,{requireTripleGutters:true}).length,3);
});

test('双页内部的表格竖线不当作三栏分隔线',()=>{
  const page=sample(240,320,[]);
  const dot=(x,y)=>{const offset=(y*page.width+x)*4;
    page.data[offset]=page.data[offset+1]=page.data[offset+2]=30;};
  for(let y=80;y<230;y+=8)for(const [left,right] of [[18,112],[130,224]])
    for(let x=left;x<right;x+=3)dot(x,y);
  for(const x of [80,160])for(let y=90;y<220;y++)dot(x,y);
  assert.equal(timedPdfRegions(page,2400,3200).length,3);
  assert.equal(timedPdfRegions(page,2400,3200,{requireTripleGutters:true}).length,2);
});

test('横置的三栏扫描页按上下三段裁切并旋正',()=>{
  const page=sample(200,280,[]);
  const dot=(x,y)=>{const offset=(y*page.width+x)*4;
    page.data[offset]=page.data[offset+1]=page.data[offset+2]=30;};
  for(const top of [20,101,182])for(let x=24;x<176;x+=7)
    for(let y=top;y<top+72;y++)dot(x,y);
  for(const y of [97,178])for(let x=24;x<176;x+=3)dot(x,y);
  const regions=timedPdfRegions(page,2000,2800);
  assert.equal(regions.length,3);
  assert.ok(regions.every(region=>region.rotation===270));
  assert.ok(regions[0].top<regions[1].top&&regions[1].top<regions[2].top);
  assert.equal(timedPdfRegions(page,2000,2800,{requireTripleGutters:true}).length,3);
});

test('已确认双页 PDF 中竖排的两张横置试卷页按上下拆分并旋正',()=>{
  const data=sample(200,280,[[15,30,182,126],[15,154,182,252]]);
  const regions=timedPdfRegions(data,2000,2800,{allowRotatedStacks:true});
  assert.equal(regions.length,2);
  assert.ok(regions.every(region=>region.rotation===270));
  assert.ok(regions[0].top+regions[0].height<=regions[1].top);
  assert.equal(timedPdfRegions(data,2000,2800).length,1);
});

test('单张竖版试卷页与横版单页不被误拆',()=>{
  assert.equal(timedPdfRegions(sample(200,280,[[18,32,182,252]]),2000,2800).length,1);
  assert.equal(timedPdfRegions(sample(280,200,[[20,52,260,148]]),2800,2000).length,1);
});

test('空白页保留整页，不凭噪点拆分',()=>{
  const regions=timedPdfRegions(sample(200,280,[[5,5,6,6]]),2000,2800);
  assert.deepEqual(regions,[{left:0,top:0,width:2000,height:2800}]);
});

test('浏览器拆页保留 PDF 来源方向，不按单个印刷图形擅自旋转或逆序',async()=>{
  const source=await fs.readFile(new URL('../src/grading/composition-pdf.js',import.meta.url),'utf8');
  const start=source.indexOf('export async function prepareTimedHomeworkPdf');
  const end=source.indexOf('export async function prepareCompositionPdf',start);
  const conversion=source.slice(start,end);
  assert.ok(start>=0&&end>start);
  assert.doesNotMatch(conversion,/timedPdfOrientation|rotation===180|pageFiles\.reverse\(\)/);
  assert.match(conversion,/region\.rotation/,'仅保留版面上下排布所需的直角旋转');
});
