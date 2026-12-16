import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {parseNotices, robotsAllows, parseFuelPrices, parseWork24List, parseWork24Detail, parseSaramin, parseVnetJobs} from './dist/index.js';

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
test('validates fuel prices and rejects unsafe XML', () => {
  const xml = '<RESULT><OIL><PRODCD>D047</PRODCD><TRADE_DT>20261217</TRADE_DT><PRICE>1800.5</PRICE></OIL></RESULT>';
  assert.deepEqual(parseFuelPrices(xml), {D047:{price:1800.5,date:'20261217'}});
  assert.throws(() => parseFuelPrices('<!DOCTYPE x><RESULT/>'));
  assert.throws(() => parseFuelPrices('<RESULT><OIL><PRICE>NaN</PRICE></OIL></RESULT>'));
});
test('uses the dated snapshot without a configured key and keeps the key server-side', async () => {
  const request = new Request('https://example.test/api/opinet/prices');
  const ctx = {waitUntil() {}};
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    if (String(url).includes('raw.githubusercontent.com')) throw new Error('Offline');
    assert.equal(new URL(url).hostname, 'www.opinet.co.kr');
    assert.equal(new URL(url).searchParams.get('certkey'), 'test-secret');
    return new Response('<RESULT><OIL><PRODCD>B027</PRODCD><TRADE_DT>20261217</TRADE_DT><PRICE>1800</PRICE></OIL></RESULT>');
  };
  try {
    const fallback = await (await worker.fetch(request, {}, ctx)).json();
    assert.equal(fallback.mode, 'snapshot'); assert.ok(fallback.prices.B027.date);
    const response = await worker.fetch(request, {OPINET_API_KEY:'test-secret'}, ctx);
    const text = await response.text();
    assert.equal(JSON.parse(text).mode, 'live'); assert.ok(!text.includes('test-secret'));
  } finally { globalThis.fetch = original; }
});

test('parses only delivery roles and validates Work24 detail identifiers', () => {
  const item = (id, title, source='VALIDATION') => `<wanted><wantedAuthNo>${id}</wantedAuthNo><title>${title}</title><infoSvc>${source}</infoSvc><company>배송회사</company><region>서울</region><salTpNm>월급</salTpNm><sal>300만원</sal><closeDt>2026-12-31</closeDt></wanted>`;
  const jobs = parseWork24List('<wantedRoot>' + item('K123456', '택배기사') + item('K123457', '배송기사 운영') + item('K123458', '배송기사', 'OTHER') + '</wantedRoot>');
  assert.equal(jobs.length, 1); assert.equal(jobs[0].salary, '월급 300만원');
  assert.match(jobs[0].url, /wantedAuthNo=K123456/);
  const detail = '<wantedDtl><wantedAuthNo>K123456</wantedAuthNo><corpInfo><corpNm>배송회사</corpNm></corpInfo><wantedInfo><wantedTitle>택배기사</wantedTitle><jobCont>택배 배송</jobCont><workRegion>서울</workRegion><salTpNm>월급 300만원</salTpNm></wantedInfo></wantedDtl>';
  assert.equal(parseWork24Detail(detail, 'K123456').company, '배송회사');
  assert.throws(() => parseWork24Detail(detail, 'K999999'));
  assert.throws(() => parseWork24List('<!DOCTYPE x><wantedRoot/>'));
});

test('checks Saramin active jobs and original links, with no key exposed', async () => {
  const job = {id:'1234', active:1, url:'http://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=1234',
    company:{detail:{name:'배송회사'}}, position:{title:'택배기사', location:{name:'서울'}}, salary:{name:'3,000~4,000만원'}, 'close-type':{code:'2'}};
  const data = {jobs:{job:[job, {...job, id:'1235', active:0}, {...job, id:'1236', url:'https://evil.test/'},
    {...job, id:'1237', position:{title:'배송기사 운영'}}]}};
  assert.equal(parseSaramin(data).length, 1);
  assert.equal(parseSaramin(data)[0].company, '배송회사');
  assert.throws(() => parseSaramin({result:{code:2}}));
  const call = env => worker.fetch(new Request('https://example.test/api/saramin/jobs'), env, {waitUntil(){}});
  assert.equal((await call({})).status, 503);
  assert.equal((await (await worker.fetch(new Request('https://example.test/api/status'), {SARAMIN_API_KEY:'test-secret'}, {})).json()).saramin, true);
  const original = globalThis.fetch; let count = 0;
  globalThis.fetch = async url => {
    const target = new URL(url); count++;
    assert.equal(target.hostname, 'oapi.saramin.co.kr');
    assert.equal(target.searchParams.get('access-key'), 'test-secret');
    return Response.json(data);
  };
  try {
    const response = await call({SARAMIN_API_KEY:'test-secret'}), body = await response.text();
    assert.equal(response.status, 200); assert.equal(JSON.parse(body).jobs.length, 1);
    assert.ok(!body.includes('test-secret')); assert.equal(count, 6);
    await call({SARAMIN_API_KEY:'test-secret'}); assert.equal(count, 6);
  } finally { globalThis.fetch = original; }
});

test('Work24 reports missing keys and validates input before upstream calls', async () => {
  const call = (path, env) => worker.fetch(new Request('https://example.test' + path), env, {waitUntil(){}});
  assert.equal((await call('/api/work24/jobs', {})).status, 503);
  assert.equal((await call('/api/work24/job?id=../x', {WORK24_AUTH_KEY:'test-secret'})).status, 400);
  assert.equal((await call('/api/work24/jobs?keyword=x', {WORK24_AUTH_KEY:'test-secret'})).status, 400);
});

test('VNET filters expired, unrelated, and unsafe private delivery listings', () => {
  const item = (id, title, end = '2026-12-24', host = 'vnet.go.kr') =>
    `<item><company>테스트기업</company><link>https://${host}/empn/EmpnInf002.do?idx=${id}</link><contents>${title}</contents><area>경기</area><pay>월 280만원</pay><regdate>2026-12-15</regdate><enddate>${end}</enddate></item>`;
  const xml = '<root><jobtype>민간부문일자리</jobtype><articles>'
    + item('123', '배송직원 모집') + item('124', '배송 운영 담당자')
    + item('125', '배송기사', '2026-12-01') + item('126', '배송기사', '2026-12-24', 'evil.test')
    + '</articles></root>';
  const jobs = parseVnetJobs(xml, '2026-12-17');
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].salary, '월 280만원');
  assert.equal(jobs[0].url, 'https://vnet.go.kr/empn/EmpnInf002.do?idx=123');
  assert.throws(() => parseVnetJobs('<!DOCTYPE root><root/>'));
});

test('VNET falls back to a dated public index when the source is unavailable', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    if (String(url).includes('vnet.go.kr')) return new Response('Unavailable', {status:503});
    if (String(url).includes('raw.githubusercontent.com')) return Response.json({checkedAt:'2026-12-17T04:14+09:00', jobs:[
      {id:'123', title:'배송기사', deadline:'2099-12-24', url:'https://vnet.go.kr/empn/EmpnInf002.do?idx=123'},
      {id:'124', title:'배송기사', deadline:'2000-12-24', url:'https://vnet.go.kr/empn/EmpnInf002.do?idx=124'},
      {id:'125', title:'배송기사', deadline:'2099-12-24', url:'https://evil.test/'}]});
    throw new Error('Unexpected URL');
  };
  try {
    const response = await worker.fetch(new Request('https://example.test/api/vnet/jobs'), {}, {waitUntil(){}});
    const data = await response.json();
    assert.equal(response.status, 200); assert.equal(data.mode, 'snapshot');
    assert.equal(data.checkedAt, '2026-12-17T04:14+09:00'); assert.equal(data.jobs.length, 1);
  } finally { globalThis.fetch = original; }
});
