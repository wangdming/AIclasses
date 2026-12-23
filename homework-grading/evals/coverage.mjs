import {readJsonl,coverage} from './eval-suite.mjs';

const index=process.argv.indexOf('--cases');
const cases=index<0?[]:await readJsonl(process.argv[index+1]);
const report=coverage(cases);
console.log(JSON.stringify(report,null,2));
if(report.missingGold.length)process.exitCode=2;
