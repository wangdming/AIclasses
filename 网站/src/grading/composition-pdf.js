import * as pdfjs from './vendor/pdf.mjs';
import {timedPdfRegions} from './timed-pdf-layout.js';

const MAX_PAGES = 150;
const MAX_PDF_BYTES = 150 * 1024 * 1024;
const MAX_PHOTO_BYTES = 25 * 1024 * 1024;

pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.mjs', import.meta.url).href;

const hex = bytes => [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('');

async function renderCanvas(page, number, scale=3) {
  const viewport = page.getViewport({scale});
  if (viewport.width * viewport.height > 40000000) throw new Error(`PDF 第 ${number} 页尺寸过大`);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext('2d', {alpha: false});
  if (!context) throw new Error('当前浏览器无法转换 PDF 页面');
  await page.render({canvasContext: context, canvas, viewport}).promise;
  return canvas;
}

function encodeJpeg(canvas, name, number) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob) return reject(new Error(`PDF 第 ${number} 页转换失败`));
      if (blob.size > MAX_PHOTO_BYTES) return reject(new Error(`PDF 第 ${number} 页转换后超过 25 MB`));
      resolve(new File([blob], `${name}-第${String(number).padStart(3, '0')}页.jpg`, {type: 'image/jpeg'}));
    }, 'image/jpeg', 0.88);
  });
}

async function renderJpeg(page, name, number) {
  const canvas=await renderCanvas(page,number);
  try{return await encodeJpeg(canvas,name,number);}
  finally{canvas.width=canvas.height=0;}
}

function sampleTimedCanvas(canvas){
  const sample=document.createElement('canvas');
  try{
    const ratio=Math.min(600/canvas.width,800/canvas.height);
    sample.width=Math.max(1,Math.round(canvas.width*ratio));
    sample.height=Math.max(1,Math.round(canvas.height*ratio));
    const context=sample.getContext('2d',{willReadFrequently:true});
    if(!context)throw new Error('当前浏览器无法分析 PDF 页面');
    context.drawImage(canvas,0,0,sample.width,sample.height);
    return context.getImageData(0,0,sample.width,sample.height);
  }finally{sample.width=sample.height=0;}
}

// Sample the start of a document, then validate every page while converting.
// A later layout change restarts on the established path instead of mixing
// different splitting rules in one upload manifest.
async function useDividerGuidedLayout(pdf,shouldContinue,onProgress){
  if(pdf.numPages<10)return false;
  let expected=null,legacyTwo=0,spreadMode=false;
  for(let number=1;number<=Math.min(pdf.numPages,10);number++){
    if(!shouldContinue())throw new Error('已取消转换');
    onProgress(number,pdf.numPages,0,'layout');
    const page=await pdf.getPage(number);
    let canvas;
    try{
      canvas=await renderCanvas(page,number);
      const sample=sampleTimedCanvas(canvas);
      const legacy=timedPdfRegions(sample,canvas.width,canvas.height,
        {allowRotatedStacks:spreadMode});
      const guided=timedPdfRegions(sample,canvas.width,canvas.height,
        {allowRotatedStacks:spreadMode,requireTripleGutters:true});
      if(legacy.length>1)spreadMode=true;
      if(legacy.length===2)legacyTwo++;
      if(legacy.length<2||guided.length<2||guided.length>legacy.length||
          (expected!==null&&guided.length!==expected))return false;
      expected=guided.length;
    }finally{
      if(canvas)canvas.width=canvas.height=0;
      page.cleanup();
    }
  }
  return expected===3||expected===2&&legacyTwo>=1?expected:false;
}

export async function prepareTimedHomeworkPdf(file,onProgress=()=>{},shouldContinue=()=>true) {
  if(file.size>MAX_PDF_BYTES)throw new Error('PDF 文件不得超过 150 MB');
  if(!file.size)throw new Error('PDF 文件为空');
  const task=pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false});
  try{
    const pdf=await task.promise;
    if(pdf.numPages<1||pdf.numPages>MAX_PAGES)throw new Error(`PDF 须为 1 至 ${MAX_PAGES} 页`);
    const guidedLayout=await useDividerGuidedLayout(pdf,shouldContinue,onProgress);
    const baseName=file.name.replace(/\.pdf$/i,'')||'作业';
    const convert=async(requireTripleGutters)=>{
      const files=[];
      let splitPages=0,spreadMode=false;
      for(let number=1;number<=pdf.numPages;number++){
        if(!shouldContinue())throw new Error('已取消转换');
        onProgress(number,pdf.numPages,files.length);
        const page=await pdf.getPage(number);
        let canvas;
        try{
          canvas=await renderCanvas(page,number);
          const sample=sampleTimedCanvas(canvas);
          let regions=timedPdfRegions(sample,canvas.width,canvas.height,
            {allowRotatedStacks:spreadMode,requireTripleGutters});
          if(requireTripleGutters){
            const legacy=timedPdfRegions(sample,canvas.width,canvas.height,
              {allowRotatedStacks:spreadMode});
            if(regions.length!==guidedLayout||legacy.length<2||regions.length>legacy.length){
              files.length=0;
              return null;
            }
          }
          if(regions.length>1){splitPages++;spreadMode=true;}
          if(regions.length===3){
            const firstWidth=canvas.width,firstHeight=canvas.height;
            const detailed=await renderCanvas(page,number,5);
            canvas.width=canvas.height=0;
            canvas=detailed;
            const sx=canvas.width/firstWidth,sy=canvas.height/firstHeight;
            regions=regions.map(region=>({
              left:Math.round(region.left*sx),top:Math.round(region.top*sy),
              width:Math.min(canvas.width-Math.round(region.left*sx),Math.round(region.width*sx)),
              height:Math.min(canvas.height-Math.round(region.top*sy),Math.round(region.height*sy)),
              ...(region.rotation?{rotation:region.rotation}:{})}));
          }
          const pageFiles=[];
          for(const region of regions){
            const crop=document.createElement('canvas');
            crop.width=region.rotation?region.height:region.width;
            crop.height=region.rotation?region.width:region.height;
            const cropContext=crop.getContext('2d',{alpha:false});
            if(!cropContext)throw new Error('当前浏览器无法裁切 PDF 页面');
            if(region.rotation){cropContext.translate(0,crop.height);cropContext.rotate(-Math.PI/2);}
            cropContext.drawImage(canvas,region.left,region.top,region.width,region.height,
              0,0,region.width,region.height);
            try{pageFiles.push(await encodeJpeg(crop,baseName,files.length+pageFiles.length+1));}
            finally{crop.width=crop.height=0;}
          }
          for(const item of pageFiles)files.push(new File([item],
            `${baseName}-第${String(files.length+1).padStart(3,'0')}页.jpg`,{type:'image/jpeg'}));
        }finally{
          if(canvas)canvas.width=canvas.height=0;
          page.cleanup();
        }
        if(files.length>2000)throw new Error('作业照片与 PDF 页面合计不得超过 2000 张');
      }
      return {files,sourcePages:pdf.numPages,splitPages};
    };
    const prepared=await convert(Boolean(guidedLayout));
    if(prepared)return prepared;
    onProgress(0,pdf.numPages,0,'layout_fallback');
    return await convert(false);
  }catch(error){
    if(error.name==='PasswordException')throw new Error('暂不支持加密 PDF，请先取消密码保护');
    throw error;
  }finally{await task.destroy();}
}

export async function prepareCompositionPdf(file, onProgress = () => {}) {
  if (file.size > MAX_PDF_BYTES) throw new Error('PDF 文件不得超过 150 MB');
  if (!file.size) throw new Error('PDF 文件为空');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sourceHash = hex(await crypto.subtle.digest('SHA-1', bytes));
  const task = pdfjs.getDocument({data: bytes, isEvalSupported: false});
  try {
    const pdf = await task.promise;
    if (pdf.numPages < 1 || pdf.numPages > MAX_PAGES) throw new Error(`PDF 须为 1 至 ${MAX_PAGES} 页`);
    const baseName = file.name.replace(/\.pdf$/i, '') || '作文';
    const prepared = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      onProgress(number, pdf.numPages);
      const fingerprint = hex(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(`${sourceHash}:${number}`)));
      prepared.push({fingerprint, getFile: async () => {
        const page = await pdf.getPage(number);
        try { return await renderJpeg(page, baseName, number); }
        finally { page.cleanup(); }
      }});
    }
    return {prepared, dispose: () => task.destroy()};
  } catch (error) {
    await task.destroy();
    if (error.name === 'PasswordException') throw new Error('暂不支持加密 PDF，请先取消密码保护');
    throw error;
  }
}
