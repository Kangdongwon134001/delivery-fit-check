const ASSETS = __ALJJA_ASSET_MAP__;
const SOURCE = 'https://www.gojobs.go.kr';
const LIST = SOURCE + '/apmList.do';
const SNAPSHOT = 'https://raw.githubusercontent.com/kangdongwon134001/delivery-fit-check/refs/heads/main/aljja/public-notices.json';
function snapshotUrl() { return SNAPSHOT + '?v=' + Math.floor(Date.now() / 300000); }
const GITHUB_ORIGIN = 'https://kangdongwon134001.github.io';
const AGENT = 'AljjaNoticeSearch/2.0 (+https://kangdongwon134001.github.io/delivery-fit-check/aljja/)';
const ROLE = /집배원|소포\s*배달원|택배\s*기사|배송\s*기사|배달\s*기사|납품\s*기사|배송원|배달원|택배원|납품운전원/;
const EXCLUDE = /합격|면접|서류전형|취소|모니터링|운영|관리자|관리직|사무원|발표/;
const memory = new Map();
const calls = [];
let robotsCache = null;
let inFlight = 0;
let indexCache = null;
let sourceBackoff = {until:0, reason:'SOURCE_UNAVAILABLE'};
let fuelCache = null;
let fuelPending = null;
let fuelRetryAt = 0;
let fuelFailure = 'KEY_MISSING';
let publicFuelCache = null;
const work24Cache = new Map();
const work24Calls = [];
let work24InFlight = 0;
const WORK24_BASE = 'https://www.work24.go.kr/cm/openApi/call/wk/';
const SARAMIN_ROLES = ['택배기사','배송기사','배달기사','납품기사','배송원','배달원'];
let saraminCache = null;
let saraminPending = null;
let saraminRetryAt = 0;
let saraminBudget = {day:'', count:0};
let vnetCache = null;
let vnetPending = null;
let vnetRetryAt = 0;
const types = {html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',
  json:'application/json; charset=utf-8',svg:'image/svg+xml',png:'image/png',webmanifest:'application/manifest+json'};

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {status, headers:{'Content-Type':types.json, 'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff', ...headers}});
}

// Work24 credentials stay in the server environment. Only approved API fields are returned.
function work24Tag(xml, name) {
  const match = xml.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i'));
  if (!match) return '';
  return decodeText(match[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')).trim();
}
function work24Date(value) {
  const match = String(value || '').match(/^(\d{4})[.\-/]?(\d{2})[.\-/]?(\d{2})/);
  return match ? match.slice(1).join('-') : '';
}
function work24Url(id) {
  return 'https://www.work24.go.kr/wk/a/b/1500/empDetailAuthView.do?' + new URLSearchParams({
    wantedAuthNo:id, infoTypeCd:'VALIDATION', infoTypeGroup:'tb_workinfoworknet'});
}
export function parseWork24List(xml) {
  if (xml.length > 2000000 || /<!DOCTYPE|<!ENTITY/i.test(xml) || !/<wantedRoot(?:\s|>)/i.test(xml)) throw new Error('WORK24_SCHEMA');
  const jobs = [];
  for (const match of xml.matchAll(/<wanted(?:\s[^>]*)?>([\s\S]*?)<\/wanted>/gi)) {
    const item = match[1], id = work24Tag(item, 'wantedAuthNo'), title = work24Tag(item, 'title');
    const source = work24Tag(item, 'infoSvc');
    if (!/^[a-z0-9]{5,30}$/i.test(id) || !ROLE.test(title) || EXCLUDE.test(title)
        || /관리|기획|전략|센터장|manager|operation|monitor/i.test(title)
        || source !== 'VALIDATION') continue;
    const salary = [work24Tag(item, 'salTpNm'), work24Tag(item, 'sal')].filter(Boolean).join(' ');
    jobs.push({id, title:title.slice(0,200), company:work24Tag(item,'company').slice(0,100),
      location:work24Tag(item,'region').slice(0,120), salary:salary.slice(0,100), url:work24Url(id),
      updated:work24Date(work24Tag(item,'smodifyDtm')) || work24Date(work24Tag(item,'regDt')),
      deadline:work24Date(work24Tag(item,'closeDt'))});
  }
  return jobs;
}
export function parseWork24Detail(xml, expectedId) {
  if (xml.length > 2000000 || /<!DOCTYPE|<!ENTITY/i.test(xml) || !/<wantedDtl(?:\s|>)/i.test(xml)
      || work24Tag(xml,'wantedAuthNo') !== expectedId) throw new Error('WORK24_SCHEMA');
  const wanted = xml.match(/<wantedInfo(?:\s[^>]*)?>([\s\S]*?)<\/wantedInfo>/i)?.[1];
  const corp = xml.match(/<corpInfo(?:\s[^>]*)?>([\s\S]*?)<\/corpInfo>/i)?.[1] || '';
  if (!wanted) throw new Error('WORK24_SCHEMA');
  const description = ['salTpNm','workdayWorkhrCont','jobCont','etcHopeCont']
    .map(tag => work24Tag(wanted,tag)).filter(Boolean).join('\n').slice(0,7800);
  return {title:work24Tag(wanted,'wantedTitle').slice(0,200), company:work24Tag(corp,'corpNm').slice(0,100),
    location:work24Tag(wanted,'workRegion').slice(0,120), salary:work24Tag(wanted,'salTpNm').slice(0,100), description};
}
async function work24Request(env, detail, keyword, employment, id) {
  const cacheKey = JSON.stringify([detail,keyword,employment,id]);
  const now = Date.now(), hit = work24Cache.get(cacheKey);
  if (hit && now - hit.time < 300000) return hit.data;
  while (work24Calls.length && now - work24Calls[0] > 60000) work24Calls.shift();
  if (work24Calls.length >= 30 || work24InFlight >= 3) throw new Error('WORK24_LIMIT');
  work24Calls.push(now); work24InFlight++;
  try {
    const url = new URL(WORK24_BASE + (detail ? 'callOpenApiSvcInfo210D01.do' : 'callOpenApiSvcInfo210L01.do'));
    url.search = new URLSearchParams(detail
      ? {authKey:env.WORK24_AUTH_KEY, callTp:'D', returnType:'XML', wantedAuthNo:id, infoSvc:'VALIDATION'}
      : {authKey:env.WORK24_AUTH_KEY, callTp:'L', returnType:'XML', startPage:'1', display:'100', keyword, empTpGb:employment});
    const response = await fetch(url, {redirect:'error', signal:AbortSignal.timeout(12000)});
    if (!response.ok) throw new Error('WORK24_UPSTREAM');
    const xml = await response.text();
    const data = detail ? parseWork24Detail(xml,id) : parseWork24List(xml);
    if (work24Cache.size >= 100) work24Cache.clear();
    work24Cache.set(cacheKey, {time:now,data});
    return data;
  } finally { work24InFlight--; }
}

// The approved Saramin API may be used for free, non-resold testing only.
// Keep the access key on the server and return only fields needed for the listing.
export function parseSaramin(data, today = Date.now()) {
  if (data?.jobs && !data.jobs.job && Number(data.jobs.count) === 0 && Number(data.jobs.total) === 0) return [];
  if (!data || !Array.isArray(data.jobs?.job)) throw new Error('SARAMIN_SCHEMA');
  return data.jobs.job.flatMap(item => {
    const id = String(item.id || ''), title = String(item.position?.title || '').trim();
    const url = new URL('https://www.saramin.co.kr/zf_user/jobs/relay/view');
    let original;
    try { original = new URL(item.url); } catch { return []; }
    if (!/^\d{1,12}$/.test(id) || !title || !ROLE.test(title) || EXCLUDE.test(title)
        || /관리|기획|전략|센터장|manager|operation|monitor/i.test(title)
        || String(item.active) !== '1' || !['www.saramin.co.kr','saramin.co.kr'].includes(original.hostname)
        || original.pathname !== url.pathname || original.searchParams.get('rec_idx') !== id) return [];
    const expires = Number(item['expiration-timestamp']);
    const closeType = String(item['close-type']?.code || '');
    if (closeType === '1' && expires > 0 && expires * 1000 < today) return [];
    url.search = new URLSearchParams({rec_idx:id, utm_source:'job-search-api', utm_medium:'api', utm_campaign:'saramin-job-search-api'});
    const published = Number(item['posting-timestamp']);
    return [{id, title:title.slice(0,200), company:String(item.company?.detail?.name || item.company?.name || '').slice(0,100),
      location:String(item.position?.location?.name || '').slice(0,120), salary:String(item.salary?.name || '').slice(0,100),
      url:url.href, updated:published > 0 && published < 253402214400 ? new Date(published * 1000).toISOString().slice(0,10) : '',
      deadline:closeType === '1' && expires > 0 && expires < 253402214400
        ? new Date(expires * 1000 + 9 * 3600000).toISOString().slice(0,10) : ''}];
  });
}
async function saraminJobs(env) {
  const now = Date.now();
  if (saraminCache && now - saraminCache.time < 3600000) return saraminCache.data;
  if (saraminPending) return saraminPending;
  if (now < saraminRetryAt) throw new Error('SARAMIN_BACKOFF');
  const day = new Date(now + 9 * 3600000).toISOString().slice(0,10);
  if (saraminBudget.day !== day) saraminBudget = {day, count:0};
  if (saraminBudget.count + SARAMIN_ROLES.length > 480) throw new Error('SARAMIN_LIMIT');
  saraminBudget.count += SARAMIN_ROLES.length;
  saraminPending = (async () => {
    const unique = new Map();
    const fetchRole = async keyword => {
      const url = new URL('https://oapi.saramin.co.kr/job-search');
      url.search = new URLSearchParams({'access-key':env.SARAMIN_API_KEY, keywords:keyword, start:'0', count:'50', sort:'pd'});
      const response = await fetch(url, {headers:{Accept:'application/json'}, redirect:'error', signal:AbortSignal.timeout(8000)});
      if (!response.ok) throw new Error('SARAMIN_UPSTREAM');
      for (const job of parseSaramin(await response.json(), now)) unique.set(job.id, job);
    };
    for (let i = 0; i < SARAMIN_ROLES.length; i += 3) {
      await Promise.all(SARAMIN_ROLES.slice(i, i + 3).map(fetchRole));
    }
    const data = Array.from(unique.values()).sort((a,b) => b.updated.localeCompare(a.updated));
    saraminCache = {time:now, data};
    return data;
  })();
  try { return await saraminPending; }
  catch (error) { saraminRetryAt = Date.now() + 300000; throw error; }
  finally { saraminPending = null; }
}
function kstDate() { return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10); }

// Official Ministry of Patriots and Veterans Affairs open XML feed.
export function parseVnetJobs(xml, today = kstDate()) {
  if (xml.length > 2500000 || /<!DOCTYPE|<!ENTITY/i.test(xml) || !/<root(?:\s|>)/i.test(xml)
      || work24Tag(xml, 'jobtype') !== '민간부문일자리' || !/<articles(?:\s|>)/i.test(xml)) throw new Error('VNET_SCHEMA');
  const jobs = [];
  const role = /(?:택배|배송|배달|납품)\s*(?:기사|운전원|사원|직원|직|원)|납품\s*및\s*배송\s*기사/;
  const exclude = /영업|관리|사무|운영|보조|모니터링|기획|전략|합격|면접|취소|^\s*\[(?:조기\s*)?마감\]/;
  for (const match of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
    const item = match[1];
    const field = name => cellText(work24Tag(item, name));
    const title = field('contents'), link = field('link'), deadline = field('enddate'), updated = field('regdate');
    let url;
    try { url = new URL(link); } catch { continue; }
    const id = url.searchParams.get('idx') || '';
    if (!role.test(title) || exclude.test(title) || !/^\d{1,12}$/.test(id)
        || !['vnet.go.kr','www.vnet.go.kr'].includes(url.hostname) || url.protocol !== 'https:'
        || url.pathname !== '/empn/EmpnInf002.do' || !/^\d{4}-\d{2}-\d{2}$/.test(deadline)
        || deadline < today || !/^\d{4}-\d{2}-\d{2}$/.test(updated)) continue;
    jobs.push({id, title:title.slice(0,200), company:field('company').slice(0,100),
      location:field('area').slice(0,120), salary:field('pay').slice(0,100), updated, deadline,
      url:'https://vnet.go.kr/empn/EmpnInf002.do?idx=' + id});
  }
  return jobs;
}
async function vnetJobs() {
  const now = Date.now();
  if (vnetCache && now - vnetCache.time < 300000) return vnetCache.data;
  if (vnetPending) return vnetPending;
  vnetPending = (async () => {
    if (now >= vnetRetryAt) {
      try {
        const response = await fetch('https://vnet.go.kr/empn/jobsearchxml.do?jobtype=2',
          {headers:{Accept:'application/xml'}, redirect:'error', signal:AbortSignal.timeout(5000)});
        if (!response.ok) throw new Error('VNET_UPSTREAM');
        const data = {jobs:parseVnetJobs(await response.text()), checkedAt:kstNow(), mode:'source'};
        vnetCache = {time:now, data};
        return data;
      } catch { vnetRetryAt = now + 1800000; }
    }
    const embedded = () => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(ASSETS['vnet-jobs.json']), c => c.charCodeAt(0))));
    let snapshot;
    try {
      const url = 'https://raw.githubusercontent.com/kangdongwon134001/delivery-fit-check/refs/heads/main/aljja/vnet-jobs.json?v=' + Math.floor(now / 300000);
      const response = await fetch(url, {signal:AbortSignal.timeout(4000)});
      if (!response.ok) throw new Error('VNET_INDEX');
      snapshot = await response.json();
      if (!Array.isArray(snapshot.jobs) || !Number.isFinite(Date.parse(snapshot.checkedAt))) throw new Error('VNET_INDEX');
    } catch { snapshot = embedded(); }
    const jobs = snapshot.jobs.filter(job => /^\d{1,12}$/.test(job.id || '') &&
      job.url === 'https://vnet.go.kr/empn/EmpnInf002.do?idx=' + job.id &&
      /^\d{4}-\d{2}-\d{2}$/.test(job.deadline || '') && job.deadline >= kstDate());
    const data = {jobs, checkedAt:snapshot.checkedAt, mode:'snapshot'};
    vnetCache = {time:now, data};
    return data;
  })();
  try { return await vnetPending; }
  finally { vnetPending = null; }
}
function kstNow() { return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16) + '+09:00'; }
export function parseFuelPrices(xml) {
  if (!/<RESULT(?:\s[^>]*)?>/i.test(xml) || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Invalid fuel response');
  const prices = {};
  for (const match of xml.matchAll(/<OIL(?:\s[^>]*)?>([\s\S]*?)<\/OIL>/gi)) {
    const value = tag => (match[1].match(new RegExp('<' + tag + '>([^<]*)</' + tag + '>', 'i'))?.[1] || '').trim();
    const product = value('PRODCD'), date = value('TRADE_DT'), price = Number(value('PRICE'));
    if (['B027','D047','K015'].includes(product) && /^\d{8}$/.test(date) && Number.isFinite(price) && price > 0 && price < 10000) {
      prices[product] = {price, date};
    }
  }
  if (!Object.keys(prices).length) throw new Error('Missing fuel prices');
  return prices;
}
function fuelSnapshot() {
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(ASSETS['fuel-prices.json']), c => c.charCodeAt(0)))).prices;
}
async function publicFuelSnapshot() {
  if (publicFuelCache && Date.now() < publicFuelCache.until) return publicFuelCache.prices;
  let prices = fuelSnapshot();
  try {
    const url = 'https://raw.githubusercontent.com/kangdongwon134001/delivery-fit-check/refs/heads/main/aljja/fuel-prices.json?v=' + Math.floor(Date.now() / 300000);
    const response = await fetch(url, {signal:AbortSignal.timeout(4000)});
    if (!response.ok) throw new Error('Snapshot unavailable');
    const data = await response.json();
    const valid = {};
    for (const code of ['B027','D047','K015']) {
      const item = data.prices?.[code];
      if (item && Number.isFinite(item.price) && item.price > 0 && item.price < 10000 && /^\d{8}$/.test(item.date || '')) {
        valid[code] = {price:item.price, date:item.date};
      }
    }
    if (Object.keys(valid).length === 3) prices = valid;
  } catch {}
  publicFuelCache = {prices, until:Date.now() + 300000};
  return prices;
}
async function fuelPrices(env, ctx, origin) {
  const cacheUrl = new URL('/__aljja_cache/opinet-v1', origin).href;
  const edge = typeof caches !== 'undefined' && caches.default;
  if (fuelCache && Date.now() < fuelCache.until) return fuelCache.data;
  if (edge) {
    try { const hit = await edge.match(cacheUrl); if (hit) return await hit.json(); } catch {}
  }
  if (!env.OPINET_API_KEY || Date.now() < fuelRetryAt) return {prices:await publicFuelSnapshot(), mode:'snapshot', reason:env.OPINET_API_KEY ? fuelFailure : 'KEY_MISSING'};
  if (!fuelPending) fuelPending = (async () => {
    let failure = 'SOURCE_CONNECTION';
    try {
      const url = new URL('https://www.opinet.co.kr/api/avgAllPrice.do');
      url.search = new URLSearchParams({out:'xml', certkey:env.OPINET_API_KEY});
      const response = await fetch(url, {redirect:'error', signal:AbortSignal.timeout(7000)});
      if (!response.ok) { failure = 'SOURCE_HTTP_' + response.status; throw new Error('Fuel source unavailable'); }
      failure = 'SOURCE_SCHEMA';
      const xml = await response.text();
      if (xml.length > 2000000) throw new Error('Fuel response too large');
      const data = {prices:parseFuelPrices(xml), mode:'live'};
      fuelCache = {data, until:Date.now() + 1800000};
      if (edge) ctx.waitUntil(edge.put(cacheUrl, new Response(JSON.stringify(data), {headers:{
        'Content-Type':types.json, 'Cache-Control':'public, max-age=1800'}})).catch(() => {}));
      return data;
    } catch {
      fuelFailure = failure;
      fuelRetryAt = Date.now() + 300000;
      return {prices:await publicFuelSnapshot(), mode:'snapshot', reason:failure};
    } finally { fuelPending = null; }
  })();
  return await fuelPending;
}
function decodeText(s) {
  const names = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
  return s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (all, key) => {
    if (key[0] !== '#') return names[key.toLowerCase()] || all;
    const n = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}
function cellText(s) { return decodeText(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim(); }
export function parseNotices(html, today = kstDate()) {
  const table = html.match(/<table\b[^>]*\bid=["']apmTbl["'][\s\S]*?<\/table>/i);
  if (!table) throw new Error('SOURCE_SCHEMA');
  const jobs = [];
  for (const row of table[0].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const link = row[1].match(/fn_apmView\(\s*['"]020['"]\s*,\s*['"](\d{1,12})['"]\s*\)/i);
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(x => cellText(x[1]));
    if (!link || cells.length !== 6) continue;
    const [, title, company, published, deadline] = cells;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(published) || !/^\d{4}-\d{2}-\d{2}$/.test(deadline)
        || deadline < today || !ROLE.test(title) || EXCLUDE.test(title) || !/채용|모집/.test(title)) continue;
    const city = title.match(/([가-힣]{2,8})우체국/);
    jobs.push({id:link[1], title:title.slice(0,200), company:company.slice(0,100),
      location:city ? city[1] + ' 지역' : '지역 원문 확인', published, deadline,
      url:SOURCE + '/apmView.do?empmnsn=' + link[1]});
  }
  return jobs;
}
function unique(jobs) {
  const seen = new Map();
  for (const job of jobs.sort((a,b) => b.published.localeCompare(a.published) || Number(b.id)-Number(a.id))) {
    const key = [job.company, job.title.match(ROLE)[0].replace(/\s/g,''), job.deadline].join('|');
    if (!seen.has(key)) seen.set(key, job);
  }
  return [...seen.values()];
}
async function fetchText(url, timeout = 6000) {
  let response;
  try {
    response = await fetch(url, {headers:{'User-Agent':AGENT, Accept:'text/html, text/plain;q=0.9'},
      redirect:'error', signal:AbortSignal.timeout(timeout)});
  } catch { throw new Error('SOURCE_CONNECTION'); }
  if (!response.ok) throw new Error('SOURCE_HTTP_' + response.status);
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let size = 0, result = '';
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > 2000000) { await reader.cancel(); throw new Error('Source response too large'); }
    result += decoder.decode(part.value, {stream:true});
  }
  return result + decoder.decode();
}
function robotRules(text) {
  const groups = []; let group = null, hasRules = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split('#')[0].trim().match(/^([^:]+):\s*(.*)$/);
    if (!line) continue;
    const name = line[1].trim().toLowerCase(), value = line[2].trim();
    if (name === 'user-agent') {
      if (!group || hasRules) { group = {agents:[], rules:[]}; groups.push(group); hasRules = false; }
      group.agents.push(value.toLowerCase());
    } else if (group && (name === 'allow' || name === 'disallow')) {
      hasRules = true; if (value) group.rules.push({allow:name === 'allow', path:value});
    }
  }
  const agent = 'aljjanoticesearch';
  const scores = groups.map(g => ({g, score:Math.max(-1,...g.agents.map(a => a === '*' ? 0 : agent.includes(a) ? a.length : -1))}));
  const max = Math.max(-1,...scores.map(x => x.score));
  return scores.filter(x => x.score === max && max >= 0).flatMap(x => x.g.rules);
}
export function robotsAllows(text, url) {
  const path = new URL(url).pathname + new URL(url).search;
  let best = -1, allowed = true;
  for (const rule of robotRules(text)) {
    const end = rule.path.endsWith('$');
    const pattern = (end ? rule.path.slice(0,-1) : rule.path).split('*').map(s => s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('.*');
    if (new RegExp('^' + pattern + (end ? '$' : '')).test(path)) {
      const length = rule.path.replace(/[*$]/g,'').length;
      if (length > best || (length === best && rule.allow)) { best = length; allowed = rule.allow; }
    }
  }
  return allowed;
}
async function searchPage(keyword, page = 1) {
  if (!robotsCache || Date.now() - robotsCache.time > 3600000) {
    const rules = await fetchText(SOURCE + '/robots.txt', 4000);
    robotsCache = {rules, time:Date.now()};
  }
  const url = new URL(LIST);
  url.search = new URLSearchParams({menuNo:'401', selMenuNo:'400', searchJobsecode:'020', searchKeyword:keyword, pageIndex:String(page)});
  if (!robotsAllows(robotsCache.rules, url.href)) throw new Error('ROBOTS_DENIED');
  return parseNotices(await fetchText(url.href));
}
async function search(keyword, latest) {
  if (latest) {
    const results = await Promise.allSettled(['집배원','소포배달원','배송기사'].map(k => searchPage(k)));
    if (results.every(r => r.status === 'rejected')) throw new Error(results[0].reason.message);
    if (results.some(r => r.status === 'rejected') && !results.some(r => r.status === 'fulfilled' && r.value.length)) {
      throw new Error(results.find(r => r.status === 'rejected').reason.message);
    }
    return {jobs:unique(results.filter(r => r.status === 'fulfilled').flatMap(r => r.value)),
      complete:results.every(r => r.status === 'fulfilled'), checkedAt:kstNow(), mode:'source'};
  }
  const jobs = await searchPage(keyword);
  // A second page is useful only when the first returned a full page of matching notices.
  if (jobs.length >= 5) {
    try { jobs.push(...await searchPage(keyword, 2)); } catch { return {jobs:unique(jobs), complete:false, checkedAt:kstNow(), mode:'source'}; }
  }
  return {jobs:unique(jobs), complete:true, checkedAt:kstNow(), mode:'source'};
}
async function indexedSearch(keyword, latest, sourceError) {
  if (!indexCache || Date.now() - indexCache.time > 300000) {
    let data;
    try {
      const response = await fetch(snapshotUrl(), {signal:AbortSignal.timeout(4000)});
      if (!response.ok) throw new Error('Index unavailable');
      data = await response.json();
      if (!Array.isArray(data.jobs) || !data.checkedAt) throw new Error('Invalid index');
    } catch {
      data = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(ASSETS['public-notices.json']), c => c.charCodeAt(0))));
    }
    indexCache = {time:Date.now(), data};
  }
  const normalize = s => String(s || '').toLowerCase().replace(/\s+/g,'');
  const terms = keyword.trim().split(/\s+/).filter(Boolean).map(normalize);
  const jobs = indexCache.data.jobs.filter(j => /^\d{1,12}$/.test(j.id || '') &&
    j.url === SOURCE + '/apmView.do?empmnsn=' + j.id && j.deadline >= kstDate() &&
    ROLE.test(j.title) && !EXCLUDE.test(j.title) && (latest || terms.every(t =>
      normalize([j.title,j.company,j.location].join(' ')).includes(t))));
  return {jobs, complete:indexCache.data.complete !== false, checkedAt:indexCache.data.checkedAt, mode:'index',
    sourceStatus:/^(SOURCE_HTTP_\d{3}|SOURCE_CONNECTION|SOURCE_SCHEMA|ROBOTS_DENIED)$/.test(sourceError || '') ? sourceError : 'SOURCE_UNAVAILABLE'};
}
function cors(request) {
  const origin = request.headers.get('Origin');
  const own = new URL(request.url).origin;
  if (!origin) return {};
  if (origin !== own && origin !== GITHUB_ORIGIN) return null;
  return {'Access-Control-Allow-Origin':origin, Vary:'Origin'};
}
async function publicApi(request, env, ctx) {
  const headers = cors(request);
  if (headers === null) return json({error:'허용되지 않은 출처예요.'}, 403);
  if (request.method === 'OPTIONS') {
    if (!request.headers.get('Origin') || request.headers.get('Access-Control-Request-Method') !== 'GET') return json({error:'허용되지 않은 요청이에요.'}, 403);
    const requested = (request.headers.get('Access-Control-Request-Headers') || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
    if (requested.some(s => !['cache-control','pragma'].includes(s))) return json({error:'허용되지 않은 요청이에요.'}, 403);
    return new Response(null, {status:204, headers:{...headers, 'Access-Control-Allow-Methods':'GET',
      'Access-Control-Allow-Headers':'Cache-Control, Pragma', 'Access-Control-Max-Age':'600'}});
  }
  if (request.method !== 'GET') return json({error:'GET만 지원해요.'}, 405, headers);
  const url = new URL(request.url);
  if (url.pathname === '/api/status') return json({publicSearch:true, work24:!!env.WORK24_AUTH_KEY,
    saramin:!!env.SARAMIN_API_KEY, opinet:!!env.OPINET_API_KEY}, 200, headers);
  if (url.pathname === '/api/vnet/jobs') {
    try { return json({...await vnetJobs(), source:'제대군인지원센터'}, 200, headers); }
    catch { return json({error:'제대군인지원센터 공고를 불러오지 못했어요.'}, 502, headers); }
  }
  if (url.pathname === '/api/saramin/jobs') {
    if (!env.SARAMIN_API_KEY) return json({error:'승인된 사람인 인증키가 필요해요.', code:'KEY_MISSING'}, 503, headers);
    try { return json({jobs:await saraminJobs(env)}, 200, headers); }
    catch { return json({error:'사람인 공고 조회에 실패했어요. 승인 상태를 확인해 주세요.', code:'UPSTREAM_UNAVAILABLE'}, 502, headers); }
  }
  if (url.pathname.startsWith('/api/work24/')) {
    if (!env.WORK24_AUTH_KEY) return json({error:'승인된 고용24 인증키가 필요해요.', code:'KEY_MISSING'}, 503, headers);
    const detail = url.pathname === '/api/work24/job';
    if (!detail && url.pathname !== '/api/work24/jobs') return json({error:'찾을 수 없어요.'}, 404, headers);
    const id = (url.searchParams.get('id') || '').trim();
    const keyword = (url.searchParams.get('keyword') || '배송기사').trim();
    const employment = url.searchParams.get('employment') || '1';
    if (detail ? !/^[a-z0-9]{5,30}$/i.test(id) : !/^[가-힣a-zA-Z0-9 ]{2,25}$/.test(keyword) || !['1','2'].includes(employment)) {
      return json({error:'검색 조건을 확인해 주세요.'}, 400, headers);
    }
    try {
      const data = await work24Request(env, detail, detail ? '' : keyword, detail ? '' : employment, detail ? id : '');
      return json(detail ? data : {jobs:data}, 200, headers);
    } catch (error) {
      if (error.message === 'WORK24_LIMIT') return json({error:'조회 요청이 많아요. 잠시 후 다시 시도해 주세요.'}, 429, headers);
      return json({error:'고용24 조회에 실패했어요. 인증키와 승인 범위를 확인해 주세요.', code:'UPSTREAM_UNAVAILABLE'}, 502, headers);
    }
  }
  if (url.pathname === '/api/opinet/prices') return json(await fuelPrices(env, ctx, url.origin), 200, headers);
  if (url.pathname !== '/api/public-notices') return json({error:'찾을 수 없어요.'}, 404, headers);
  const latest = url.searchParams.get('mode') === 'latest';
  const keyword = (url.searchParams.get('keyword') || '').trim();
  if (!latest && !/^[가-힣a-zA-Z0-9 ]{2,25}$/.test(keyword)) return json({error:'검색어는 2~25자로 입력해 주세요.'}, 400, headers);
  const key = latest ? 'latest' : 'q:' + keyword;
  const ttl = latest ? 1200000 : 600000;
  const cacheUrl = new URL('/__aljja_cache/' + encodeURIComponent(key), url.origin).href;
  const edge = typeof caches !== 'undefined' && caches.default;
  let cached = memory.get(key);
  if (cached && Date.now() - cached.time < ttl) return json(cached.data, 200, headers);
  if (edge) {
    try { const hit = await edge.match(cacheUrl); if (hit) return json(await hit.json(), 200, headers); } catch {}
  }
  const now = Date.now();
  while (calls.length && now - calls[0] > 60000) calls.shift();
  if (calls.length >= 20 || inFlight >= 3) return json({error:'검색 요청이 많아요. 잠시 후 다시 시도해 주세요.'}, 429, headers);
  calls.push(now); inFlight++;
  try {
    let data;
    if (Date.now() < sourceBackoff.until) data = await indexedSearch(keyword, latest, sourceBackoff.reason);
    else {
      try { data = await search(keyword, latest); }
      catch (error) {
        const reason = error.message;
        const wait = /^SOURCE_HTTP_(403|429)$|^ROBOTS_DENIED$/.test(reason) ? 3600000 : 300000;
        sourceBackoff = {until:Date.now() + wait, reason};
        data = await indexedSearch(keyword, latest, reason);
      }
    }
    if (data.complete && data.mode === 'source') {
      if (memory.size >= 100) memory.clear();
      memory.set(key, {time:now, data});
      if (edge) ctx.waitUntil(edge.put(cacheUrl, new Response(JSON.stringify(data), {headers:{'Content-Type':types.json,
        'Cache-Control':'public, max-age=' + Math.floor(ttl / 1000)}})).catch(() => {}));
    }
    return json(data, 200, headers);
  } catch { return json({error:'나라일터 검색에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'}, 502, headers); }
  finally { inFlight--; }
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return publicApi(request, env || {}, ctx);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', {status:405});
    if (url.pathname === '/runtime-config.js') return new Response(
      'window.ALJJA_API_BASE="";window.ALJJA_WORK24_ENABLED=' + (!!env?.WORK24_AUTH_KEY) + ';window.ALJJA_OPINET_ENABLED=true;window.ALJJA_PUBLIC_SEARCH_ENABLED=true;',
      {headers:{'Content-Type':types.js,'Cache-Control':'no-store'}});
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!Object.hasOwn(ASSETS, name)) return new Response('Not found', {status:404});
    if (name === 'public-notices.json') {
      try {
        const response = await fetch(snapshotUrl(), {signal:AbortSignal.timeout(6000)});
        if (response.ok) return new Response(await response.text(), {headers:{'Content-Type':types.json,'Cache-Control':'no-store'}});
      } catch {}
    }
    const bytes = Uint8Array.from(atob(ASSETS[name]), c => c.charCodeAt(0));
    return new Response(request.method === 'HEAD' ? null : bytes, {headers:{'Content-Type':types[name.split('.').pop()] || 'application/octet-stream',
      'Cache-Control':'no-cache', 'X-Content-Type-Options':'nosniff'}});
  }
};
