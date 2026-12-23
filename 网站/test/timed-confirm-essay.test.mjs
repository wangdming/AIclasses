import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
function fixture(score,canConfirmOmission){
  const els={},$=id=>els[id]??={parentElement:{},value:'',focus(){},reset(){},append(){},
    replaceChildren(){},showModal(){},close(){}};
  const sent=[];
  const state={manual:{batch:{},pending:[{}],original:{awardedScore:score},
    current:{canConfirmOmission,maxScore:30,questionNumber:'五'}}};
  const code=source.slice(source.indexOf('  function setupManual()'),source.indexOf('  function paintFeedback('));
  new Function('english','$','state','node','displayBasis','api',code+';setupManual();')(false,$,state,()=>({append(){}}),t=>t,
    async(path,method,body)=>{sent.push(body);throw Error('stop after capture');});
  $('timed-manual-open').onclick();
  return {sent,get:id=>$('timed-manual-'+id),submit:()=>$('timed-manual-form').onsubmit({preventDefault(){}})};
}
test('采用建议分保留教师说明，空分不显示，不自动提交',async()=>{
  for(const score of [0,1.5]){
    const {get,sent}=fixture(score,false);
    assert.equal(get('use').hidden,false);
    get('use').onclick();assert.equal(get('score').value,String(score));
    get('text').value='已核对';get('use').onclick();
    assert.equal(get('text').value,'已核对');assert.equal(sent.length,0);
  }
  assert.equal(fixture(null,false).get('use').hidden,true);
});
test('确认未交需勾选与提交，非零时拒绝，保留确认内容便于重试',async()=>{
  const {get,sent,submit}=fixture(0,true);
  assert.ok(get('use').hidden);assert.equal(get('omission').parentElement.hidden,false);
  get('omission').checked=true;get('omission').onchange();assert.equal(sent.length,0);
  get('score').value='2';await submit();assert.equal(sent.length,0);
  get('score').value='0';await submit();assert.equal(sent[0].essayOmitted,true);
  assert.ok(get('omission').checked);assert.equal(get('omission').disabled,false);
});
