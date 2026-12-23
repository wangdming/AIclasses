const ms=value=>value==null?null:new Date(value).getTime();
const span=(start,end)=>start==null||end==null?null:Math.max(0,end-start);
const sumKnown=(rows,key)=>{
  const known=rows.filter(row=>row[key]!=null);
  return {value:known.length?known.reduce((total,row)=>total+Number(row[key]),0):null,
    known:known.length,unknown:rows.length-known.length};
};
const percentile=(values,p)=>{
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b);
  return sorted[Math.ceil(p*sorted.length)-1];
};
const extreme=(rows,key,fn)=>{
  const values=rows.filter(row=>row[key]!=null).map(row=>Number(row[key])).filter(Number.isFinite);
  return values.length?fn(...values):null;
};

export function summarizeTimedPerformance({batch,events=[],groupingJobs=[],jobs=[],usage=[],
  groups=[],photoCount=0,questionCount=0,missingScoreCount=0}){
  const ordered=[...events].sort((a,b)=>ms(a.recorded_at)-ms(b.recorded_at));
  const gates=ordered.filter(row=>row.stage==='completeness_gate'&&Number.isFinite(ms(row.recorded_at)));
  const firstGate=gates[0]??null,gateTime=ms(firstGate?.recorded_at);
  const passed=gates.find(row=>row.status==='ok');
  const sortedEvents=firstGate?ordered.slice(0,ordered.indexOf(firstGate)+1):ordered;
  const beforeCutoff=time=>Number.isFinite(ms(time))&&ms(time)<=gateTime;
  const usageCount=usage.length;
  if(firstGate){
    usage=usage.filter(row=>beforeCutoff(row.response_finished_at??row.created_at??row.request_started_at));
    const inRun=row=>beforeCutoff(row.created_at);
    jobs=jobs.filter(inRun);
    groupingJobs=groupingJobs.filter(inRun);
  }
  const byStage={};
  for(const stage of new Set(sortedEvents.map(row=>row.stage))){
    const rows=sortedEvents.filter(row=>row.stage===stage);
    const durations=rows.filter(row=>row.duration_ms!=null)
      .map(row=>Number(row.duration_ms)).filter(Number.isFinite);
    const starts=rows.map(row=>ms(row.client_at||row.recorded_at)).filter(Number.isFinite);
    const ends=rows.map(row=>ms(row.client_finished_at||row.recorded_at)).filter(Number.isFinite);
    byStage[stage]={events:rows.length,failed:rows.filter(row=>row.status==='failed').length,
      incomplete:rows.filter(row=>row.status==='incomplete').length,
      firstAt:starts.length?new Date(Math.min(...starts)).toISOString():null,
      lastAt:ends.length?new Date(Math.max(...ends)).toISOString():null,
      wallMs:starts.length&&ends.length?span(Math.min(...starts),Math.max(...ends)):null,
      cumulativeMs:durations.length?durations.reduce((a,b)=>a+b,0):null,
      durationP50Ms:percentile(durations,.5),durationP95Ms:percentile(durations,.95)};
  }
  const starts=sortedEvents.filter(row=>row.stage==='pdf_conversion'||row.stage==='teacher_submit')
    .map(row=>ms(row.client_at||row.recorded_at)).filter(Number.isFinite);
  const teacherStarts=sortedEvents.filter(row=>row.stage==='teacher_submit')
    .map(row=>ms(row.client_at||row.recorded_at)).filter(Number.isFinite);
  // claimed_at doubles as the lease heartbeat. Only a recorded first start
  // separates queue time from processing without moving the boundary forward.
  const firstStarts=new Map();
  for(const event of sortedEvents){
    if(event.stage!=='worker_start'||!event.job_id||firstStarts.has(event.job_id)||
      !Number.isFinite(ms(event.recorded_at)))continue;
    firstStarts.set(event.job_id,event.recorded_at);
  }
  const allJobs=[...groupingJobs,...jobs].map(job=>({...job,
    claimed_at:firstStarts.get(job.id)??null,
    completed_at:!firstGate||beforeCutoff(job.completed_at)?job.completed_at:null}));
  const unobserved=allJobs.filter(job=>!job.claimed_at&&job.status!=='queued').length;
  const queues=allJobs.map(row=>span(ms(row.created_at),ms(row.claimed_at))).filter(Number.isFinite);
  const processing=allJobs.map(row=>span(ms(row.claimed_at),ms(row.completed_at))).filter(Number.isFinite);
  const requestDurations=usage.filter(row=>row.duration_ms!=null)
    .map(row=>Number(row.duration_ms)).filter(Number.isFinite);
  const modelStarts=new Set(sortedEvents.filter(row=>row.stage==='model_call'&&
    row.phase==='start'&&row.call_id).map(row=>row.call_id));
  const modelEnds=new Set(sortedEvents.filter(row=>row.stage==='model_call'&&
    row.phase==='end'&&row.call_id).map(row=>row.call_id));
  const unclosedModelCalls=[...modelStarts].filter(id=>!modelEnds.has(id));
  const usageIds=new Set(usage.map(row=>row.id));
  const modelCallsMissingUsage=[...modelEnds].filter(id=>!usageIds.has(id));
  const requestIntervals=usage.filter(row=>row.request_started_at&&row.response_finished_at)
    .flatMap(row=>[[ms(row.request_started_at),1],[ms(row.response_finished_at),-1]])
    .filter(([time])=>Number.isFinite(time)).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  let active=0,maxActive=0,coveredMs=0,previous=null;
  for(const [instant,change] of requestIntervals){
    if(active>0&&previous!==null)coveredMs+=instant-previous;
    previous=instant;
    active+=change;maxActive=Math.max(maxActive,active);
  }
  const perMinute=new Map();
  for(const row of usage){
    const time=ms(row.request_started_at||row.created_at);
    if(!Number.isFinite(time))continue;
    const minute=new Date(Math.floor(time/60000)*60000).toISOString();
    const bucket=perMinute.get(minute)||{minute,requests:0,knownTokens:0,unknownTokenCalls:0};
    bucket.requests++;
    if(row.input_tokens==null||row.output_tokens==null)bucket.unknownTokenCalls++;
    else bucket.knownTokens+=Number(row.input_tokens)+Number(row.output_tokens);
    perMinute.set(minute,bucket);
  }
  const groupComplete=groups.length>0&&groups.every(row=>['ready','reviewed'].includes(row.status));
  const resource=sortedEvents.filter(row=>row.stage==='worker_resource');
  const queueChanges=allJobs.flatMap(row=>[[ms(row.created_at),1],[ms(row.claimed_at),-1]])
    .filter(([time])=>Number.isFinite(time)).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  let queued=0,maxQueued=0;
  for(const [,change] of queueChanges){queued+=change;maxQueued=Math.max(maxQueued,queued);}
  const markedGroups=new Set(sortedEvents.filter(row=>row.stage==='marked_image'&&row.status==='ok')
    .map(row=>row.group_id).filter(Boolean));
  const observedMarks=new Set(sortedEvents.filter(row=>row.stage==='marked_image'&&row.group_id&&
    row.phase!=='start').map(row=>row.group_id));
  const gatePassed=firstGate?.status==='ok'&&groupComplete&&markedGroups.size===groups.length&&
    missingScoreCount===0;
  return {batchId:batch.id,traceId:batch.performance_trace_id||null,
    complete:gatePassed,groupCount:groups.length,photoCount,questionCount,missingScoreCount,
    groupStatus:groups.reduce((map,row)=>(map[row.status]=(map[row.status]||0)+1,map),{}),
    markedGroups:markedGroups.size,
    scope:{cutoff:'first_completeness_gate',excludedCalls:usageCount-usage.length,
      excludedEvents:ordered.length-sortedEvents.length,groupCountsSource:'current_snapshot'},
    wallClock:{firstPassedAt:passed?.recorded_at??null,latestGateAt:gates.at(-1)?.recorded_at??null,
      fromFirstBrowserActionMs:span(starts.length?Math.min(...starts):null,gateTime),
      fromTeacherSubmitMs:span(teacherStarts.length?Math.min(...teacherStarts):null,gateTime),
      gateAt:firstGate?.recorded_at||null,gateStatus:firstGate?.status||null},
    stages:byStage,
    queue:{jobs:allJobs.length,startSource:'first_worker_start',missingStarts:unobserved,
      peakDepth:unobserved?null:maxQueued,waitP50Ms:percentile(queues,.5),waitP95Ms:percentile(queues,.95),
      processingP50Ms:percentile(processing,.5),processingP95Ms:percentile(processing,.95)},
    worker:{jobStarts:sortedEvents.filter(row=>row.stage==='worker_start').length,
      processRestarts:null,
      resourceSamples:resource.length,
      peakRssBytes:extreme(resource,'rss_bytes',Math.max),
      alignmentPeakRssBytes:extreme(sortedEvents.filter(e=>e.stage==='template_render'),'rss_bytes',Math.max),
      blankCacheHits:sortedEvents.filter(e=>e.stage==='template_render'&&e.task_key==='blank_cache_hit').length,
      blankCacheMisses:sortedEvents.filter(e=>e.stage==='template_render'&&e.task_key==='blank_cache_miss').length,
      minimumAvailableBytes:extreme(resource,'available_bytes',Math.min),
      peakInflightCalls:extreme(resource,'inflight_calls',Math.max)},
    model:{calls:usage.length,coveredMs:requestIntervals.length?coveredMs:null,failed:usage.filter(row=>row.status==='failed').length,
      startedEvents:modelStarts.size,endedEvents:modelEnds.size,
      unclosedCalls:unclosedModelCalls.length,endedWithoutUsage:modelCallsMissingUsage.length,
      withTaskKey:usage.filter(row=>row.task_key).length,
      withAttempt:usage.filter(row=>row.attempt_no!=null).length,
      durationP50Ms:percentile(requestDurations,.5),durationP95Ms:percentile(requestDurations,.95),
      cumulativeDurationMs:requestDurations.length?requestDurations.reduce((a,b)=>a+b,0):null,
      maxConcurrent:requestIntervals.length?maxActive:null,
      inputTokens:sumKnown(usage,'input_tokens'),
      cachedInputTokens:sumKnown(usage,'cached_input_tokens'),
      outputTokens:sumKnown(usage,'output_tokens'),
      failedDurationMs:sumKnown(usage.filter(row=>row.status==='failed'),'duration_ms'),
      failedInputTokens:sumKnown(usage.filter(row=>row.status==='failed'),'input_tokens'),
      failedOutputTokens:sumKnown(usage.filter(row=>row.status==='failed'),'output_tokens'),
      peakRpm:perMinute.size?Math.max(...[...perMinute.values()].map(row=>row.requests)):null,
      peakKnownTpm:[...perMinute.values()].some(row=>row.requests>row.unknownTokenCalls)
        ?Math.max(...[...perMinute.values()].map(row=>row.knownTokens)):null,
      perMinute:[...perMinute.values()].sort((a,b)=>a.minute.localeCompare(b.minute))},
    gaps:[
      ...(!starts.length?['browser_start_missing']:[]),
      ...(!firstGate?['completeness_gate_missing']:[]),
      ...(usage.some(row=>!row.task_key)?['model_task_key_missing']:[]),
      ...(usage.some(row=>!row.request_started_at||!row.response_finished_at)?['model_timing_missing']:[]),
      ...(unclosedModelCalls.length?['model_call_unclosed']:[]),
      ...(modelCallsMissingUsage.length?['model_usage_missing']:[]),
      ...(unobserved?['worker_start_missing']:[]),
      ...(observedMarks.size!==groups.length?['marked_image_gate_missing']:[]),
      ...(observedMarks.size>markedGroups.size?['marked_image_incomplete']:[])
    ]};
}
