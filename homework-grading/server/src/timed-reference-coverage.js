import {rubricSwaps} from './timed-scale-notices.js';
// Check the printed question hierarchy independently of the model's rubric JSON.
// Only unambiguous, line-start question numbers are used; ambiguous layouts remain
// for the model and teacher instead of being silently filled with invented scores.
const majors='一二三四五六七八九十';
const compact=value=>String(value||'').normalize('NFKC').replace(/\s+/g,'');

export function printedTimedQuestions(text){
  const found=new Map();
  let major='',current=null,activeChild=null,sectionOffset=0,majorMax=0,subsection=0;
  for(const raw of String(text||'').split(/\r?\n/)){
    const line=compact(raw);
    const heading=/^([一二三四五六七八九十])、/.exec(line);
    if(heading){
      major=heading[1];current=null;activeChild=null;sectionOffset=0;majorMax=0;subsection=0;
      continue;
    }
    if(!major)continue;
    // A reading section may contain (一) and (二), each restarting at 1.
    // Use stable, unique internal ordinals while retaining printed points.
    const subheading=/^[（(]([一二三四五六七八九十])[）)]/.exec(line);
    if(subheading){
      const ordinal=majors.indexOf(subheading[1])+1;
      if(ordinal>subsection){
        sectionOffset=ordinal>1?majorMax:0;
        subsection=ordinal;current=null;activeChild=null;
      }
      continue;
    }
    const numbered=/^([1-9]\d?)[.．、](?!\d+(?!\s*分))/.exec(raw.trim());
    if(numbered){
      const number=Number(numbered[1]);
      if(number<=30){
        const normalizedNumber=sectionOffset+number;
        majorMax=Math.max(majorMax,normalizedNumber);
        const key=major+'-'+normalizedNumber;
        if(!found.has(key))found.set(key,{key,subsection:subsection?majors[subsection-1]:null,
          printedNumber:number,children:new Set(),childScores:new Map(),eachScore:null,headerScore:null});
        current=found.get(key);
        activeChild=null;
        const headerScore=new RegExp('^'+number+'[.．、]\\s*(\\d+(?:\\.\\d+)?)\\s*分(?=.{2,})').exec(raw.trim());
        if(headerScore)current.headerScore=Number(headerScore[1]);
        const each=/每(?:小题|道|个|项|处|空)[^。；，]{0,20}?(\d+(?:\.\d+)?)\s*分/.exec(raw);
        if(each)current.eachScore=Number(each[1]);
      }
      continue;
    }
    const child=/^[（(]([1-9]\d?)[）)]/.exec(line);
    if(child&&current){
      const number=Number(child[1]);
      current.children.add(number);
      activeChild=number;
      const score=/共\s*(\d+(?:\.\d+)?)\s*分/.exec(raw)||
        /(\d+(?:\.\d+)?)\s*分/.exec(raw);
      if(score)current.childScores.set(number,Number(score[1]));
    }else if(current&&activeChild!==null&&!current.childScores.has(activeChild)){
      const score=/共\s*(\d+(?:\.\d+)?)\s*分/.exec(raw)||
        /(\d+(?:\.\d+)?)\s*分/.exec(raw);
      if(score)current.childScores.set(activeChild,Number(score[1]));
    }
  }
  return found;
}

export function printedTimedChoiceSets(text){
  const lines=String(text||'').split(/\r?\n/),sets=[];
  for(let index=0;index<lines.length;index++){
    const match=/选择题\s*(\d+(?:\.\d+)?)\s*分一题\s*答案\s*([A-D]{2,20})/i.exec(lines[index]);
    if(!match)continue;
    const heading=lines.slice(index+1,index+12).map(line=>
      /^\s*([一二三四五六七八九十])\s*、/.exec(line)).find(Boolean);
    if(heading)sets.push({major:heading[1],points:Number(match[1]),answers:match[2].toUpperCase()});
  }
  return sets;
}

// Some answer sheets number reading subsections independently, for example
// "四(二)... 2.B". Accept only explicit, single-letter answer-key entries.
export function printedTimedSubsectionChoices(text){
  const answers=new Map(),conflicts=new Set();
  let major='',subsection='';
  for(const raw of String(text||'').split(/\r?\n/)){
    const line=raw.normalize('NFKC');
    const heading=/^\s*([一二三四五六七八九十])\s*\(\s*([一二三四五六七八九十])\s*\)/.exec(line);
    if(heading){major=heading[1];subsection=heading[2];}
    else{
      const section=/^\s*\(\s*([一二三四五六七八九十])\s*\)/.exec(line);
      if(section&&major)subsection=section[1];
      else if(/^\s*[一二三四五六七八九十]\s*[、.．]/.test(line)){
        major='';subsection='';
      }
    }
    if(!major||!subsection)continue;
    const choices=/(?:^|[\s,，;；])([1-9]\d?)\s*[.．、]\s*([A-D])(?=$|[\s,，;；])/gi;
    for(const match of line.matchAll(choices)){
      const key=`${major}(${subsection})-${Number(match[1])}`,answer=match[2].toUpperCase();
      if(answers.has(key)&&answers.get(key)!==answer)conflicts.add(key);
      else answers.set(key,answer);
    }
  }
  for(const key of conflicts)answers.delete(key);
  return answers;
}

export function timedReferenceCoverageIssues(text,questions){
  const printed=printedTimedQuestions(text),issues=[];
  const swaps=new Set(rubricSwaps(questions||[],printed,0).flatMap(n=>n.entries.map(e=>e.ref)));
  const scoped=new Map([...printed].map(([key,item])=>[
    item.subsection?`${key[0]}(${item.subsection})-${item.printedNumber}`:key,key]));
  const rubric=new Map();
  for(const question of questions||[]){
    const number=compact(question.number).replace(/[—–]/g,'-');
    const hierarchical=/^([一二三四五六七八九十])\(([一二三四五六七八九十])\)-?([1-9]\d?)(?:-?[（(]([1-9]\d?)[）)])?$/.exec(number);
    const match=hierarchical||/^([一二三四五六七八九十])-?([1-9]\d?)(?:-?[（(]([1-9]\d?)[）)])?$/.exec(number);
    if(!match)continue;
    const parent=hierarchical?scoped.get(`${match[1]}(${match[2]})-${Number(match[3])}`):
      match[1]+'-'+Number(match[2]);
    if(!parent)continue;
    if(!rubric.has(parent))rubric.set(parent,{parent:null,children:new Map(),composition:false});
    const item=rubric.get(parent);
    item.composition||=question.isComposition===true;
    if(match[hierarchical?4:3])item.children.set(Number(match[hierarchical?4:3]),question.maxScore);
    else item.parent=question.maxScore;
  }
  for(const [key,source] of printed){
    const item=rubric.get(key);
    if(!item)issues.push(`原文题 ${key} 未进入逐题评分标准`);
    else if(item.children.size&&!source.children.size)
      issues.push(`原文题 ${key} 无分项编号，评分标准却将其拆成分项`);
    else if(!swaps.has(key)&&source.headerScore!==null&&item.parent!==null&&
      Number.isFinite(item.parent)&&Math.abs(item.parent-source.headerScore)>.001)
      issues.push(`原文题 ${key} 题首明示 ${source.headerScore} 分，评分标准为 ${item.parent} 分`);
    if(item&&source.children.size>=2){
      const explicit=[...source.children].map(child=>source.childScores.get(child));
      const required=explicit.every(Number.isFinite)?explicit.reduce((sum,value)=>sum+value,0):
        source.eachScore!==null?source.eachScore*source.children.size:null;
      const values=[...item.children.values()];
      const rubricTotal=item.children.size?(values.every(Number.isFinite)?
        values.reduce((sum,value)=>sum+value,0):null):item.parent;
      if(required!==null&&Number.isFinite(rubricTotal)&&Math.abs(rubricTotal-required)>.001)
        issues.push(`原文题 ${key} 分项分值合计 ${required} 分，评分标准为 ${rubricTotal} 分`);
      if(item.children.size&&[...source.childScores].some(([child,score])=>
        item.children.has(child)&&Math.abs(Number(item.children.get(child))-score)>.001))
        issues.push(`原文题 ${key} 的分项原始分值与印刷标准不一致`);
    }
  }
  const sectionCounts=new Map();
  for(const key of printed.keys()){
    const major=key[0],number=Number(key.slice(2));
    if(!sectionCounts.has(major))sectionCounts.set(major,new Set());
    sectionCounts.get(major).add(number);
  }
  const confident=major=>{
    const numbers=sectionCounts.get(major);
    return numbers?.size>=3&&[...numbers].every((_,index)=>numbers.has(index+1));
  };
  for(const [key,item] of rubric)if(!printed.has(key)&&confident(key[0])&&
    !(item.composition&&/^[五六七八九十]-1$/.test(key)&&
      new RegExp('^'+key[0]+'、','m').test(String(text||''))))
    issues.push(`评分标准题 ${key} 在印刷原文中没有对应题号`);
  for(const set of printedTimedChoiceSets(text)){
    if(!Array.from({length:set.answers.length},(_,index)=>printed.has(set.major+'-'+(index+1))).every(Boolean))continue;
    for(const [index,letter] of [...set.answers].entries()){
      const key=set.major+'-'+(index+1),item=rubric.get(key);
      if(!item||item.children.size)continue;
      const question=(questions||[]).find(entry=>compact(entry.number)===key);
      const actual=/^([A-D])(?:$|[^A-D])/.exec(String(question?.answer||'').trim().toUpperCase())?.[1];
      if(actual!==letter)
        issues.push(`原文题 ${key} 选择题答案串为 ${letter}，评分标准为 ${actual||'缺失'}`);
      if(Number.isFinite(item.parent)&&Math.abs(item.parent-set.points)>.001)
        issues.push(`原文题 ${key} 每题明示 ${set.points} 分，评分标准为 ${item.parent} 分`);
    }
  }
  return issues;
}
