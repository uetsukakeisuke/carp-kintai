import { describe, test, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { checkDummyTransport } from './key-check';
const TEST_ONLY = 'dummy-test-for-unit-tests-only-000001';
const hash = (x:string)=>createHash('sha256').update(x,'utf8').digest('hex');
const now = 100_000, expiry = 200_000;
const req = (method='GET', auth?:string) => new Request('https://example.invalid/api/v1/key-check',{method,headers:auth===undefined?{}:{Authorization:auth}});
const testCall = (method='GET', auth?:string)=>checkDummyTransport(req(method,auth),hash(TEST_ONLY),expiry,now);
describe('isolated dummy transport',()=>{
 test('matching synthetic header returns exactly ok',async()=>{const r=testCall('GET',`Bearer ${TEST_ONLY}`);expect(r.status).toBe(200);expect(await r.json()).toEqual({ok:true});expect(r.headers.get('cache-control')).toContain('no-store');expect(r.headers.get('vary')).toBe('Authorization');});
 test.each([undefined,'',`Basic ${TEST_ONLY}`, 'Bearer anything',`Bearer ${TEST_ONLY}x`,'Bearer '+ 'a'.repeat(129),'Bearer '+ 'a'.repeat(10)+' '+ 'b'.repeat(10)])('missing or wrong header %s denied',async(auth)=>{const r=testCall('GET',auth);expect(r.status).toBe(401);expect(await r.json()).toEqual({ok:false});expect(r.headers.get('cache-control')).toContain('no-store');});
 test.each(['POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])('%s denied',(method)=>expect(testCall(method,`Bearer ${TEST_ONLY}`).status).toBe(405));
 test.each(['', 'bad', '0'.repeat(63)])('missing/invalid hash disabled',(v)=>expect(checkDummyTransport(req(),v,expiry,now).status).toBe(404));
 test.each([0,NaN,Infinity,now,now-1])('bad or expired deadline disabled',(v)=>expect(checkDummyTransport(req('GET',`Bearer ${TEST_ONLY}`),hash(TEST_ONLY),v,now).status).toBe(404));
 test('real key prefix never accepted even if digest is configured',()=>{const v='ckme_'+ 'A'.repeat(43);expect(checkDummyTransport(req('GET',`Bearer ${v}`),hash(v),expiry,now).status).toBe(401);});
 test('body never includes token, hash or staff data',async()=>{const r=testCall('GET',`Bearer ${TEST_ONLY}`);const b=await r.text();expect(b).toBe('{"ok":true}');expect(b).not.toContain(TEST_ONLY);expect(b).not.toContain(hash(TEST_ONLY));});
});

import { GET, POST, HEAD } from '../app/api/v1/key-check/route';
import { vi, afterEach } from 'vitest';
afterEach(()=>{vi.unstubAllEnvs();vi.useRealTimers();});
describe('route deployment configuration',()=>{
 test('absent isolated config fails closed',()=>{vi.stubEnv('CARP_DUMMY_TRANSPORT_SHA256','');vi.stubEnv('CARP_DUMMY_TRANSPORT_EXPIRES_AT_MS','');expect(GET(req()).status).toBe(404);});
 test('active only with both dummy settings and correct header',()=>{vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-30T09:10:00Z'));vi.stubEnv('CARP_DUMMY_TRANSPORT_SHA256',hash(TEST_ONLY));vi.stubEnv('CARP_DUMMY_TRANSPORT_EXPIRES_AT_MS',String(Date.parse('2026-12-30T09:50:00Z')));expect(GET(req('GET',`Bearer ${TEST_ONLY}`)).status).toBe(200);expect(GET(req()).status).toBe(401);expect(POST(req('POST',`Bearer ${TEST_ONLY}`)).status).toBe(405);expect(HEAD(req('HEAD',`Bearer ${TEST_ONLY}`)).status).toBe(405);vi.setSystemTime(new Date('2026-12-30T09:50:00Z'));expect(GET(req('GET',`Bearer ${TEST_ONLY}`)).status).toBe(404);});
 test('absolute hard stop rejects overly long setting',()=>{vi.useFakeTimers();vi.stubEnv('CARP_DUMMY_TRANSPORT_SHA256',hash(TEST_ONLY));vi.stubEnv('CARP_DUMMY_TRANSPORT_EXPIRES_AT_MS',String(Date.parse('2027-01-01T00:00:00Z')));vi.setSystemTime(new Date('2026-12-30T12:00:00Z'));expect(GET(req('GET',`Bearer ${TEST_ONLY}`)).status).toBe(404);});
});
