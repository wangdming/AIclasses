import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

const valid=n=>Number.isInteger(n)&&n>=1&&n<=100;
const MiB=1024*1024;

// Sample the entire service, including child processes used for image work.
export function linuxSampler(read=path=>readFile(path,'utf8')){
  let previous;
  return async ()=>{
    const group=(await read('/proc/self/cgroup')).match(/^0::(\/.*)$/m)?.[1];
    if(!group)throw new Error('cgroup v2 unavailable');
    const dir=join('/sys/fs/cgroup',group);
    const [mem,stat,current,high,max,quota,cpu,events]=await Promise.all([
      '/proc/meminfo','/proc/stat',...['memory.current','memory.high','memory.max',
        'cpu.max','cpu.stat','memory.events'].map(name=>join(dir,name))
    ].map(read));
    const ticks=stat.trim().split('\n')[0].trim().split(/\s+/).slice(1,9).map(Number);
    const [budget,period]=quota.trim().split(/\s+/).map(Number);
    const now={time:performance.now(),total:ticks.reduce((a,b)=>a+b,0),idle:ticks[3]+ticks[4],
      used:Number(cpu.match(/^usage_usec (\d+)/m)?.[1]),
      high:Number(events.match(/^high (\d+)/m)?.[1])};
    const ceiling=Math.min(Number(high),Number(max));
    if(![...Object.values(now),budget,period,ceiling].every(Number.isFinite)||
        Math.min(budget,period,ceiling)<=0)throw new Error('invalid service counters');
    const last=previous;
    previous=now;
    const host=last?1-(now.idle-last.idle)/(now.total-last.total):0;
    const service=last?(now.used-last.used)/(now.time-last.time)/1000*period/budget:0;
    return {available:Math.floor(Number(mem.match(/^MemAvailable:\s+(\d+) kB/m)?.[1])/1024),
      used:Math.ceil(Number(current)/MiB),limit:Math.floor(ceiling/MiB),
      cpu:Math.max(0,host,service),throttled:!!last&&now.high>last.high};
  };
}

// No task cancellation. A lower target only closes the door to new leases.
export class AdaptiveLanes {
  constructor({initial,max,reserve}){
    if(!valid(initial)||!valid(max)||initial>max||!Number.isInteger(reserve)||reserve<512||reserve>8192)
      throw new Error('动态通道配置无效');
    this.initial=initial;
    this.max=max;
    this.reserve=reserve;
    this.target=initial;
    this.cap=initial;
    this.paused=true;
    this.reason='startup';
    this.coolUntil=0;
    this.lastCut=-Infinity;
    this.lastLimit=-Infinity;
    this.sampleAt=-Infinity;
    this.configAt=-Infinity;
    this.healthy=0;
    this.hot=0;
  }
  configure(lanes,now){
    const ok=valid(lanes);
    this.cap=ok?Math.min(this.max,lanes):Math.min(this.cap,this.initial);
    this.configAt=ok?now:-Infinity;
    if(this.target>this.cap){
      this.target=this.cap;
      this.reason=ok?'admin_cap':'config_fallback';
      this.fullSince=null;
    }
  }
  allows(index,busy,now){
    return !this.paused&&now-this.lastLimit>=5000&&now-this.sampleAt<6500&&index<this.target&&busy<this.target;
  }
  cut(now,reason){
    if(now-this.lastCut>=10000){
      this.target=Math.max(1,Math.floor(this.target/2));
      this.lastCut=now;
    }
    this.fullSince=null;
    this.reason=reason;
    this.coolUntil=Math.max(this.coolUntil,now+30000);
  }
  rateLimit(now){
    this.lastLimit=now;
    this.cut(now,'rate_limit');
  }
  tick(now,s,jobs,calls){
    if(now-this.configAt>25000)this.configure(null,now);
    if(!s||![s.available,s.used,s.limit,s.cpu].every(v=>Number.isFinite(v)&&v>=0)||!s.limit){
      this.paused=true;
      this.healthy=0;
      this.cut(now,'sample_missing');
      return;
    }
    const first=this.sampleAt===-Infinity&&this.reason==='startup';
    if(now-this.sampleAt>=6500)this.fullSince=null;
    this.sampleAt=now;
    const room=Math.min(s.available-this.reserve,s.limit-s.used);
    if(room<256||s.throttled){
      this.paused=true;
      this.healthy=0;
      this.cut(now,'memory_stop');
      return;
    }
    if(this.paused){
      this.healthy=room>=768?this.healthy+1:0;
      if(!this.healthy||(!first&&this.healthy<3))return;
      this.paused=false;
      this.reason=first?'start':'resume';
    }
    this.hot=s.cpu>=0.9?this.hot+1:0;
    if(room<768||this.hot>=3){
      this.cut(now,room<768?'memory_pressure':'cpu_pressure');
      return;
    }
    if(!jobs)this.idleSince??=now;
    else this.idleSince=null;
    if(!jobs&&now-this.idleSince>=60000&&this.target>this.initial){
      this.target=this.initial;
      this.reason='idle';
    }
    // Only real jobs waiting for models qualify. Empty polling and local
    // preprocessing (PDF, registration, grouping) cannot drive expansion.
    const headroom=Math.max(1280,Math.min(3072,Math.ceil(s.used/Math.max(1,jobs))*2));
    if(this.target>=this.cap||now<this.coolUntil||jobs<this.target||
        calls<Math.ceil(jobs/2)||s.cpu>=0.75||room<headroom){
      this.fullSince=null;
      return;
    }
    this.fullSince??=now;
    if(now-this.fullSince>=10000){
      this.target++;
      this.fullSince=null;
      this.reason='sustained_demand';
    }
  }
}
