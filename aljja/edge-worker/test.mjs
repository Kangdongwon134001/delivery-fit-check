import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {parseNotices, robotsAllows} from './dist/index.js';

const row = (id, title, date='2026-12-24') => `<tr><td>1</td><td><a href="javascript:fn_apmView('020', '${id}')">${title}</a></td><td>수원우체국</td><td>2026-12-16</td><td>${date}</td><td>1</td></tr>`;
test('parses public metadata and excludes expired or unrelated roles', () => {
  const html = '<table id="apmTbl">' + row('123', '수원우체국 집배원 채용') + row('124', '배송기사 운영 채용') + row('125', '집배원 채용', '2026-12-01') + '</table>';
  const jobs = parseNotices(html, '2026-12-17');
  assert.equal(jobs.length, 1); assert.equal(jobs[0].id, '123');
  assert.equal(jobs[0].url, 'https://www.gojobs.go.kr/apmView.do?empmnsn=123');
  assert.throws(() => parseNotices('<html>unavailable</html>'));
});
test('honors robots rules and exact agent groups', () => {
  const rules = 'User-agent: *\nDisallow: /private\nUser-agent: AljjaNoticeSearch\nDisallow: /blocked*\nAllow: /blocked/open';
  assert.equal(robotsAllows(rules, 'https://www.gojobs.go.kr/blocked/x'), false);
  assert.equal(robotsAllows(rules, 'https://www.gojobs.go.kr/blocked/open'), true);
  assert.equal(robotsAllows(rules, 'https://www.gojobs.go.kr/apmList.do'), true);
});
test('validates requests and origin without contacting upstream', async () => {
  const ctx = {waitUntil() {}};
  const call = (path, init) => worker.fetch(new Request('https://example.test' + path, init), {}, ctx);
  assert.equal((await call('/api/public-notices?keyword=x')).status, 400);
  assert.equal((await call('/api/status', {headers:{Origin:'https://evil.test'}})).status, 403);
  const r = await call('/api/status', {headers:{Origin:'https://kangdongwon134001.github.io'}});
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://kangdongwon134001.github.io');
  assert.equal((await call('/runtime-config.js')).status, 200);
  assert.equal((await call('/')).status, 200);
});
test('falls back to the verified index when the source refuses access', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    const address = String(url);
    if (address.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow:');
    if (address.includes('gojobs.go.kr')) return new Response('Forbidden', {status:403});
    if (address.includes('raw.githubusercontent.com')) return Response.json({checkedAt:'2026-12-17T00:17+09:00', complete:false, jobs:[
      {id:'123', title:'수원우체국 집배원 채용', company:'수원우체국', location:'수원 지역', published:'2026-12-16', deadline:'2099-12-24', stale:true, url:'https://www.gojobs.go.kr/apmView.do?empmnsn=123'}
    ]});
    throw new Error('Unexpected URL');
  };
  try {
    const response = await worker.fetch(new Request('https://example.test/api/public-notices?' + new URLSearchParams({keyword:'수원 집배원'})), {}, {waitUntil(){}});
    const data = await response.json();
    assert.equal(response.status, 200); assert.equal(data.mode, 'index');
    assert.equal(data.sourceStatus, 'SOURCE_HTTP_403'); assert.equal(data.jobs.length, 1);
    assert.equal(data.complete, false); assert.equal(data.jobs[0].stale, true);
  } finally { globalThis.fetch = original; }
});

