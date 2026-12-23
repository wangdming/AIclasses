import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {timedHorizontalMarkRegions} from '../timed-visual-lines.mjs';

const page=body=>sharp({create:{width:1000,height:1200,channels:3,background:'white'}})
  .composite([{input:Buffer.from(`<svg width="1000" height="1200">${body}</svg>`)}])
  .png().toBuffer();

test('长线段给视觉复核提供局部区域，短印刷笔画不误触发',async()=>{
  const image=await page('<path d="M150 300h320" stroke="black" stroke-width="2"/>'+
    '<path d="M180 420h30" stroke="black" stroke-width="2"/>');
  const regions=await timedHorizontalMarkRegions(image);
  assert.equal(regions.length,1);
  assert.ok(regions[0].top<300&&regions[0].top+regions[0].height>300);
});

test('没有长线段时不提供视觉证据',async()=>{
  assert.deepEqual(await timedHorizontalMarkRegions(await page('')),[]);
});
