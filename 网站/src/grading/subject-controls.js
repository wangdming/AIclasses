(function(){
  function allowed(session,feature){
    const assigned=new Set(session?.user?.teacherSubjects||[]);
    if(!session?.permissions?.includes(feature))return [];
    return (session.subjectCatalog||[]).filter(item=>item.available&&assigned.has(item.code)&&item.features?.includes(feature));
  }
  function select(element,session,feature){
    const items=allowed(session,feature),previous=element.value;
    element.replaceChildren(...items.map(item=>new Option(item.name,item.name)));
    element.value=items.some(item=>item.name===previous)?previous:items[0]?.name||'';
    element.disabled=!items.length;
    return items;
  }
  function checkboxes(element,catalog){
    const options=new Map((catalog||[]).map(item=>[item.code,item]));
    for(const input of element.querySelectorAll('input[type="checkbox"]')){
      const item=options.get(input.value),enabled=!!item?.available;
      input.disabled=!enabled;
      input.parentElement.lastChild.textContent=(item?.name||input.value)+(enabled?'':'（待开放）');
    }
  }
  window.WswySubjectControls={allowed,select,checkboxes};
})();
