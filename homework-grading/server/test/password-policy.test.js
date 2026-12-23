import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {promisify} from 'node:util';
import {validNewPassword,generateTemporaryPassword} from '../src/password-policy.js';
import {hashPassword,verifyPassword} from '../src/identity.js';

test('新密码要求 6—16 位且同时含四类字符',()=>{
  assert.equal(validNewPassword('Aa1!aa'),true);
  assert.equal(validNewPassword('Aa1!aaaaaaaaaaaa'),true);
  for(const value of ['Aa1!a','Aa1!aaaaaaaaaaaaa','aa1!aa','AA1!AA','Aa!aaa','Aa1aaa','Aa1 aa','Aa1汉字']){
    assert.equal(validNewPassword(value),false,value);
  }
});

test('临时密码始终符合新规则',()=>{
  const values=Array.from({length:100},()=>generateTemporaryPassword());
  assert.equal(new Set(values).size,values.length);
  for(const value of values){
    assert.equal(value.length,16);
    assert.equal(validNewPassword(value),true);
  }
});

test('新密码可哈希验证，旧长密码仍可登录',async()=>{
  const current='Aa1!aa';
  assert.equal(await verifyPassword(current,await hashPassword(current)),true);
  await assert.rejects(hashPassword('Aa1aaa'),/6—16/);
  const legacy='LegacyPassword123!Long';
  const salt=crypto.randomBytes(16);
  const key=await promisify(crypto.scrypt)(legacy,salt,64,{N:1<<15,r:8,p:3,maxmem:64*1024*1024});
  const encoded=`scrypt$32768$8$3$${salt.toString('hex')}$${key.toString('hex')}`;
  assert.equal(await verifyPassword(legacy,encoded),true);
});
