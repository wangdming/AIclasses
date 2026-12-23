// The public package contains hashes and selected files only.
// Build a hash-checked, narrow package. This program cannot connect to production.
import {snapshot,compare} from './release-integrity.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const digest=data=>createHash('sha256').update(data).digest('hex');
const encode=data=>JSON.stringify(data,null,2)+'\n';
export function releaseManifest(before,built,{release,scope,files}){
  if(!/^[a-z][a-z0-9-]{4,80}$/.test(release||''))throw Error('发布名无效');
  const allowed=new Set(scope);
  if(!Array.isArray(scope)||!allowed.size||scope.some(v=>!['composition','timed-homework','drafts','parent-homework','administration','shared'].includes(v)))
    throw Error('请逐项指定发布范围');
  if(!Array.isArray(files)||files.length===0||new Set(files).size!==files.length)throw Error('请指定唯一的文件清单');
  const next={...before.files};
  for(const file of files){
    if(!/^(?:server\/src|worker|site\/grading)\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(file)||
       !/^[a-f0-9]{64}$/.test(built.files[file]||'')||built.files[file]===before.files[file])
      throw Error('文件越界、缺失或未改变 '+file);
    next[file]=built.files[file];
  }
  const candidate={format:1,files:Object.fromEntries(Object.entries(next).sort(([a],[b])=>a.localeCompare(b,'en')))};
  const diff=compare(before,candidate,allowed);
  if(diff.unexpected.length||diff.changes.length!==files.length)throw Error('实际变化与范围不一致');
  return candidate;
}
export async function prepare({baseline,root,output,plan}){
  const base=await fs.readFile(baseline),before=JSON.parse(base);
  const paths={server:path.join(root,'homework-grading/server'),worker:path.join(root,'homework-grading/worker'),site:path.join(root,'网站/dist')};
  const built=await snapshot(paths),candidate=releaseManifest(before,built,plan);
  const target=path.join(output,plan.release);
  await fs.mkdir(target,{mode:0o700});
  const checks=[];
  async function put(file,data){
    const destination=path.join(target,file);
    await fs.mkdir(path.dirname(destination),{recursive:true,mode:0o700});
    await fs.writeFile(destination,data,{mode:0o600,flag:'wx'});
    checks.push(digest(data)+'  '+file);
  }
  try{
    for(const file of plan.files){
      const [name,...parts]=file.split('/');
      const data=await fs.readFile(path.join(paths[name],...parts));
      if(digest(data)!==candidate.files[file])throw Error('构建后文件发生变化 '+file);
      await put(file,data);
    }
    await put('baseline.json',base);await put('candidate.json',encode(candidate));
    await put('plan.json',encode(plan));
    await fs.writeFile(path.join(target,'staged.sha256'),checks.join('\n')+'\n',{mode:0o600,flag:'wx'});
    return {preparedOnly:true,release:plan.release,count:plan.files.length,hash:digest(encode(candidate))};
  }catch(error){await fs.rm(target,{recursive:true,force:true});throw error;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [baseline,root,output,plan]=process.argv.slice(2);
  if(!baseline||!root||!output||!plan)throw Error('参数为现网清单、已验证构建根目录、空输出父目录、发布计划 JSON');
  console.log(JSON.stringify(await prepare({baseline,root,output,plan:JSON.parse(await fs.readFile(plan))})));
}
