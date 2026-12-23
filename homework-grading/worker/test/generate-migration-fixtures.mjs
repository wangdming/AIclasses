import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const destination=path.resolve(process.argv[2]||'/tmp/ai-classes-migration-fixtures');
await fs.mkdir(destination,{recursive:true,mode:0o700});
const escape=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
async function page(name,lines){
  const content=lines.map((line,index)=>
    `<text x="95" y="${165+index*90}" font-family="PingFang SC, Noto Sans CJK SC, sans-serif" font-size="43" fill="#172631">${escape(line)}</text>`).join('');
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="1200" height="1600" fill="#fff"/><rect x="48" y="48" width="1104" height="1504" fill="none" stroke="#234" stroke-width="2"/>${content}</svg>`;
  await sharp(Buffer.from(svg)).png().toFile(path.join(destination,name));
}
await page('匿名作文1.png',[
  '作文题目：我的校园','学号：07    姓名：测试学生','第一页',
  '早上，我走进校园，看见操场边的大树。','同学们在树下读书，声音很清楚。',
  '我喜欢这所学校，也喜欢和同学一起学习。'
]);
await page('匿名作文2.png',[
  '作文题目：我的校园','学号：07    姓名：测试学生','第二页',
  '放学时，我和朋友一起打扫教室。','我们把桌椅摆整齐，关好门窗。',
  '今天又是充实的一天。'
]);
await page('匿名限时作业1_1.png',[
  '四年级语文限时作业','学号：07    姓名：测试学生','第 1 页 共 1 页',
  '1. 请写出“安静”的近义词。学生答案：平静。',
  '2. 请判断：太阳从东方升起。学生答案：对。',
  '作文：我的校园。','早上，我走进校园，看见操场边的大树。'
]);
console.log(destination);
