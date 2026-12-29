import { describe,expect,it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeKey,validatePhoto,sealPhoto,openPhoto } from './punch-photo-crypto';
import { PHOTO_NOTICE } from './punch-photo';
const jpeg=readFileSync(new URL('./test-fixtures/punch-photo-synthetic.jpg',import.meta.url));
const input={jpeg:`data:image/jpeg;base64,${jpeg.toString('base64')}`,source:'camera',notice:PHOTO_NOTICE};
const key=Buffer.alloc(32,7);
describe('写真の明示選択と暗号化（顔ではない架空図形）',()=>{
 it('正しいキーだけ有効',()=>{expect(decodeKey(key.toString('base64'))).toEqual(key);expect(decodeKey(undefined)).toBeNull();expect(decodeKey('demo')).toBeNull();});
 it('JPEGのサイズ・同意・経路を検証',()=>{expect(validatePhoto(input)?.data).toEqual(jpeg);for(const bad of [null,{...input,notice:'old'},{...input,source:'other'},{...input,jpeg:'data:image/png;base64,iVBORw0KGgo='},{...input,jpeg:'data:image/jpeg;base64,/9j/2Q=='},{...input,jpeg:'data:image/jpeg;base64,'+'a'.repeat(200000)},{...input,jpeg:input.jpeg+'!'}])expect(validatePhoto(bad)).toBeNull();});
 it('同じ写真でも暗号文は異なる、打刻単位で復号',()=>{const a=sealPhoto(key,1,'camera',jpeg),b=sealPhoto(key,1,'camera',jpeg);expect(a).not.toEqual(b);expect(a.includes(jpeg)).toBe(false);expect(openPhoto(key,1,'camera',a)).toEqual(jpeg);});
 it('異なるID・経路・キー・改変は拒否',()=>{const a=sealPhoto(key,1,'camera',jpeg);expect(()=>openPhoto(key,2,'camera',a)).toThrow();expect(()=>openPhoto(key,1,'file',a)).toThrow();expect(()=>openPhoto(Buffer.alloc(32,8),1,'camera',a)).toThrow();a[15]^=1;expect(()=>openPhoto(key,1,'camera',a)).toThrow();});
});
