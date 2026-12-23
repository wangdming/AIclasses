import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const childFile=fileURLToPath(new URL('./domestic-worker.mjs',import.meta.url));
const processes=Number(process.env.GRADING_WORKER_PROCESSES||1);
const lanes=Number(process.env.GRADING_WORKER_LANES_PER_PROCESS||1);
if(!Number.isInteger(processes)||processes<1||processes>16||
  !Number.isInteger(lanes)||lanes<1||lanes>100)throw new Error('工作进程与通道配置无效');

let stopping=false;
const children=new Map();
function start(index){
  if(stopping)return;
  const child=spawn(process.execPath,[childFile],{stdio:'inherit',env:{...process.env,GRADING_WORKER_LANES:String(lanes)}});
  children.set(index,child);
  child.once('exit',(code,signal)=>{
    children.delete(index);
    if(stopping){if(!children.size)process.exit(0);return;}
    console.error(`工作子进程 ${index} 退出（${code??signal}），稍后重启`);
    setTimeout(()=>start(index),10000);
  });
}
function stop(){
  if(stopping)return;
  stopping=true;
  for(const child of children.values())child.kill('SIGTERM');
  if(!children.size)process.exit(0);
}
process.on('SIGTERM',stop);
process.on('SIGINT',stop);
for(let index=1;index<=processes;index++)start(index);
console.log(`AI 工作进程 ${processes} 个，每进程 ${lanes} 条执行通道`);
