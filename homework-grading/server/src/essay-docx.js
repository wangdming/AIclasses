import {AlignmentType,Document,Packer,Paragraph,TextRun} from 'docx';

const clean=value=>String(value??'').trim();
const lines=value=>clean(value).replace(/\r\n?/g,'\n').split(/\n+/).map(x=>x.trim()).filter(Boolean);

export async function essayDocument(essays,failures=[]){
  const children=[];
  for(const [index,essay] of essays.entries()){
    children.push(new Paragraph({
      pageBreakBefore:index>0,
      alignment:AlignmentType.CENTER,
      spacing:{before:180,after:280},
      children:[new TextRun({text:clean(essay.title)||'未命名作文',bold:true,size:36,font:'宋体'})]
    }));
    const identity=[`班级：${clean(essay.className)||'未填写'}`,`姓名：${clean(essay.studentName)||'未填写'}`,essay.studentNumber&&`学号：${clean(essay.studentNumber)}`].filter(Boolean).join('    ');
    children.push(new Paragraph({
      alignment:AlignmentType.RIGHT,
      spacing:{after:240},
      children:[new TextRun({text:identity,font:'宋体',size:22})]
    }));
    const paragraphs=lines(essay.text);
    if(paragraphs[0]===clean(essay.title))paragraphs.shift();
    for(const line of paragraphs)children.push(new Paragraph({
      spacing:{after:150,line:430},
      indent:{firstLine:440},
      children:[new TextRun({text:line,font:'宋体',size:24})]
    }));
  }
  if(failures.length){
    children.push(new Paragraph({pageBreakBefore:children.length>0,spacing:{after:240},children:[new TextRun({text:'处理结果说明',font:'宋体',size:32,bold:true})]}));
    for(const failure of failures)children.push(new Paragraph({spacing:{after:120,line:360},children:[new TextRun({text:clean(failure),font:'宋体',size:22})]}));
  }
  if(!children.length)children.push(new Paragraph({text:'暂无可导出的润色结果。'}));
  const document=new Document({
    creator:'蛾术时修',
    title:essays.length===1?clean(essays[0].title):'作文润色结果',
    sections:[{properties:{page:{margin:{top:1134,right:1134,bottom:1134,left:1134}}},children}]
  });
  return Packer.toBuffer(document);
}
