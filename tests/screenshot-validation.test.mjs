import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validatePng} from '../supabase/functions/screenshot-upload/validate.ts';
test('PNG validation rejects unsupported, oversized and truncated images',()=>{
 const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aQioAAAAASUVORK5CYII=','base64'));
 assert.equal(validatePng(png),true);
 assert.equal(validatePng(new Uint8Array([255,216,255])),false);
 assert.equal(validatePng(png.subarray(0,png.length-2)),false);
 const huge=png.slice();new DataView(huge.buffer).setUint32(16,100000);new DataView(huge.buffer).setUint32(20,100000);assert.equal(validatePng(huge),false);
 const bad=png.slice();new DataView(bad.buffer).setUint32(8,999999);assert.equal(validatePng(bad),false);
});
