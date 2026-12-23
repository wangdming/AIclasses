import crypto from 'node:crypto';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const fail=message=>{throw Object.assign(new Error(message),{status:422});};

export async function inspectTimedBlankPaper(buffer,fileName){
  if(!Buffer.isBuffer(buffer)||buffer.length<50||buffer.length>20*1024*1024)
    fail('空白作业底稿大小须在 50 B 至 20 MiB 之间');
  const name=String(fileName||'').normalize('NFKC').trim().slice(0,180);
  if(!/\.pdf$/i.test(name)||buffer.toString('ascii',0,5)!=='%PDF-')
    fail('空白作业底稿仅支持 PDF 文件');
  let document;
  try{
    document=await pdfjs.getDocument({data:new Uint8Array(buffer),isEvalSupported:false,
      useSystemFonts:true}).promise;
    if(document.numPages<1||document.numPages>40)
      fail('空白作业底稿须为 1 至 40 页');
    return {fileName:name,pageCount:document.numPages,byteSize:buffer.length,
      sha256:crypto.createHash('sha256').update(buffer).digest('hex')};
  }catch(error){if(error.status)throw error;fail('无法读取空白作业底稿 PDF，请确认文件完整且未加密');}
  finally{await document?.destroy().catch(()=>{});}
}
