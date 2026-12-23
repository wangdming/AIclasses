export async function loadCompositionPhoto({img,state,load,isCurrent=()=>true,onReady=()=>{}}){
  img.hidden=true;
  state.hidden=false;
  state.textContent='加载中';
  try{
    const url=await load();
    if(!isCurrent())return;
    img.src=url;
    await img.decode();
    if(!isCurrent())return;
    img.hidden=false;
    state.hidden=true;
    onReady(url);
  }catch{
    if(!isCurrent())return;
    img.removeAttribute('src');
    img.hidden=true;
    state.textContent='丢失';
    state.hidden=false;
  }
}
