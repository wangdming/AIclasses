import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {parseCompositionPhotoRotation,orientCompositionPhoto} from '../composition-photo-orientation.mjs';

test('纸面方向检测只接受可信的 90 度转向',()=>{
  assert.equal(parseCompositionPhotoRotation('Orientation confidence: 3.81\nRotate: 270'),90);
  assert.equal(parseCompositionPhotoRotation('Orientation confidence: 2.31\nRotate: 90'),-90);
  assert.equal(parseCompositionPhotoRotation('Orientation confidence: 1.99\nRotate: 270'),0);
  assert.equal(parseCompositionPhotoRotation('Orientation confidence: 8.4\nRotate: 0'),0);
});

test('横向照片按纸面旋正，竖向照片和无可靠方向的照片保持原样',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'composition-orient-test-'));
  try{
    const landscape=path.join(dir,'landscape.png'),portrait=path.join(dir,'portrait.png');
    await sharp({create:{width:300,height:180,channels:3,background:'#fff'}}).png().toFile(landscape);
    await sharp({create:{width:180,height:300,channels:3,background:'#fff'}}).png().toFile(portrait);
    const osd=()=>({status:0,stdout:'Orientation confidence: 3.81\nRotate: 270'});
    const corrected=await orientCompositionPhoto(landscape,dir,'one',{platform:'linux',run:osd});
    assert.equal(corrected.rotation,90);
    assert.deepEqual([(await sharp(corrected.file).metadata()).width,(await sharp(corrected.file).metadata()).height],[180,300]);
    assert.deepEqual(await orientCompositionPhoto(portrait,dir,'two',{platform:'linux',run:osd}),{file:portrait,rotation:0});
    assert.deepEqual(await orientCompositionPhoto(landscape,dir,'three',{platform:'linux',run:()=>({status:1})}),{file:landscape,rotation:0});
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
