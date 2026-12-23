import assert from 'node:assert/strict';
import {test} from 'node:test';
import {defaultSchoolGrades,defaultSchoolClasses,ensureDefaultSchoolStructure} from '../src/school-default-structure.js';

test('new schools receive six grades and five classes per grade without replacing existing classes',async()=>{
  const organizationId='00000000-0000-4000-8000-000000000001';
  const grades=new Map([['四年级','existing-grade']]);
  const classes=new Map([['existing-grade:4班','existing-class']]);
  let next=2;
  const makeId=()=>`00000000-0000-4000-8000-${String(next++).padStart(12,'0')}`;
  const client={query:async(sql,args)=>{
    if(sql.startsWith('INSERT INTO organization_grades')){
      let rowCount=0;args[2].forEach((name,index)=>{if(!grades.has(name)){grades.set(name,args[1][index]);rowCount++;}});return {rowCount};
    }
    if(sql.startsWith('SELECT id,name FROM organization_grades'))return {rows:args[1].filter(name=>grades.has(name)).map(name=>({id:grades.get(name),name}))};
    if(sql.startsWith('INSERT INTO organization_classes')){
      let rowCount=0;args[3].forEach((name,index)=>{const key=`${args[2][index]}:${name}`;if(!classes.has(key)){classes.set(key,args[1][index]);rowCount++;}});return {rowCount};
    }
    throw new Error(`Unexpected query: ${sql}`);
  }};
  assert.deepEqual(defaultSchoolGrades,['一年级','二年级','三年级','四年级','五年级','六年级']);
  assert.deepEqual(defaultSchoolClasses,['1班','2班','3班','4班','5班']);
  assert.deepEqual(await ensureDefaultSchoolStructure(client,organizationId,makeId),{createdGrades:5,createdClasses:29});
  assert.equal(grades.size,6);assert.equal(classes.size,30);
  assert.equal(classes.get('existing-grade:4班'),'existing-class');
  assert.deepEqual(await ensureDefaultSchoolStructure(client,organizationId,makeId),{createdGrades:0,createdClasses:0});
  assert.equal(classes.size,30);
});
