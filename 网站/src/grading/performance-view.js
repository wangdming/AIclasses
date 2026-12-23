(() => {
  const $=id=>document.getElementById(id);
  const charts=new Map();let revision=0;
  const definitions=[
    ['rps','请求速率','次/秒','单位时间完成的 API 请求。与耗时、错误率一起看；速率上升而耗时不升，说明仍有余量。'],
    ['p95','请求耗时 P95','秒','最近 5 分钟内约 95% 的请求不超过此值。持续升高通常比平均值更能暴露拥堵；混合了不同接口，应结合慢请求日志定位。'],
    ['errorRatio','服务器错误占比','%','5xx 请求占全部请求的比例。持续非零要先排查故障和日志，再判断是否为资源不足。'],
    ['rejected','上传等 429 速率','次/秒','每秒返回 429 的请求数。持续增长说明准入限制在保护服务，需看上传占用和用户等待。'],
    ['rss','API 内存 RSS','MiB','API 进程实际驻留内存。若连续增长且不回落，检查图片处理、缓存及内存泄漏；还要给同机其他服务留空间。'],
    ['cpu','API CPU 使用','核','进程 CPU 秒的每秒速率，1 约等于占满一核。与 2 核主机上的其他服务共同评估，持续高位再考虑扩核。'],
    ['eventLoop','事件循环延迟','毫秒','Node 主线程调度的延迟。持续升高且 P95 同涨，提示 CPU 阻塞或同步计算。'],
    ['pgWaiting','数据库连接等待','个','等待取得 PostgreSQL 连接的请求数。持续大于 0 时先找慢 SQL、事务和高频轮询，再考虑连接池。'],
    ['uploads','同时处理上传','个','API 当前占用的上传槽位。长期接近全站上限且 429 增长时，先测内存和链路，再调整上限。'],
    ['hostCpu','整机 CPU 使用率','%','主机全部进程占用的 CPU 比例。持续高位且接口耗时上升时，区分 API、数据库和其他同机服务。'],
    ['hostMemory','整机内存使用率','%','按 MemAvailable 计算的内存压力。持续升高并出现交换区使用或 OOM 时，应优先减少并发峰值或增加内存。'],
    ['hostReceive','主机入站流量','Mbit/s','网卡接收速率，包含其他同机服务。持续接近实际可用带宽时，上传会变慢；需结合云厂商计费及带宽配置。'],
    ['hostTransmit','主机出站流量','Mbit/s','网卡发送速率，包含其他同机服务。图片预览和结果下载可能造成峰值。'],
    ['hostDisk','根盘使用率','%','文件系统使用比例。持续增加时检查私有作业图片、日志和 Prometheus 保留数据，预留写入空间。']
  ];
  const format=(key,value)=>{
    if(value==null)return '—';
    if(key==='rss')return (value/1048576).toFixed(1);
    if(key==='errorRatio')return (value*100).toFixed(2);
    if(key==='eventLoop')return (value*1000).toFixed(1);
    return (['pgWaiting','uploads'].includes(key)?Math.round(value):value.toFixed(value<1?3:2)).toString();
  };
  const scale=key=>key==='rss'?1/1048576:key==='errorRatio'?100:key==='eventLoop'?1000:1;
  function draw(series){
    const box=$('performance-charts');box.replaceChildren();
    for(const chart of charts.values())chart.destroy();charts.clear();
    for(const [key,title,unit,help] of definitions){
      const points=series[key]||[],valid=points.filter(([,v])=>v!=null),last=valid.at(-1)?.[1];
      const card=document.createElement('section');card.className='performance-chart-card';
      const heading=document.createElement('div');heading.className='performance-chart-head';
      const h=document.createElement('h3');h.textContent=title;
      const number=document.createElement('strong');number.textContent=`${format(key,last)} ${unit}`;
      heading.append(h,number);card.append(heading);
      const canvas=document.createElement('canvas');canvas.setAttribute('role','img');canvas.setAttribute('aria-label',`${title}趋势图；${help}`);card.append(canvas);
      const p=document.createElement('p');p.textContent=help;card.append(p);box.append(card);
      if(!valid.length){const empty=document.createElement('span');empty.className='performance-empty';empty.textContent='暂无采样数据';card.replaceChild(empty,canvas);continue;}
      if(!window.Chart)continue;
      const color=['errorRatio','rejected'].includes(key)?'#bc655c':'#257e8a';
      const chart=new Chart(canvas,{type:'line',data:{labels:points.map(([time])=>new Date(time*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})),datasets:[{data:points.map(([,v])=>v==null?null:v*scale(key)),borderColor:color,backgroundColor:color+'22',fill:true,pointRadius:0,borderWidth:2,tension:0,spanGaps:false}]},options:{responsive:true,maintainAspectRatio:false,animation:false,normalized:true,plugins:{legend:{display:false},tooltip:{callbacks:{label:context=>`${context.parsed.y.toFixed(2)} ${unit}`}}},scales:{x:{ticks:{maxTicksLimit:5,maxRotation:0}},y:{beginAtZero:true,ticks:{maxTicksLimit:4}}}}});
      charts.set(key,chart);
    }
  }
  let api,toast,askConfirm;
  function setupWorker(cap){
    const form=$('worker-capacity'),input=$('worker-target');
    if(!form)return;
    const btn=form.querySelector('button'),live=cap?.live;
    btn.disabled=input.disabled=true;
    $('worker-estimate').textContent=$('worker-method').textContent='';
    if(!live){$('worker-live').textContent='尚未收到工作进程的内存采样。请稍后刷新。';return;}
    $('worker-live').textContent='当前 '+live.lanes+' 条通道，正在使用 '+live.active+' 条，目标 '+cap.target+' 条。可用 '+live.available+' / '+live.total+' MiB，预留 '+live.reserve+' MiB。'+
      (live.fresh?'采样于 ':'采样已过期，请刷新。上次采样于 ')+new Date(live.recorded_at).toLocaleString('zh-CN');
    input.replaceChildren(...Array.from({length:100},(_,i)=>new Option((i+1)+' 条',i+1)));
    input.value=cap.target;input.disabled=!live.fresh;
    const version=revision;
    function preview(){
      const n=Number(input.value),p=cap.forecast[n-1];
      btn.disabled=!live.fresh||n===cap.target;
      $('worker-estimate').style.color=(!p||p.risk)?'#a43614':'';
      $('worker-estimate').textContent=p?'预计整机占用 '+p.used+' MiB（'+Math.ceil(100*p.used/live.total)+'%），'+
        (p.remaining>=0?'剩余 '+p.remaining+' MiB':'预计超出物理内存 '+(-p.remaining)+' MiB')+
        (p.risk?'。低于预留量，有停领任务或服务中断风险。':'。预测有误差，建议逐档观察。'):
        '有效负载样本不足，暂时无法预测内存。请保留低并发。';
      $('worker-method').textContent=p?'近 30 天同容量主机，实际并发 '+p.basis+' 的 '+p.samples+' 次采样，整机占用峰值 '+p.peak+' MiB。'+
        (p.mode==='observed'?'参考同档和低档历史峰值。':p.mode==='upper'?'借用较高档峰值，可信度低。':'无同档记录，按每多一条约增加 '+p.marginal+' MiB 保守外推，可信度低。')+
        '估计同时考虑当前占用。':'';
      return p;
    }
    input.oninput=input.onchange=preview;preview();
    form.onsubmit=async event=>{
      event.preventDefault();
      const n=Number(input.value),p=preview(),risk=n>cap.target&&(!p||p.risk);
      if(btn.disabled||!await askConfirm('调整全站批改并发',cap.target+' → '+n+' 条。'+$('worker-estimate').textContent,risk?'了解风险，仍然保存':'确认保存'))return;
      btn.disabled=input.disabled=true;
      try{await api('/performance/worker','PUT',{lanes:n,revision:version,acceptRisk:risk});toast('目标已保存，工作进程将在下一次采样时读取');await load();}
      catch(error){toast(error.message);input.disabled=false;preview();}
    };
  }
  async function load(){
    $('performance-state').textContent='正在读取监控数据…';
    const data=await api('/performance?range='+$('performance-range').value);
    revision=data.config.revision;setupWorker(data.capacity);
    $('performance-global').value=data.config.uploadGlobalLimit;
    $('performance-teacher').value=data.config.uploadPerTeacherLimit;
    if($('performance-db-max'))$('performance-db-max').value=data.config.dbPoolMax;
    $('performance-form').querySelector('button').disabled=data.config.emergencyDisabled;
    $('performance-config-note').textContent=`当前占用 ${data.live.active}/${data.live.globalLimit} 槽；配置版本 ${revision}；${data.config.emergencyDisabled?'服务端应急开关已关闭上传准入':'保存后立即生效'}`;
    if($('performance-db-note'))$('performance-db-note').textContent=`当前连接：占用 ${data.dbPool.active}、已建立 ${data.dbPool.total}、等待 ${data.dbPool.waiting}；上限 ${data.config.dbPoolMax}。`;
    $('performance-state').textContent=data.monitoring==='online'?'采集正常 · 数据截至 '+new Date(data.asOf).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):data.monitoring==='partial'?'部分指标暂不可用；其余曲线仍显示真实采样':data.monitoring==='stale'?'监控抓取中断，历史曲线可能不完整':'Prometheus 暂不可用；上传设置仍可查看和修改，曲线不显示为零';
    $('performance-worker').textContent=data.workerSeenAt?'Agent worker 最近心跳：'+new Date(data.workerSeenAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'尚无 Agent worker 心跳记录';
    const summary=$('performance-summaries');summary.replaceChildren();
    for(const [label,value] of [['上传占用',`${data.live.active} / ${data.live.globalLimit}`],['Agent 并发',String(data.fixed.agentConcurrency??'暂无采样')],['数据库连接池',String(data.config.dbPoolMax)]]){
      const item=document.createElement('div');item.innerHTML='<small></small><strong></strong>';item.querySelector('small').textContent=label;item.querySelector('strong').textContent=value;summary.append(item);
    }
    draw(data.series);
  }
  function init(options){({api,toast,askConfirm}=options);
    $('performance-refresh').onclick=()=>load().catch(error=>{$('performance-state').textContent=error.message;toast(error.message);});
    $('performance-range').onchange=$('performance-refresh').onclick;
    $('performance-form').onsubmit=async event=>{
      event.preventDefault();const uploadGlobalLimit=Number($('performance-global').value),uploadPerTeacherLimit=Number($('performance-teacher').value);
      if(!Number.isInteger(uploadGlobalLimit)||uploadGlobalLimit<1||uploadGlobalLimit>4||!Number.isInteger(uploadPerTeacherLimit)||uploadPerTeacherLimit<1||uploadPerTeacherLimit>2||uploadPerTeacherLimit>uploadGlobalLimit)return toast('请填写有效的并发数');
      if(!await askConfirm('调整上传并发',`全站改为 ${uploadGlobalLimit}、每位教师改为 ${uploadPerTeacherLimit}。仅影响后续进入 API 的上传请求。`,'确认保存'))return;
      try{await api('/performance/config','PUT',{uploadGlobalLimit,uploadPerTeacherLimit,revision});await load();toast('并发设置已保存并生效');}catch(error){toast(error.message);}
    };
    if($('performance-db-form'))$('performance-db-form').onsubmit=async event=>{
      event.preventDefault();
      const dbPoolMax=Number($('performance-db-max').value);
      if(!Number.isInteger(dbPoolMax)||dbPoolMax<1||dbPoolMax>50)return toast('数据库连接池上限须为 1—50 的整数');
      if(!await askConfirm('调整数据库连接池',`当前 API 进程的新连接取用上限改为 ${dbPoolMax}。已占用连接完成请求后归还。`,'确认保存'))return;
      try{await api('/performance/db-pool','PUT',{dbPoolMax,revision});await load();toast('数据库连接池设置已保存并生效');}catch(error){toast(error.message);}
    };
  }
  window.WswyPerformanceView={init,load};
})();
