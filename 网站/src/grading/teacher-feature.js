(function(){
  const root='/grading-api/api/v1';
  const token=()=>sessionStorage.getItem('wswy_role_token');
  const headers=()=>token()?{Authorization:'Bearer '+token()}:{};
  const fetchJson=async(path,{base=false,method='GET',body}={})=>{
    const requestHeaders=base?{}:headers();
    if(body!==undefined)requestHeaders['Content-Type']='application/json';
    const response=await fetch(root+'/identity'+path,{method,credentials:'same-origin',headers:requestHeaders,body:body===undefined?undefined:JSON.stringify(body)});
    const data=await response.json().catch(()=>({}));
    if(!response.ok){const error=new Error(data.error||'请重新登录');error.status=response.status;throw error;}
    return data;
  };
  const sessionPromise=(async()=>{
    const previousToken=token();
    let session;
    if(previousToken){
      try{session=await fetchJson('/session');}
      catch(error){if(error.status!==401)throw error;sessionStorage.removeItem('wswy_role_token');}
    }
    if(session?.user?.role==='teacher')return session;
    const baseSession=await fetchJson('/session',{base:true});
    if(baseSession.user?.mustChangePassword)throw new Error('请先修改初始密码');
    const teacherRoles=(baseSession.roles||[]).filter(item=>item.role==='teacher');
    if(teacherRoles.length!==1)throw new Error('请先选择教师身份');
    const selected=await fetchJson('/select-role',{base:true,method:'POST',body:{membershipId:teacherRoles[0].membership_id,...(previousToken?{previousToken}:{})}});
    sessionStorage.setItem('wswy_role_token',selected.roleToken);
    return fetchJson('/session');
  })();
  const ready=(async()=>{
    const session=await sessionPromise;
    if(session.user?.role!=='teacher')throw new Error('请先选择教师身份');
    if(session.user?.mustChangePassword)throw new Error('请先修改初始密码');
    if(!session.permissions?.includes('school.structure.view'))throw new Error('当前教师身份没有班级结构查看权限');
    const structure=await fetchJson('/structure');
    const classes=window.WswyClassOrder.sort(structure.classes||[],structure.grades||[]);
    if(!classes.length)throw new Error('尚未分配负责班级，请联系超级管理员');
    const key='wswy_teacher_class_'+session.user.id;
    let classId=sessionStorage.getItem(key);
    if(!classes.some(item=>item.id===classId))classId=classes[0].id;
    sessionStorage.setItem(key,classId);
    window.WswyTeacherFeature.currentClassId=classId;
    const selected=classes.find(item=>item.id===classId);
    const grade=structure.grades?.find(item=>item.id===selected.grade_id);
    const batchClass=document.getElementById('batch-class');
    if(batchClass?.tagName==='SELECT'){
      batchClass.replaceChildren();
      for(const item of classes){
        const itemGrade=structure.grades?.find(g=>g.id===item.grade_id);
        const option=document.createElement('option');
        option.value=item.id;
        option.textContent=(itemGrade?.name||'')+' · '+item.name;
        option.dataset.grade=itemGrade?.name||'';
        option.dataset.className=(itemGrade?.name||'')+item.name;
        batchClass.append(option);
      }
      batchClass.value=classId;
      batchClass.addEventListener('change',()=>{sessionStorage.setItem(key,batchClass.value);location.reload();});
    }
    const main=document.querySelector('.app-main')||document.querySelector('main');
    if(main&&!batchClass&&!document.body.dataset.manualClass){
      const label=document.createElement('label');label.className='teacher-class-picker';label.textContent='当前班级';
      const select=document.createElement('select');select.setAttribute('aria-label','选择负责班级');
      for(const item of classes){const option=document.createElement('option');option.value=item.id;option.textContent=(structure.grades?.find(g=>g.id===item.grade_id)?.name||'')+' · '+item.name;select.append(option);}
      select.value=classId;select.addEventListener('change',()=>{sessionStorage.setItem(key,select.value);location.reload();});
      label.append(select);main.prepend(label);
    }
    return {classId,selected,grade,session,classes,grades:structure.grades||[],classStorageKey:key};
  })();
  async function logout(){
    await fetch(root+'/identity/logout',{method:'POST',credentials:'same-origin',headers:headers()}).catch(()=>{});
    sessionStorage.removeItem('wswy_role_token');location.href='/grading/account.html';
  }
  const logoutButton=document.getElementById('logout');
  if(logoutButton&&!logoutButton.onclick)logoutButton.onclick=logout;
  function showError(error){
    const main=document.querySelector('.app-main')||document.querySelector('main');
    if(!main)return;
    const container=main.hidden?document.createElement('div'):main;
    if(main.hidden){container.className='app-main teacher-feature-gate';main.before(container);}
    let panel=document.getElementById('teacher-feature-error');
    if(!panel){panel=document.createElement('section');panel.id='teacher-feature-error';panel.className='teacher-feature-error';panel.setAttribute('role','alert');container.prepend(panel);}
    const title=document.createElement('h2');title.textContent='暂时无法打开此功能';
    const message=document.createElement('p');message.textContent=error?.message||'请检查网络后重试。';
    const link=document.createElement('a');link.href='/grading/account.html?select=1';link.textContent='检查登录身份';
    const retry=document.createElement('button');retry.type='button';retry.className='secondary';retry.textContent='重试';retry.addEventListener('click',()=>location.reload());
    panel.replaceChildren(title,message,link,retry);
  }
  async function setClassId(classId){
    const context=await ready,selected=context.classes.find(item=>item.id===classId);
    if(!selected)throw new Error('该班级不在你的负责范围内');
    context.classId=classId;context.selected=selected;context.grade=context.grades.find(item=>item.id===selected.grade_id);
    sessionStorage.setItem(context.classStorageKey,classId);
    window.WswyTeacherFeature.currentClassId=classId;
    const picker=document.querySelector('.teacher-class-picker select');if(picker)picker.value=classId;
  }
  window.WswyTeacherFeature={ready,sessionPromise,headers,logout,showError,setClassId,base:async(classId)=>{const context=await ready,id=classId||context.classId;if(!context.classes.some(item=>item.id===id))throw new Error('该班级不在你的负责范围内');return root+'/classes/'+id;}};
})();
