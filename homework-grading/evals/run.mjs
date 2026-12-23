import fs from 'node:fs/promises';
import {readJsonl,runSuite,coverage} from './eval-suite.mjs';

const option=name=>{const index=process.argv.indexOf(name);return index<0?null:process.argv[index+1];};
const caseFile=option('--cases'),outputFile=option('--outputs'),reportFile=option('--report'),reviewFile=option('--reviews');
if(!caseFile||!outputFile||!reportFile)throw new Error('用法: node run.mjs --cases cases.jsonl --outputs outputs.jsonl --report report.json');
const cases=await readJsonl(caseFile);
const summary=runSuite(cases,await readJsonl(outputFile),reviewFile?await readJsonl(reviewFile):[]);
summary.coverage=coverage(cases);
await fs.writeFile(reportFile,JSON.stringify(summary,null,2)+'\n',{mode:0o600});
console.log(JSON.stringify({...summary.total,missingGold:summary.coverage.missingGold.length}));
if(summary.total.fail)process.exitCode=1;
else if(summary.total.pending||summary.total.unlabeled||summary.coverage.missingGold.length)process.exitCode=2;
