import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import pg from 'pg';

if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL 未配置');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../worker');
const definitions=[
  ['student_profile','长期学情草案','prompts/student-profile-v1.txt','student-profile-v1.schema.json',
    '仅使用教师选择的作业和考试证据；未审定内容为待核线索，教师审核后才可发布'],
  ['student_practice','逐人练习草案','prompts/student-practice-v1.txt','student-practice-v1.schema.json',
    '仅使用已发布且未失效的教师学情和教师确认原创的资源；逐题答案由教师核对'],
  ['timed_blank_template','限时作业空白试卷姓名学号填写区','prompts/timed-blank-template-v1.txt','timed-blank-template-v1.schema.json',
    '2026-12-07 仅检查第一页的现有填写区与标题左上空白；不确定时不修改原文'],
  ['timed_rubric','限时作业通用评分标准转换','prompts/timed-rubric-v1.txt','timed-rubric-v1.schema.json',
    '教师上传的不同格式评分标准逐份结构化，保留来源与缺口，不推断缺失分值'],
  ['timed_answer_marks','限时作业错题原图定位','prompts/timed-answer-marks-v1.txt','timed-answer-marks-v1.schema.json',
    '独立定位已确定错误的学生答案；定位不可靠时跳过，保留原批改结果'],
  ['timed_grouping','限时作业照片识别分组','prompts/timed-grouping-v1.txt','timed-grouping.schema.json',
    '按照片 OCR 内容、身份和页序分组；文件名不参与判断'],
  ['timed_homework_page','限时作业单页补识别','prompts/timed-homework-page-v1.txt','timed-homework-page.schema.json',
    '2026-12-02 整卷识别遗漏照片时，按单页与上下裁图补识别，不依赖评分标准'],
  ['timed_scoring','限时作业逐题评分','prompts/timed-scoring-v1.txt','timed-scoring.schema.json',
    '2026-12-01 逐题参考评分；上传标准优先，无标准按作文30分、其他题70分归一'],
  ['timed_student_number','限时作业学号识别','prompts/timed-student-number-v1.txt','timed-student-number.schema.json',
    '2026-11-28 用户确认的填涂优先单项提示词；三组同版式样本测试，尚非稳定性验收'],
  ['timed_handwritten_number','限时作业学号版式与手写区识别','prompts/timed-handwritten-number-v1.txt','timed-handwritten-number-v1.schema.json',
    '旧版填涂预处理未匹配时，先判断有无其他填涂区；仅明确无填涂区时读取学号填写区'],
  ['timed_handwritten_verify','限时作业手写学号局部复核','prompts/timed-handwritten-verify-v1.txt','timed-handwritten-verify-v1.schema.json',
    '独立复核学号标签及其后完整数字，与整页结果一致才形成身份候选'],
  ['single_page','单页作业旁批','prompt.txt','result.schema.json','迁移前本机工作进程提示词快照'],
  ['draft_import','作文草稿照片分篇','import-prompt.txt','import-result.schema.json','迁移前本机工作进程提示词快照'],
  ['composition_import','作文旁批照片分篇','import-prompt.txt','import-result.schema.json','迁移前本机工作进程提示词快照'],
  ['draft_polish','作文草稿润色','draft-prompt.txt','draft-result.schema.json','迁移前本机工作进程提示词快照'],
  ['composition_score','作文旁批评分','composition-score-prompt.txt','composition-score.schema.json','迁移前本机工作进程提示词快照'],
  ['composition_score_mark','作文标题旁隐藏分数位置','prompts/composition-score-mark-v1.txt','composition-score-mark-v1.schema.json',
    '作文评分完成前独立定位标题右上空白与原图书写角度；不改变评分和旁批提示词'],
  ['timed_homework','限时作业整份识别','timed-homework-prompt.txt','timed-homework-result.schema.json',
    '迁移前本机工作进程提示词快照；其中学号规则与用户确认的单项版不同，迁移时须拆分'],
  ['homework_design','资源辅助作业设计','homework-design-prompt.txt','homework-design-result.schema.json',
    '迁移前本机工作进程提示词快照；产品入口目前暂停']
];
const databaseUrl=new URL(process.env.DATABASE_URL);
const databaseConfig=databaseUrl.hostname?{connectionString:process.env.DATABASE_URL}:{
  host:'/var/run/postgresql',database:decodeURIComponent(databaseUrl.pathname.slice(1)),
  user:databaseUrl.username||os.userInfo().username
};
const client=new pg.Client(databaseConfig);
await client.connect();
try{
  await client.query('BEGIN');
  for(const [taskKey,title,promptPath,schemaPath,sourceNote] of definitions){
    const promptText=await fs.readFile(path.join(root,promptPath),'utf8');
    const outputContract=JSON.parse(await fs.readFile(path.join(root,schemaPath),'utf8'));
    const sha256=crypto.createHash('sha256').update(promptText).digest('hex');
    const existing=(await client.query(
      'SELECT id,sha256,prompt_text FROM ai_prompt_versions WHERE task_key=$1 AND version=1',[taskKey])).rows[0];
    let promptId;
    if(existing){
      if(existing.sha256!==sha256||existing.prompt_text!==promptText)
        throw new Error(`提示词历史版本冲突：${taskKey} v1；拒绝覆盖`);
      promptId=existing.id;
    }else{
      promptId=crypto.randomUUID();
      await client.query(`INSERT INTO ai_prompt_versions
        (id,task_key,version,title,prompt_text,sha256,validation_status,source_note,output_contract)
        VALUES($1,$2,1,$3,$4,$5,'candidate',$6,$7::jsonb)`,
        [promptId,taskKey,title,promptText,sha256,sourceNote,JSON.stringify(outputContract)]);
    }
    const bound=await client.query(`INSERT INTO ai_prompt_bindings(task_key,prompt_id)
      VALUES($1,$2) ON CONFLICT(task_key) DO NOTHING RETURNING task_key`,[taskKey,promptId]);
    if(bound.rowCount)await client.query(`INSERT INTO ai_prompt_binding_events
      (id,task_key,old_prompt_id,new_prompt_id,reason)
      VALUES($1,$2,NULL,$3,$4)`,[crypto.randomUUID(),taskKey,promptId,'迁移初始版本']);
    console.log(JSON.stringify({taskKey,version:1,sha256,action:existing?'verified':'created'}));
  }
  const versions=[
    ['timed_blank_template',2,'prompts/timed-blank-template-v2.txt','timed-blank-template-v1.schema.json',
      '试卷姓名学号填写区（允许已作答）','已作答或已批改不单独阻断；仅在明确缺少填写区且有安全空白时添加'],
    ['timed_blank_template',3,'prompts/timed-blank-template-v3.txt','timed-blank-template-v1.schema.json',
      '试卷填写区（填涂优先）','先判断学号填涂区；已有填涂区或姓名学号区不重复添加'],
    ['timed_rubric',2,'prompts/timed-rubric-v2.txt','timed-rubric-v2.schema.json',
      '限时作业通用评分标准转换（分区总分证据）','记录可核实的分区总分和原文证据，唯一缺分题由服务端计算'],
    ['timed_answer_marks',2,'prompts/timed-answer-marks-v2.txt','timed-answer-marks-v2.schema.json',
      '限时作业错处定位与简短正确答案','独立定位明确的错误答案，并从参考答案摘取对应订正片段'],
    ['timed_answer_marks',3,'prompts/timed-answer-marks-v3.txt','timed-answer-marks-v2.schema.json',
      '限时作业局部错处定位','对拼音代字只标局部，不把开放题合理表达替换成示例句'],
    ['timed_answer_marks',4,'prompts/timed-answer-marks-v4.txt','timed-answer-marks-v2.schema.json',
      '限时作业错处订正依据补充','允许摘录评分依据中明确写出的局部订正，仍要求可信位置'],
    ['timed_homework',2,'prompts/timed-homework-v2.txt','timed-homework-result.schema.json',
      '限时作业整份识别（独立学号任务）','迁移版：整份识别不自行决定区域1学号，由独立预处理和学号任务合并'],
    ['timed_homework',3,'prompts/timed-homework-v3.txt','timed-homework-result.schema.json',
      '限时作业整份识别（身份仅由填涂栏确定）','整份任务不读取身份，独立任务只读取填涂栏'],
    ['timed_homework',4,'prompts/timed-homework-v4.txt','timed-homework-v4.schema.json',
      '限时作业整份识别（第一页标题）','从本组首张照片页眉提取完整试卷标题，无法辨认则留空'],
    ['timed_homework',5,'prompts/timed-homework-v5.txt','timed-homework-v4.schema.json',
      '限时作业整份识别（内容分组页序）','去除文件名排序前提，按照片内容分组后的纸面页序识别'],
    ['timed_homework',6,'prompts/timed-homework-v6.txt','timed-homework-v4.schema.json',
      '限时作业整份识别（大题与分项层级）','活动标题不计为小题；大题下的小题和分项分别识别，跨页保留题号层级'],
    ['timed_homework',7,'prompts/timed-homework-v7.txt','timed-homework-v4.schema.json',
      '限时作业整份识别（逐页题目归属）','禁止把下一页题目提前列入材料页；重复页由单页任务复核'],
    ['timed_homework',8,'prompts/timed-homework-v8.txt','timed-homework-v4.schema.json',
      '限时作业整份识别（空白作答状态）','区分没有笔迹的未填写与有笔迹却无法辨认，画线题同样逐页核对'],
    ['timed_homework_page',2,'prompts/timed-homework-page-v2.txt','timed-homework-page.schema.json',
      '限时作业单页补识别（大题与分项层级）','单页补识别同样区分活动标题、大题、小题和分项；不猜缺失的大题号'],
    ['timed_student_number',2,'prompts/timed-student-number-v2.txt','timed-student-number.schema.json',
      '限时作业填涂栏学号识别','只读取填涂学号；手写、文字栏与其它信息不参与身份判断'],
    ['timed_student_number',3,'prompts/timed-student-number-v3.txt','timed-student-number.schema.json',
      '两位填涂栏学号识别','明确此版式是上下两行组成的完整两位学号；放大裁图供模型核对'],
    ['timed_student_number',4,'prompts/timed-student-number-v4.txt','timed-student-number.schema.json',
      '两位填涂栏学号识别（自动核实）','移除最终身份须教师确认文案；填涂有疑点仍如实记录'],
    ['timed_scoring',2,'prompts/timed-scoring-v2.txt','timed-scoring-v2.schema.json',
      '限时作业逐题评分与作文旁批','作文至少两处真实原文旁批，无法定位时保留待核'],
    ['timed_scoring',3,'prompts/timed-scoring-v3.txt','timed-scoring-v2.schema.json',
      '限时作业逐题自主评分','未上传标准时每道可判题必须判断并给分；未知分数不可记为零'],
    ['draft_polish',2,'prompts/draft-polish-v2.txt','draft-result.schema.json',
      '作文草稿润色（评分标准与正文核对）','依据年级评分标准适度改写，修改说明须与原文和润色正文一致'],
    ['draft_polish',3,'prompts/draft-polish-v3.txt','draft-result.schema.json',
      '作文草稿润色（适度实质改写）','补充非标点正文差异门槛，避免只改极少字词仍自动通过'],
    ['composition_score',2,'prompts/composition-score-v2.txt','composition-score.schema.json',
      '四、六年级作文旁批评分','四年级复制六年级40分标准；按输入年级选用独立版本'],
    ['composition_score',3,'prompts/composition-score-v3.txt','composition-score.schema.json',
      '作文旁批评分（至少两处）','按当前年级标准生成至少两处不同且可定位的旁批；不足两处不得自动通过'],
    ['composition_score',4,'prompts/composition-score-v4.txt','composition-score.schema.json',
      '作文旁批评分（分类定位与图片）','两处亮点、两处建议，逐项指出可辨认错误，全部旁批绑定原图坐标'],
    ['composition_score',5,'prompts/composition-score-v5.txt','composition-score.schema.json',
      '作文旁批评分（单字定位与阅读顺序）','旁批坐标紧贴原文目标字或拼音；按页、行、行内顺序输出'],
    ['composition_score',6,'prompts/composition-score-v6.txt','composition-score-v6.schema.json',
      '作文旁批评分（每篇2至5条）','保留评分与精确定位；每篇挑选2至5条可信旁批，至少一处亮点与一处建议'],
    ['timed_scoring',4,'prompts/timed-scoring-v4.txt','timed-scoring-v4.schema.json',
      '限时作业作文旁批（每题2至5条）','作文题输出2至5条可在原文定位的旁批；无法辨认时保留待核'],
    ['timed_scoring',5,'prompts/timed-scoring-v5.txt','timed-scoring-v5.schema.json',
      '限时作业作文题意与首条旁批','不符合题意时首条旁批明确指出；保留原文锚点及逐题评分'],
    ['timed_scoring',6,'prompts/timed-scoring-v6.txt','timed-scoring-v6.schema.json',
      '限时作业逐题题型分类','四类题型逐题分类；无上传标准时也可生成试卷分析'],
    ['timed_scoring',7,'prompts/timed-scoring-v7.txt','timed-scoring-v6.schema.json',
      '限时作业逐题评分及局部订正','缺页记零、跑题定分、上下文辨字，并将可确定的局部订正列入参考答案'],
    ['timed_scoring',8,'prompts/timed-scoring-v8.txt','timed-scoring-v6.schema.json',
      '限时作业逐题评分与局部订正依据','已确定的拼音代字及局部错处写入参考答案，开放题不强制替换合理句子'],
    ['timed_scoring',9,'prompts/timed-scoring-v9.txt','timed-scoring-v6.schema.json',
      '限时作业逐题评分（空白与难辨区分）','无笔迹写未填写，有笔迹读不清才写无法辨认；无答案位置不强画红叉'],
    ['timed_rubric',3,'prompts/timed-rubric-v3.txt','timed-rubric-v3.schema.json',
      '限时作业评分标准题型分类','逐题识别作文与四类题型，原始分值不改写；服务端另建百分制换算'],
    ['timed_rubric',4,'prompts/timed-rubric-v4.txt','timed-rubric-v3.schema.json',
      '限时作业缺失分值推定','明示分值保持原样；缺失分值结合题目与总分推定，并保留推定依据'],
    ['timed_rubric',5,'prompts/timed-rubric-v5.txt','timed-rubric-v5.schema.json',
      '限时作业评分标准百分制调整','原始分值与逐题调整方案分开保存；作文 30 分、全卷 100 分，尽量均衡小幅调整'],
    ['timed_rubric',6,'prompts/timed-rubric-v6.txt','timed-rubric-v5.schema.json',
      '限时作业评分标准逐卷自主调整','按每卷题量、原分值和结构自行选题调整；示例不作为固定方案'],
    ['timed_rubric',7,'prompts/timed-rubric-v7.txt','timed-rubric-v5.schema.json',
      '限时作业原始 101 分差额调整','逐题原分合计与原文整卷总分不同时，另建百分制方案并保留来源'],
    ['single_page',2,'prompts/single-page-v2.txt','result.schema.json',
      '单页作业按题型旁批','语文作文每页2至5条；其他题型按可核实内容输出，不设旁批数量限制']
  ];
  for(const [taskKey,version,promptPath,schemaPath,title,sourceNote] of versions){
    const promptText=await fs.readFile(path.join(root,promptPath),'utf8');
    const outputContract=JSON.parse(await fs.readFile(path.join(root,schemaPath),'utf8'));
    const sha256=crypto.createHash('sha256').update(promptText).digest('hex');
    const found=(await client.query('SELECT id,sha256,prompt_text FROM ai_prompt_versions WHERE task_key=$1 AND version=$2',
      [taskKey,version])).rows[0];
    if(found&&(found.sha256!==sha256||found.prompt_text!==promptText))
      throw new Error(`提示词 ${taskKey} v${version} 历史版本冲突`);
    const newId=found?.id||crypto.randomUUID();
    if(!found)await client.query(`INSERT INTO ai_prompt_versions
      (id,task_key,version,title,prompt_text,sha256,validation_status,source_note,output_contract)
      VALUES($1,$2,$3,$4,$5,$6,'candidate',$7,$8::jsonb)`,
      [newId,taskKey,version,title,promptText,sha256,sourceNote,JSON.stringify(outputContract)]);
    if(version===({timed_blank_template:3,timed_rubric:7,timed_answer_marks:4,timed_homework:8,timed_homework_page:2,timed_student_number:4,timed_scoring:9,draft_polish:3,composition_score:6,single_page:2}[taskKey])){
      const binding=(await client.query('SELECT prompt_id FROM ai_prompt_bindings WHERE task_key=$1 FOR UPDATE',[taskKey])).rows[0];
      if(binding?.prompt_id!==newId){
        await client.query('UPDATE ai_prompt_bindings SET prompt_id=$2,revision=revision+1,updated_at=now() WHERE task_key=$1',
          [taskKey,newId]);
        await client.query(`INSERT INTO ai_prompt_binding_events(id,task_key,old_prompt_id,new_prompt_id,reason)
          VALUES($1,$2,$3,$4,$5)`,[crypto.randomUUID(),taskKey,binding?.prompt_id||null,newId,
            taskKey==='timed_student_number'?'填涂学号清晰时自动核实；保留疑点记录':'绑定当前任务提示词']);
      }
    }
    console.log(JSON.stringify({taskKey,version,sha256,action:found?'verified':'created'}));
  }
  await client.query('COMMIT');
}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
finally{await client.end();}
