import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const source=await fs.readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
const helpers=source.slice(source.indexOf('  function sizeModalImage()'),source.indexOf('  const originalImagePoint='));
const openSource=source.slice(source.indexOf('  async function openImage('),source.indexOf('  function preview()'));

function fixture(english=false){
  const elements=new Map(),requests=[],revoked=[],waiting=new Map();
  const $=id=>{
    if(!elements.has(id))elements.set(id,{disabled:false,textContent:'',style:{},parentElement:{},
      width:1200,height:1800,clientWidth:600,clientHeight:900,
      classList:{toggle(){}},showModal(){this.open=true;},scrollTo(){}});
    return elements.get(id);
  };
  const state={modalImage:{},modalZoom:null,modalGallery:[],modalSourceUrl:null,
    modalUrl:null,modalRequest:0,modalRotation:0,markTarget:null};
  const gallery=['one','two','three'].map((name,index)=>({url:'/photos/'+name+'/marked',label:'第 '+(index+1)+' 张错题旁批'}));
  const privateImage=url=>{requests.push(url);return new Promise(resolve=>waiting.set(url,resolve));};
  class Image{async decode(){}}
  const run=new Function('english','state','$','privateImage','Image','URL','drawModalImage','reportError',
    helpers+openSource+'return {openImage,handleImageKey,jumpModalImage,moveModalPage,zoomModalImage,sizeModalImage,updateModalNavigation};')(
    english,state,$,privateImage,Image,{revokeObjectURL:url=>revoked.push(url)},()=>{},error=>{throw error;});
  return {state,$,gallery,run,requests,revoked,waiting};
}

test('缩放仅改显示尺寸，默认适应窗口，从实际比例放大，保留画布坐标和图片',()=>{
  const {state,$,run,requests}=fixture(),canvas=$('timed-image-large');
  $('timed-image-viewport').clientHeight=450;
  run.sizeModalImage();assert.equal(canvas.style.width,'300px');
  run.zoomModalImage(1.25);assert.equal(canvas.style.width,'375px');
  assert.equal(canvas.width,1200);assert.equal(canvas.height,1800);
  run.zoomModalImage(99);assert.equal(state.modalZoom,4);
  assert.equal($('timed-image-zoom-in').disabled,true);
  run.zoomModalImage(0);assert.equal(state.modalZoom,.25);
  assert.equal($('timed-image-zoom-out').disabled,true);
  assert.deepEqual(requests,[]);
});

test('适应模式同时约束宽高，极长图片允许低于手动缩放范围，旋转或改变可用空间重新适配',()=>{
  const {state,$,run}=fixture(),canvas=$('timed-image-large'),viewport=$('timed-image-viewport');
  for(const [w,h,vw,vh] of [[1000,5000,1280,540],[3508,2481,375,510],[2481,3508,1200,840],[1000,2400,400,264]]){
    canvas.width=w;canvas.height=h;viewport.clientWidth=vw;viewport.clientHeight=vh;
    state.modalZoom=null;run.sizeModalImage();
    const width=parseFloat(canvas.style.width),height=parseFloat(canvas.style.height);
    assert.ok(width<=vw&&height<=vh);
    assert.ok(vw-width<=1||vh-height<=1);
    assert.ok(Math.abs(width-height*w/h)<=1+w/h);
    run.zoomModalImage(.8);assert.ok(parseFloat(canvas.style.height)<height);
    assert.equal($('timed-image-fit').disabled,false);
  }
});

test('翻页保持旁批模式，首尾禁用越界按钮，标记位置时禁用翻页',()=>{
  const {state,$,gallery,run,requests}=fixture();
  state.modalGallery=gallery;state.modalSourceUrl=gallery[0].url;
  run.updateModalNavigation();assert.equal($('timed-image-prev').disabled,true);
  run.moveModalPage(-1);assert.deepEqual(requests,[]);
  run.moveModalPage(1);assert.deepEqual(requests,[gallery[1].url]);
  assert.equal(state.modalZoom,null);assert.equal(state.modalRotation,0);
  assert.match($('timed-image-page').textContent,/2／3/);
  state.modalSourceUrl=gallery[2].url;run.updateModalNavigation();
  assert.equal($('timed-image-next').disabled,true);
  state.markTarget=()=>{};run.moveModalPage(-1);
  assert.equal(requests.length,1);
});

test('快速翻页丢弃过时响应，释放旧图片，错误响应不展示上一页画面',async()=>{
  const {state,$,gallery,run,waiting,revoked}=fixture();
  state.modalUrl='blob:old';state.modalZoom=3;
  const first=run.openImage(gallery[0].url,null,gallery);
  const second=run.openImage(gallery[1].url,null,gallery);
  assert.equal($('timed-image-large').width,1);
  waiting.get(gallery[1].url)({url:'blob:new',photoWidth:500,photoHeight:800});
  await second;
  waiting.get(gallery[0].url)({url:'blob:late',photoWidth:500,photoHeight:800});
  await first;
  assert.equal(state.modalUrl,'blob:new');assert.equal(state.modalZoom,null);
  assert.deepEqual(revoked,['blob:old','blob:late']);
  assert.equal(state.modalSourceUrl,gallery[1].url);
});

test('按张隐藏、按页显示，异长照片连续编号',()=>{
  const {state,$,run,gallery}=fixture();
  gallery[0].regions=[{},{},{}];gallery[1].regions=[{},{}];gallery[2].regions=[{}];
  state.modalGallery=gallery;state.modalSourceUrl=gallery[1].url;state.feedback=gallery[1];
  state.column=1;state.whole=false;run.updateModalNavigation();
  assert.equal($('timed-image-page').textContent,'第 5／6 页 · 第 2 张');
  assert.equal($('timed-image-prev').textContent,'上一页');
  state.whole=true;run.updateModalNavigation();
  assert.equal($('timed-image-page').textContent,'第 2／3 张 · 含 2 页（第 4–5 页）');
  assert.equal($('timed-image-next').textContent,'下一张');
});

test('弹窗按编号跳转，按页和按张均支持长度不同的图片',async()=>{
  const {state,$,gallery,run,waiting,requests}=fixture();
  gallery[0].regions=[{},{},{}];gallery[1].regions=[{},{}];gallery[2].regions=[{}];
  state.modalGallery=gallery;state.modalSourceUrl=gallery[0].url;
  const input=$('timed-jump-number');
  input.setCustomValidity=msg=>input.error=msg;
  input.reportValidity=()=>{};
  $('timed-jump-unit').value='page';input.value='7';
  run.jumpModalImage();assert.match(input.error,/1 至 6/);assert.deepEqual(requests,[]);
  input.value='5';const first=run.jumpModalImage();
  assert.equal(state.column,1);
  waiting.get(gallery[1].url)({url:'blob:second'});await first;
  assert.equal(state.modalSourceUrl,gallery[1].url);
  input.value='3';$('timed-jump-unit').value='sheet';
  const second=run.jumpModalImage();
  waiting.get(gallery[2].url)({url:'blob:third'});await second;
  assert.equal(state.column,0);assert.equal(state.modalSourceUrl,gallery[2].url);
});

test('四方向键和侧边按钮共用连续页码，首尾禁止越界，加载中连按仍逐页切换',()=>{
  const {state,$,gallery,run,requests}=fixture();
  state.modalGallery=gallery.slice(0,2);state.modalSourceUrl=gallery[0].url;
  for(const sheet of gallery)sheet.regions=[{},{},{}];
  state.column=0;state.modalImage=null;state.whole=false;
  $('timed-image-dialog').open=true;
  const key=(key,extra={})=>{
    let consumed=false;
    run.handleImageKey({key,target:{},preventDefault(){consumed=true;},...extra});
    return consumed;
  };
  const check=(n)=>{
    assert.match($('timed-image-page').textContent,new RegExp('第 '+n+'／6 页'));
    for(const prefix of ['timed-edge-','timed-image-']){
      assert.equal($(prefix+'prev').disabled,n===1);
      assert.equal($(prefix+'next').disabled,n===6);
    }
  };
  run.updateModalNavigation();check(1);
  assert.equal($('timed-edge-prev').ariaLabel,'上一页');
  assert.ok(key('ArrowLeft'));check(1);
  for(const [i,k] of ['ArrowRight','ArrowDown','ArrowRight','ArrowDown','ArrowRight'].entries()){
    assert.ok(key(k));check(i+2);
  }
  key('ArrowDown');check(6);assert.equal(requests.length,1);
  for(const [i,k] of ['ArrowUp','ArrowLeft','ArrowLeft','ArrowUp','ArrowLeft'].entries()){
    key(k);check(5-i);
  }
  assert.equal(requests.length,2);
  for(const extra of [{shiftKey:true},{ctrlKey:true},{metaKey:true},{altKey:true},{isComposing:true},
    {target:{isContentEditable:true}},{target:{closest:()=>true}}]){
    assert.equal(key('ArrowDown',extra),false);check(1);
  }
  state.whole=true;run.updateModalNavigation();
  assert.equal($('timed-edge-next').ariaLabel,'下一张');
  key('ArrowRight');assert.equal(state.modalSourceUrl,gallery[1].url);
  assert.equal($('timed-edge-next').disabled,true);
  state.markTarget=()=>{};assert.equal(key('ArrowUp'),false);
  state.markTarget=null;$('timed-image-dialog').open=false;assert.equal(key('ArrowLeft'),false);
  assert.equal(state.modalSourceUrl,gallery[1].url);
});

test('英语单张隐藏翻页和跳转，切到同一张中的双页旁批后恢复导航',()=>{
  const {state,$,gallery,run}=fixture(true);
  state.modalGallery=[gallery[0]];state.modalSourceUrl=gallery[0].url;
  run.updateModalNavigation();
  assert.equal($('timed-image-jumper').hidden,true);
  assert.equal($('timed-edge-next').hidden,true);
  assert.equal($('timed-image-page').textContent,'');
  gallery[0].regions=[{},{}];state.column=0;state.whole=false;
  run.updateModalNavigation();
  assert.equal($('timed-image-jumper').hidden,false);
  assert.equal($('timed-image-next').parentElement.hidden,false);
  assert.equal($('timed-image-next').ariaLabel,'下一页');
  assert.equal($('timed-edge-next').disabled,false);
  assert.match($('timed-image-page').textContent,/1 \/ 2 页/);
});
