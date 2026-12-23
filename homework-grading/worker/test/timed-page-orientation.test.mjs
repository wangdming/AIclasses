import test from 'node:test';
import assert from 'node:assert/strict';
import {restoreTimedPhotoAnchor} from '../timed-page-orientation.mjs';

test('marks on an upright difference image map back to a 180-degree uploaded photo',()=>{
  const anchor={x:.12,y:.23,w:.08,h:.05,correctAnswer:'C'};
  assert.deepEqual(restoreTimedPhotoAnchor(anchor,180),
    {x:.8,y:.72,w:.08,h:.05,correctAnswer:'C'});
  assert.deepEqual(restoreTimedPhotoAnchor(anchor,90),
    {x:.23,y:.8,w:.05,h:.08,correctAnswer:'C'});
  assert.deepEqual(restoreTimedPhotoAnchor(anchor,270),
    {x:.72,y:.12,w:.05,h:.08,correctAnswer:'C'});
  assert.deepEqual(restoreTimedPhotoAnchor(anchor,0),anchor);
});
