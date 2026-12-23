import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {preprocessTimedIdentity} from './timed-identity-preprocess.mjs';

const args=process.argv.slice(2);
const outIndex=args.indexOf('--out');
const outputDir=outIndex<0?null:args.splice(outIndex,2)[1];
if(!args.length||outIndex>=0&&!outputDir){
  console.error('Usage: node timed-identity-check.mjs [--out private-directory] image ...');
  process.exit(2);
}
if(outputDir)await fs.mkdir(outputDir,{recursive:true,mode:0o700});
for(const file of args){
  const result=await preprocessTimedIdentity(await fs.readFile(file));
  const row={source:path.basename(file),status:result.status};
  if(result.status==='candidate'){
    row.templateId=result.templateId;
    row.fillCandidate=result.fillCandidate.value;
    row.fillRows=result.fillCandidate.rows;
    row.studentBox=result.studentBox;
    row.geometry=result.geometry;
    row.studentCropSha256=crypto.createHash('sha256').update(result.studentCrop).digest('hex');
    if(outputDir){
      const stem=path.parse(file).name;
      await fs.writeFile(path.join(outputDir,`${stem}-student.png`),result.studentCrop,{mode:0o600});
      await fs.writeFile(path.join(outputDir,`${stem}-class.png`),result.classCrop,{mode:0o600});
    }
  }else row.reason=result.reason;
  console.log(JSON.stringify(row));
}
