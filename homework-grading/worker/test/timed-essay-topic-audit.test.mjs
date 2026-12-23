import test from 'node:test';
import assert from 'node:assert/strict';
import {timedEssayTopicAuditTarget,acceptTimedEssayTopicAudit} from '../timed-essay-topic-audit.mjs';
import {compositionRubricForGrade} from '../../server/src/composition-rubric.js';

const rubric={number:'五',isComposition:true,
  answer:'从【栏目一】奇趣幻想或【栏目二】科创未来中任选一个写作。'};
const school={total:40,dimensions:{content:16,structure:8,language:12,handwriting:4}};
const row={sequenceNo:5,questionIndex:0,questionNumber:'五',isComposition:true,
  maxScore:30,awardedScore:23,offTopic:false,basis:'本题为命题作文，叙事完整。'};

test('栏目作文高分但未解释栏目归属时须独立核对题意',()=>{
  const target=timedEssayTopicAuditTarget(row,rubric,school);
  assert.equal(target.cap,18);
  assert.equal(target.questionNumber,'五');
  assert.equal(timedEssayTopicAuditTarget({...row,awardedScore:9},rubric,school),null);
  assert.equal(timedEssayTopicAuditTarget({...row,
    basis:'围绕栏目二的科学实验写作。'},rubric,school),null);
  assert.equal(timedEssayTopicAuditTarget(row,rubric,
    compositionRubricForGrade('四年级')).cap,18);
  assert.equal(timedEssayTopicAuditTarget(row,rubric,{text:'学校上传的作文评分文字'}),null);
});

test('只接受明确栏目归属与有效分数，不接受笼统高分',()=>{
  const target=timedEssayTopicAuditTarget(row,rubric,school);
  const base={sequenceNo:5,questionIndex:0,maxScore:30,studentAnswer:'作文正文'};
  assert.equal(acceptTimedEssayTopicAudit({...base,offTopic:true,awardedScore:9,
    basis:'题意核对：不属于两个栏目，内容项不计分。'},target).offTopic,true);
  assert.equal(acceptTimedEssayTopicAudit({...base,offTopic:false,awardedScore:24,
    basis:'题意核对：符合栏目二，写了科学实验。'},target).offTopic,false);
  assert.equal(acceptTimedEssayTopicAudit({...base,offTopic:false,awardedScore:24,
    basis:'叙事完整。'},target),null);
  assert.equal(acceptTimedEssayTopicAudit({...base,offTopic:true,awardedScore:23,
    basis:'题意核对：不属于两个栏目。'},target),null);
});
