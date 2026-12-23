import crypto from 'node:crypto';
import mammoth from 'mammoth';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import sharp from 'sharp';

const fail=message=>{throw Object.assign(new Error(message),{status:422});};
const MAX_BYTES=10*1024*1024;
const MAX_CHARS=60000;
export const TIMED_REFERENCE_IMAGE_LIMIT=40;
export const TIMED_REFERENCE_IMAGE_BYTES=60*1024*1024;
export const isTimedReferenceImage=mime=>['image/jpeg','image/png','image/webp'].includes(mime);

export async function inspectTimedReferenceImage(buffer,fileName){
  if(!Buffer.isBuffer(buffer)||buffer.length<50||buffer.length>MAX_BYTES)
    fail('评分标准图片大小须在 50 B 至 10 MiB 之间');
  const name=String(fileName||'').normalize('NFKC').trim().slice(0,180);
  if(!/\.(jpe?g|png|webp)$/i.test(name))fail('评分标准图片仅支持 JPG、PNG、WebP');
  let metadata;
  try{metadata=await sharp(buffer,{limitInputPixels:40000000}).metadata();}
  catch{fail('评分标准图片无法打开');}
  const mimeType={jpeg:'image/jpeg',png:'image/png',webp:'image/webp'}[metadata.format];
  if(!mimeType||metadata.width<400||metadata.height<400)
    fail('评分标准图片格式无效或分辨率过低');
  return {fileName:name,mimeType,byteSize:buffer.length,pageCount:1,
    sha256:crypto.createHash('sha256').update(buffer).digest('hex')};
}

export function timedReferenceDocuments(rows){
  if(!Array.isArray(rows)||!rows.length)throw new Error('评分标准不存在');
  const imageRows=rows.filter(row=>isTimedReferenceImage(row.mimeType));
  if(imageRows.length&&imageRows.length!==rows.length)
    throw new Error('图片评分标准与 PDF／DOCX 不能混合上传');
  if(!imageRows.length)return rows.map(row=>({fileName:row.id+' · '+row.fileName,text:row.text}));
  const digest=crypto.createHash('sha256').update(rows.map(row=>row.sha256).join(':')).digest('hex').slice(0,20);
  return [{fileName:'评分标准图片合集 '+digest,
    text:rows.map((row,index)=>'【图片第 '+(index+1)+' 页：'+row.fileName+'】\n'+row.text).join('\n\n')}];
}

export async function extractTimedReference(buffer,fileName){
  if(!Buffer.isBuffer(buffer)||buffer.length<50||buffer.length>MAX_BYTES)fail('评分标准文件大小须在 50 B 至 10 MiB 之间');
  const name=String(fileName||'').normalize('NFKC').trim().slice(0,180);
  const extension=/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  let text='',pageCount=null,mimeType;
  if(extension==='pdf'){
    if(buffer.toString('ascii',0,5)!=='%PDF-')fail('PDF 文件格式无效');
    mimeType='application/pdf';
    let document;
    try{
      document=await pdfjs.getDocument({data:new Uint8Array(buffer),isEvalSupported:false,useSystemFonts:true}).promise;
      if(document.numPages<1||document.numPages>40)fail('评分标准 PDF 最多支持 40 页');
      pageCount=document.numPages;
      const pages=[];
      for(let index=1;index<=document.numPages;index++){
        const page=await document.getPage(index);
        const content=await page.getTextContent();
        pages.push('【第 '+index+' 页】\n'+content.items.map(item=>item.str+(item.hasEOL?'\n':'')).join(''));
      }
      text=pages.join('\n');
    }catch(error){if(error.status)throw error;fail('无法读取 PDF 文字，请确认文件未加密且包含可提取的文字');}
    finally{await document?.destroy().catch(()=>{});}
  }else if(extension==='docx'){
    if(buffer.toString('ascii',0,2)!=='PK')fail('Word 文件格式无效；请使用 .docx');
    mimeType='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    try{text=(await mammoth.extractRawText({buffer})).value;}
    catch{fail('无法读取 Word 文档，请检查文件是否损坏');}
  }else fail('评分标准仅支持 PDF 或 DOCX 文档');
  text=text.replace(/\u0000/g,'').replace(/[ \t]{3,}/g,'  ').trim();
  if(text.length<20)fail('未能从评分标准提取足够文字；扫描版 PDF 请转成 JPG／PNG／WebP 图片后上传');
  if(text.length>MAX_CHARS)fail('评分标准文字过长，最多 60000 字符');
  return {fileName:name,mimeType,text,pageCount,byteSize:buffer.length,
    sha256:crypto.createHash('sha256').update(buffer).digest('hex')};
}
