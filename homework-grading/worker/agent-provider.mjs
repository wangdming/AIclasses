import fs from 'node:fs/promises';
import path from 'node:path';
import Ajv from 'ajv';

// Only endpoints exercised with this project's credentials are selectable.
export const agents=Object.freeze({
  doubao_seed_evolving:{name:'豆包 Seed Evolving',provider:'volcengine',model:'doubao-seed-evolving',
    endpoint:'https://ark.cn-beijing.volces.com/api/v3/chat/completions',keyFileEnv:'AGENT_DOUBAO_API_KEY_FILE'},
  qwen4_max:{name:'千问 Qwen4-Max（阿里云官方）',provider:'alibaba',model:'qwen4-max',
    endpoint:'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',keyFileEnv:'AGENT_QWEN_API_KEY_FILE'},
  qwen38_flash:{name:'千问 Qwen3.8-Flash（阿里云官方）',provider:'alibaba',model:'qwen3.8-flash',
    endpoint:'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',keyFileEnv:'AGENT_QWEN_API_KEY_FILE'},
  tencent_hy4:{name:'腾讯混元 Hy4',provider:'tencent',model:'hy4',
    endpoint:'https://tokenhub.tencentmaas.com/v1/chat/completions',keyFileEnv:'AGENT_TENCENT_API_KEY_FILE'},
  deepseek_flash:{name:'DeepSeek Flash',provider:'deepseek',model:'deepseek-flash',
    endpoint:'https://api.deepseek.com/chat/completions',keyFileEnv:'AGENT_DEEPSEEK_API_KEY_FILE'}
});

// Ajv caches by object identity. Keep a bounded number of independently releasable
// validators keyed by the actual serialized contract, even for newly parsed prompts.
export function contractCache(capacity=32){
  if(!Number.isInteger(capacity)||capacity<1)throw new Error('校验器缓存容量无效');
  const validators=new Map();
  return {get size(){return validators.size;},compile(schema){
    const key=JSON.stringify(schema);
    let check=validators.get(key);
    if(check)validators.delete(key);
    else{
      const ajv=new Ajv({strict:false,allErrors:false,allowUnionTypes:true});
      check=ajv.compile(JSON.parse(key));
      if(validators.size>=capacity)validators.delete(validators.keys().next().value);
    }
    validators.set(key,check);
    return check;
  }};
}
const validator=contractCache();
const error=(code,message,status)=>Object.assign(new Error(message),{code,status});
const positiveInt=value=>Number.isInteger(value)&&value>=0?value:null;

function mime(bytes){
  if(bytes.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff])))return 'image/jpeg';
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return 'image/webp';
  throw error('invalid_image','不支持的图片格式');
}

function normalizeUsage(raw){
  const details=raw?.prompt_tokens_details||{};
  return {inputTokens:positiveInt(raw?.prompt_tokens),
    cachedInputTokens:positiveInt(raw?.prompt_cache_hit_tokens??details.cached_tokens),
    outputTokens:positiveInt(raw?.completion_tokens)};
}

export async function readAgentKey(agentId){
  const agent=agents[agentId];
  if(!agent)throw error('unsupported_model','未配置的 Agent');
  const file=process.env[agent.keyFileEnv];
  if(!file||!path.isAbsolute(file))throw error('auth','Agent 凭据文件未配置');
  const key=(await fs.readFile(file,'utf8')).trim();
  if(key.length<20||/\s/.test(key))throw error('auth','Agent 凭据文件无效');
  return key;
}

// Hold a byte reservation while the encoded request can still be referenced.
// Oversized requests run alone and keep the provider's existing size checks.
const imageBudget=48*1024*1024;
const waiting=[];
let reserved=0;
function wakeImages(){
  while(waiting.length&&reserved+waiting[0].size<=imageBudget){
    const {resolve,size}=waiting.shift();reserved+=size;resolve();
  }
}
export async function withImageBudget(size,run){
  size=Math.min(imageBudget,size);
  if(!size)return run();
  await new Promise(resolve=>{waiting.push({size,resolve});wakeImages();});
  try{return await run();}
  finally{reserved-=size;wakeImages();}
}
export async function runAgentTask(input){
  const images=input.images;
  if(!Array.isArray(images)||!images.length||images.length>100)return executeTask(input);
  let size=0;
  for(const file of images)size+=(await fs.stat(file)).size;
  return withImageBudget(size,()=>executeTask(input));
}
async function executeTask({agentId,apiKey,images=[],instructions,outputContract,
  structuredOutputName=null,maxTokens=8000,timeoutMs=240000,fetcher=fetch}){
  const agent=agents[agentId];
  if(!agent)throw error('unsupported_model','未配置的 Agent');
  if(typeof apiKey!=='string'||apiKey.length<20)throw error('auth','Agent 凭据无效');
  if(typeof instructions!=='string'||!instructions.trim())throw error('invalid_output','提示词为空');
  if(!outputContract||typeof outputContract!=='object')throw error('invalid_output','输出结构未配置');
  if(structuredOutputName!==null&&!/^[a-z][a-z0-9_]{1,63}$/.test(structuredOutputName))
    throw error('invalid_output','结构化输出名称无效');
  if(!Number.isInteger(maxTokens)||maxTokens<100||maxTokens>32000)throw error('invalid_output','输出 token 上限无效');
  if(!Array.isArray(images)||images.length>100)throw error('invalid_image','图片数量无效');
  // Compile the exact request schema before spending tokens. Keep this local
  // check for every provider, including endpoints with constrained decoding.
  let validate;
  try{validate=validator.compile(outputContract);}
  catch{throw error('invalid_output','数据库中的输出结构无效');}
  const content=[{type:'text',text:instructions+'\n\n严格只输出一个 JSON 对象，不要 Markdown 代码块。输出必须符合以下 JSON Schema，所有 required 字段都必须出现；没有依据时使用 Schema 允许的空值，不得擅自省略：\n'+JSON.stringify(outputContract)}];
  const labelImages=agentId==='qwen38_flash'&&images.length>1&&
    /^(?:timed_(?:photo_|template_|sheet_|rubric)|english_sheet_rubric)/.test(structuredOutputName||'');
  for(const [i,imagePath] of images.entries()){
    if(labelImages)content.push({type:'text',text:'图片 '+(i+1)+' / '+images.length+'（同一图片内的各栏、左右两页共用此图片序号）'});
    const bytes=await fs.readFile(imagePath);
    if(bytes.length<16||bytes.length>25*1024*1024)throw error('invalid_image','图片大小无效');
    content.push({type:'image_url',image_url:{url:`data:${mime(bytes)};base64,${bytes.toString('base64')}`,detail:'high'}});
  }
  const flash=agentId==='qwen38_flash';
  const body={model:agent.model,messages:[{role:'user',content}],
    ...(flash?{enable_thinking:false}:{thinking:{type:'disabled'}}),
    max_tokens:maxTokens,stream:false};
  if(flash||(agentId==='doubao_seed_evolving'&&structuredOutputName))
    body.response_format={type:'json_schema',json_schema:{name:structuredOutputName||'agent_result',
      strict:true,schema:outputContract}};
  const started=Date.now();
  let response;
  try{response=await fetcher(agent.endpoint,{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,
    'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(timeoutMs)});}
  catch(cause){throw error(cause?.name==='TimeoutError'?'timeout':'network','Agent 请求未完成');}
  let payload;
  try{payload=await response.json();}
  catch{throw error('invalid_output','Agent 返回内容不是 JSON',response.status);}
  const usage=normalizeUsage(payload?.usage);
  if(!response.ok){
    const code=response.status===401||response.status===403?'auth':response.status===429?'rate_limit':
      response.status===408||response.status>=500?'network':'other';
    const message=agentId==='doubao_seed_evolving'&&response.status===403&&
      payload?.error?.code==='AccountOverdueError'
      ?'豆包服务账户欠费，暂无法处理；请联系平台管理员'
      :`Agent 接口返回 HTTP ${response.status}`;
    throw Object.assign(error(code,message,response.status),{usage});
  }
  const message=payload?.choices?.[0]?.message?.content;
  if(typeof message!=='string')throw Object.assign(error('invalid_output','Agent 未返回文本结果'),{usage});
  let data;
  const finishReason=payload?.choices?.[0]?.finish_reason||null;
  if(finishReason==='length')throw Object.assign(error('invalid_output','模型输出被截断'),{usage,finishReason});
  const trimmed=message.trim();
  const unfenced=trimmed.startsWith('```')?trimmed.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''):trimmed;
  try{data=JSON.parse(flash||structuredOutputName?trimmed:unfenced);}
  catch{throw Object.assign(error('invalid_output','Agent 未返回合法 JSON'),{
    usage,finishReason:payload?.choices?.[0]?.finish_reason||null,contentLength:message.length});}
  if(!validate(data))throw Object.assign(error('invalid_output','Agent 结果不符合任务输出结构'),{
    usage,validationErrors:(validate.errors||[]).slice(0,8).map(item=>({path:item.instancePath,
      keyword:item.keyword,parameter:item.params?.missingProperty||null})),
    finishReason:payload?.choices?.[0]?.finish_reason||null});
  return {data,usage,agentId,modelReturned:payload.model||agent.model,
    elapsedMs:Date.now()-started,finishReason:payload?.choices?.[0]?.finish_reason||null};
}
