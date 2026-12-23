(() => {
  const labels={school:'按学校',user:'按用户',feature:'按功能',agent:'按 Agent'};
  const charts=[];
  const format=value=>value==null?'未知':Number(value).toLocaleString('zh-CN');
  function render(dimensions){
    for(const chart of charts)chart.destroy();charts.length=0;
    const root=document.getElementById('ai-dimensions');root.replaceChildren();
    for(const [key,title] of Object.entries(labels)){
      const rows=(dimensions?.[key]||[]).slice(0,10),section=document.createElement('section');section.className='ai-dimension-card';
      const heading=document.createElement('h3');heading.textContent=title;section.append(heading);
      if(!rows.length){const empty=document.createElement('p');empty.textContent='当前范围没有记录';section.append(empty);root.append(section);continue;}
      const frame=document.createElement('div');frame.className='ai-chart-frame';
      frame.style.height=Math.max(230,rows.length*49+64)+'px';
      const canvas=document.createElement('canvas');canvas.setAttribute('role','img');canvas.setAttribute('aria-label',title+' token 用量条形图');frame.append(canvas);section.append(frame);
      const list=document.createElement('ol');list.className='ai-dimension-list';
      for(const item of rows){const li=document.createElement('li');li.textContent=`${item.label}${item.school?' · '+item.school:''}：调用 ${format(item.requests)} 次，输入 ${format(item.inputTokens)}、缓存输入 ${format(item.cachedInputTokens)}、输出 ${format(item.outputTokens)} token；失败 ${format(item.failed)}，token 缺失 ${format(item.missingTokenRecords)} 条`;list.append(li);}
      section.append(list);root.append(section);
      if(!window.Chart)continue;
      const fullLabels=rows.map(item=>item.label+(item.school?' · '+item.school:''));
      const labels=section.clientWidth<500?fullLabels.map(label=>{const letters=Array.from(label);return letters.length>13?letters.slice(0,13).join('')+'…':label;}):fullLabels;
      const chart=new Chart(canvas,{type:'bar',data:{labels,datasets:[{label:'输入 token',data:rows.map(item=>item.inputTokens),backgroundColor:'#4c98a0'},{label:'输出 token',data:rows.map(item=>item.outputTokens),backgroundColor:'#9acdc4'}]},options:{indexAxis:'y',responsive:true,maintainAspectRatio:false,animation:false,plugins:{legend:{position:'bottom',labels:{font:{size:14,lineHeight:1.4}}},tooltip:{callbacks:{title:items=>fullLabels[items[0]?.dataIndex]||''}}},scales:{x:{beginAtZero:true,ticks:{maxTicksLimit:5,font:{size:13,lineHeight:1.4}}},y:{ticks:{autoSkip:false,font:{size:14,lineHeight:1.4}}}}}});
      charts.push(chart);
    }
  }
  window.WswyAiUsageView={render};
})();
