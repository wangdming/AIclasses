/* One teacher navigation and header for every workspace feature. */
(() => {
  const pages = [
    ['/grading/teacher.html', '工作台', '◫'],
    ['/grading/teacher.html#classes', '我的班级', '▦'],
    ['/grading/assignments.html', '收作业', '▣'],
    ['/grading/timed-homework.html', '限时作业批改', '◷'],
    ['/grading/english-homework.html', '英语作业批改', '◷'],
    ['/grading/index.html', '作文旁批', '✎'],
    ['/grading/drafts.html', '作文草稿润色', '▣'],
    ['/grading/talk-records.html', '谈话记录', '✧'],
    ['/grading/student-evidence.html', '学生历史证据', '◈'],
  ];
  const path = location.pathname === '/grading/' ? '/grading/index.html' : location.pathname;
  const active = pages.find(([href]) => href === path);
  if (!active) return;
  document.body.classList.add('workspace-body', 'teacher-shell-page');

  const oldHeader = document.querySelector('body > header');
  const header = oldHeader || document.createElement('header');
  const logout = header.querySelector('#logout') || document.createElement('button');
  logout.id = 'logout';
  logout.type = 'button';
  logout.className = 'link';
  logout.textContent = '退出登录';
  logout.hidden = false;
  header.replaceChildren();
  header.className = 'top';
  const toggle = document.createElement('button');
  toggle.id = 'nav-toggle';
  toggle.className = 'mobile-nav-toggle';
  toggle.type = 'button';
  toggle.textContent = '☰';
  toggle.setAttribute('aria-label', '打开导航');
  toggle.setAttribute('aria-expanded', 'false');
  const brand = document.createElement('a');
  brand.href = '/grading/teacher.html';
  brand.textContent = '课业时修';
  const mark = document.createElement('img');
  mark.src = '/logo.png'; mark.alt = ''; mark.width = mark.height = 24;
  mark.style.cssText = 'vertical-align:middle;margin-right:5px';
  brand.prepend(mark);
  const title = document.createElement('strong');
  title.textContent = path === '/grading/teacher.html' ? '教师工作台' : active[1];
  if (path === '/grading/teacher.html') {
    const school = document.createElement('span');
    school.id = 'header-school';
    title.append(school);
  }
  header.append(toggle, brand, title, logout);
  if (!oldHeader) document.body.prepend(header);

  let shell = document.querySelector('.app-shell');
  if (!shell) {
    shell = document.createElement('div');
    shell.className = 'app-shell';
    const main = document.querySelector('body > main');
    header.after(shell);
    if (main) {
      main.classList.add('app-main');
      shell.append(main);
      const login = document.querySelector('body > #login');
      if (login) main.prepend(login);
    }
  }
  if (!shell.querySelector('.app-main')) return;
  let backdrop = document.getElementById('nav-backdrop');
  if (!backdrop) {
    backdrop = document.createElement('button');
    backdrop.id = 'nav-backdrop';
    backdrop.className = 'mobile-nav-backdrop';
    backdrop.type = 'button';
    backdrop.setAttribute('aria-label', '关闭导航');
    shell.prepend(backdrop);
  }
  let nav = shell.querySelector('.app-nav');
  if (!nav) {
    nav = document.createElement('nav');
    nav.className = 'app-nav';
    backdrop.after(nav);
  }
  nav.setAttribute('aria-label', '教师导航');
  const heading = document.createElement('div');
  heading.className = 'app-nav-title';
  heading.textContent = '我的工作';
  const links = pages.map(([href, label, icon]) => {
    const link = document.createElement('a');
    link.href = href;
    const iconNode = document.createElement('span');
    iconNode.className = 'nav-icon';
    iconNode.setAttribute('aria-hidden', 'true');
    iconNode.textContent = icon;
    const labelNode = document.createElement('span');
    labelNode.className = 'nav-label';
    labelNode.textContent = label;
    link.append(iconNode, labelNode);
    return link;
  });
  const markActive = () => {
    const target = path === '/grading/teacher.html' && location.hash === '#classes'
      ? path + location.hash : path;
    pages.forEach(([href], index) => {
      if (href === target) links[index].setAttribute('aria-current', 'page');
      else links[index].removeAttribute('aria-current');
    });
  };
  markActive();
  window.addEventListener('hashchange', markActive);
  const foot = document.createElement('div');
  foot.className = 'nav-foot';
  foot.textContent = '仅显示本人负责班级。';
  nav.replaceChildren(heading, ...links, foot);
  window.WswyTeacherShell={setSubjects(subjects){
    const assigned=new Set(subjects||[]);
    links[3].hidden=!assigned.has('chinese');
    links[4].hidden=!assigned.has('english');
    for(const index of [2,5,6,7,8])links[index].hidden=!assigned.has('chinese');
  }};
  links[4].hidden=true;
  const roleToken=sessionStorage.getItem('wswy_role_token');
  fetch('/grading-api/api/v1/identity/session',{credentials:'same-origin',
    headers:roleToken?{Authorization:'Bearer '+roleToken}:{}})
    .then(response=>response.ok?response.json():null)
    .then(session=>{if(session?.user?.role==='teacher')window.WswyTeacherShell.setSubjects(session.user.teacherSubjects);})
    .catch(()=>{});

})();

// Opt-in transport. Keep the original API response and progress contracts.
(()=>{
  const bucket='https://example-school-assets.oss-cn-shanghai.aliyuncs.com/';
  const flag='X-Wswy-Transfer';
  let retryAt=0;
  const sameSite=url=>typeof url==='string'&&url.startsWith('/grading-api/api/v1/');
  const digest=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    await blob.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');
  const asJson=(headers,mode)=>({...headers,[flag]:mode,'Content-Type':'application/json'});
  function postObject(grant,file,signal,progress){
    if(grant.url!==bucket||!/^production\/staging\/[a-f0-9]{64}$/.test(grant.fields?.key)||
       !/^[a-f0-9]{64}$/.test(grant.ticket))throw Error('无效的暂存授权');
    const data=new FormData();
    for(const [name,value] of Object.entries(grant.fields))data.append(name,value);
    data.append('file',file,'data.bin');
    return new Promise((resolve,reject)=>{
      const req=new XMLHttpRequest();
      req.open('POST',bucket);
      req.timeout=300000;
      req.withCredentials=false;
      if(progress)req.upload.onprogress=progress;
      const abort=()=>req.abort();
      if(signal?.aborted)return reject(signal.reason);
      signal?.addEventListener('abort',abort,{once:true});
      req.onloadend=()=>signal?.removeEventListener('abort',abort);
      req.onload=()=>req.status===204?resolve():reject(Error('暂存未确认'));
      req.onabort=req.onerror=req.ontimeout=()=>reject(Error('暂存中断'));
      req.send(data);
    });
  }
  async function stage(url,form,headers,signal,progress){
    if(!sameSite(url)||Date.now()<retryAt)return null;
    try{
      const file=form.get('file')||form.get('photo');
      if(!file||file.size<1||file.size>25*1024*1024)return null;
      const fields=Object.fromEntries([...form].filter(([,v])=>typeof v==='string'));
      const sha256=fields.sha256||await digest(file);
      const response=await fetch(url,{method:'POST',credentials:'same-origin',
        signal:signal?AbortSignal.any([signal,AbortSignal.timeout(7000)]):AbortSignal.timeout(7000),
        headers:asJson(headers,'issue'),body:JSON.stringify({name:file.name,size:file.size,sha256,fields})});
      if(!response.ok||response.headers.get(flag)!=='issue')return null;
      const grant=await response.json();
      await postObject(grant,file,signal,progress);
      return JSON.stringify({ticket:grant.ticket});
    }catch(error){
      if(signal?.aborted)throw error;
      retryAt=Date.now()+30000;return null;
    }
  }
  async function request(url,options={}){
    const {headers,signal,body,method='GET'}=options;
    if(!sameSite(url)||Date.now()<retryAt)return fetch(url,options);
    if(method==='POST'&&body instanceof FormData){
      const commit=await stage(url,body,headers,signal);
      if(!commit)return fetch(url,options);
      const result=await fetch(url,{...options,headers:asJson(headers,'commit'),body:commit});
      // Replay only if the server explicitly confirms the handler never ran.
      if(result.headers.get(flag)==='fallback')return fetch(url,options);
      return result;
    }
    if(method!=='GET'||!/(?:\/(?:image|marked|marked-image|thumbnail)|\/parent\/manage\/(?:archived-photos|teacher-photos|photos)\/[a-f0-9-]{36})(?:\?|$)/.test(url))
      return fetch(url,options);
    const response=await fetch(url,{...options,headers:{...headers,[flag]:'read'}});
    if(!response.ok||response.headers.get(flag)!=='read')return response;
    try{
      const item=await response.json();
      if(!item.url.startsWith(bucket+'production/')||!/^image\/(?:png|jpeg|webp|heic)$/.test(item.mime))throw Error();
      const timeout=AbortSignal.timeout(20000);
      const download=await fetch(item.url,{credentials:'omit',mode:'cors',redirect:'error',
        referrerPolicy:'no-referrer',signal:signal?AbortSignal.any([signal,timeout]):timeout});
      if(!download.ok)throw Error();
      const blob=await download.blob();
      if(blob.size!==item.size||await digest(blob)!==item.sha256)throw Error();
      const result=new Headers({'Content-Type':item.mime,'Cache-Control':'private, no-store'});
      for(const key of ['X-Timed-Sheet-Rect','X-Timed-Photo-Width','X-Timed-Photo-Height']){
        const value=response.headers.get(key);if(value)result.set(key,value);
      }
      return new Response(blob,{headers:result});
    }catch(error){
      if(signal?.aborted)throw error;
      retryAt=Date.now()+30000;
      return fetch(url,options);
    }
  }
  async function send(xhr,url,form,headers){
    const controller=new AbortController(),abort=xhr.abort.bind(xhr);
    xhr.abort=()=>{controller.abort();abort();xhr.onabort?.();};
    let body;
    try{body=await stage(url,form,headers,controller.signal,xhr.upload.onprogress);}
    catch{if(controller.signal.aborted)return;}
    if(controller.signal.aborted)return;
    xhr.abort=abort;
    if(!body){xhr.send(form);return;}
    const complete=xhr.onload;
    xhr.onload=function(event){
      xhr.onload=complete;
      if(xhr.getResponseHeader(flag)!=='fallback')return complete.call(xhr,event);
      const timeout=xhr.timeout,withCredentials=xhr.withCredentials;
      xhr.open('POST',url);xhr.timeout=timeout;xhr.withCredentials=withCredentials;
      for(const [key,value] of Object.entries(headers))xhr.setRequestHeader(key,value);
      xhr.send(form);
    };
    xhr.upload.onprogress=null;
    xhr.setRequestHeader(flag,'commit');
    xhr.setRequestHeader('Content-Type','application/json');
    xhr.send(body);
  }
  window.WswyFiles={request,send};
})();
