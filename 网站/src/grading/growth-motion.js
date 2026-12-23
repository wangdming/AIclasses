(function(){
  const running=new WeakMap();
  function growthCount(node,value){
    if(!node)return;
    if(value===null||value===undefined||!Number.isFinite(Number(value))){node.textContent='—';return;}
    const target=Math.max(0,Math.round(Number(value)));
    const current=Number(node.dataset.value||0);
    node.dataset.value=String(target);
    if(matchMedia('(prefers-reduced-motion: reduce)').matches||document.hidden){node.textContent=target.toLocaleString('zh-CN');return;}
    const previous=running.get(node);if(previous)cancelAnimationFrame(previous);
    const duration=720,start=performance.now();
    function frame(now){const t=Math.min(1,(now-start)/duration),ease=1-Math.pow(1-t,3);node.textContent=Math.round(current+(target-current)*ease).toLocaleString('zh-CN');if(t<1)running.set(node,requestAnimationFrame(frame));else running.delete(node);}
    running.set(node,requestAnimationFrame(frame));
  }
  window.growthCount=growthCount;
})();
