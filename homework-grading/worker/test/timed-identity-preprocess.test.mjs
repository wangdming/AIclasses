import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {preprocessTimedIdentity} from '../timed-identity-preprocess.mjs';

function printedStrip({registrationBlock=false}={}){
  // The registration block is above the actual two-row answer grid. Its dark
  // band used to be mistaken for the first horizontal frame line.
  const marker=registrationBlock?'<rect x="100" y="80" width="61" height="12" fill="black"/>':'';
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="1707">
    <rect width="1280" height="1707" fill="white"/>
    ${marker}
    <path d="M100 135 V940 M160 135 V940 M100 135 H160 M100 538 H160 M100 940 H160"
      fill="none" stroke="black" stroke-width="3"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

test('登记黑块横跨学号格时，以连续竖框确定真实顶线',async()=>{
  const plain=await preprocessTimedIdentity(await printedStrip());
  const withMarker=await preprocessTimedIdentity(await printedStrip({registrationBlock:true}));
  assert.equal(plain.status,'candidate');
  assert.equal(withMarker.status,'candidate');
  assert.ok(plain.geometry.top>=130&&plain.geometry.top<=140);
  assert.equal(withMarker.geometry.top,plain.geometry.top);
  assert.equal(withMarker.geometry.mid,plain.geometry.mid);
  assert.equal(withMarker.fillCandidate.value,null);
});
