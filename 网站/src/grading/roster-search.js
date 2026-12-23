(()=>{
  const normal=value=>String(value??'').normalize('NFKC').trim().toLocaleLowerCase('zh-CN');
  const order=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
  function compareNumbers(a,b){
    const left=String(a??'').trim(),right=String(b??'').trim();
    if(!left||!right)return left? -1:right?1:0;
    const leftNumeric=/^[0-9]+$/.test(left),rightNumeric=/^[0-9]+$/.test(right);
    if(leftNumeric!==rightNumeric)return leftNumeric?-1:1;
    if(leftNumeric){const first=BigInt(left),second=BigInt(right);if(first!==second)return first<second?-1:1;return left<right?-1:left>right?1:0;}
    return order.compare(left,right)|| (left<right?-1:left>right?1:0);
  }
  function sort(students){return [...students].sort((a,b)=>compareNumbers(a.number??a.student_number,b.number??b.student_number)||order.compare(a.name??a.display_name??'',b.name??b.display_name??'')||String(a.id??'').localeCompare(String(b.id??'')));}
  function filter(students,query){
    const needle=normal(query);
    return sort(needle?students.filter(student=>normal(student.number).includes(needle)||normal(student.name).includes(needle)):students);
  }
  function create({students,selectedId='',idPrefix='roster'}){
    const root=document.createElement('div'),input=document.createElement('input'),list=document.createElement('div'),hint=document.createElement('p');
    root.className='roster-search';list.className='roster-search-options';hint.className='roster-search-hint';
    input.type='search';input.autocomplete='off';input.placeholder='输入学号或姓名后选择学生';
    input.id=idPrefix+'-input';input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');
    input.setAttribute('aria-controls',idPrefix+'-options');input.setAttribute('aria-expanded','false');
    list.id=idPrefix+'-options';list.setAttribute('role','listbox');list.hidden=true;
    hint.setAttribute('role','status');hint.setAttribute('aria-live','polite');
    let selected=students.find(student=>student.id===selectedId)||null,active=-1,matches=[];
    if(selected)input.value=(selected.number||'无学号')+' · '+selected.name;
    const show=()=>{list.hidden=false;input.setAttribute('aria-expanded','true');};
    const hide=()=>{list.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');};
    function choose(student){selected=student;input.value=(student.number||'无学号')+' · '+student.name;
      hint.textContent='已选中学号 '+(student.number||'无学号')+' 的学生';hide();root.dispatchEvent(new Event('change'));}
    function render(){
      matches=filter(students,input.value);active=-1;list.replaceChildren();
      const duplicateNames=new Set(matches.filter(student=>matches.some(other=>other.id!==student.id&&other.name===student.name)).map(student=>student.name));
      if(!matches.length){hint.textContent='当前班级名册中没有匹配的学生';hide();return;}
      hint.textContent=duplicateNames.size?'有同名学生，请根据学号选择。共 '+matches.length+' 条匹配':'共 '+matches.length+' 条匹配；请明确选择一名学生';
      matches.slice(0,80).forEach((student,index)=>{
        const option=document.createElement('button');option.type='button';option.className='roster-search-option';
        option.id=idPrefix+'-option-'+index;option.setAttribute('role','option');
        option.textContent=(student.number||'无学号')+' · '+student.name+(duplicateNames.has(student.name)?'（同名，请核对学号）':'');
        option.onpointerdown=event=>event.preventDefault();option.onclick=()=>choose(student);list.append(option);
      });show();
    }
    input.oninput=()=>{selected=null;root.dispatchEvent(new Event('change'));render();};
    input.onfocus=render;
    input.onkeydown=event=>{
      if(event.key==='Escape'){hide();return;}
      if(event.key==='ArrowDown'||event.key==='ArrowUp'){
        event.preventDefault();if(list.hidden)render();
        const options=[...list.querySelectorAll('[role="option"]')];if(!options.length)return;
        active=(active+(event.key==='ArrowDown'?1:-1)+options.length)%options.length;
        options.forEach((option,index)=>option.setAttribute('aria-selected',String(index===active)));
        input.setAttribute('aria-activedescendant',options[active].id);options[active].scrollIntoView({block:'nearest'});
      }else if(event.key==='Enter'&&!list.hidden){event.preventDefault();if(active>=0&&matches[active])choose(matches[active]);}
    };
    input.onblur=()=>setTimeout(()=>{if(!root.contains(document.activeElement))hide();},120);
    root.append(input,list,hint);
    return {element:root,input,get selectedId(){return selected?.id||'';}};
  }
  window.WswyRosterSearch={create,filter,sort,compareNumbers};
})();
