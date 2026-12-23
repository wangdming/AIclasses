import test from 'node:test';
import assert from 'node:assert/strict';
import {validDraftPolish} from '../src/draft-polish-validation.js';
import {hasRequiredCompositionNotes} from '../src/composition-notes.js';

test('润色说明必须落实在正文，不能只列修改计划',()=>{
  const original='早晨，我走进教室。'.repeat(15);
  const polished=original.replace('早晨，我走进教室。','清晨，我走进教室。');
  assert.equal(validDraftPolish(original,original,['早晨→清晨','走进→进入']),false);
  assert.equal(validDraftPolish(original,polished,['早晨→清晨','走进→进入']),false);
  const tiny=polished.replace('走进教室','进入教室');
  assert.equal(validDraftPolish(original,tiny,['早晨→清晨','走进教室→进入教室']),false);
  const improved=original.replace('早晨，我走进教室。','清晨，我快步走进教室，心里想着今天的学习。')
    .replace('早晨，我走进教室。','早晨，我走进教室，发现同学们都已经到齐。');
  assert.equal(validDraftPolish(original,improved,[
    '早晨，我走进教室。→清晨，我快步走进教室，心里想着今天的学习。',
    '早晨，我走进教室。→早晨，我走进教室，发现同学们都已经到齐。'
  ]),true);
});

test('作文自动审核需每篇 2—5 条，含亮点和建议及准确位置',()=>{
  const notes=['亮点','亮点','建议','建议'].map((category,index)=>({page:1,note:`评语${index}`,quote:`原文${index}`,category,anchor:{x:0.1,y:0.1+index*0.2,w:0.1,h:0.02}}));
  assert.equal(hasRequiredCompositionNotes(notes,1),true);
  assert.equal(hasRequiredCompositionNotes([notes[0],notes[2]],1),true);
  assert.equal(hasRequiredCompositionNotes([notes[0]],1),false);
  assert.equal(hasRequiredCompositionNotes([...notes,{...notes[0],category:'错字',anchor:{x:.6,y:.9,w:.04,h:.02}}],1),true);
  assert.equal(hasRequiredCompositionNotes([...notes,{...notes[0],category:'错字',anchor:{x:.6,y:.9,w:.04,h:.02}},{...notes[0],category:'病句',anchor:{x:.7,y:.9,w:.04,h:.02}}],1),false);
  assert.equal(hasRequiredCompositionNotes(notes.map((note,index)=>index===3?{...note,anchor:notes[0].anchor}:note),1),false);
  assert.equal(hasRequiredCompositionNotes(notes.map((note,index)=>index<2?{...note,category:'错字'}:note),1),false);
  assert.equal(hasRequiredCompositionNotes(notes.map((note,index)=>index===3?{...note,anchor:null}:note),1),false);
});
