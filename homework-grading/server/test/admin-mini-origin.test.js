import test from 'node:test';
import assert from 'node:assert/strict';
import {adminWriteOriginAllowed} from '../src/admin.js';

const origin='https://school.example.org';
const token='Bearer '+'a'.repeat(64);
const request=(method,headers={})=>({method,get:name=>headers[name.toLowerCase()]||''});

test('网页同源写入保持允许，跨站 cookie 写入仍被拒绝',()=>{
  const web={client_type:'web'};
  assert.equal(adminWriteOriginAllowed(request('POST',{origin}),web,origin),true);
  assert.equal(adminWriteOriginAllowed(request('POST',{origin:'https://other.example'}),web,origin),false);
  assert.equal(adminWriteOriginAllowed(request('POST',{authorization:token}),web,origin),false);
});

test('仅 mini 会话携带显式有效 Bearer 可跨 Origin 写入',()=>{
  const mini={client_type:'mini'};
  assert.equal(adminWriteOriginAllowed(request('PATCH',{authorization:token}),mini,origin),true);
  assert.equal(adminWriteOriginAllowed(request('PATCH'),mini,origin),false);
  assert.equal(adminWriteOriginAllowed(request('PATCH',{authorization:'Bearer invalid'}),mini,origin),false);
  assert.equal(adminWriteOriginAllowed(request('GET'),mini,origin),true);
});
