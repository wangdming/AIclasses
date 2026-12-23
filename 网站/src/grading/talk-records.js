(()=>{
  const $=id=>document.getElementById(id);
  const feature=window.WswyTeacherFeature;
  const colors=['#267d98','#8b66af','#c0783a','#32916e','#c06177','#317f9e','#996343'];
  let dimensions=[];
  const state={classId:'',students:[],search:null,records:[],editingId:'',editingRecord:null,generation:0,mode:'month',ratingItems:[]};
  const today=()=>{const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;};
  const monthRange=month=>{const [year,number]=month.split('-').map(Number);return {from:month+'-01',to:new Date(Date.UTC(year,number,0)).toISOString().slice(0,10)};};
  const node=(tag,text,className)=>{const element=document.createElement(tag);element.textContent=text||'';if(className)element.className=className;return element;};
  const feedback=(message,error=false)=>{const target=$('talk-feedback');target.textContent=message;target.className=error?'talk-error':'talk-success';};
  async function api(path,method='GET',body){
    const headers=feature.headers();if(body!==undefined)headers['Content-Type']='application/json';
    const response=await fetch('/grading-api/api/v1'+path,{method,credentials:'same-origin',headers,body:body===undefined?undefined:JSON.stringify(body)});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||'请求失败');return result;
  }
  const base=()=>'/classes/'+state.classId+'/talks';
  const selectedIds=()=>state.search?.selectedIds||[];
  const trendStudentId=()=>$('talk-trend-student').value;
  function createStudentPicker(students,initialIds=[],singleOnly=false){
    const root=node('div','','talk-student-picker'),row=node('div','','talk-student-row'),control=node('div','','talk-student-control'),input=document.createElement('input'),toggle=node('button','▾','talk-student-toggle'),allLabel=node('label','','talk-all-students ui-check'),allInput=document.createElement('input'),list=node('div','','talk-student-options'),hint=node('p','','talk-student-hint'),chips=node('div','','talk-student-chips');
    const known=new Map(students.map(student=>[student.id,student])),selected=new Set(initialIds.filter(id=>known.has(id)));
    input.id='talk-student-input';input.type='search';input.autocomplete='off';input.className='ui-field';input.placeholder='输入学号或姓名筛选';input.setAttribute('aria-label','学生：输入学号或姓名筛选');input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-controls','talk-student-options');input.setAttribute('aria-expanded','false');
    toggle.type='button';toggle.setAttribute('aria-label','展开学生多选列表');toggle.setAttribute('aria-expanded','false');
    list.id='talk-student-options';list.setAttribute('role','listbox');list.setAttribute('aria-multiselectable',String(!singleOnly));list.hidden=true;
    hint.setAttribute('role','status');hint.setAttribute('aria-live','polite');
    allInput.type='checkbox';allInput.disabled=!students.length||singleOnly;allInput.setAttribute('aria-label','全班学生');allLabel.append(allInput,document.createTextNode('全班学生'));
    control.append(input,toggle);row.append(control,allLabel,list);root.append(row,hint,chips);
    const label=student=>(student.number||'无学号')+' · '+student.name;
    function open(){if(input.disabled)return;list.hidden=false;input.setAttribute('aria-expanded','true');toggle.setAttribute('aria-expanded','true');renderOptions();}
    function close(){list.hidden=true;input.setAttribute('aria-expanded','false');toggle.setAttribute('aria-expanded','false');}
    function renderChips(){chips.replaceChildren();if(selected.size===students.length&&selected.size>1){chips.append(node('span',`全班 ${selected.size} 名学生`,'talk-student-chip'));}else for(const student of window.WswyRosterSearch.sort([...selected].map(id=>known.get(id)))){const chip=node('span','','talk-student-chip'),name=node('span',label(student)),remove=node('button','×');remove.type='button';remove.setAttribute('aria-label','移除 '+label(student));remove.onclick=()=>{selected.delete(student.id);update();};chip.append(name,remove);chips.append(chip);}hint.textContent=selected.size?`已勾选 ${selected.size} 名学生；输入筛选不会清除勾选。`:'请选择至少一名学生。';input.placeholder=selected.size?`已选 ${selected.size} 名，继续搜索`:'输入学号或姓名筛选';}
    function update(){allInput.checked=students.length>0&&selected.size===students.length;allInput.indeterminate=selected.size>0&&selected.size<students.length;renderChips();if(!list.hidden)renderOptions();root.dispatchEvent(new Event('change'));}
    function renderOptions(){
      const selectedStudents=window.WswyRosterSearch.sort([...selected].map(id=>known.get(id))),matches=window.WswyRosterSearch.filter(students,input.value).filter(student=>!selected.has(student.id));list.replaceChildren();
      if(!selectedStudents.length&&!matches.length){list.append(node('p','当前班级名册中没有匹配的学生。','ui-empty'));return;}
      function appendOption(student){
        const option=node('button','','talk-student-option'),check=node('span',selected.has(student.id)?'✓':'','talk-student-check');
        option.type='button';option.dataset.id=student.id;option.setAttribute('role','option');option.setAttribute('aria-selected',String(selected.has(student.id)));
        check.setAttribute('aria-hidden','true');option.append(check,document.createTextNode(label(student)));
        option.onpointerdown=event=>event.preventDefault();
        option.onclick=()=>{const wasSelected=selected.has(student.id);if(singleOnly)selected.clear();if(!wasSelected)selected.add(student.id);else if(!singleOnly)selected.delete(student.id);update();};
        option.onkeydown=event=>{if(event.key==='Escape'){close();input.focus();}else if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();const options=[...list.querySelectorAll('[role="option"]')],index=options.indexOf(option),next=(index+(event.key==='ArrowDown'?1:-1)+options.length)%options.length;options[next]?.focus();}};
        list.append(option);
      }
      if(selectedStudents.length){list.append(node('p',`已选中（${selectedStudents.length}）`,'talk-student-group'));selectedStudents.slice(0,100).forEach(appendOption);if(selectedStudents.length>100)list.append(node('p','已选学生仅显示前 100 名；可用“全班学生”取消全选。','talk-student-hint'));}
      if(selectedStudents.length&&matches.length)list.append(node('p','筛选结果','talk-student-group'));
      matches.slice(0,100).forEach(appendOption);
      if(!matches.length&&selectedStudents.length)list.append(node('p','没有其他匹配学生；已选学生仍显示在上方。','talk-student-group'));
      if(matches.length>100)list.append(node('p','筛选结果仅显示前 100 项，请继续输入学号或姓名缩小范围。','talk-student-hint'));
    }
    input.onfocus=open;input.oninput=()=>{if(!list.hidden)renderOptions();else open();};
    input.onkeydown=event=>{if(event.key==='Escape')close();if(event.key==='ArrowDown'){event.preventDefault();open();list.querySelector('[role="option"]')?.focus();}};
    toggle.onclick=()=>{if(list.hidden){open();input.focus();}else close();};
    allInput.onchange=()=>{selected.clear();if(allInput.checked)for(const student of students)selected.add(student.id);update();};
    root.addEventListener('focusout',()=>setTimeout(()=>{if(!root.contains(document.activeElement))close();},0));
    update();return {element:root,input,toggle,allInput,get selectedIds(){return [...selected];}};
  }
  function syncTrendStudents(){
    const select=$('talk-trend-student'),before=select.value,ids=selectedIds(),names=new Map(state.students.map(student=>[student.id,student]));
    select.replaceChildren(new Option('请选择学生',''));
    for(const id of ids){const student=names.get(id);if(student)select.append(new Option((student.number||'无学号')+' · '+student.name,id));}
    select.value=ids.includes(before)?before:ids[0]||'';select.disabled=!ids.length;
  }
  function setStudentSearch(selected=[]){
    const host=$('talk-student');host.replaceChildren();
    state.search=createStudentPicker(state.students,selected,!!state.editingId);
    state.search.input.disabled=!state.classId;state.search.toggle.disabled=!state.classId;state.search.allInput.disabled=!state.classId||!state.students.length||!!state.editingId;
    host.append(state.search.element);syncTrendStudents();
    state.search.element.addEventListener('change',()=>{syncTrendStudents();renderTrendEmpty('已更新所选学生；点击“查看趋势”加载评价趋势。');});
  }
  async function selectClass(){
    const generation=++state.generation;
    state.classId=$('talk-class').value;state.students=[];state.records=[];state.editingId='';state.editingRecord=null;state.ratingItems=[];dimensions=[];renderRatingFields();
    $('talk-form').reset();$('talk-class').value=state.classId;$('talk-date').value=today();$('talk-count').value='0 / 800';
    $('talk-save').textContent='保存记录';$('talk-cancel').hidden=true;
    setStudentSearch();renderRecords();renderTrendEmpty('先选择班级和学生，再查看趋势。');feedback('');
    if(!state.classId)return;
    try{
      const roster=await api(base()+'/roster');if(generation!==state.generation)return;
      state.students=roster.map(item=>({id:item.id,name:item.name,number:item.number}));setStudentSearch();
      await loadRatingItems();if(generation!==state.generation)return;
      await loadRecords();
    }catch(error){if(generation===state.generation)feedback(error.message,true);}
  }
  function ratings(){
    return Object.fromEntries(dimensions.flatMap(([key])=>{const selected=document.querySelector(`input[name="rating-${key}"]:checked`);return selected?[[key,Number(selected.value)]]:[];}));
  }
  function ratingNotes(){return Object.fromEntries(dimensions.flatMap(([key])=>{const note=document.getElementById('rating-note-'+key),value=note?.value.trim();return value&&document.querySelector(`input[name="rating-${key}"]:checked`)?[[key,value]]:[];}));}
  function clearRatings(){for(const input of document.querySelectorAll('.talk-ratings input[type="radio"]'))input.checked=false;}
  function renderRatingFields(){
    $('talk-rating-fields').replaceChildren();
    for(const [key,label] of dimensions.filter(([key])=>state.ratingItems.find(item=>item.key===key)?.active)){
      const row=node('div','','talk-rating-row'),first=node('div','','talk-rating-first'),title=node('span',label,'talk-rating-name');first.append(title);
      for(const [value,text] of [[1,'加分'],[-1,'减分']]){
        const option=node('label','','talk-rating-choice'),radio=document.createElement('input');
        radio.type='radio';radio.name='rating-'+key;radio.value=String(value);option.append(radio,document.createTextNode(text));first.append(option);
      }
      const note=document.createElement('input');note.id='rating-note-'+key;note.className='ui-field talk-rating-note';note.maxLength=50;note.placeholder='备注（选填，最多 50 字）';note.setAttribute('aria-label',label+'备注');
      const actions=node('div','','talk-rating-actions'),clear=node('button','清空','ui-button ui-button--quiet ui-button--small'),remove=node('button','删除','ui-button ui-button--danger ui-button--small');
      clear.type=remove.type='button';clear.setAttribute('aria-label','清空'+label+'评价和备注');clear.onclick=()=>{const selected=row.querySelector('input:checked');if(selected)selected.checked=false;note.value='';};
      remove.setAttribute('aria-label','删除评价项'+label);remove.onclick=async()=>{
        const confirmed=window.WswyUI?.confirm?await window.WswyUI.confirm({title:'删除评价项',message:`删除“${label}”后，新记录将不再显示它；历史记录仍保留。`,danger:true,confirmLabel:'删除'}):confirm(`删除评价项“${label}”？历史记录仍保留。`);
        if(!confirmed)return;remove.disabled=true;
        try{await api(base()+'/rating-items/'+encodeURIComponent(key),'DELETE');await loadRatingItems();feedback('评价项已删除。');}catch(error){feedback(error.message,true);}finally{remove.disabled=false;}
      };
      actions.append(clear,remove);row.append(first,note,actions);
      $('talk-rating-fields').append(row);
    }
  }
  async function loadRatingItems(){
    const selected=ratings(),notes=ratingNotes();
    const result=await api(base()+'/rating-items');state.ratingItems=result.items;
    dimensions=result.items.filter(item=>!item.deleted).map((item,index)=>[item.key,item.label,colors[index%colors.length]]);
    renderRatingFields();
    for(const [key,value] of Object.entries(selected)){const input=document.querySelector(`input[name="rating-${key}"][value="${value}"]`);if(input)input.checked=true;}
    for(const [key,value] of Object.entries(notes)){const input=document.getElementById('rating-note-'+key);if(input)input.value=value;}
  }
  function resetForm(){
    const classId=state.classId,students=selectedIds();
    $('talk-form').reset();$('talk-class').value=classId;state.editingId='';state.editingRecord=null;setStudentSearch(students);
    $('talk-count').value='0 / 800';$('talk-date').value=today();
    $('talk-save').textContent='保存记录';$('talk-cancel').hidden=true;
  }
  function renderRecords(){
    const host=$('talk-records');host.replaceChildren();$('talk-limited').hidden=true;
    if(!state.classId){host.append(node('p','请选择班级。','ui-empty'));return;}
    if(!state.records.length){host.append(node('p','当前时间范围暂无记录。','ui-empty'));return;}
    const names=new Map(state.students.map(student=>[student.id,(student.number||'无学号')+' · '+student.name]));
    for(const record of state.records){
      const item=node('article','','talk-record'),heading=node('div','','talk-record-head'),main=node('div','','talk-record-main');
      main.append(node('strong',names.get(record.student_id)||'已不在当前名册的学生'),node('time',String(record.occurred_on).slice(0,10)));
      const actions=node('div','','talk-record-actions'),edit=node('button','编辑','ui-button ui-button--quiet ui-button--small'),remove=node('button','删除','ui-button ui-button--danger ui-button--small');
      edit.type=remove.type='button';edit.onclick=()=>editRecord(record);remove.onclick=()=>deleteRecord(record);
      actions.append(edit,remove);heading.append(main,actions);item.append(heading,node('p',record.content,'talk-record-content'));
      const chips=node('div','','talk-record-ratings');for(const [key,value] of Object.entries(record.ratings||{})){const label=state.ratingItems.find(item=>item.key===key)?.label||key;if(value===1||value===-1){const item=node('div'),badge=node('span',label+' '+(value===1?'加分':'减分'),'ui-badge '+(value===-1?'ui-badge--warning':''));item.append(badge);if(record.rating_notes?.[key])item.append(node('p',record.rating_notes[key],'talk-record-rating-note'));chips.append(item);}}
      if(chips.childElementCount)item.append(chips);host.append(item);
    }
  }
  async function loadRecords(cursor=null){
    if(!state.classId)return;
    const generation=state.generation;
    const from=$('talk-from').value,to=$('talk-to').value;
    if(!from||!to||from>to)throw new Error('请选择有效的查询日期');
    const request=state.recordRequest={};
    const result=await api(base()+'/records?'+new URLSearchParams({from,to,...(cursor?{cursor}:{})}));
    if(generation!==state.generation||state.recordRequest!==request)return;
    state.records=cursor?state.records.concat(result.records):result.records;
    renderRecords();
    const more=$('talk-limited');
    more.hidden=!result.nextCursor;
    more.onclick=()=>loadRecords(result.nextCursor).catch(error=>feedback(error.message,true));
  }
  function editRecord(record){
    state.editingId=record.id;state.editingRecord=record;setStudentSearch([record.student_id]);$('talk-content').value=record.content;
    $('talk-count').value=Array.from(record.content).length+' / 800';$('talk-date').value=String(record.occurred_on).slice(0,10);clearRatings();
    for(const input of document.querySelectorAll('.talk-rating-note'))input.value='';
    for(const [key,value] of Object.entries(record.ratings||{})){const input=document.querySelector(`input[name="rating-${key}"][value="${value}"]`);if(input)input.checked=true;}
    for(const [key,value] of Object.entries(record.rating_notes||{})){const input=document.getElementById('rating-note-'+key);if(input)input.value=value;}
    $('talk-save').textContent='保存修改';$('talk-cancel').hidden=false;$('talk-form').scrollIntoView({block:'start',behavior:'smooth'});loadTrend().catch(error=>feedback(error.message,true));
  }
  async function deleteRecord(record){
    const confirmed=window.WswyUI?.confirm?await window.WswyUI.confirm({title:'删除谈话记录',message:'确定删除这条记录吗？删除后趋势会重新计算。',danger:true,confirmLabel:'删除'}):confirm('确定删除这条谈话记录吗？');
    if(!confirmed)return;
    try{await api(base()+'/records/'+record.id,'DELETE');if(state.editingId===record.id)resetForm();await Promise.all([loadRecords(),loadTrend()]);feedback('记录已删除。');}
    catch(error){feedback(error.message,true);}
  }
  async function save(event){
    event.preventDefault();if(!state.classId)return feedback('请先选择班级。',true);
    const students=selectedIds();if(!students.length)return feedback('请从下拉列表中勾选学生。',true);
    const content=$('talk-content').value.trim();if(!content||Array.from(content).length>800)return feedback('谈话内容应为 1 至 800 字。',true);
    const editing=state.editingId;
    if(editing&&students.length!==1)return feedback('修改已有记录时只能选择一名学生。',true);
    if(!editing&&students.length>1){
      const confirmed=window.WswyUI?.confirm?await window.WswyUI.confirm({title:'确认保存多名学生的记录',message:`将相同谈话内容和评价分别保存给 ${students.length} 名学生。`,confirmLabel:'分别保存'}):confirm(`确定给 ${students.length} 名学生分别保存这条记录吗？`);
      if(!confirmed)return;
    }
    const inactiveKeys=new Set(state.ratingItems.filter(item=>!item.active||item.deleted).map(item=>item.key));
    const preserved=Object.fromEntries(Object.entries(state.editingRecord?.ratings||{}).filter(([key])=>inactiveKeys.has(key)));
    const preservedNotes=Object.fromEntries(Object.entries(state.editingRecord?.rating_notes||{}).filter(([key])=>inactiveKeys.has(key)));
    const body={studentIds:students,studentId:students[0],occurredOn:$('talk-date').value,content,ratings:{...preserved,...ratings()},ratingNotes:{...preservedNotes,...ratingNotes()}};
    const button=$('talk-save');button.disabled=true;
    try{
      const result=await api(base()+'/records'+(editing?'/'+editing:'/batch'),editing?'PATCH':'POST',body);
      resetForm();await Promise.all([loadRecords(),loadTrend()]);feedback(editing?'修改已保存。':`已分别保存 ${result.created} 名学生的谈话记录。`);
    }catch(error){feedback(error.message,true);}finally{button.disabled=false;}
  }
  function renderTrendEmpty(message){$('talk-trend').replaceChildren(node('p',message,'ui-empty'));}
  function plot(data){
    const host=$('talk-trend');host.replaceChildren();
    if(!data.points.length){renderTrendEmpty('所选时间范围内没有这名学生的评价记录。');return;}
    host.append(node('p','共 '+data.recordCount+' 条谈话记录；纵轴是累计净分，仅反映已选评价项。','talk-note'));
    const legend=node('div','','talk-legend');for(const [key,label,color] of dimensions){const item=node('span',label+' '+(data.totals[key]>0?'+':'')+data.totals[key]);item.style.setProperty('--line-color',color);legend.append(item);}host.append(legend);
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 760 280');svg.setAttribute('role','img');svg.setAttribute('aria-label','评价项累计净分趋势图');
    const values=data.points.flatMap(point=>dimensions.map(([key])=>point.values[key]));const min=Math.min(0,...values),max=Math.max(0,...values),span=Math.max(1,max-min);
    const x=index=>56+(data.points.length===1?324:index/(data.points.length-1)*648),y=value=>235-(value-min)/span*190;
    const line=(x1,y1,x2,y2,color,dash='')=>{const element=document.createElementNS(ns,'line');for(const [key,value] of Object.entries({x1,y1,x2,y2,stroke:color,'stroke-width':1}))element.setAttribute(key,value);if(dash)element.setAttribute('stroke-dasharray',dash);svg.append(element);};
    for(let tick=0;tick<=4;tick++){const value=min+span*tick/4;line(56,y(value),704,y(value),'#d3e2e7',value===0?'5 4':'');const label=document.createElementNS(ns,'text');label.setAttribute('x','45');label.setAttribute('y',String(y(value)+4));label.setAttribute('text-anchor','end');label.textContent=Number.isInteger(value)?String(value):value.toFixed(1);svg.append(label);}
    for(const [key,,color] of dimensions){
      const poly=document.createElementNS(ns,'polyline');poly.setAttribute('fill','none');poly.setAttribute('stroke',color);poly.setAttribute('stroke-width','2.5');poly.setAttribute('points',data.points.map((point,index)=>x(index)+','+y(point.values[key])).join(' '));svg.append(poly);
      for(let index=0;index<data.points.length;index++){const circle=document.createElementNS(ns,'circle');circle.setAttribute('cx',String(x(index)));circle.setAttribute('cy',String(y(data.points[index].values[key])));circle.setAttribute('r','3');circle.setAttribute('fill',color);svg.append(circle);}
    }
    for(const index of [...new Set([0,Math.floor((data.points.length-1)/2),data.points.length-1])]){const label=document.createElementNS(ns,'text');label.setAttribute('x',String(x(index)));label.setAttribute('y','265');label.setAttribute('text-anchor','middle');label.textContent=data.points[index].date.slice(5);svg.append(label);}
    host.append(svg);
  }
  async function loadTrend(){
    if(!state.classId||!trendStudentId()){renderTrendEmpty('先选择班级和学生，再查看趋势。');return;}
    const generation=state.generation,studentId=trendStudentId();let from,to;
    if(state.mode==='month'){({from,to}=monthRange($('talk-month').value));}
    else{from=$('talk-from').value;to=$('talk-to').value;}
    if(!from||!to||from>to){renderTrendEmpty('请选择有效的日期范围。');return;}
    const result=await api(base()+'/trends?'+new URLSearchParams({studentId,from,to}));
    if(generation===state.generation&&studentId===trendStudentId())plot(result);
  }
  function setMode(mode){
    state.mode=mode;$('talk-month-mode').setAttribute('aria-pressed',String(mode==='month'));
    $('talk-term-mode').setAttribute('aria-pressed',String(mode==='term'));
    $('talk-month-label').hidden=mode!=='month';$('talk-term-label').hidden=mode!=='term';
    loadTrend().catch(error=>feedback(error.message,true));
  }
  async function init(){
    const date=today(),month=date.slice(0,7),range=monthRange(month);
    $('talk-date').value=date;$('talk-date').max=date;$('talk-from').value=range.from;$('talk-to').value=range.to;$('talk-month').value=month;
    renderRatingFields();setStudentSearch();$('talk-content').addEventListener('input',()=>{const field=$('talk-content'),characters=Array.from(field.value);if(characters.length>800)field.value=characters.slice(0,800).join('');$('talk-count').value=Array.from(field.value).length+' / 800';});
    $('talk-class').onchange=selectClass;$('talk-form').onsubmit=save;$('talk-cancel').onclick=()=>{resetForm();feedback('');};
    $('talk-load').onclick=()=>Promise.all([loadRecords(),loadTrend()]).catch(error=>feedback(error.message,true));
    $('talk-month').onchange=()=>loadTrend().catch(error=>feedback(error.message,true));
    $('talk-trend-student').onchange=()=>loadTrend().catch(error=>feedback(error.message,true));
    $('talk-view-trend').onclick=()=>loadTrend().catch(error=>feedback(error.message,true));
    $('talk-month-mode').onclick=()=>setMode('month');$('talk-term-mode').onclick=()=>setMode('term');
    $('talk-add-rating').onclick=async()=>{if(!state.classId)return feedback('请先选择班级。',true);const input=window.WswyUI?.prompt?await window.WswyUI.prompt({title:'添加评价项',label:'评价项名称（2 至 8 字）',required:true}):prompt('评价项名称（2 至 8 字）');if(input===null)return;const label=String(input).trim();if(Array.from(label).length<2||Array.from(label).length>8)return feedback('评价项名称应为 2 至 8 字。',true);try{await api(base()+'/rating-items','POST',{label});await loadRatingItems();feedback('评价项已添加。');}catch(error){feedback(error.message,true);}};
    $('logout').onclick=feature.logout;
    try{
      const context=await feature.ready;
      for(const item of context.classes){const grade=context.grades.find(grade=>grade.id===item.grade_id);const option=node('option',(grade?.name||'')+' · '+item.name);option.value=item.id;$('talk-class').append(option);}
      $('app').hidden=false;
      $('talk-class').value=context.classId;
      await selectClass();
    }catch(error){feature.showError(error);}
  }
  init();
})();
