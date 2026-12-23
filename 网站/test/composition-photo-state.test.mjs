import test from 'node:test';
import assert from 'node:assert/strict';
import {loadCompositionPhoto} from '../src/grading/composition-photo-state.js';

function card(decode=async()=>{}){
  const img={hidden:false,src:'',decode,removeAttribute(name){if(name==='src')this.src='';}};
  const state={hidden:true,textContent:''};
  return {img,state};
}

test('加载期间只显示加载中，解码完成才显示缩略图',async()=>{
  const {img,state}=card();let resolve;
  const work=loadCompositionPhoto({img,state,load:()=>new Promise(done=>{resolve=done;})});
  assert.equal(img.hidden,true);assert.equal(state.textContent,'加载中');assert.equal(state.hidden,false);
  resolve('blob:thumbnail');await work;
  assert.equal(img.src,'blob:thumbnail');assert.equal(img.hidden,false);assert.equal(state.hidden,true);
});

test('原图不存在或图片损坏时显示丢失，不显示破图图标',async()=>{
  for(const load of [async()=>{throw new Error('404');},async()=> 'blob:broken']){
    const {img,state}=card(async()=>{throw new Error('decode failed');});
    await loadCompositionPhoto({img,state,load});
    assert.equal(img.hidden,true);assert.equal(img.src,'');assert.equal(state.textContent,'丢失');
  }
});
