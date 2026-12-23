const negativeStem=/(?:有误|错误|不正确|不恰当|不符合|不合理|不适当)的?一项/;
const unanswered=/^(?:未填写|未作答|无作答|没有填写)(?:最终)?选项/;
const markPattern=/\b([A-D])\s*旁(?:画|有|打|标)?\s*(对勾|勾|叉|[√✓✔×✗✘])/gi;

export function resolveNegativeChoiceMarks({prompt,studentAnswer}={}){
  if(!negativeStem.test(String(prompt||''))||!unanswered.test(String(studentAnswer||'')))return null;
  const marks=new Map();
  for(const match of String(studentAnswer).matchAll(markPattern)){
    const letter=match[1].toUpperCase();
    if(marks.has(letter))return null;
    marks.set(letter,/^(?:叉|[×✗✘])$/.test(match[2])?'cross':'check');
  }
  if(marks.size!==4||![...'ABCD'].every(letter=>marks.has(letter)))return null;
  const crossed=[...marks].filter(([,mark])=>mark==='cross');
  if(crossed.length!==1||[...marks].filter(([,mark])=>mark==='check').length!==3)return null;
  return crossed[0][0];
}
