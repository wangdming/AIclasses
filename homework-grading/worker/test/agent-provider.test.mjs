import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {agents,runAgentTask} from '../agent-provider.mjs';

const schema={type:'object',additionalProperties:false,required:['answer'],
  properties:{answer:{type:'string'}}};

test('五个国产 Agent 使用固定端点、真实图片类型，并校验返回结构与用量',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'agent-provider-test-'));
  try{
    const image=path.join(dir,'digit.png');
    await sharp({create:{width:20,height:20,channels:3,background:'white'}}).png().toFile(image);
    for(const agentId of Object.keys(agents)){
      let called=false;
      const fetcher=async(url,options)=>{
        called=true;
        assert.equal(url,agents[agentId].endpoint);
        const body=JSON.parse(options.body);
        assert.equal(body.model,agents[agentId].model);
        if(agentId==='qwen38_flash'){
          assert.deepEqual(body.response_format,{type:'json_schema',json_schema:{
            name:'agent_result',strict:true,schema}});
        }else assert.equal(body.response_format,undefined);
        assert.match(body.messages[0].content[1].image_url.url,/^data:image\/png;base64,/);
        return new Response(JSON.stringify({model:body.model,choices:[{finish_reason:'stop',
          message:{content:'{"answer":"7"}'}}],usage:{prompt_tokens:42,completion_tokens:5}}),{status:200});
      };
      const result=await runAgentTask({agentId,apiKey:'x'.repeat(30),images:[image],
        instructions:'读出数字',outputContract:schema,fetcher});
      assert.equal(called,true);
      assert.equal(result.data.answer,'7');
      assert.deepEqual(result.usage,{inputTokens:42,cachedInputTokens:null,outputTokens:5});
    }
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('豆包限时作业可在 API 请求中启用严格 JSON Schema',async()=>{
  const fetcher=async(_url,options)=>{
    const body=JSON.parse(options.body);
    assert.deepEqual(body.response_format,{type:'json_schema',json_schema:{
      name:'timed_homework',strict:true,schema}});
    return new Response(JSON.stringify({choices:[{finish_reason:'stop',
      message:{content:'{"answer":"7"}'}}]}),{status:200});
  };
  const result=await runAgentTask({agentId:'doubao_seed_evolving',apiKey:'x'.repeat(30),
    instructions:'测试',outputContract:schema,structuredOutputName:'timed_homework',fetcher});
  assert.equal(result.data.answer,'7');
});

test('豆包作文评分完整契约可在 API 请求中启用严格 JSON Schema',async()=>{
  const contract=JSON.parse(await fs.readFile(new URL('../composition-score-v6.schema.json',import.meta.url),'utf8'));
  const data={scores:{content:12,structure:6,language:9,handwriting:3},total:30,
    overallComment:'示例总评',annotations:[
      {page:1,note:'示例亮点',quote:'',category:'亮点',anchor:{x:.1,y:.2,w:.05,h:.04}},
      {page:1,note:'示例建议',quote:'',category:'建议',anchor:{x:.2,y:.4,w:.05,h:.04}}]};
  const fetcher=async(_url,options)=>{
    const body=JSON.parse(options.body);
    assert.deepEqual(body.response_format,{type:'json_schema',json_schema:{
      name:'composition_score',strict:true,schema:contract}});
    return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(data)}}]}),{status:200});
  };
  const result=await runAgentTask({agentId:'doubao_seed_evolving',apiKey:'x'.repeat(30),
    instructions:'评分',outputContract:contract,structuredOutputName:'composition_score',fetcher});
  assert.deepEqual(result.data,data);
});

test('单页补识别使用独立的严格输出结构',async()=>{
  const contract=JSON.parse(await fs.readFile(new URL('../timed-homework-page.schema.json',import.meta.url),'utf8'));
  const result={sequenceNo:2,paperTitle:'',printedPage:2,printedTotal:7,unreadable:false,missing:false,
    questions:[{number:'二、1',prompt:'题意',studentAnswer:'答案',visiblePoints:'',uncertainty:''}],qualityIssues:[]};
  const fetcher=async(_url,options)=>{
    const body=JSON.parse(options.body);
    assert.equal(body.response_format.json_schema.name,'timed_homework_page');
    assert.deepEqual(body.response_format.json_schema.schema,contract);
    return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(result)}}]}),{status:200});
  };
  const output=await runAgentTask({agentId:'doubao_seed_evolving',apiKey:'x'.repeat(30),
    instructions:'识别本页',outputContract:contract,structuredOutputName:'timed_homework_page',fetcher});
  assert.deepEqual(output.data.questions,result.questions);
});

test('格式错误拒绝进入业务结果，错误不包含原文或凭据',async()=>{
  const fetcher=async()=>new Response(JSON.stringify({choices:[{message:{content:'{"answer":8}'}}],
    usage:{prompt_tokens:5,completion_tokens:2}}),{status:200});
  await assert.rejects(runAgentTask({agentId:'doubao_seed_evolving',apiKey:'secret'.repeat(5),
    instructions:'测试',outputContract:schema,fetcher}),error=>{
    assert.equal(error.code,'invalid_output');
    assert.doesNotMatch(error.message,/secret|answer/);
    assert.equal(error.usage.inputTokens,5);
    return true;
  });
});

test('豆包欠费错误给出明确提示，不暴露服务商响应内容',async()=>{
  const fetcher=async()=>new Response(JSON.stringify({error:{code:'AccountOverdueError',
    message:'sensitive-provider-details'}}),{status:403});
  await assert.rejects(runAgentTask({agentId:'doubao_seed_evolving',apiKey:'secret'.repeat(5),
    instructions:'测试',outputContract:schema,fetcher}),error=>{
    assert.equal(error.code,'auth');
    assert.equal(error.status,403);
    assert.equal(error.message,'豆包服务账户欠费，暂无法处理；请联系平台管理员');
    assert.doesNotMatch(error.message,/secret|sensitive-provider-details/);
    return true;
  });
});

test('相同规范解码42次复用一个校验器，淘汰后不保留无界 Ajv 引用',async()=>{
  const {contractCache}=await import('../agent-provider.mjs');
  const cache=contractCache(2),check=cache.compile({type:'number'});
  for(let i=0;i<42;i++)assert.equal(cache.compile({type:'number'}),check);
  assert.equal(cache.size,1);
  assert.throws(()=>cache.compile({type:'invalid'}));
  assert.equal(cache.size,1);
  assert.equal(cache.compile({type:'string'})(2),false);
  assert.equal(cache.compile({type:'boolean'})(true),true);
  assert.equal(cache.size,2);
  assert.notEqual(cache.compile({type:'number'}),check);
});

test('千问 Flash 使用原百炼端点和凭据，关闭思考并按任务严格约束输出',async()=>{
  const agentId='qwen38_flash';
  assert.equal(agents[agentId].keyFileEnv,agents.qwen4_max.keyFileEnv);
  assert.equal(agents[agentId].endpoint,agents.qwen4_max.endpoint);
  assert.equal(agents.qwen4_max.model,'qwen4-max');
  const {markContract}=await import('../timed-mark-budget.mjs');
  const outputContract=markContract([{questionIndex:2}]);
  const reply={marks:[{questionIndex:2,x:.1,y:.2,w:.1,h:.05,confidence:.91,correctAnswer:'A'}]};
  const run=content=>runAgentTask({agentId,apiKey:'x'.repeat(24),instructions:'合成题定位',
    outputContract,structuredOutputName:'timed_answer_marks_v3',maxTokens:2048,
    fetcher:async(url,options)=>{
      const body=JSON.parse(options.body);
      assert.equal(url,'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
      assert.equal(body.model,'qwen3.8-flash');
      assert.equal(body.enable_thinking,false);
      assert.equal(body.thinking,undefined);
      assert.equal(body.max_tokens,2048);
      assert.deepEqual(body.response_format,{type:'json_schema',json_schema:{
        name:'timed_answer_marks_v3',strict:true,schema:outputContract}});
      return new Response(JSON.stringify({model:body.model,choices:[{finish_reason:'stop',
        message:{content}}]}));
    }});
  assert.deepEqual((await run(JSON.stringify(reply))).data,reply);
  reply.marks[0].questionIndex=3;
  await assert.rejects(run(JSON.stringify(reply)),{code:'invalid_output'});
  await assert.rejects(run('说明文字'),{code:'invalid_output'});
});

test('Flash 拒绝截断、无效结构和鉴权错误，不调其他模型',async()=>{
  for(const [status,finish,code] of [[200,'length','invalid_output'],[403,'stop','auth'],[429,'stop','rate_limit']]){
    let calls=0;
    await assert.rejects(runAgentTask({agentId:'qwen38_flash',apiKey:'x'.repeat(30),
      instructions:'合成测试',outputContract:schema,fetcher:async()=>{
        calls++;
        return new Response(JSON.stringify({choices:[{finish_reason:finish,message:{content:'{"answer":"7"}'}}]}),{status});
      }}),{code});
    assert.equal(calls,1);
  }
});

test('千问底稿多图请求显式标明图片序号，保留结构、非思考模式及其他任务输入',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sheet-labels-'));
  try{
    const file=path.join(dir,'blank.png');
    await sharp({create:{width:32,height:32,channels:3,background:'white'}}).png().toFile(file);
    for(const [agentId,task,n] of [['qwen38_flash','timed_photo_assignments',5],
      ['qwen38_flash','timed_sheet_ids_v1',5],['qwen38_flash','timed_rubric',5],
      ['qwen38_flash','timed_scoring',3],['doubao_seed_evolving','timed_rubric',3]]){
      let body;
      await runAgentTask({agentId,apiKey:'z'.repeat(24),images:[file,file],instructions:'按图核对',
        outputContract:schema,structuredOutputName:task,fetcher:async(_,o)=>{
          body=JSON.parse(o.body);
          return new Response(JSON.stringify({model:body.model,choices:[{finish_reason:'stop',
            message:{content:'{"answer":"7"}'}}]}),{status:200});
        }});
      const content=body.messages[0].content;
      assert.equal(content.length,n);
      if(n===5){
        assert.equal(body.enable_thinking,false);assert.equal(body.response_format.json_schema.strict,true);
        assert.match(content[1].text,/图片 1 \/ 2/);assert.match(content[3].text,/图片 2 \/ 2/);
        assert.equal(content[2].image_url.detail,'high');
      }
    }
  }finally{await fs.rm(dir,{force:true,recursive:true});}
});
