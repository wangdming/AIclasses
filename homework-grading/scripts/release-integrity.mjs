#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

import {pathToFileURL} from 'node:url';
const main=process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href;
const [command,...argv]=main?process.argv.slice(2):[];
const options={};
for(let i=0;i<argv.length;i+=2){
  const key=argv[i];
  if(!key?.startsWith('--')||!argv[i+1])throw new Error('参数必须为 --名称 值');
  options[key.slice(2)]=argv[i+1];
}
const required=key=>{if(!options[key])throw new Error('缺少 --'+key);return options[key];};
const sha256=buffer=>crypto.createHash('sha256').update(buffer).digest('hex');

async function walk(root,prefix,files,accept=()=>true){
  for(const item of await fs.readdir(root,{withFileTypes:true})){
    if(item.name==='node_modules'||item.name==='test'||item.name==='tests'||item.name.startsWith('.'))continue;
    const relative=path.posix.join(prefix,item.name),full=path.join(root,item.name);
    if(item.isDirectory())await walk(full,relative,files,accept);
    else if(item.isFile()&&accept(relative))files[relative]=sha256(await fs.readFile(full));
  }
}

export async function snapshot({server,worker,site}){
  const files={};
  await walk(path.join(server,'src'),'server/src',files,name=>/\.(js|mjs|sql)$/.test(name));
  files['server/package.json']=sha256(await fs.readFile(path.join(server,'package.json')));
  await walk(worker,'worker',files,name=>!name.startsWith('worker/scripts/')&&/\.(mjs|js|py|service|json|txt|swift|sh)$/.test(name));
  await walk(site,'site',files);
  return {format:1,files:Object.fromEntries(Object.entries(files).sort(([a],[b])=>a.localeCompare(b,'en')))};
}

export function scopeOf(file){
  if(/^server\/src\/composition[-.]|^worker\/composition-|^site\/grading\/composition/.test(file))return 'composition';
  if(/^server\/src\/timed[-.]|^worker\/timed-|^site\/grading\/timed-homework/.test(file))return 'timed-homework';
  if(/^server\/src\/draft[-.]|^worker\/draft-|^site\/grading\/drafts/.test(file))return 'drafts';
  if(/^server\/src\/parent[-.]/.test(file))return 'parent-homework';
  if(/^server\/src\/(admin|accounts-admin|performance-admin|ai-usage)[-.]|^site\/grading\/accounts-admin/.test(file))return 'administration';
  return 'shared';
}

export function compare(before,after,allowed){
  if(before?.format!==1||after?.format!==1||!before.files||!after.files)throw new Error('发布清单格式无效');
  const changes=[];
  for(const file of new Set([...Object.keys(before.files),...Object.keys(after.files)])){
    const oldHash=before.files[file],newHash=after.files[file];
    if(oldHash!==newHash)changes.push({file,scope:scopeOf(file),kind:!oldHash?'added':!newHash?'removed':'modified'});
  }
  changes.sort((a,b)=>a.file.localeCompare(b.file,'en'));
  const unexpected=changes.filter(change=>!allowed.has('all')&&!allowed.has(change.scope));
  return {changes,unexpected};
}

if(command==='snapshot'){
  const manifest=await snapshot({server:required('server'),worker:required('worker'),site:required('site')});
  await fs.writeFile(required('out'),JSON.stringify(manifest,null,2)+'\n',{mode:0o600});
  console.log(JSON.stringify({files:Object.keys(manifest.files).length,out:options.out}));
}else if(command==='compare'){
  const before=JSON.parse(await fs.readFile(required('before'),'utf8'));
  const after=JSON.parse(await fs.readFile(required('after'),'utf8'));
  const allowed=new Set(required('scope').split(',').map(value=>value.trim()).filter(Boolean));
  const result=compare(before,after,allowed);
  console.log(JSON.stringify(result,null,2));
  if(result.unexpected.length)process.exitCode=1;
}else if(main){
  throw new Error('用法：release-integrity.mjs snapshot|compare --参数 值');
}
