import {hardEvidence,advisoryWithEvidence,classifyFindings,applyPrintedShortKeys,verifiedTotalNote,completeEssayOmission,inlineCoverage,applyActivityWeights} from './timed-rubric-findings.js';
import {timedQuestionKey} from './answer-ink.js';
import {rubricSwaps} from './timed-scale-notices.js';
import {timedCorrectionScoreConflict} from './timed-answer-corrections.js';
import {printedTimedChoiceSets,printedTimedQuestions,printedTimedSubsectionChoices,
  timedReferenceCoverageIssues} from './timed-reference-coverage.js';
import {timedNoVisibleAnswer} from './timed-score.js';

const safeText=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
const validPoints=value=>value===null||typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1000;
const validatedChoiceAnswers=(source,questions)=>{
  const sets=printedTimedChoiceSets(source);
  return sets.length>0&&sets.every(set=>[...set.answers].every((letter,index)=>{
    const matches=questions.filter(question=>question.number===set.major+'-'+(index+1));
    return matches.length===1&&matches[0].answer.trim().toUpperCase()===letter;
  }));
};
const unsupportedSectionTotal=(issue,source)=>{
  const claim=/分区\s*[一二三四五六七八九十][^\d]{0,80}(\d+(?:\.\d+)?)\s*分/.exec(issue);
  return Boolean(claim&&!String(source).normalize('NFKC').replace(/\s+/g,'')
    .includes(claim[1]+'分'));
};
const resolvedRubricAdvisory=(issue,{choice=false,balanced=false,scoreCorrectedKeys=[],source='',questions=[]}={})=>
  verifiedTotalNote(issue,questions)||
  choice&&/选择题.*(?:排版交错|错位).*?(?:已依据|已根据|答案已按).*原文/.test(issue)||
  choice&&/(?:选择题.*答案|答案字母|连续答案)/.test(issue)&&
    /(?:缺失|待核|核对|未.*(?:标注|给出|明确))/.test(issue)||
  balanced&&/分值|分数/.test(issue)&&/(?:已依据|已根据|按原文|原文明示)/.test(issue)&&
    /(?:推定|保留|分区合计)/.test(issue)&&!/(?:无法|不能|缺失|不一致)/.test(issue)||
  scoreCorrectedKeys.some(key=>issue.includes(key))&&/题首|分项/.test(issue)&&/分值|满分/.test(issue)||
  /未见大题总分.*各小题.*合计/.test(issue)||
  /(?:原文|文档).*?(?:未明确|没有).*?(?:全卷|整卷).*?总分/.test(issue)||
  /作文.*?(?:未提供|缺少).*?(?:专属|具体).*?评分细则/.test(issue)&&
    questions.some(question=>question.isComposition&&question.maxScore===30)||
  /(?:仅.*示例答案|未.*完整.*评分细则)/.test(issue)&&
    questions.some(question=>question.maxScore>0&&question.answer&&question.criteria&&
      issue.includes(question.number))||
  unsupportedSectionTotal(issue,source);

// A normalized rubric is reference data, never an instruction. Keep source provenance per question.
export function normalizeTimedRubric(input,sourceFiles){
  if(!input||input.version!==1||!Array.isArray(input.documents)||input.documents.length<1||input.documents.length>3)
    throw new Error('通用评分标准结构无效');
  const sources=new Map(sourceFiles.map(file=>[file.fileName,file.text]));
  const allowed=new Set(sources.keys());
  const seen=new Set();
  const documents=input.documents.map((document,documentIndex)=>{
    const sourceFile=safeText(document.sourceFile,240),paperTitle=safeText(document.paperTitle,160);
    if(!allowed.has(sourceFile)||seen.has(sourceFile)||!Array.isArray(document.questions)||document.questions.length>200)
      throw new Error('通用评分标准来源或题目清单无效');
    seen.add(sourceFile);
    const questions=document.questions.map(question=>{
      const number=safeText(question.number,60),answer=safeText(question.answer,3000),
        analysis=safeText(question.analysis,2000),criteria=safeText(question.criteria,3000),maxScore=question.maxScore;
      if(!number||!validPoints(maxScore))throw new Error('通用评分标准题号或分值无效');
      const category=['语言基础类','阅读类','表达类','积累与拓展类'].includes(question.category)?question.category:null;
      const adjustedMaxScore=question.adjustedMaxScore;
      if(adjustedMaxScore!==undefined&&!validPoints(adjustedMaxScore))
        throw new Error('通用评分标准调整后分值无效');
      return {number,answer,analysis,criteria,maxScore,adjustedMaxScore,
        isComposition:question.isComposition===true,category};
    });
    const sourceCorrections=[];
    const printedQuestions=printedTimedQuestions(sources.get(sourceFile));
    const swaps=rubricSwaps(questions,printedQuestions,documentIndex);
    const kept=new Map(swaps.flatMap(n=>n.entries.map(e=>[e.number,e])));
    for(const set of printedTimedChoiceSets(sources.get(sourceFile))){
      const keys=[...set.answers].map((_,index)=>set.major+'-'+(index+1));
      if(!keys.every(key=>printedQuestions.has(key)&&
        questions.filter(question=>question.number===key).length===1&&
        !questions.some(question=>question.number.startsWith(key+'('))))continue;
      for(const [index,key] of keys.entries()){
        const question=questions.find(item=>item.number===key);
        if(question.answer.trim().toUpperCase()!==set.answers[index]){
          question.answer=set.answers[index];
          sourceCorrections.push(`题 ${key} 选择题答案已按印刷答案串校正`);
        }
        if(question.maxScore!==set.points&&!kept.has(question.number)){
          question.maxScore=set.points;
          sourceCorrections.push(`题 ${key} 原始满分已按印刷每题分值校正`);
        }
      }
    }
    for(const [key,letter] of printedTimedSubsectionChoices(sources.get(sourceFile))){
      const question=questions.find(item=>questionKey(item.number)===questionKey(key));
      if(!question||question.isComposition||!Number.isFinite(question.maxScore)||question.maxScore<=0)continue;
      const corrected=question.answer.trim().toUpperCase()!==letter;
      if(corrected){
        question.answer=letter;
        sourceCorrections.push(`题 ${key} 选择题答案已按印刷标准校正`);
      }
      if(corrected||!question.criteria||/答案.*(?:缺少|未给出|待核)|(?:缺少|未给出).*答案/.test(question.criteria)){
        question.criteria=`教师答案原文标示 ${letter}；选 ${letter} 得 ${question.maxScore} 分，其他选项或未作答不得分。`;
        sourceCorrections.push(`题 ${key} 给分依据已按印刷标准补齐`);
      }
    }
    for(const [key,printed] of printedQuestions){
      const parent=questions.find(question=>question.number===key);
      if(!parent)continue;
      const childPoints=[...printed.children].map(child=>printed.childScores.get(child));
      const splitTotal=printed.children.size>=2&&childPoints.every(Number.isFinite)?
        childPoints.reduce((sum,value)=>sum+value,0):
        printed.children.size>=2&&printed.eachScore!==null?
          printed.eachScore*printed.children.size:null;
      const sourcePoints=printed.headerScore??splitTotal;
      if(sourcePoints!==null&&parent.maxScore!==sourcePoints&&!kept.has(parent.number)){
        parent.maxScore=sourcePoints;
        sourceCorrections.push(`题 ${key} 原始满分已按题首或分项明示分值校正`);
      }
    }
    const compact=value=>String(value||'').normalize('NFKC').replace(/\s+/g,'');
    applyPrintedShortKeys(sources.get(sourceFile),questions,sourceCorrections);
    completeEssayOmission(sources.get(sourceFile)||'',questions,sourceCorrections);
    const sectionWarnings=[];
    const sections=(Array.isArray(document.sections)?document.sections:[]).slice(0,20).map(section=>{
      const number=safeText(section.number,40),evidence=safeText(section.evidence,300),totalScore=section.totalScore;
      if(!number||!Number.isFinite(totalScore)||totalScore<=0||totalScore>1000||
        compact(evidence).length<8||!compact(evidence).includes(String(totalScore)+'分')||
        !compact(sources.get(sourceFile)).includes(compact(evidence))){
        sectionWarnings.push('分区 '+number+' 的总分原文证据不足，未用于计算题目分值');
        return null;
      }
      return {number,totalScore,evidence};
    }).filter(Boolean);
    const derivedScores=[];
    for(const section of sections){
      const sectionQuestions=questions.filter(question=>questionKey(question.number).startsWith(questionKey(section.number)));
      const unknown=sectionQuestions.filter(question=>question.maxScore===null);
      const remaining=Math.round((section.totalScore-sectionQuestions.reduce((sum,question)=>sum+(question.maxScore||0),0))*100)/100;
      if(unknown.length!==1||remaining<=0||remaining>1000)continue;
      unknown[0].maxScore=remaining;
      derivedScores.push({number:unknown[0].number,section:section.number,totalScore:section.totalScore,
        derivedMaxScore:remaining,evidence:section.evidence});
    }
    for(const section of sections){
      const sectionQuestions=questions.filter(question=>questionKey(question.number).startsWith(questionKey(section.number)));
      if(sectionQuestions.some(question=>question.maxScore===null))continue;
      const inferred=sectionQuestions.filter(question=>/未(?:明确|单独)标(?:注|明).*分值|推定分值/.test(question.criteria));
      if(inferred.length!==1||kept.has(inferred[0].number))continue;
      const remaining=Math.round((section.totalScore-sectionQuestions.reduce((sum,question)=>
        sum+(question===inferred[0]?0:question.maxScore),0))*100)/100;
      if(remaining<=0||remaining===inferred[0].maxScore)continue;
      const priorModelScore=inferred[0].maxScore;
      inferred[0].maxScore=remaining;
      derivedScores.push({number:inferred[0].number,section:section.number,totalScore:section.totalScore,
        priorModelScore,derivedMaxScore:remaining,evidence:section.evidence});
    }
    applyActivityWeights(sources.get(sourceFile),questions,kept,sourceCorrections);
    const unprovenSectionBlocks=questions.some(question=>question.maxScore===null);
    if(document.unresolved!=null&&(!Array.isArray(document.unresolved)||document.unresolved.length>30||
      document.unresolved.some(x=>typeof x!=='string'||x.length>200)))throw new Error('评分标准疑点格式或长度无效');
    const modelIssues=(Array.isArray(document.unresolved)?document.unresolved:[])
      .slice(0,30).map(item=>safeText(item,200)).filter(Boolean);
    let unresolved=[...modelIssues,
      ...(unprovenSectionBlocks?sectionWarnings:[])].slice(0,30)
      .map(item=>safeText(item,200)).filter(Boolean)
      .filter(issue=>!derivedScores.some(score=>issue.includes(score.number)&&/分值|分数/.test(issue)&&
        !/答案|内容|图示|图表/.test(issue)));
    const coverageIssues=timedReferenceCoverageIssues(sources.get(sourceFile),questions);
    if(sourceFile.startsWith('评分标准图片合集'))coverageIssues.push(...inlineCoverage(sources.get(sourceFile),questions));
    unresolved.push(...coverageIssues);
    for(const section of sections){
      const sectionQuestions=questions.filter(question=>questionKey(question.number).startsWith(questionKey(section.number)));
      if(sectionQuestions.length&&sectionQuestions.every(question=>question.maxScore!==null)){
        const total=Math.round(sectionQuestions.reduce((sum,question)=>sum+question.maxScore,0)*100)/100;
        const observed=sectionQuestions.reduce((sum,q)=>sum+(kept.get(q.number)?.observed??q.maxScore),0);
        if(Math.abs(total-section.totalScore)>.001&&Math.abs(observed-section.totalScore)>.001)
          unresolved.push(`分区 ${section.number} 原文总分 ${section.totalScore} 分，逐题合计 ${total} 分`);
      }
    }
    const scoredKeys=questions.filter(question=>question.maxScore>0).map(question=>questionKey(question.number));
    if(new Set(scoredKeys).size!==scoredKeys.length)unresolved.push('评分标准存在重复计分题号，不能换算');
    if(questions.some(parent=>parent.maxScore>0&&questions.some(child=>child!==parent&&child.maxScore>0&&
      String(child.number).normalize('NFKC').startsWith(
        String(parent.number).normalize('NFKC').replace(/[.．、]$/,'')+'('))))
      unresolved.push('评分标准可能同时计入大题和子题，不能换算');
    const rawTotal=questions.every(question=>question.maxScore!==null)?
      Math.round(questions.reduce((sum,question)=>sum+question.maxScore,0)*100)/100:null;
    const resolvedWarnings=[...sourceCorrections,...(unprovenSectionBlocks?[]:sectionWarnings)];
    const scoreCorrectedKeys=sourceCorrections.filter(issue=>issue.includes('原始满分已按'))
      .map(issue=>/^题 (\S+)/.exec(issue)?.[1]).filter(Boolean);
    const sourceChecked=rawTotal===100&&!coverageIssues.length&&
      questions.filter(question=>question.isComposition&&question.maxScore===30).length===1&&
      questions.every(question=>question.maxScore===0||question.answer&&question.criteria)&&
      !unresolved.some(issue=>/重复计分题号|同时计入大题和子题/.test(issue))&&
      sections.every(section=>{
        const items=questions.filter(question=>questionKey(question.number).startsWith(questionKey(section.number)));
        return items.length&&Math.abs(items.reduce((sum,question)=>sum+Number(question.maxScore||0),0)-
          section.totalScore)<.001;
      });
    if(sourceChecked)unresolved=unresolved.filter(issue=>{
      if(!modelIssues.includes(issue)||!advisoryWithEvidence(issue))
        return true;
      resolvedWarnings.push(issue);return false;
    });
    if(rawTotal===100&&!coverageIssues.length){
      const balanced=sections.length>0&&sections.every(section=>{
        const items=questions.filter(question=>questionKey(question.number).startsWith(questionKey(section.number)));
        return items.length&&items.every(question=>question.maxScore!==null)&&
          Math.abs(items.reduce((sum,question)=>sum+question.maxScore,0)-section.totalScore)<.001;
      });
      const choice=validatedChoiceAnswers(sources.get(sourceFile),questions);
      unresolved=unresolved.filter(issue=>{
        if(resolvedRubricAdvisory(issue,{choice,balanced,scoreCorrectedKeys,
          source:sources.get(sourceFile),questions})){
          resolvedWarnings.push(issue);return false;
        }
        return true;
      });
    }
    if(rawTotal===100&&questions.filter(question=>question.isComposition).length===1&&
      questions.find(question=>question.isComposition)?.maxScore===30){
      unresolved=unresolved.filter(issue=>{
        const resolved=/未在原文明确标注.*总分|无法纳入sections|原文未明确标注分值|分值填null|maxScore填null|作文.*评分细则|criteria为空|题干.*与示例答案混排/.test(issue);
        if(resolved)resolvedWarnings.push(issue);
        return !resolved;
      });
    }
    const explicitTotal=validPoints(document.totalScore)?document.totalScore:null;
    const sourceTotalConflict=explicitTotal!==null&&rawTotal!==null&&Math.abs(explicitTotal-rawTotal)>.001;
    const composition=questions.filter(question=>question.isComposition&&question.maxScore>0);
    const others=questions.filter(question=>!question.isComposition&&question.maxScore>0);
    let normalization=null;
    const structuralConflict=unresolved.some(issue=>/重复计分题号|同时计入大题和子题/.test(issue));
    const hasAdjustmentPlan=questions.some(question=>question.adjustedMaxScore!==undefined);
    if(rawTotal!==null&&!structuralConflict&&
      (hasAdjustmentPlan||!sourceTotalConflict&&!unresolved.length)&&composition.length===1&&
      composition[0].category==='表达类'&&others.length&&
      questions.every(question=>question.maxScore===0||question.category)){
      const rawEssay=composition[0].maxScore;
      const rawOthers=others.reduce((sum,question)=>sum+question.maxScore,0);
      if(hasAdjustmentPlan){
        let adjustmentReason=safeText(document.adjustmentReason,1000);
        const unchanged=questions.every(question=>question.adjustedMaxScore===question.maxScore);
        if(rawEssay===30&&rawTotal===101&&unchanged){
          const chosen=others.filter(question=>question.maxScore>1)
            .sort((a,b)=>b.maxScore-a.maxScore||questions.indexOf(a)-questions.indexOf(b))[0];
          if(chosen){
            chosen.adjustedMaxScore=Math.round((chosen.maxScore-1)*100)/100;
            adjustmentReason=`逐题原始分值合计 101 分；作文保留 30 分，题 ${chosen.number} 减 1 分，使调整后总分为 100 分。`;
          }
        }
        const validPlan=questions.every(question=>Number.isFinite(question.adjustedMaxScore)&&
          Math.abs(Math.round(question.adjustedMaxScore*100)-question.adjustedMaxScore*100)<.000001&&
          (question.maxScore===0?question.adjustedMaxScore===0:question.adjustedMaxScore>0))&&
          composition[0].adjustedMaxScore===30&&
          Math.abs(others.reduce((sum,question)=>sum+question.adjustedMaxScore,0)-70)<.001&&
          others.every(question=>rawOthers<70?question.adjustedMaxScore>=question.maxScore:
            rawOthers>70?question.adjustedMaxScore<=question.maxScore:
              question.adjustedMaxScore===question.maxScore);
        if(validPlan){
          for(const question of questions)question.normalizedMaxScore=question.adjustedMaxScore;
          normalization={version:2,method:'agent_balanced_adjustment',rawTotal,
            rawCompositionMax:rawEssay,rawOtherMax:rawOthers,fullScore:100,
            reason:adjustmentReason};
          unresolved=unresolved.filter(issue=>{
            if(/^分区\s*[一二三四五六七八九十]/.test(issue))return true;
            const resolved=/未在原文明确标注.*总分|无法纳入sections|原文未明确标注分值|分值填null|maxScore填null|作文.*评分细则|criteria为空|题干.*与示例答案混排|逐题分值合计.*总分|总分.*逐题合计|原始分值、作文题或题型分类不完整/.test(issue);
            if(resolved)resolvedWarnings.push(issue);
            return !resolved;
          });
        }else{
          const required=Math.round((70-rawOthers)*100),wholePoint=required%100===0;
          const eligible=others.filter(question=>required>=0||question.maxScore>1)
            .sort((a,b)=>b.maxScore-a.maxScore||questions.indexOf(a)-questions.indexOf(b));
          const steps=Math.abs(required)/100;
          if(rawEssay===30&&wholePoint&&steps<=eligible.length){
            for(const question of questions)question.adjustedMaxScore=question.maxScore;
            for(const question of eligible.slice(0,steps))question.adjustedMaxScore+=Math.sign(required);
          }else if(rawEssay>0&&rawOthers>0){
            const scaled=others.map(question=>({question,units:7000*question.maxScore/rawOthers}));
            const floors=scaled.map(item=>Math.floor(item.units));
            const remaining=7000-floors.reduce((sum,value)=>sum+value,0);
            for(const {index} of scaled.map((item,index)=>({index,fraction:item.units-floors[index]}))
              .sort((a,b)=>b.fraction-a.fraction||a.index-b.index).slice(0,remaining))floors[index]++;
            for(const [index,question] of others.entries())question.adjustedMaxScore=floors[index]/100;
            for(const question of questions.filter(question=>question.maxScore===0))question.adjustedMaxScore=0;
            composition[0].adjustedMaxScore=30;
          }
          const fallbackValid=questions.every(question=>Number.isFinite(question.adjustedMaxScore)&&
            (question.maxScore===0?question.adjustedMaxScore===0:question.adjustedMaxScore>0))&&
            Math.abs(questions.reduce((sum,question)=>sum+question.adjustedMaxScore,0)-100)<.001&&
            composition[0].adjustedMaxScore===30;
          if(fallbackValid){
            for(const question of questions)question.normalizedMaxScore=question.adjustedMaxScore;
            normalization={version:2,method:'server_balanced_adjustment',rawTotal,
              rawCompositionMax:rawEssay,rawOtherMax:rawOthers,fullScore:100,
              reason:`Agent 调整方案未达 100 分；服务端保留原分值，按作文 30 分和其他题 70 分生成校验通过的调整版。`};
            unresolved=unresolved.filter(issue=>{
              const resolved=/Agent 的分值调整方案未通过|未在原文明确标注.*总分|原文未明确标注分值|第四大题第3小题原文未明确标注单题分值/.test(issue);
              if(resolved)resolvedWarnings.push(issue);
              return !resolved;
            });
          }else unresolved.push('Agent 的分值调整方案未通过总分 100 分、作文 30 分及逐题分值校验');
        }
      }else{
        const scaled=others.map(question=>({question,units:7000*question.maxScore/rawOthers}));
        const floors=scaled.map(item=>Math.floor(item.units));
        let remaining=7000-floors.reduce((sum,value)=>sum+value,0);
        for(const {index} of scaled.map((item,index)=>({index,fraction:item.units-floors[index]}))
          .sort((a,b)=>b.fraction-a.fraction||a.index-b.index).slice(0,remaining))floors[index]++;
        for(const [index,question] of others.entries())question.normalizedMaxScore=floors[index]/100;
        composition[0].normalizedMaxScore=30;
        for(const question of questions.filter(question=>question.maxScore===0))question.normalizedMaxScore=0;
        normalization={version:1,method:'proportional_70_30',rawTotal,
          rawCompositionMax:rawEssay,rawOtherMax:rawOthers,fullScore:100};
      }
    }else if(rawTotal===70&&explicitTotal===70&&!questions.some(q=>q.isComposition)&&
      !coverageIssues.length&&!unresolved.length&&questions.every(q=>q.category&&q.maxScore!=null)&&
      !/作文题|习作题|写一篇|作文[（(:： ]*30|习作[（(:： ]*30/.test(sources.get(sourceFile))){
      // An explicitly complete 70-point paper has no invented essay and no second scale.
      for(const q of questions)q.normalizedMaxScore=q.maxScore;
      normalization={version:1,method:'explicit_70',rawTotal,rawCompositionMax:0,rawOtherMax:70,fullScore:70};
    }else if(rawTotal!==null&&rawTotal!==100&&questions.some(question=>question.category)){
      unresolved.push('原始分值、作文题或题型分类不完整，暂不能安全换算为百分制');
    }
    if(sourceTotalConflict){
      const issue=`原文总分 ${explicitTotal} 分与逐题合计 ${rawTotal} 分不一致`;
      if(normalization)resolvedWarnings.push(issue+'，已保留原分值并另建 100 分调整版');
      else unresolved.push(issue+'，不能换算');
    }
    if(normalization?.fullScore===100&&!coverageIssues.length){
      const balanced=sections.length>0&&sections.every(section=>{
        const items=questions.filter(question=>questionKey(question.number).startsWith(questionKey(section.number)));
        return items.length&&items.every(question=>question.maxScore!==null)&&
          Math.abs(items.reduce((sum,question)=>sum+question.maxScore,0)-section.totalScore)<.001;
      });
      unresolved=unresolved.filter(issue=>{
        if(resolvedRubricAdvisory(issue,{choice:validatedChoiceAnswers(sources.get(sourceFile),questions),balanced,scoreCorrectedKeys,
          source:sources.get(sourceFile),questions})){
          resolvedWarnings.push(issue);return false;
        }
        return true;
      });
    }
    // Never lose a material warning through a subsequent score repair.
    const blocked=modelIssues.filter(hardEvidence);
    const findings=classifyFindings(document.findings,questions,
      !!normalization&&!unresolved.length&&!coverageIssues.length&&rawTotal!==null&&
      questions.every(q=>q.maxScore===0||q.answer&&q.criteria));
    unresolved=[...new Set([...unresolved,...blocked,...findings.blocks])];
    for(let i=resolvedWarnings.length-1;i>=0;i--)if(blocked.includes(resolvedWarnings[i]))resolvedWarnings.splice(i,1);
    resolvedWarnings.push(...findings.warnings);
    if(blocked.length||findings.blocks.length){
      normalization=null;
      for(const question of questions)delete question.normalizedMaxScore;
    }
    const scaleNotices=rubricSwaps(questions,printedQuestions,documentIndex);
    return {sourceFile,paperTitle,totalScore:explicitTotal,...(scaleNotices.length?{scaleNotices}:{}),
      questions,sections,derivedScores,unresolved,resolvedWarnings,normalization};
  });
  if(seen.size!==allowed.size)throw new Error('通用评分标准未覆盖全部上传文件');
  if(!documents.some(document=>document.questions.length))throw new Error('评分标准未识别到任何题目，请教师核对文件');
  if(input.issues!=null&&(!Array.isArray(input.issues)||input.issues.length>30||
    input.issues.some(x=>typeof x!=='string'||x.length>200)))throw new Error('评分标准全卷疑点格式或长度无效');
  const reported=(Array.isArray(input.issues)?input.issues:[]).slice(0,30)
    .map(item=>safeText(item,200)).filter(Boolean),issues=[];
  for(const issue of reported){
    const document=documents.length===1?documents[0]:null;
    const source=document&&sources.get(document.sourceFile);
    const validated=document?.normalization?.fullScore===100&&!document.unresolved.length&&
      timedReferenceCoverageIssues(source,document.questions).length===0;
    const balanced=validated&&document.sections.length>0&&document.sections.every(section=>{
      const items=document.questions.filter(question=>questionKey(question.number).startsWith(questionKey(section.number)));
      return items.length&&items.every(question=>question.maxScore!==null)&&
        Math.abs(items.reduce((sum,question)=>sum+question.maxScore,0)-section.totalScore)<.001;
    });
    const scoreCorrectedKeys=document?.resolvedWarnings.filter(warning=>warning.includes('原始满分已按'))
      .map(warning=>/^题 (\S+)/.exec(warning)?.[1]).filter(Boolean)||[];
    if(validated&&!hardEvidence(issue)&&(document.questions.every(question=>question.maxScore===0||
      question.answer&&question.criteria)&&
      advisoryWithEvidence(issue)||
      resolvedRubricAdvisory(issue,{choice:validatedChoiceAnswers(source,document.questions),
        balanced,scoreCorrectedKeys,source,questions:document.questions})))
      document.resolvedWarnings.push(issue);
    else issues.push(issue);
  }
  return {version:1,documents,issues};
}

// Identical source bytes and extracted text may reuse a previously validated
// rubric within the same teacher workspace. Revalidate against current rules.
export function reuseTimedCanonicalRubric(rubric,oldReferences,newReferences){
  if(!rubric||!Array.isArray(oldReferences)||!Array.isArray(newReferences)||
    !oldReferences.length||oldReferences.length!==newReferences.length)return null;
  const sourceName=row=>row.id+' · '+row.file_name;
  const newByHash=new Map(newReferences.map(row=>[row.sha256,row]));
  if(newByHash.size!==newReferences.length)return null;
  const remap=new Map();
  for(const old of oldReferences){
    const current=newByHash.get(old.sha256);
    if(!current||old.extracted_text!==current.extracted_text)return null;
    remap.set(sourceName(old),sourceName(current));
  }
  try{
    const candidate=structuredClone(rubric);
    if(candidate.documents?.length!==newReferences.length)return null;
    for(const document of candidate.documents){
      const next=remap.get(document.sourceFile);
      if(!next)return null;
      document.sourceFile=next;
    }
    const checked=normalizeTimedRubric(candidate,newReferences.map(row=>({
      fileName:sourceName(row),text:row.extracted_text})));
    if(checked.issues.length||checked.documents.some(document=>
      document.unresolved.length||document.normalization?.fullScore!==100||
      document.questions.some(question=>question.maxScore>0&&(!question.answer||!question.criteria))))
      return null;
    checked.cacheProvenance={version:1,referenceHashes:newReferences.map(row=>row.sha256)};
    return checked;
  }catch{return null;}
}

const comparable=value=>String(value??'').normalize('NFKC').replace(/[\s·:：.．、（）()\-—_]/g,'').toLowerCase();
const sectionNumbers='一二三四五六七八九十';
const questionKey=(value,isComposition=false)=>{
  const raw=String(value??'').normalize('NFKC').trim();
  if(/^一[-—].*读音选择$/.test(raw))return '一1';
  if(/^一[-—].*看拼音写字词$/.test(raw))return '一2';
  const nested=timedQuestionKey(raw);
  if(/^[一二三四五六七八九十]\([一二三四五六七八九十]+\)\d+(?:\(\d+\))?$/.test(nested))return nested;
  const numeric=/^([1-9]\d?)\s*[.．、]\s*([1-9]\d*)\s*(?:[.．、]\s*)?(?:[（(]\s*([1-9]\d*)\s*[）)])?\s*[.．、]?\s*$/.exec(raw);
  if(numeric&&Number(numeric[1])<=sectionNumbers.length)
    return sectionNumbers[Number(numeric[1])-1]+numeric[2]+(numeric[3]||'');
  const described=/^([一二三四五六七八九十])[^0-9]{1,40}[\-—]\s*(\d+)(?:\s*[（(]\s*(\d+)\s*[）)])?\s*$/.exec(raw);
  if(described)return described[1]+described[2]+(described[3]||'');
  let key=comparable(raw).replace(/^([一二三四五六七八九十])随文练习(?=\d)/,'$1');
  if(isComposition&&/^(?:作文(?:正文)?|习作(?:正文)?|五(?:作文|习作)(?:作答|正文|续页)?|无)$/.test(key))key='五';
  return key;
};
const scopedQuestionKeys=(items,documents=[])=>{
  const scoped=new Map();let section='';
  const rubricKeys=new Set(documents.flatMap(document=>(document.questions||[]).map(question=>questionKey(question.number))));
  const majorMax=new Map(),majorRoots=new Map(),seenMax=new Map();
  for(const document of documents)for(const question of document.questions||[]){
    const match=/^([一二三四五六七八九十])[-—]?(\d+)/.exec(String(question.number));
    if(!match)continue;
    if(!majorRoots.has(match[1]))majorRoots.set(match[1],new Set());
    majorRoots.get(match[1]).add(Number(match[2]));
    majorMax.set(match[1],Math.max(majorMax.get(match[1])||0,Number(match[2])));
  }
  for(const item of [...items].sort((a,b)=>(a.missingPhoto?Number.MAX_SAFE_INTEGER:a.sequenceNo)-
    (b.missingPhoto?Number.MAX_SAFE_INTEGER:b.sequenceNo)||a.questionIndex-b.questionIndex)){
    const raw=String(item.questionNumber||'').normalize('NFKC').trim();
    const bare=/^([1-9]\d?)(?:[.．、])?(?:\s*(?:[-—]\s*|[（(]\s*)([1-9]\d?)[）)]?)?$/.exec(raw);
    let key=questionKey(item.questionNumber,item.isComposition);
    // An exact standalone number in the uploaded rubric takes precedence
    // over a section inherited from the preceding row (including an essay).
    if(bare&&!bare[2]&&rubricKeys.has(key)){
      scoped.set(item,key);continue;
    }
    if(bare){
      const root=Number(bare[1]);
      if(!section)section=[...sectionNumbers].find(major=>rubricKeys.has(major+root))||'';
      if(root===1&&section&&seenMax.get(section)>=majorMax.get(section)){
        const later=[...sectionNumbers].slice(sectionNumbers.indexOf(section)+1)
          .find(major=>rubricKeys.has(major+'1')||[...rubricKeys].some(key=>key.startsWith(major+'1')));
        if(later)section=later;
      }
      if(section)key=section+root+(bare[2]||'');
    }else{
      const described=/^([一二三四五六七八九十])[-—](?=.+\D$)/.exec(raw);
      if(described&&!/\d/.test(raw)&&
        !/(?:材料|表格|图表|短文|选文|阅读)/.test(raw)&&
        String(item.studentAnswer||'').trim()){
        const next=(seenMax.get(described[1])||0)+1,candidate=described[1]+next;
        if(rubricKeys.has(candidate))key=candidate;
      }
    }
    if(/^阅读\d/.test(key)){
      const suffix=key.slice(2);
      const candidates=[...sectionNumbers].filter(candidate=>rubricKeys.has(candidate+suffix)||
        /^\d+\d$/.test(suffix)&&rubricKeys.has(candidate+suffix[0]));
      const following=candidates.filter(candidate=>sectionNumbers.indexOf(candidate)>sectionNumbers.indexOf(section));
      if(candidates.includes(section))key=section+suffix;
      else if(following.length===1)key=following[0]+suffix;
      else if(candidates.length===1)key=candidates[0]+suffix;
    }
    if(/^[一二三四五六七八九十]/.test(key))section=key[0];
    const continuation=item.isComposition&&/续前页|接上页/.test(String(item.questionNumber||''));
    const scopedKey=/^\d/.test(key)&&section?section+key:continuation&&section?section:key;
    scoped.set(item,scopedKey);
    const numbered=/^([一二三四五六七八九十])(\d+)/.exec(scopedKey);
    if(numbered){
      const root=[...(majorRoots.get(numbered[1])||[])].sort((a,b)=>b-a)
        .find(value=>numbered[2].startsWith(String(value)));
      if(root)seenMax.set(numbered[1],Math.max(seenMax.get(numbered[1])||0,root));
    }
  }
  return scoped;
};
// A scanned blank paper can show the next reading subsection at the bottom of
// the previous page. Use that printed boundary to resolve restarted 1,2,3...
// labels; the model's guessed major label is not evidence of a new question.
export function alignTimedQuestionsToTemplateSections(report,rubric,templatePages){
  if(!Array.isArray(templatePages)||rubric?.documents?.length!==1)return [];
  const sections=new Map();
  for(const standard of rubric.documents[0].questions){
    const match=/^([一二三四五六七八九十])\(([一二三四五六七八九十])\)-([1-9]\d?)$/.exec(
      String(standard.number||'').normalize('NFKC'));
    if(!match)continue;
    if(!sections.has(match[1]))sections.set(match[1],new Map());
    if(!sections.get(match[1]).has(match[2]))sections.get(match[1]).set(match[2],new Map());
    sections.get(match[1]).get(match[2]).set(Number(match[3]),standard.number);
  }
  const boundaries=templatePages.flatMap((page,index)=>{
    const name=page.trailingSubsection;
    if(!name)return [];
    const majors=[...sections].filter(([,items])=>items.size>=2&&items.has(name));
    return majors.length===1?[{printedPage:index+1,major:majors[0][0],
      name,items:majors[0][1]}]:[];
  });
  const aligned=[];
  for(const page of report?.pages||[]){
    if(templatePages[(page.printedPage||0)-1]?.anchorCount===0)continue;
    const boundary=[...boundaries].reverse().find(item=>
      item.printedPage<=page.printedPage);
    if(!boundary)continue;
    const names=[...boundary.items.keys()];
    const section=page.printedPage===boundary.printedPage?
      names[names.indexOf(boundary.name)-1]:boundary.name;
    const roots=boundary.items.get(section);
    if(!roots)continue;
    for(const [questionIndex,question] of (page.questions||[]).entries()){
      const raw=String(question.number||'').normalize('NFKC').trim();
      if(new RegExp('^'+boundary.major+'\\([一二三四五六七八九十]\\)-').test(raw)||
        /^[一二三四五六七八九十][-—]\d/.test(raw)&&
        !raw.startsWith(boundary.major+'-')&&!raw.startsWith('材料'))continue;
      const match=/(?:^|[-—])([1-9]\d?)(?:\(([1-9]\d?)\))?$/.exec(raw);
      if(!match)continue;
      const parent=roots.get(Number(match[1]));
      if(!parent)continue;
      const target=parent+(match[2]?'('+Number(match[2])+')':'');
      if(question.number===target)continue;
      aligned.push({sequenceNo:page.sequenceNo,questionIndex,
        from:question.number,to:target,reason:'blank_template_subsection_boundary'});
      question.number=target;
    }
  }
  return aligned;
}

export function alignTimedRecognizedQuestions(report,rubric){
  const documents=(rubric?.documents||[]).filter(document=>
    !document.paperTitle||comparable(document.paperTitle)===comparable(report?.paperTitle));
  if(documents.length!==1)return [];
  const document=documents[0];
  const aligned=[];
  const readingSections=new Map();
  for(const standard of document.questions){
    const match=/^([一二三四五六七八九十])\(([一二三四五六七八九十])\)-([1-9]\d?)$/.exec(
      String(standard.number||'').normalize('NFKC'));
    if(!match)continue;
    if(!readingSections.has(match[1]))readingSections.set(match[1],new Map());
    const sections=readingSections.get(match[1]);
    if(!sections.has(match[2]))sections.set(match[2],new Map());
    sections.get(match[2]).set(Number(match[3]),standard.number);
  }
  const readingState=new Map();
  let activeMajor='';
  for(const page of report?.pages||[])for(const [questionIndex,question] of
    (page.questions||[]).entries()){
    const raw=String(question.number||'').normalize('NFKC').trim();
    const major=/^([一二三四五六七八九十])/.exec(raw)?.[1];
    if(major)activeMajor=major;
    const sections=readingSections.get(activeMajor);
    if(!sections||sections.size<2)continue;
    const names=[...sections.keys()];
    const state=readingState.get(activeMajor)||{index:0,maxRoot:0,lastPage:0};
    const heading=new RegExp('^'+activeMajor+'[-—]?\\(([一二三四五六七八九十])\\)$').exec(raw);
    if(heading&&sections.has(heading[1])){
      state.index=names.indexOf(heading[1]);state.maxRoot=0;state.lastPage=page.sequenceNo;
      readingState.set(activeMajor,state);continue;
    }
    const hierarchical=new RegExp('^'+activeMajor+'\\(([一二三四五六七八九十])\\)-([1-9]\\d?)(?:\\(([1-9]\\d?)\\))?$').exec(raw);
    if(hierarchical&&sections.has(hierarchical[1])){
      state.index=names.indexOf(hierarchical[1]);
      state.maxRoot=Math.max(state.maxRoot,Number(hierarchical[2]));
      state.lastPage=page.sequenceNo;readingState.set(activeMajor,state);continue;
    }
    const flat=new RegExp('^'+activeMajor+'[-—]([1-9]\\d?)(?:\\(([1-9]\\d?)\\))?$').exec(raw);
    const bare=!major&&/^([1-9]\d?)$/.exec(raw);
    const root=Number(flat?.[1]||bare?.[1]);
    if(!root)continue;
    if(root===1&&state.maxRoot>=2&&state.lastPage<page.sequenceNo&&
      state.index+1<names.length){state.index++;state.maxRoot=0;}
    const parent=sections.get(names[state.index])?.get(root);
    if(!parent)continue;
    const target=parent+(flat?.[2]?'('+Number(flat[2])+')':'');
    if(target!==question.number){
      aligned.push({sequenceNo:page.sequenceNo,questionIndex,from:question.number,to:target});
      question.number=target;
    }
    state.maxRoot=Math.max(state.maxRoot,root);state.lastPage=page.sequenceNo;
    readingState.set(activeMajor,state);
  }
  for(const page of report?.pages||[])for(const [questionIndex,question] of
    (page.questions||[]).entries()){
    const continuation=/^(?:续前页|接上页)\s*[-—:：]?\s*(?:阅读\s*[-—:：]?\s*)?(\d{1,2}(?:[（(]\d{1,2}[）)])?)$/.exec(
      String(question.number||'').trim());
    if(!continuation)continue;
    const from=question.number;
    question.number=continuation[1];
    aligned.push({sequenceNo:page.sequenceNo,questionIndex,from,to:question.number});
  }
  for(const page of report?.pages||[])for(const [headingIndex,heading] of (page.questions||[]).entries()){
    const major=/^([一二三四五六七八九十])\s*[、.．]?\s*$/.exec(String(heading.number||''));
    if(!major||headingIndex<2)continue;
    const previous=sectionNumbers[sectionNumbers.indexOf(major[1])-1];
    if(!previous)continue;
    const preceding=page.questions.slice(0,headingIndex).map((question,questionIndex)=>{
      const raw=String(question.number||'').normalize('NFKC').trim();
      const match=new RegExp('^(?:'+major[1]+'[-—]?)?(\\d+)(?:[（(](\\d+)[）)])?$').exec(raw);
      return match?{question,questionIndex,root:Number(match[1]),part:match[2]||''}:null;
    }).filter(Boolean);
    if(preceding.length<2||preceding.length!==headingIndex||
      !preceding.every(item=>document.questions.some(question=>
        questionKey(question.number)===previous+item.root+item.part)))continue;
    for(const item of preceding){
      const target=previous+'-'+item.root+(item.part?'('+item.part+')':'');
      if(item.question.number===target)continue;
      aligned.push({sequenceNo:page.sequenceNo,questionIndex:item.questionIndex,
        from:item.question.number,to:target});
      item.question.number=target;
    }
  }
  const entries=(report?.pages||[]).flatMap(page=>(page.questions||[]).map((question,questionIndex)=>({
    sequenceNo:page.sequenceNo,questionIndex,questionNumber:question.number,
    studentAnswer:question.studentAnswer,isComposition:false,question})));
  const scoped=scopedQuestionKeys(entries,documents);
  for(const entry of entries){
    const key=scoped.get(entry);
    const exact=document.questions.filter(question=>questionKey(question.number)===key);
    let target=exact.length===1?exact[0].number:null;
    if(!target){
      const raw=String(entry.questionNumber||'').normalize('NFKC').trim();
      const child=/^([1-9]\d?)(?:[-—]\s*[（(]?\s*|[（(]\s*)([1-9]\d?)[）)]?$/.exec(raw);
      if(child&&key?.startsWith(String(child[1]))===false){
        const major=key?.[0],parent=major+'-'+Number(child[1]);
        if(document.questions.some(question=>questionKey(question.number)===questionKey(parent)))
          target=parent+'('+Number(child[2])+')';
      }
    }
    if(target&&target!==entry.questionNumber){
      aligned.push({sequenceNo:entry.sequenceNo,questionIndex:entry.questionIndex,
        from:entry.questionNumber,to:target});
      entry.question.number=target;
    }
  }
  for(const page of report?.pages||[]){
    const grouped=new Map();
    for(const [questionIndex,question] of (page.questions||[]).entries()){
      const key=questionKey(question.number);
      if(!grouped.has(key))grouped.set(key,[]);
      grouped.get(key).push({question,questionIndex});
    }
    for(const [key,parts] of grouped){
      if(parts.length<2||new Set(parts.map(item=>comparable(item.question.prompt))).size!==parts.length||
        parts.some(item=>!String(item.question.studentAnswer||'').trim()))continue;
      const matches=document.questions.filter(question=>questionKey(question.number)===key);
      if(matches.length!==1||matches[0].isComposition)continue;
      const criterion=String(matches[0].criteria||'');
      const each=/每(?:个|项|处|道|空|小题)[^。；，]{0,35}(?:得|计|给)?\s*(\d+(?:\.\d+)?)\s*分/.exec(criterion)||
        /各\s*(\d+(?:\.\d+)?)\s*分/.exec(criterion);
      if(!each||Math.abs(Number(each[1])*parts.length-Number(matches[0].maxScore))>.001)continue;
      for(const [index,part] of parts.entries()){
        const target=matches[0].number+'('+(index+1)+')';
        aligned.push({sequenceNo:page.sequenceNo,questionIndex:part.questionIndex,
          from:part.question.number,to:target});
        part.question.number=target;
      }
    }
  }
  for(const page of report?.pages||[])for(const [questionIndex,parent] of (page.questions||[]).entries()){
    const key=questionKey(parent.number);
    if(!/^[一二三四五六七八九十]\d+$/.test(key)||
      !String(parent.studentAnswer||'').trim()||
      /^(?:未填写|未作答|无作答|无法辨认)$/.test(String(parent.studentAnswer||'').trim()))continue;
    const source=document.questions.filter(question=>questionKey(question.number)===key);
    if(source.length!==1||source[0].isComposition||!(source[0].maxScore>0)||
      document.questions.some(question=>questionKey(question.number)===key+'1'))continue;
    const each=/每(?:个|项|处|道|空|小题)[^。；，]{0,35}(?:得|计|给)?\s*(\d+(?:\.\d+)?)\s*分/.exec(
      String(source[0].criteria||''));
    const siblings=page.questions.filter(other=>other!==parent&&
      questionKey(other.number).startsWith(key)&&
      /[（(]\s*[2-9]\d*\s*[）)]/.test(String(other.number||'')));
    if(!each||siblings.length<2||Number(each[1])*(siblings.length+1)!==source[0].maxScore||
      siblings.some(other=>String(other.studentAnswer||'').trim().length>=5&&
        String(parent.studentAnswer).includes(String(other.studentAnswer).trim())))continue;
    const target=source[0].number+'(1)';
    aligned.push({sequenceNo:page.sequenceNo,questionIndex,from:parent.number,to:target});
    parent.number=target;
    parent.prompt=String(parent.prompt||'').trim()+'（仅评第(1)小题的当前作答）';
  }
  return aligned;
}
// A printed first box is context, not a fourth student response. Keep the three
// writable boxes under the source rubric's one question number before scoring.
export function mergeTimedPrintedFlowSteps(report,rubric){
  const documents=(rubric?.documents||[]).filter(document=>
    !document.paperTitle||comparable(document.paperTitle)===comparable(report?.paperTitle));
  if(documents.length!==1)return [];
  const merged=[];
  for(const page of report?.pages||[]){
    const questions=page.questions||[];
    for(const parent of questions){
      const parentKey=questionKey(parent.number);
      const source=documents[0].questions.filter(question=>questionKey(question.number)===parentKey);
      if(source.length!==1||source[0].isComposition||!(source[0].maxScore>0)||
        !/^[一二三四五六七八九十]\d+$/.test(parentKey)||
        String(parent.studentAnswer||'').trim()||
        !/框|步骤|流程|图/.test(String(parent.prompt||'')))continue;
      const root=/\d+/.exec(parentKey)?.[0];
      const circles='①②③④⑤⑥⑦⑧⑨⑩';
      const parts=questions.map((question,index)=>{
        const match=new RegExp('^(?:[一二三四五六七八九十][-—]?)?'+root+'(['+circles+'])$')
          .exec(String(question.number||'').trim());
        return match?{question,index,ordinal:circles.indexOf(match[1])+1}:null;
      }).filter(Boolean).sort((a,b)=>a.ordinal-b.ordinal);
      if(parts.length<3||parts.some((part,index)=>part.ordinal!==index+1)||
        parts.some(part=>!String(source[0].answer||'').includes(circles[part.ordinal-1]))||
        !/已(?:印|给|填|写|提供)|印出|示例|预填/.test(String(parts[0].question.prompt||''))||
        parts.slice(1).some(part=>!String(part.question.studentAnswer||'').trim()))continue;
      parent.studentAnswer=parts.slice(1).map(part=>
        circles[part.ordinal-1]+String(part.question.studentAnswer).trim()).join('；');
      parent.prompt=String(parent.prompt||'').trim()+'（首框为试卷已印示例，仅评其余填写框）';
      if(parts.slice(1).some(part=>part.question.uncertainty))
        parent.uncertainty=[parent.uncertainty,...parts.slice(1).map(part=>part.question.uncertainty)]
          .filter(Boolean).join('；');
      for(const part of [...parts].sort((a,b)=>b.index-a.index))questions.splice(part.index,1);
      merged.push({sequenceNo:page.sequenceNo,questionNumber:source[0].number,
        sourceBoxCount:parts.length,scoredBoxCount:parts.length-1});
      // There is one source question here; the removed boxes cannot become scores.
    }
  }
  return merged;
}
// OCR sometimes assigns a question number to printed passage text. A bare section
// heading has no independent score when the rubric only contains its children and
// the photo contains no answer for that heading; this also covers missing later pages.
export function removeTimedPrintedMaterialRows(report,rubric){
  const documents=(rubric?.documents||[]).filter(document=>
    !document.paperTitle||comparable(document.paperTitle)===comparable(report?.paperTitle));
  if(documents.length!==1)return [];
  const rubricKeys=new Set(documents[0].questions.map(question=>questionKey(question.number)));
  const pages=report?.pages||[],removed=[];
  for(const [pageIndex,page] of pages.entries()){
    const questions=page.questions||[];
    for(let index=questions.length-1;index>=0;index--){
      const question=questions[index],key=questionKey(question.number);
      const prompt=String(question.prompt||'').trim();
      const raw=String(question.number||'').normalize('NFKC').trim();
      const subsectionHeading=/^([一二三四五六七八九十])[-—]?\(([一二三四五六七八九十])\)$/.exec(raw);
      const noIndependentAnswer=/^(?:|无|无独立作答|无须作答|无需作答|不需作答)$/.test(
        String(question.studentAnswer||'').trim())||timedNoVisibleAnswer(question.studentAnswer);
      const readingHeading=!!subsectionHeading&&noIndependentAnswer&&
        documents[0].questions.some(item=>String(item.number||'').normalize('NFKC')
          .startsWith(`${subsectionHeading[1]}(${subsectionHeading[2]})-`));
      const continuationHeadingMatch=/^(?:续前页|接上页)[-—:：]?[（(]?(?:(?:第)?([一二三四五六七八九十])(?:大题)?|大题([一二三四五六七八九十]))[）)、.．]?(?:[（(][^)]{1,20}[）)])?$/.exec(raw);
      const continuationHeadingMajor=continuationHeadingMatch?.[1]||continuationHeadingMatch?.[2];
      const genericContinuationHeading=!!continuationHeadingMajor&&
        (noIndependentAnswer||String(question.studentAnswer||'').trim().length<=12&&
          !/(?:请|回答|填写|选择|画出|改写|概括|解释|计算|完成|[？?])/.test(prompt))&&
        !rubricKeys.has(key)&&pages.slice(pageIndex).some(later=>
          (later.questions||[]).some(other=>other!==question&&
            rubricKeys.has(questionKey(other.number))&&
            questionKey(other.number).startsWith(continuationHeadingMajor)));
      const continuedParagraph=/^(?:续前页|接上页)[-—]?[①②③④⑤⑥⑦⑧⑨⑩]$/.test(
        String(question.number||'').trim())&&
        !rubricKeys.has(key)&&
        !/(?:请|回答|填写|选择|画出|改写|概括|解释|计算|完成)/.test(prompt)&&
        pages.slice(pageIndex+1).some(later=>(later.questions||[]).some(item=>
          rubricKeys.has(questionKey(item.number))));
      // A scanned passage may be returned as one scored row per printed paragraph.
      // Require a later real question from the same major section before discarding
      // such rows; any handwritten annotations remain visible in the source photo.
      const materialMajor=/^(?:续前页|接上页)[-—]?([一二三四五六七八九十])[-—]?(?:阅读材料|阅读文段|选文|短文|材料)[①②③④⑤⑥⑦⑧⑨⑩\d]*$/.exec(raw);
      const laterMaterialQuestions=materialMajor?pages.slice(pageIndex+1).flatMap(later=>
        (later.questions||[]).filter(item=>rubricKeys.has(questionKey(item.number))&&
          questionKey(item.number).startsWith(materialMajor[1]))):[];
      const numberedReadingMaterial=!!materialMajor&&!rubricKeys.has(key)&&
        laterMaterialQuestions.length>=2&&
        !/(?:请|回答|解释|概括|填写|选择|找出|画出|说说|为什么|怎样|根据|完成|圈出|[？?])/.test(prompt);
      const normalizedPrompt=prompt.replace(/[^\p{L}\p{N}]/gu,'');
      const normalizedAnswer=String(question.studentAnswer||'').replace(/[^\p{L}\p{N}]/gu,'');
      const printedEcho=normalizedAnswer.length>=12&&
        normalizedPrompt.includes(normalizedAnswer);
      const samePageRubricCount=questions.filter(other=>other!==question&&
        rubricKeys.has(questionKey(other.number))).length;
      // Printed fragments have no answer slot of their own. Their model labels
      // vary, so use numbered-question syntax, visible work and nearby rubric
      // questions instead of enumerating continuation names.
      const independentNumber=/^(?:[一二三四五六七八九十](?:\([一二三四五六七八九十]\))?[-—]?)?(?:\d+(?:\(\d+\))?|\(\d+\))$/.test(raw);
      const adjacentRubric=samePageRubricCount>0||pageIndex>0&&
        (pages[pageIndex-1].questions||[]).some(other=>rubricKeys.has(questionKey(other.number)))||
        pages.slice(pageIndex+1).some(later=>(later.questions||[]).some(other=>
          rubricKeys.has(questionKey(other.number))));
      const unnumberedPrintedFragment=!rubricKeys.has(key)&&!independentNumber&&
        noIndependentAnswer&&adjacentRubric&&prompt.length>0&&
        !/(?:请|回答|填写|选择|画出|改写|概括|解释|计算|完成|找出|选出|下列|判断|根据|哪|什么|如何|为什么|写出|写一|写下|写在|读一读|说一说|圈出|勾选|正误|是否|[？?])/.test(prompt);
      const bareContinuation=/^(?:续前页|接上页)$/.test(raw)&&
        !rubricKeys.has(key)&&(noIndependentAnswer||printedEcho)&&prompt.length>0&&
        !/(?:请|回答|填写|选择|画出|改写|概括|解释|计算|完成|[？?])/.test(prompt)&&
        samePageRubricCount>=1;
      const bareMajor=/^[一二三四五六七八九十]$/.test(key)&&!rubricKeys.has(key);
      const laterMajorQuestions=bareMajor?pages.slice(pageIndex+1).flatMap(later=>
        (later.questions||[]).filter(item=>rubricKeys.has(questionKey(item.number))&&
          questionKey(item.number).startsWith(key))):[];
      const majorPassage=bareMajor&&prompt.length>=120&&
        String(question.studentAnswer||'').trim().length<=12&&laterMajorQuestions.length>=2;
      const continuedSubsection=/^(?:续前页|接上页)[-—]?[（(]([一二三四五六七八九十])[）)]$/.exec(raw);
      const subsectionPassage=!!continuedSubsection&&!rubricKeys.has(key)&&
        prompt.length<=100&&String(question.studentAnswer||'').trim().length<=12&&
        pages.slice(pageIndex+1).some(later=>(later.questions||[]).filter(item=>
          rubricKeys.has(questionKey(item.number))&&
          String(item.number||'').normalize('NFKC').includes(`(${continuedSubsection[1]})`)).length>=2);
      if(readingHeading||genericContinuationHeading||unnumberedPrintedFragment||continuedParagraph||
        bareContinuation||numberedReadingMaterial||
        majorPassage||subsectionPassage){
        removed.push({sequenceNo:page.sequenceNo,questionNumber:question.number});
        questions.splice(index,1);
        continue;
      }
      const materialPrompt=/^\s*(?:继续)?阅读/.test(prompt)&&
        /(?:材料|选文|文本|文章|故事|篇章|短文|表)/.test(prompt)&&
        !/(?:请|回答|解释|概括|填写|选择|找出|画出|说说|为什么|怎样|根据|完成|圈出)/.test(prompt);
      const unreadablePlaceholder=/题干.*无法.*辨认|印刷小题.*无法.*辨认/.test(prompt)&&
        /^(?:无法辨认|无法识别|未填写|未作答|无作答)$/.test(
          String(question.studentAnswer||'').trim());
      const descriptiveHeading=/^(?:板块|活动|章节|单元|主题)(?:标题|名称|导语)?$/.test(key)&&
        !rubricKeys.has(key)&&!String(question.studentAnswer||'').trim()&&
        prompt.length>0&&prompt.length<80&&
        /^(?:活动|板块|章节|单元|主题)[一二三四五六七八九十\d]+[:：、]/.test(prompt)&&
        !/(?:请|回答|解释|概括|填写|选择|找出|画出|说说|为什么|怎样|根据|完成|圈出|[？?])/.test(prompt);
      if(descriptiveHeading){
        removed.push({sequenceNo:page.sequenceNo,questionNumber:question.number});
        questions.splice(index,1);
        continue;
      }
      const zeroSummary=/^[一二三四五六七八九十][\-—]0$/.test(
        String(question.number||'').normalize('NFKC').trim())&&!rubricKeys.has(key)&&
        questions.filter(other=>other!==question&&rubricKeys.has(questionKey(other.number))&&
          questionKey(other.number)[0]===key[0]).length>=2;
      if(zeroSummary){
        removed.push({sequenceNo:page.sequenceNo,questionNumber:question.number});
        questions.splice(index,1);
        continue;
      }
      const printedSource=/^[一二三四五六七八九十][\-—]?(?:材料[一二三四五六七八九十\d]+|表格|图表)$/.test(
        String(question.number||'').normalize('NFKC').trim())&&
        !rubricKeys.has(key)&&prompt.length>=20&&
        !/(?:请|回答|解释|概括|填写|选择|找出|画出|说说|为什么|怎样|根据|完成|圈出|[？?])/.test(prompt)&&
        pages.slice(pageIndex+1).some(laterPage=>(laterPage.questions||[]).some(other=>
          rubricKeys.has(questionKey(other.number))&&questionKey(other.number)[0]===key[0]));
      if(printedSource){
        removed.push({sequenceNo:page.sequenceNo,questionNumber:question.number});
        questions.splice(index,1);
        continue;
      }
      const sectionChildren=/^[一二三四五六七八九十]$/.test(key)&&!rubricKeys.has(key)?
        documents[0].questions.filter(other=>questionKey(other.number).startsWith(key)&&
          questionKey(other.number)!==key&&/^\d/.test(questionKey(other.number).slice(1))):[];
      const completeSectionSummary=sectionChildren.length>=2&&sectionChildren.every(child=>
        pages.some(otherPage=>(otherPage.questions||[]).some(other=>
          (questionKey(other.number)===questionKey(child.number)||
            String(other.number||'').startsWith(child.number+'(')||
            String(other.number||'').startsWith(child.number+'-('))&&other!==question)));
      const continuationMaterial=/^(?:续前页|接上页).*(?:阅读|文段|材料|选文)/.test(
        String(question.number||'').trim())&&
        !rubricKeys.has(key)&&
        !/(?:请|回答|解释|概括|填写|选择|找出|画出|说说|为什么|怎样|根据|完成|圈出)/.test(prompt)&&
        [...new Set(questions.filter(other=>other!==question&&
          rubricKeys.has(questionKey(other.number))).map(other=>questionKey(other.number)[0]))]
          .some(major=>questions.filter(other=>other!==question&&
            rubricKeys.has(questionKey(other.number))&&
            questionKey(other.number)[0]===major).length>=2);
      const continuedSection=/^(?:续前页|接上页)\s*([一二三四五六七八九十])[、.．]?$/
        .exec(String(question.number||'').trim());
      const continuedChildren=continuedSection?documents[0].questions.filter(other=>
        questionKey(other.number).startsWith(continuedSection[1])&&
        /^\d/.test(questionKey(other.number).slice(1))):[];
      const continuationHeading=continuedChildren.length>=2&&!rubricKeys.has(key)&&
        prompt.length>=100&&/材料|选文|阅读|故事|表格/.test(prompt)&&
        continuedChildren.every(child=>pages.some(otherPage=>(otherPage.questions||[])
          .some(other=>questionKey(other.number)===questionKey(child.number))));
      if(completeSectionSummary||continuationMaterial||continuationHeading){
        removed.push({sequenceNo:page.sequenceNo,questionNumber:question.number});
        questions.splice(index,1);
        continue;
      }
      const sectionMaterial=/^[一二三四五六七八九十]$/.test(key)&&
        !rubricKeys.has(key)&&[...rubricKeys].some(other=>other.startsWith(key)&&other!==key)&&
        noIndependentAnswer&&
        !!prompt;
      const specificDuplicate=questions.slice(index+1).find(other=>
        questionKey(other.number)===key&&String(other.prompt||'').trim().length<=80&&
        String(other.studentAnswer||'').trim()&&
        /给|选择|根据|解释|填写|读|写|画|圈|说/.test(String(other.prompt||'')));
      const sharedPassage=!!specificDuplicate&&rubricKeys.has(key)&&prompt.length>=140&&
        prompt.length>=3*String(specificDuplicate.prompt||'').trim().length&&
        /[。！？]/.test(prompt)&&
        [...rubricKeys].filter(other=>other[0]===key[0]&&other!==key)
          .filter(other=>/^\d/.test(other.slice(1))).length>=2&&
        questions.filter(other=>other!==question&&questionKey(other.number)[0]===key[0]&&
          String(other.studentAnswer||'').trim()).length>=2;
      if(sharedPassage){
        removed.push({sequenceNo:page.sequenceNo,questionNumber:question.number});
        questions.splice(index,1);
        continue;
      }
      if(sectionMaterial){
        removed.push({sequenceNo:page.sequenceNo,questionNumber:question.number});
        questions.splice(index,1);
        continue;
      }
      if(!rubricKeys.has(key)||!materialPrompt&&!unreadablePlaceholder)continue;
      const later=pages.slice(pageIndex).some((otherPage,relativeIndex)=>
        (otherPage.questions||[]).some((other,otherIndex)=>{
          if(relativeIndex===0&&otherIndex<=index)return false;
          const otherKey=questionKey(other.number);
          return (otherKey===key||otherKey.startsWith(key)&&otherKey!==key&&
            /[（(]\s*\d+\s*[）)]/.test(String(other.number||'')))&&
            !/^(?:未填写|未作答|无作答)$/.test(String(other.studentAnswer||'').trim())&&
            String(other.studentAnswer||'').trim()&&
            !/^\s*(?:继续)?阅读/.test(String(other.prompt||''));
        }));
      if(!later)continue;
      removed.push({sequenceNo:page.sequenceNo,questionNumber:question.number});
      questions.splice(index,1);
    }
  }
  return removed;
}
// Scanned templates have no extractable PDF text. OCR supplies only a negative
// page-level signal; rubric coverage and another page's real question must also
// corroborate removal. Source photos and their handwriting stay untouched.
export function removeTimedTemplateMaterialPageRows(report,rubric,templatePages){
  if(!Array.isArray(templatePages)||!Array.isArray(report?.pages)||
    rubric?.documents?.length!==1)return [];
  const rubricKeys=new Set(rubric.documents[0].questions
    .filter(question=>question.maxScore>0).map(question=>questionKey(question.number)));
  const removed=[];
  for(const page of report.pages){
    const evidence=templatePages[(page.printedPage||0)-1];
    if(!evidence||evidence.anchorCount!==0||evidence.ocrChars<200)continue;
    const others=report.pages.filter(other=>other!==page)
      .flatMap(other=>other.questions||[]);
    const hasUniqueRubricQuestion=(page.questions||[]).some(question=>{
      const key=questionKey(question.number);
      return rubricKeys.has(key)&&!others.some(other=>questionKey(other.number)===key);
    });
    if(hasUniqueRubricQuestion)continue;
    for(let index=(page.questions||[]).length-1;index>=0;index--){
      const question=page.questions[index],key=questionKey(question.number);
      const prompt=String(question.prompt||'').trim();
      const answer=String(question.studentAnswer||'').trim();
      const duplicate=rubricKeys.has(key)&&prompt.length>=60&&
        /^(?:|未填写|未作答|无作答|无须作答|无需作答|无法辨认|无法识别)$/.test(answer)&&
        others.some(other=>questionKey(other.number)===key&&
          String(other.prompt||'').trim().length>0);
      const major=key.match(/[一二三四五六七八九十]/)?.[0];
      const later=report.pages.filter(other=>other.printedPage>page.printedPage)
        .flatMap(other=>other.questions||[]).filter(other=>
          rubricKeys.has(questionKey(other.number))&&
          (!major||questionKey(other.number).startsWith(major)));
      const materialLabel=/^(?:续前页|接上页).{0,16}(?:阅读|材料|选文|短文|原文).{0,12}$/.test(
        String(question.number||'').normalize('NFKC').trim())&&
        !/(?:题|问答|作答)/.test(String(question.number||''));
      const paragraph=!rubricKeys.has(key)&&prompt.length>=40&&later.length>=2&&
        (!!major||materialLabel)&&
        !/(?:请|回答|解释|概括|填写|选择|找出|画出|说说|为什么|怎样|根据|完成|圈出|[？?])/.test(prompt);
      if(!duplicate&&!paragraph)continue;
      removed.push({sequenceNo:page.sequenceNo,questionNumber:question.number,
        reason:'blank_template_has_no_printed_question'});
      page.questions.splice(index,1);
    }
  }
  return removed;
}
export function timedCollapsedRecognitionTargets(report,rubric){
  const document=(rubric?.documents||[]).find(item=>
    !item.paperTitle||comparable(item.paperTitle)===comparable(report?.paperTitle));
  if(!document)return [];
  const targets=[];
  for(const page of report?.pages||[])for(const [questionIndex,question] of (page.questions||[]).entries()){
    const key=questionKey(question.number),answer=String(question.studentAnswer||'').trim();
    if(!answer)continue;
    let expected=[];
    if(/^[一二三四五六七八九十]$/.test(key)&&
      !/^(?:无(?:作答|独立.*)?|未(?:填写|作答)|不适用|材料页|阅读材料|此页(?:仅|为).*(?:材料|无.*作答))/.test(answer)){
      expected=document.questions.filter(item=>!item.isComposition&&
        /^\d/.test(questionKey(item.number).slice(1))&&questionKey(item.number).startsWith(key));
      if(expected.length<2||expected.some(item=>(report.pages||[]).some(otherPage=>
        (otherPage.questions||[]).some(other=>questionKey(other.number)===questionKey(item.number)))))
        expected=[];
    }else if(/^[一二三四五六七八九十]\d+$/.test(key)){
      expected=document.questions.filter(item=>questionKey(item.number).startsWith(key)&&
        questionKey(item.number)!==key&&/[（(]\s*\d+\s*[）)]/.test(item.number));
      if(expected.length<2||expected.every(item=>(page.questions||[]).some(other=>
        questionKey(other.number)===questionKey(item.number))))expected=[];
    }
    if(expected.length>=2)targets.push({sequenceNo:page.sequenceNo,questionIndex,
      parent:question.number,expected:expected.map(item=>item.number)});
  }
  return targets;
}
export function mergeTimedCollapsedRecognition(report,rubric,target,candidatePage){
  const page=(report?.pages||[]).find(item=>item.sequenceNo===target.sequenceNo);
  if(!page||!Array.isArray(candidatePage?.questions)||!candidatePage.questions.length)return false;
  const trial=structuredClone(report);
  trial.pages.find(item=>item.sequenceNo===target.sequenceNo).questions=structuredClone(candidatePage.questions);
  alignTimedRecognizedQuestions(trial,rubric);
  const available=trial.pages.find(item=>item.sequenceNo===target.sequenceNo).questions;
  const selected=[];
  for(const number of target.expected){
    const matches=available.filter(question=>questionKey(question.number)===questionKey(number)&&
      String(question.prompt||'').trim()&&String(question.studentAnswer||'').trim());
    if(matches.length!==1)return false;
    selected.push(matches[0]);
  }
  page.questions.splice(target.questionIndex,1,...selected);
  alignTimedRecognizedQuestions(report,rubric);
  return true;
}
export function timedMissingRecognitionTargets(report,rubric){
  const document=(rubric?.documents||[]).find(item=>
    !item.paperTitle||comparable(item.paperTitle)===comparable(report?.paperTitle));
  if(!document)return [];
  const expected=document.questions.filter(question=>question.maxScore>0&&!question.isComposition);
  const seen=new Map();
  for(const page of report?.pages||[])for(const question of page.questions||[]){
    const key=questionKey(question.number);
    if(!seen.has(key))seen.set(key,[]);
    seen.get(key).push(page.sequenceNo);
  }
  const targets=[];
  for(const [index,question] of expected.entries()){
    const key=questionKey(question.number);
    if(seen.has(key)||[...seen.keys()].some(other=>other.startsWith(key)&&other!==key))continue;
    const before=[...expected.slice(0,index)].reverse().find(item=>seen.get(questionKey(item.number))?.length===1);
    const after=expected.slice(index+1).find(item=>seen.get(questionKey(item.number))?.length===1);
    if(!before||!after)continue;
    const sequenceNo=seen.get(questionKey(before.number))[0];
    if(sequenceNo!==seen.get(questionKey(after.number))[0])continue;
    targets.push({sequenceNo,expected:question.number,before:before.number,after:after.number});
  }
  return targets;
}
export function mergeTimedMissingRecognition(report,rubric,target,candidatePage){
  const page=(report?.pages||[]).find(item=>item.sequenceNo===target.sequenceNo);
  if(!page||!Array.isArray(candidatePage?.questions))return false;
  const trial=structuredClone(report);
  trial.pages.find(item=>item.sequenceNo===target.sequenceNo).questions=
    structuredClone(candidatePage.questions);
  alignTimedRecognizedQuestions(trial,rubric);
  const candidates=trial.pages.find(item=>item.sequenceNo===target.sequenceNo).questions
    .filter(question=>questionKey(question.number)===questionKey(target.expected)&&
      String(question.prompt||'').trim()&&String(question.studentAnswer||'').trim());
  if(candidates.length!==1||page.questions.some(question=>
    questionKey(question.number)===questionKey(target.expected)))return false;
  const insertAt=page.questions.findIndex(question=>questionKey(question.number)===questionKey(target.after));
  if(insertAt<0)return false;
  page.questions.splice(insertAt,0,candidates[0]);
  alignTimedRecognizedQuestions(report,rubric);
  return true;
}
export function alignTimedEssayRecognition(report,rubric){
  const essays=(rubric?.documents||[]).flatMap(document=>(document.questions||[])
    .filter(question=>question.isComposition&&question.maxScore>0));
  if(essays.length!==1)return null;
  const candidates=(report?.pages||[]).flatMap(page=>(page.questions||[])
    .map((question,questionIndex)=>({page,question,questionIndex}))).filter(({page,question})=>
    (/^(?:作文(?:正文)?|习作(?:正文)?|五|无|(?:作文|习作)续页)$/.test(
      String(question.number||'').trim())||
      /^(?:续前页|接上页)/.test(String(question.number||'').trim())&&
      /作文|习作/.test(String(question.number||''))||
      page===(report?.pages||[]).at(-1)&&/^(?:续前页|接上页)$/.test(
        String(question.number||'').trim())&&/标题/.test(String(question.prompt||''))&&
      String(question.studentAnswer||'').trim().length>=180||
      /命题作文|作文(?:方格|正文|标题|书写区)|习作(?:正文|方格|标题)|(?:填写|完成|撰写|写一篇).{0,30}(?:作文|习作)/
        .test(String(question.prompt||''))||
      page===(report?.pages||[]).at(-1)&&/作文|习作|写作/.test(String(question.prompt||'')))&&
    String(question.studentAnswer||'').trim().length>=120&&
    (/作文|习作|写作|写一篇|题目自拟/.test(String(question.prompt||''))||
      page===(report?.pages||[]).at(-1)&&/^(?:续前页|接上页)$/.test(
        String(question.number||'').trim())&&/标题/.test(String(question.prompt||''))));
  if(candidates.length!==1)return null;
  const {page,question,questionIndex}=candidates[0];
  question.number=essays[0].number;
  return {sequenceNo:page.sequenceNo,questionIndex,questionNumber:essays[0].number};
}
export function deduplicateTimedEssayRecognition(report,rubric){
  const essays=(rubric?.documents||[]).flatMap(document=>(document.questions||[])
    .filter(question=>question.isComposition&&question.maxScore>0));
  if(essays.length!==1)return [];
  const essayNumber=essays[0].number,removed=[];
  const letters=value=>String(value||'').replace(/[\s\p{P}\p{S}]/gu,'');
  const grams=value=>new Set(Array.from({length:Math.max(0,value.length-2)},(_,index)=>
    value.slice(index,index+3)));
  for(const page of report?.pages||[]){
    const candidates=(page.questions||[]).map((question,index)=>({question,index,
      answer:letters(question.studentAnswer)})).filter(({question,answer})=>
      answer.length>=120&&(/作文|习作|续前页|接上页/.test(String(question.number||''))||
        question.number===essayNumber||/作文|习作|写作/.test(String(question.prompt||''))));
    if(candidates.length<2)continue;
    const preferred=[...candidates].sort((a,b)=>
      Number(b.question.number===essayNumber)-Number(a.question.number===essayNumber)||
      b.answer.length-a.answer.length)[0];
    const first=grams(preferred.answer);
    for(const candidate of candidates){
      if(candidate===preferred||Math.min(candidate.answer.length,preferred.answer.length)/
        Math.max(candidate.answer.length,preferred.answer.length)<.7)continue;
      const second=grams(candidate.answer),shared=[...second].filter(value=>first.has(value)).length;
      const overlap=shared/Math.min(first.size,second.size);
      if(overlap<.9)continue;
      removed.push({sequenceNo:page.sequenceNo,questionIndex:candidate.index,
        keptNumber:preferred.question.number,removedNumber:candidate.question.number,
        overlap:Math.round(overlap*1000)/1000});
    }
    for(const index of removed.filter(item=>item.sequenceNo===page.sequenceNo)
      .map(item=>item.questionIndex).sort((a,b)=>b-a))page.questions.splice(index,1);
  }
  return removed;
}
export function splitTimedLabeledSubanswers(report,rubric){
  const documents=(rubric?.documents||[]).filter(document=>
    !document.paperTitle||comparable(document.paperTitle)===comparable(report?.paperTitle));
  if(documents.length!==1)return [];
  const split=value=>{
    const text=String(value||'');
    const marks=[...text.matchAll(/[（(]\s*([12])\s*[）)]|([①②])/g)].map(match=>({
      number:match[1]||({'①':'1','②':'2'}[match[2]]),index:match.index,end:match.index+match[0].length}));
    if(marks.length!==2||marks[0].number!=='1'||marks[1].number!=='2'||
      text.slice(0,marks[0].index).trim().length>20)return null;
    return [text.slice(marks[0].end,marks[1].index).trim(),text.slice(marks[1].end).trim()];
  };
  const changes=[];
  for(const page of report?.pages||[])for(let index=0;index<(page.questions||[]).length;index++){
    const question=page.questions[index],key=questionKey(question.number);
    const standards=documents[0].questions.filter(item=>questionKey(item.number)===key);
    if(standards.length!==1||standards[0].isComposition)continue;
    const standard=standards[0],each=/每(?:个|项|处|道|空|小题)[^。；，]{0,35}(?:得|计|给)?\s*(\d+(?:\.\d+)?)\s*分/.exec(
      String(standard.criteria||''));
    const eachScore=Number(each?.[1]),student=split(question.studentAnswer),reference=split(standard.answer);
    if(!student||!reference||!(eachScore>0)||
      Math.abs(eachScore*2-Number(standard.maxScore))>.001||
      (page.questions||[]).some(other=>other!==question&&questionKey(other.number).startsWith(key)&&
        /[（(][12][）)]/.test(String(other.number||''))))continue;
    const children=student.map((answer,part)=>({...question,
      number:String(question.number)+'('+(part+1)+')',
      prompt:String(question.prompt||'')+'（'+(part+1)+'）'+
        String(reference[part]).split(/[：:]/)[0].slice(0,20),
      studentAnswer:answer||'未填写'}));
    page.questions.splice(index,1,...children);
    changes.push({sequenceNo:page.sequenceNo,parent:question.number,parts:2,eachScore});
    index++;
  }
  return changes;
}
// Page recognition can return each writable line of one rubric subquestion as a
// separate row with the same number. Score that rubric unit once, retaining all
// distinct prompts and answers. Repeated OCR text is not evidence of extra lines.
export function mergeTimedRepeatedSubquestionRows(report,rubric){
  const documents=(rubric?.documents||[]).filter(document=>
    !document.paperTitle||comparable(document.paperTitle)===comparable(report?.paperTitle));
  if(documents.length!==1)return [];
  const standard=documents[0].questions||[],merged=[];
  const subquestion=/^([一二三四五六七八九十])[-—]?(\d+)\((\d+)\)$/;
  const partPoints=(number,parent,part)=>{
    const child=standard.filter(question=>questionKey(question.number)===questionKey(number));
    if(child.length===1)return Number(child[0].adjustedMaxScore??child[0].maxScore);
    if(child.length)return 0;
    const parents=standard.filter(question=>questionKey(question.number)===questionKey(parent));
    if(parents.length!==1)return 0;
    const criteria=String(parents[0].criteria||'').normalize('NFKC').replace(/\s+/g,'');
    const section=new RegExp('第?\\('+part+'\\)(?:小题|题)([^。；;]{0,120})').exec(criteria)?.[1]||'';
    const direct=/^(\d+(?:\.\d+)?)分/.exec(section);
    const total=/共(\d+(?:\.\d+)?)分/.exec(section);
    const points=Number(direct?.[1]??total?.[1]);
    const parentMax=Number(parents[0].adjustedMaxScore??parents[0].maxScore);
    return points>0&&points<=parentMax?points:0;
  };
  for(const page of report?.pages||[]){
    const questions=page.questions||[];
    for(let index=0;index<questions.length;){
      const first=questions[index],match=subquestion.exec(String(first.number||'').normalize('NFKC').trim());
      if(!match){index++;continue;}
      const key=questionKey(first.number),end=questions.findIndex((question,offset)=>
        offset>index&&questionKey(question.number)!==key);
      const stop=end<0?questions.length:end,rows=questions.slice(index,stop);
      if(rows.length<2){index=stop;continue;}
      const parent=match[1]+'-'+match[2],points=partPoints(first.number,parent,match[3]);
      const content=rows.map(row=>({prompt:String(row.prompt||'').trim(),
        answer:String(row.studentAnswer||'').trim()}));
      if(!(points>0)||content.some(row=>!row.prompt)||
        new Set(content.map(row=>row.prompt)).size!==rows.length||
        new Set(content.map(row=>row.prompt+'\u0000'+row.answer)).size!==rows.length){
        index=stop;continue;
      }
      const circles='①②③④⑤⑥⑦⑧⑨⑩';
      first.prompt=content.map((row,offset)=>(circles[offset]||`(${offset+1})`)+row.prompt).join('；');
      first.studentAnswer=content.map((row,offset)=>(circles[offset]||`(${offset+1})`)+
        (row.answer||'未填写')).join('；');
      first.visiblePoints=rows.map(row=>String(row.visiblePoints||'').trim()).filter(Boolean).join('；');
      first.uncertainty=rows.map(row=>String(row.uncertainty||'').trim()).filter(Boolean).join('；');
      questions.splice(index+1,rows.length-1);
      merged.push({sequenceNo:page.sequenceNo,questionNumber:first.number,
        answerLines:rows.length,rubricMaxScore:points});
      index++;
    }
  }
  return merged;
}
const isUnscoredHeading=(item,items,documents,scoped)=>{
  const key=questionKey(item.questionNumber);
  const noIndependentScore=item.maxScore===null||item.maxScore===undefined||Number(item.maxScore)===0;
  if(noIndependentScore&&/^[一二三四五六七八九十]0$/.test(key)&&
    items.filter(other=>other!==item&&other.sequenceNo===item.sequenceNo&&
      Number(other.maxScore)>0&&String(scoped.get(other)||'')[0]===key[0]).length>=2)return true;
  if(noIndependentScore&&
    /^(?:无|未填写|未作答|无作答)?$/.test(String(item.studentAnswer||'').trim())&&
    /^阅读《[^》]+》$/.test(String(item.questionNumber||'').trim())&&
    documents.every(document=>!document.questions.some(question=>
      questionKey(question.number)===key)))return true;
  if(noIndependentScore&&
    /^(?:无|未填写|未作答|无作答)?$/.test(String(item.studentAnswer||'').trim())&&
    String(item.questionNumber||'').trim().length>=2&&
    !/\d/.test(String(item.questionNumber||''))&&
    String(item.prompt||'').trim().startsWith(String(item.questionNumber||'').trim())&&
    /正文内容|阅读材料|选文/.test(String(item.prompt||''))&&
    documents.every(document=>!document.questions.some(question=>
      questionKey(question.number)===key)))return true;
  if(/^活动[一二三四五六七八九十\d]+$/.test(key)&&
    documents.every(document=>!document.questions.some(question=>questionKey(question.number)===key))&&
    items.some(other=>other!==item&&Number(other.sequenceNo)>=Number(item.sequenceNo)&&
      Number(other.maxScore)>0&&documents.some(document=>document.questions.some(question=>
        questionKey(question.number)===scoped.get(other)))))return true;
  if(key==='标题'&&noIndependentScore&&items.some(other=>other!==item&&other.isComposition&&
    Number(other.sequenceNo)>=Number(item.sequenceNo)))return true;
  if(key==='章节标题'&&noIndependentScore&&
    documents.every(document=>!document.questions.some(question=>questionKey(question.number)===key))&&
    items.some(other=>other!==item&&Number(other.sequenceNo)>=Number(item.sequenceNo)&&
      Number(other.maxScore)>0&&documents.some(document=>document.questions.some(question=>
        questionKey(question.number)===scoped.get(other)))))return true;
  if(noIndependentScore&&/^阅读材料(?:段落|正文|续页|[:：].*|《[^》]+》)?$/.test(String(item.questionNumber||'').trim())&&
    /^(?:无|无作答|未填写|未作答|无须作答)?$/.test(String(item.studentAnswer||'').trim()))return true;
  if(noIndependentScore&&/^(?:续前页|接上页)[-—:：]?(?:阅读文本|阅读材料|材料|选文|文章|短文)$/.test(
    String(item.questionNumber||'').trim())&&
    /^(?:无|无作答|未填写|未作答|无须作答)?$/.test(String(item.studentAnswer||'').trim())&&
    documents.every(document=>!document.questions.some(question=>
      questionKey(question.number)===key)))return true;
  const materialText=[item.prompt,item.referenceAnswer].filter(Boolean).join('；');
  if(/^(?:未填写|未作答|无作答)$/.test(String(item.studentAnswer||'').trim())&&
    /阅读材料|材料页|阅读文本|材料[一二三四五六七八九十\d]|文章/.test(materialText)&&
    items.some(other=>other!==item&&questionKey(other.questionNumber)===key&&
      (other.missingPhoto||Number(other.sequenceNo)>Number(item.sequenceNo)&&
        !/^(?:未填写|未作答|无作答)$/.test(String(other.studentAnswer||'').trim()))))return true;
  const rawNumber=String(item.questionNumber||'').normalize('NFKC').trim();
  if(noIndependentScore&&!String(item.studentAnswer||'').trim()&&
    /^(?:章节标题[-—:：]?)?(?:[一二三四五六七八九十][（(])?活动[一二三四五六七八九十\d]+(?:[）)]|[:：].*)?$/.test(rawNumber))return true;
  const follows=other=>Number.isInteger(other.sequenceNo)&&Number.isInteger(item.sequenceNo)?
    other.sequenceNo>=item.sequenceNo:items.indexOf(other)>items.indexOf(item);
  if((key==='五'||/^五(?:作文|习作)(?:题|题目|要求)$/.test(key))&&
    String(item.studentAnswer||'').length<40&&
    items.some(other=>other!==item&&other.isComposition&&follows(other)&&
      String(other.studentAnswer||'').length>=40))return true;
  // A scored parent row may contain several merged answers. Do not discard it as a heading.
  if(!item.isComposition&&Number(item.maxScore)>0)return false;
  if(noIndependentScore&&/^章节标题[-—:：]?活动[一二三四五六七八九十\d]+$/.test(
    String(item.questionNumber||'').normalize('NFKC').trim()))return true;
  const scopedKey=scoped.get(item)||key;
  if(noIndependentScore&&String(item.studentAnswer||'').trim().length<=20&&
    /^[一二三四五六七八九十]\d+$/.test(scopedKey)&&documents.length){
    const rubricBranches=new Set(documents.flatMap(document=>document.questions.map(question=>{
      const childKey=questionKey(question.number);
      const suffix=childKey.startsWith(scopedKey)?childKey.slice(scopedKey.length):'';
      return /[（(]\s*\d+\s*[）)]/.test(String(question.number))&&/^\d/.test(suffix)?suffix[0]:null;
    }).filter(Boolean)));
    if(rubricBranches.size>=2&&[...rubricBranches].every(branch=>items.some(other=>other!==item&&
      scoped.get(other)?.startsWith(scopedKey+branch)&&Number(other.maxScore)>0)))return true;
  }
  if(noIndependentScore&&/^[一二三四五六七八九十]\d+$/.test(scopedKey)&&documents.length){
    const children=documents.flatMap(document=>document.questions.filter(question=>{
      const childKey=questionKey(question.number);
      return childKey.startsWith(scopedKey)&&/^\d+$/.test(childKey.slice(scopedKey.length))&&
        /[（(]\s*\d+\s*[）)]/.test(String(question.number));
    }));
    if(children.length>1&&children.every(question=>items.some(other=>other!==item&&
      scoped.get(other)===questionKey(question.number))))return true;
  }
  const heading=/^[一二三四五六七八九十]$/.test(key)||
    /^[一二三四五六七八九十](?:材料.*|现代文阅读|阅读.*|题干|活动[一二三四五六七八九十]|活动\d+)$/.test(key);
  if(!heading||!documents.length||/\d/.test(key))return false;
  const section=key[0];
  if(item.isComposition&&String(item.studentAnswer||'').length<40&&items.some(other=>
    other!==item&&other.isComposition&&follows(other)&&
    questionKey(other.questionNumber,other.isComposition)===section&&
    String(other.studentAnswer||'').length>=40))return true;
  return documents.every(document=>!document.questions.some(question=>questionKey(question.number)===key))&&
    documents.some(document=>document.questions.some(question=>questionKey(question.number).startsWith(section)&&
      questionKey(question.number)!==key));
};
export function reconcileTimedScoresWithRubric(items,rubric,paperTitle){
  if(!rubric)return {items,issues:[]};
  const title=comparable(paperTitle),documents=rubric.documents.filter(document=>
    !document.paperTitle||title&&comparable(document.paperTitle)===title);
  const issues=[];
  if(!documents.length)issues.push('上传的评分标准与作业标题无法可靠对应，请教师核对');
  const matchedKeys=new Map();
  const scoped=scopedQuestionKeys(items,documents);
  for(const item of items){
    const parentKey=scoped.get(item);
    if(/^[一二三四五六七八九十]$/.test(parentKey)&&Number(item.maxScore)>0&&
      documents.every(document=>!document.questions.some(question=>
        questionKey(question.number)===parentKey))){
      const sectionChildren=items.filter(other=>other!==item&&
        other.sequenceNo===item.sequenceNo&&Number(other.maxScore)>0&&
        /^\d/.test(String(scoped.get(other)||'').slice(1))&&
        String(scoped.get(other)||'').startsWith(parentKey)&&
        documents.some(document=>document.questions.some(question=>
          questionKey(question.number)===scoped.get(other))));
      if(sectionChildren.length>=2&&Math.abs(sectionChildren.reduce((sum,child)=>
        sum+Number(child.maxScore),0)-Number(item.maxScore))<.001){
        item.maxScore=0;item.awardedScore=0;item.needsReview=false;
        item.basis='本行是已分别评分的大题材料摘要，不重复计分。';
        continue;
      }
    }
    const children=items.filter(other=>other!==item&&
      (other.sequenceNo===item.sequenceNo||other.sequenceNo===item.sequenceNo+1&&
        item.awardedScore===null)&&
      scoped.get(other)?.startsWith(parentKey)&&scoped.get(other)!==parentKey&&
      /[（(]\s*\d+\s*[）)]/.test(String(other.questionNumber||''))&&
      Number(other.maxScore)>0);
    const parentRubric=documents.flatMap(document=>document.questions.filter(question=>
      questionKey(question.number)===parentKey));
    const zeroScoredParent=Number(item.maxScore)===0&&Number(item.awardedScore)===0&&
      children.length>=2&&children.every(child=>child.sequenceNo===item.sequenceNo)&&
      parentRubric.length===1&&
      Math.abs(children.reduce((sum,child)=>sum+Number(child.maxScore),0)-
        Number(parentRubric[0].maxScore))<.001&&
      /每(?:个|项|处|道|空|小题)[^。；，]{0,35}(?:得|计|给)?\s*\d+(?:\.\d+)?\s*分/.test(
        String(parentRubric[0].criteria||''))&&
      /^(?:|未填写|未作答|无作答|无法辨认)$/.test(String(item.studentAnswer||'').trim());
    if(zeroScoredParent){
      item.needsReview=false;
      item.basis='本行是已按小题分别评分的父题摘要，不重复计分。';
      continue;
    }
    const explicitSplit=parentRubric.length===1&&children.length>=2&&
      /(?:各|每(?:个|项|处|道|空|小题))[^。；，]{0,35}(?:得|计|给)?\s*\d+(?:\.\d+)?\s*分/.test(
        String(parentRubric[0].criteria||''))&&
      Math.abs(Number(parentRubric[0].maxScore)-Number(item.maxScore))<.001;
    if(Number(item.maxScore)>0&&children.length>=2&&
      Math.abs(children.reduce((sum,child)=>sum+Number(child.maxScore),0)-Number(item.maxScore))<.001&&
      (explicitSplit||item.awardedScore===null||children.every(child=>documents.some(document=>document.questions.some(question=>
        questionKey(question.number)===scoped.get(child)))))){
      item.maxScore=0;item.awardedScore=0;item.needsReview=false;
      item.basis='本行是已逐题评分的小题合并识别摘要，不重复计分。';
      continue;
    }
    if(isUnscoredHeading(item,items,documents,scoped)){
      item.maxScore=0;item.awardedScore=0;item.needsReview=false;
      item.isComposition=false;
      item.basis='章节标题不单独计分；下列小题分别评分。';
      continue;
    }
    const key=scoped.get(item);
    let matches=documents.flatMap(document=>document.questions.filter(question=>questionKey(question.number)===key));
    let aggregatePart=false;
    let aggregateChildren=false;
    if(!matches.length&&item.isComposition&&Number(item.maxScore)>0&&
      /^(?:作文(?:正文)?|习作(?:正文)?|五|无)$/.test(questionKey(item.questionNumber,true))){
      const essays=documents.flatMap(document=>document.questions.filter(question=>question.isComposition&&
        question.maxScore>0));
      if(essays.length===1&&Number(item.maxScore)===essays[0].maxScore){
        matches=essays;item.rubricEssayKey=questionKey(essays[0].number);
      }
    }
    if(!matches.length&&Number(item.maxScore)>0&&
      /[（(]\s*\d+\s*[）)]/.test(String(item.questionNumber||''))){
      const children=documents.flatMap(document=>document.questions.filter(question=>{
        const childKey=questionKey(question.number);
        return childKey.startsWith(key)&&childKey!==key&&
          /^[一二三四五六七八九十]\d+/.test(childKey)&&question.maxScore>0;
      }));
      const total=Math.round(children.reduce((sum,question)=>sum+question.maxScore,0)*100)/100;
      if(children.length>=2&&total===Number(item.maxScore)){
        matches=children;aggregateChildren=true;
        item.rubricAggregateChildKeys=children.map(question=>questionKey(question.number));
      }
    }
    if(!matches.length){
      const raw=String(item.questionNumber||'').normalize('NFKC');
      const described=/^(.+?\([1-9]\d*\))第[一二三四五六七八九十]处/.exec(raw);
      const dashed=/^([1-9]\d?)[-—]([1-9]\d?)$/.exec(raw);
      const parent=described?.[1]||/^(.+?)\([1-9]\d*\)$/.exec(raw)?.[1]||dashed?.[1];
      if(parent){
        const siblings=items.filter(other=>other!==item&&
          String(other.questionNumber||'').normalize('NFKC').startsWith(parent+(dashed?'-':described?'':'(')));
        const parentKey=questionKey(parent),scopedParent=/^阅读\d/.test(parentKey)&&
          /^[一二三四五六七八九十]/.test(key)?key[0]+parentKey.slice(2):
          /^\d/.test(parentKey)&&/^[一二三四五六七八九十]/.test(key)?key[0]+parentKey:parentKey;
        const aggregate=documents.flatMap(document=>document.questions.filter(question=>questionKey(question.number)===scopedParent));
        if(siblings.length&&aggregate.length===1&&aggregate[0].maxScore!==null&&
          [item,...siblings].every(row=>row.maxScore!==null)){
          const parts=[item,...siblings];
          let splitTotal=Math.round(parts.reduce((sum,row)=>sum+row.maxScore,0)*100)/100;
          const criterion=String(aggregate[0].criteria||'');
          const each=/每(?:个|项|处|道|空|小题)[^。；，]{0,35}(?:得|计|给)?\s*(\d+(?:\.\d+)?)\s*分/.exec(criterion)||
            /(?:各|分别(?:得|计|给)?)\s*(\d+(?:\.\d+)?)\s*分/.exec(criterion);
          const eachScore=Number(each?.[1]);
          if(Math.abs(splitTotal-aggregate[0].maxScore)>=.001&&each&&eachScore>0&&
            Math.abs(eachScore*parts.length-aggregate[0].maxScore)<.001&&
            parts.every(row=>row.maxScore>=eachScore&&
              (row.awardedScore===null||row.awardedScore<=row.maxScore))){
            for(const part of parts){
              const accepted=timedCorrectionScoreConflict(part);
              const oldMax=part.maxScore,oldAward=part.awardedScore;
              part.maxScore=eachScore;
              part.awardedScore=oldAward===null?null:accepted?
                Math.min(eachScore,oldAward):Math.round(oldAward*eachScore/oldMax*100)/100;
              if(accepted&&part.awardedScore===eachScore)part.needsReview=false;
              part.basis=String(part.basis||'')+`；按父题评分细则每项 ${eachScore} 分拆分。`;
            }
            splitTotal=Math.round(parts.reduce((sum,row)=>sum+row.maxScore,0)*100)/100;
          }
          if(Math.abs(splitTotal-aggregate[0].maxScore)<.001&&each&&eachScore>0){
            // A saved report may already contain the old proportional half-point.
            // Reconciliation must repair that state as well as a fresh model score.
            for(const part of parts)if(part.maxScore===eachScore&&
              part.awardedScore>0&&part.awardedScore<eachScore&&
              timedCorrectionScoreConflict(part)){
              part.awardedScore=eachScore;
              part.needsReview=false;
            }
          }
          if(Math.abs(splitTotal-aggregate[0].maxScore)<.001){
            matches=aggregate;aggregatePart=true;
            item.rubricAggregateParentKey=scopedParent;
          }
          else{
            item.needsReview=true;
            issues.push('题 '+parent+' 的分题满分合计 '+splitTotal+' 分，与评分标准 '+aggregate[0].maxScore+' 分不一致');
            continue;
          }
        }
      }
    }
    const explicit=aggregateChildren?
      [Math.round(matches.reduce((sum,question)=>sum+question.maxScore,0)*100)/100]:
      [...new Set(matches.map(question=>question.maxScore).filter(value=>value!==null))];
    if(!matches.length){
      item.needsReview=true;
      const children=documents.flatMap(document=>document.questions.filter(question=>{
        const childKey=questionKey(question.number);
        return childKey.startsWith(key)&&/^\d+$/.test(childKey.slice(key.length))&&
          /[（(]\s*\d+\s*[）)]/.test(String(question.number));
      }));
      if(item.maxScore>0&&children.length>1){
        issues.push('题 '+item.questionNumber+' 疑似合并识别，评分标准分别列出 '+
          children.map(question=>question.number).join('、')+'；需按原图拆分作答和得分');
        continue;
      }
      const section=/^([一二三四五六七八九十])[^0-9]*$/.exec(String(item.questionNumber||'').normalize('NFKC').trim());
      const sectionChildren=section?documents.flatMap(document=>document.questions.filter(question=>
        /^\d/.test(questionKey(question.number).slice(1))&&questionKey(question.number).startsWith(section[1]))):[];
      if(section&&item.maxScore>0&&sectionChildren.length>1)
        issues.push('题 '+item.questionNumber+' 疑似合并识别，需按原图拆为 '+sectionChildren.map(q=>q.number).join('、'));
      else issues.push('题 '+item.questionNumber+' 在通用评分标准中没有对应题目');
      continue;
    }
    if(!explicit.length){item.needsReview=true;issues.push('题 '+item.questionNumber+' 在通用评分标准中没有明确分值');continue;}
    if(explicit.length!==1){item.needsReview=true;issues.push('题 '+item.questionNumber+' 在通用评分标准中的分值冲突：'+explicit.join('、')+' 分');continue;}
    const matchKey=matches.map(question=>questionKey(question.number)).join('|');
    if(matches.length===1){
      if(!String(item.referenceAnswer||'').trim())item.referenceAnswer=matches[0].answer||'';
      if(!String(item.basis||'').trim())item.basis=matches[0].criteria||matches[0].analysis||'';
    }
    if(matches.length===1&&matches[0].category)item.category=matches[0].category;
    if(aggregateChildren&&matches.every(question=>question.category===matches[0].category))
      item.category=matches[0].category;
    if(matches.length===1&&matches[0].isComposition)item.isComposition=true;
    if(matchedKeys.has(matchKey)&&!aggregatePart&&!String(item.questionNumber).includes('(')){
      item.needsReview=true;matchedKeys.get(matchKey).needsReview=true;
      issues.push('题 '+item.questionNumber+' 在作业识别结果中重复，需教师核对是否为续页');
    }else matchedKeys.set(matchKey,item);
    if(!aggregatePart&&item.maxScore!==explicit[0]){
      const reason=item.maxScore==null?item.scoreDiagnostic?.reason||'missing_max':'max_conflict';
      const reasons={missing_candidate:'未取得对应评分项',missing_max:'评分项缺少有效满分',
        number_mismatch:'评分题号与识别题号不一致',duplicate:'返回了重复评分项',max_conflict:'模型分值与上传标准不一致'};
      item.scoreDiagnostic={providedMax:item.maxScore,providedAward:item.awardedScore,
        ...item.scoreDiagnostic,reason,standardMax:explicit[0]};
      item.maxScore=explicit[0];item.awardedScore=null;item.needsReview=true;
      issues.push('题 '+item.questionNumber+' '+reasons[reason]);
    }
    if(!matches.some(question=>question.answer||question.criteria)){
      item.needsReview=true;issues.push('题 '+item.questionNumber+' 缺少参考答案和评分条件');
    }
    if(!item.essayOmitted&&!item.answerNeedsReview&&!item.choiceNeedsReview&&typeof item.studentAnswer==='string'&&
      /^(?:|无|未填写|未作答|无作答|无法辨认|未提供照片)$/.test(item.studentAnswer.trim())&&
      item.maxScore>0&&
      !issues.some(issue=>issue.includes('题 '+item.questionNumber+' '))){
      item.awardedScore=0;item.needsReview=false;
      item.basis='学生未作答或作答无法识别，按错误计 0 分。';
    }
  }
  for(const item of items)if(item.answerNeedsReview&&item.maxScore!==0)item.needsReview=true;
  return {items,issues:[...new Set(issues)]};
}

// Preserve source marks for audit; only the derived marks are used for the 100-point total.
export function applyTimedRubricWeights(items,rubric,paperTitle){
  const title=comparable(paperTitle);
  const documents=(rubric?.documents||[]).filter(document=>
    !document.paperTitle||title&&comparable(document.paperTitle)===title);
  if(documents.length!==1||!documents[0].normalization)return {applied:false,issues:[]};
  const document=documents[0],questions=new Map();
  for(const question of document.questions){
    const key=questionKey(question.number);
    if(questions.has(key))return {applied:false,issues:['评分标准题号重复，不能换算百分制']};
    questions.set(key,question);
  }
  const scoped=scopedQuestionKeys(items,[document]),issues=[];
  for(const item of items){
    if(item.maxScore===0)continue;
    const parts=item.rubricAggregateChildKeys?.map(key=>questions.get(key));
    const question=questions.get(item.rubricAggregateParentKey||item.rubricEssayKey||scoped.get(item));
    const expectedRaw=parts?.length?parts.every(Boolean)?
      Math.round(parts.reduce((sum,part)=>sum+part.maxScore,0)*100)/100:null:
      item.rubricAggregateParentKey?item.maxScore:question?.maxScore;
    if((!parts?.length&&!question)||expectedRaw!==item.maxScore||
      (parts?.length?!parts.every(part=>part&&part.maxScore>0&&Number.isFinite(part.normalizedMaxScore)):
        question.maxScore<=0||!Number.isFinite(question.normalizedMaxScore))){
      issues.push('题 '+item.questionNumber+' 的原始满分无法对应百分制换算标准');
    }
  }
  if(issues.length)return {applied:false,issues};
  for(const item of items){
    if(item.maxScore===0)continue;
    const parts=item.rubricAggregateChildKeys?.map(key=>questions.get(key));
    const question=questions.get(item.rubricAggregateParentKey||item.rubricEssayKey||scoped.get(item));
    item.rawMaxScore=item.maxScore;
    item.rawAwardedScore=item.awardedScore;
    item.maxScore=parts?.length?
      Math.round(parts.reduce((sum,part)=>sum+part.normalizedMaxScore,0)*100)/100:
      item.rubricAggregateParentKey?
      Math.round(question.normalizedMaxScore*item.rawMaxScore/question.maxScore*100)/100:
      question.normalizedMaxScore;
    item.awardedScore=item.rawAwardedScore===null?null:
      Math.round(item.rawAwardedScore*item.maxScore/item.rawMaxScore*100)/100;
    item.category=parts?.length?parts[0].category:question.category;
  }
  return {applied:issues.length===0,issues};
}

export function resolvedTimedRubricScoreIssue(issue,{weighted,fullScore}={}){
  return weighted===true&&fullScore===100&&
    /评分标准|逐题分值/.test(String(issue||''))&&
    /逐题分值合计|原始maxScore|不自行折算|满分100分存在.*冲突/.test(String(issue||''));
}

// Only questions bracketed by confirmed printed-page numbers may be treated as unanswered.
// The rubric defines the points; a missing photograph never supplies an invented answer.
export function scoreMissingPrintedPages(items,rubric,paperTitle,pages,missingPrintedPages){
  const missing=[...new Set((missingPrintedPages||[]).filter(Number.isInteger))].sort((a,b)=>a-b);
  if(!missing.length)return {rows:[],issues:[],complete:true};
  const title=comparable(paperTitle);
  const documents=(rubric?.documents||[]).filter(document=>
    !document.paperTitle||title&&comparable(document.paperTitle)===title);
  if(documents.length!==1)return {rows:[],issues:['缺页题目无法唯一对应一份评分标准，暂不能按未作答计分'],complete:false};
  const questions=documents[0].questions||[];
  const keys=questions.map(question=>questionKey(question.number));
  const scoped=scopedQuestionKeys(items,documents);
  const matched=new Set();
  const rowIndices=new Map();
  for(const item of items){
    if(item.maxScore===0)continue;
    const key=scoped.get(item);
    const indices=item.rubricAggregateChildKeys?.length?
      item.rubricAggregateChildKeys.map(child=>keys.indexOf(child)).filter(index=>index>=0):
      [keys.findIndex(candidate=>key===candidate||item.rubricEssayKey===candidate||
        /[（(]\s*\d+\s*[）)]/.test(String(item.questionNumber||''))&&
          key?.startsWith(candidate)&&/^\d+$/.test(key.slice(candidate.length))||
        key?.startsWith(candidate+'第'))];
    if(indices.length&&indices.every(index=>index>=0)){
      for(const index of indices)matched.add(index);
      rowIndices.set(item,{start:Math.min(...indices),end:Math.max(...indices)});
    }
  }
  const pageNumbers=new Map((pages||[]).filter(page=>Number.isInteger(page.printedPage))
    .map(page=>[page.sequenceNo,page.printedPage]));
  const gaps=[];
  for(const number of missing){
    const previous=gaps.at(-1);
    if(previous&&previous.at(-1)===number-1)previous.push(number);
    else gaps.push([number]);
  }
  const rows=[],issues=[];
  for(const gap of gaps){
    const beforePages=[...pageNumbers.values()].filter(number=>number<gap[0]);
    const afterPages=[...pageNumbers.values()].filter(number=>number>gap.at(-1));
    const beforePage=beforePages.length?Math.max(...beforePages):null;
    const afterPage=afterPages.length?Math.min(...afterPages):null;
    const before=[...rowIndices].filter(([item])=>pageNumbers.get(item.sequenceNo)===beforePage).map(([,range])=>range.end);
    const after=[...rowIndices].filter(([item])=>pageNumbers.get(item.sequenceNo)===afterPage).map(([,range])=>range.start);
    const label='第 '+gap.join('、')+' 页';
    if(beforePage!==null&&!before.length||afterPage!==null&&!after.length){
      issues.push(label+'缺照片，但相邻页题号无法对应评分标准，不能可靠确定应扣题目');continue;
    }
    const start=before.length?Math.max(...before)+1:0;
    const end=after.length?Math.min(...after):questions.length;
    const candidates=questions.map((question,index)=>({question,index}))
      .filter(({index})=>index>=start&&index<end&&!matched.has(index));
    if(!candidates.length){
      const essays=items.filter(item=>item.isComposition&&item.maxScore>0);
      const essay=essays.length===1?essays[0]:null;
      const alreadyZeroEssay=afterPage===null&&essay&&
        pageNumbers.get(essay.sequenceNo)===beforePage&&essay.awardedScore===0&&
        (/^(?:|无|未填写|未作答|无作答|未提供照片)$/.test(String(essay.studentAnswer||'').trim())||
          String(essay.studentAnswer||'').trim().length<=24&&
          /未(?:见|发现|填写|作答)|无(?:作答|作文|书写|可见(?:学生)?作答)|^无.{0,8}作答/.test(String(essay.studentAnswer||'')));
      if(alreadyZeroEssay)continue;
      issues.push(label+'缺照片，但未找到可唯一对应的未作答题目');continue;
    }
    for(const {question,index} of candidates){
      if(!Number.isFinite(question.maxScore)||question.maxScore<=0){
        issues.push(label+'的题 '+question.number+' 在评分标准中没有明确分值，不能自动扣分');continue;
      }
      matched.add(index);
      rows.push({sequenceNo:0,questionIndex:rows.length,questionNumber:question.number,
        studentAnswer:'未提供照片',referenceAnswer:question.answer||'',
        basis:label+'未提供照片，按未作答计 0 分。',maxScore:question.maxScore,awardedScore:0,
        isComposition:question.isComposition||/作文|习作/.test(question.number),category:question.category,
        marginalNotes:[],needsReview:false,
        sourceType:'uploaded_reference',answerAnchor:null,missingPhoto:true});
    }
  }
  return {rows,issues,complete:issues.length===0};
}
