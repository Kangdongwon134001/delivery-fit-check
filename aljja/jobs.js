"use strict";

const greenhouseBoard = "https://boards-api.greenhouse.io/v1/boards/coupang/jobs";
const jobsState = { source:"coupang", jobs:[], board:null, boardTime:0, request:0 };
const jobsSource = $("#jobs-source");
const jobsKeyword = $("#jobs-keyword");
const jobsEmployment = $("#jobs-employment");

function work24Attribution() {
  const note = element("div", "work24-attribution");
  const logo = element("img"); logo.src = "work24-source.png"; logo.alt = "고용24";
  note.append(logo, element("p", "research-note", "본 자료는 고용노동부 고용24(www.work24.go.kr)에서 제공된 정보이며, 무단복제 및 배포를 금지합니다."));
  return note;
}

if (window.ALJJA_WORK24_ENABLED === true) {
  jobsSource.querySelector('[value="work24"]').disabled = false;
  jobsSource.querySelector('[value="work24"]').textContent = "고용24";
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, {signal:controller.signal, cache:"no-store"});
    if (!response.ok) throw new Error("조회 실패");
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function safeJobUrl(raw, source) {
  try {
    const url = new URL(raw);
    if (source === "vnet") {
      return url.origin === "https://vnet.go.kr" && url.pathname === "/empn/EmpnInf002.do"
        && /^\?idx=\d{1,12}$/.test(url.search) && !url.hash ? url.href : "";
    }
    if (source === "saramin") {
      return url.origin === "https://www.saramin.co.kr" && url.pathname === "/zf_user/jobs/relay/view"
        && /^\d{1,12}$/.test(url.searchParams.get("rec_idx") || "") && !url.hash ? url.href : "";
    }
    if (source === "public") {
      if (url.origin === "https://www.gojobs.go.kr" && url.pathname === "/apmView.do"
          && /^\?empmnsn=\d{1,12}$/.test(url.search) && !url.hash) return url.href;
      return url.origin === "https://www.korea.kr" && url.pathname === "/archive/recruitInfoView.do"
        && /^\?dataId=\d{1,12}$/.test(url.search) && !url.hash ? url.href : "";
    }
    const allowed = source === "work24" ? ["www.work24.go.kr"] :
      ["www.coupang.jobs", "coupang.jobs", "job-boards.greenhouse.io", "boards.greenhouse.io"];
    return url.protocol === "https:" && allowed.includes(url.hostname) ? url.href : "";
  } catch (error) {
    return "";
  }
}

function greenhouseJobs(board) {
  if (!Array.isArray(board.jobs)) throw new Error("공고 목록 형식 오류");
  return board.jobs.filter((job) => {
    const location = job.location && job.location.name || "";
    return /한국|대한민국|Korea|서울|경기|인천|부산|대구|광주|대전|울산|강원|제주/i.test(location)
      && /(?:배달|배송|택배)\s*(?:기사|운전원)|(?:delivery|courier)\s+(?:driver|rider)/i.test(job.title || "")
      && !/운영|모니터링|현황|관리|전략|기획|operation|management|monitor/i.test(job.title || "")
      && Number.isSafeInteger(job.id) && safeJobUrl(job.absolute_url, "coupang");
  }).map((job) => ({
    id:String(job.id), title:job.title, company:"쿠팡 채용", location:job.location.name,
    url:safeJobUrl(job.absolute_url, "coupang"), updated:job.updated_at || ""
  }));
}

function renderJobCards(jobs, source) {
  const list = $("#jobs-list");
  list.replaceChildren();
  jobs.forEach((job) => {
    const card = element("article", "job-card");
    const title = element("h2", "", job.title);
    const info = element("p", "job-meta", [job.company, job.location, job.salary].filter(Boolean).join(" · "));
    const actions = element("div", "job-actions");
    const button = element("button", "outline-button", "분석에 불러오기");
    button.type = "button";
    button.addEventListener("click", () => importLiveJob(job, source, button));
    actions.append(button);
    [0, 1].forEach((index) => {
      const add = element("button", "outline-button", (index === 0 ? "A" : "B") + "에 담기");
      add.type = "button";
      add.addEventListener("click", () => importLiveJobToCompare(job, source, index, add));
      actions.append(add);
    });
    const url = safeJobUrl(job.url, source);
    if (url) {
      const link = element("a", "inline-link", source === "work24" ? "채용정보 제공사이트로 이동 ↗" : "원문 보기 ↗");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      actions.append(link);
    }
    card.append(title, info, actions);
    if (source === "work24") card.append(work24Attribution());
    list.append(card);
  });
}

async function loadLiveJobs() {
  const source = jobsSource.value;
  $("#jobs-employment-wrap").hidden = source !== "work24";
  const keyword = jobsKeyword.value.trim();
  const request = ++jobsState.request;
  jobsState.source = source;
  $("#jobs-list").replaceChildren();
  $("#jobs-status").textContent = "공고를 불러오는 중이에요.";
  $("#jobs-source-note").textContent = source === "coupang"
    ? "쿠팡 공개 채용에서 실제 기사·운전 직무에 해당하는 제목만 골라요."
    : "승인된 고용24 API 서버에서 배송 관련 공고를 조회해요.";
  try {
    let jobs;
    if (source === "coupang") {
      if (!jobsState.board || Date.now() - jobsState.boardTime > 300000) {
        jobsState.board = await fetchJson(greenhouseBoard);
        jobsState.boardTime = Date.now();
      }
      jobs = greenhouseJobs(jobsState.board);
      if (keyword) {
        const query = keyword.toLocaleLowerCase("ko-KR");
        jobs = jobs.filter((job) => (job.title + " " + job.location).toLocaleLowerCase("ko-KR").includes(query));
      }
    } else {
      if (window.ALJJA_WORK24_ENABLED !== true) throw new Error("고용24 서버 미설정");
      const data = await fetchJson(aljjaApi("work24/jobs?keyword=" + encodeURIComponent(keyword || "배송") + "&employment=" + encodeURIComponent(jobsEmployment.value)));
      jobs = data.jobs;
      if (!Array.isArray(jobs)) throw new Error("공고 목록 형식 오류");
    }
    if (request !== jobsState.request) return;
    jobsState.jobs = jobs;
    $("#jobs-status").textContent = jobs.length
      ? jobs.length.toLocaleString("ko-KR") + "개 공고" : "조건에 맞는 공고가 없어요. 검색어를 바꿔 보세요.";
    renderJobCards(jobs.slice(0, 30), source);
    if (jobs.length > 30) $("#jobs-status").textContent += " · 상위 30개 표시";
  } catch (error) {
    if (request !== jobsState.request) return;
    $("#jobs-status").textContent = "공고를 불러오지 못했어요. 네트워크를 확인하고 다시 조회해 주세요.";
  }
}

function htmlToText(value) {
  const decoder = document.createElement("textarea");
  const decode = (text) => { decoder.innerHTML = text; return decoder.value; };
  let text = String(value || "");
  for (let i = 0; i < 2 && /&(?:lt|gt|amp|#\d+|#x[\da-f]+);/i.test(text); i++) text = decode(text);
  text = text.replace(/<(script|style|iframe)[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/(?:p|div|li|h[1-6]|section|tr)>|<br\s*\/?\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "");
  return decode(text).replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n\s*\n/g, "\n").trim();
}

async function fetchLiveJobDescription(job, source) {
  if (source === "saramin") return "상세 직무와 근무 조건은 사람인 원문에서 확인해 주세요.";
  if (source === "coupang" && !/^\d+$/.test(job.id)) throw new Error("공고 번호 오류");
  if (source === "work24" && !/^[A-Z0-9]{5,30}$/i.test(job.id)) throw new Error("공고 번호 오류");
  const data = source === "coupang"
    ? await fetchJson(greenhouseBoard + "/" + encodeURIComponent(job.id))
    : await fetchJson(aljjaApi("work24/job?id=" + encodeURIComponent(job.id)));
  const description = source === "coupang" ? htmlToText(data.content) : htmlToText(data.description);
  if (!description.trim()) throw new Error("공고 본문 없음");
  return description;
}

async function importLiveJobToCompare(job, source, index, button) {
  const label = button.textContent;
  button.disabled = true; button.textContent = "불러오는 중";
  try {
    const description = await fetchLiveJobDescription(job, source);
    if (compareOccupied(index) && !await confirmAction("비교 공고를 바꿀까요?", "기존 " + (index === 0 ? "A" : "B") + " 조건이 이 공고로 바뀌어요.", "공고 담기")) return;
    const text = [job.title, job.salary, description].filter(Boolean).join("\n").slice(0, 8000);
    const parsed = extractConditions(text);
    const card = cardFromValues(parsed.values, String(job.title || "공고").slice(0, 40));
    card.source = safeJobUrl(job.url, source);
    replaceCompareCard(index, card);
    compareTexts[index] = ""; compareEvidence[index] = parsed.evidence;
    go("compare");
    toast("공고를 비교함에 담았어요. 추출한 조건을 확인해 주세요.");
  } catch (error) {
    toast("공고 본문을 불러오지 못했어요. 원문에서 확인해 주세요.");
  } finally { button.disabled = false; button.textContent = label; }
}

async function importLiveJob(job, source, button) {
  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = "불러오는 중";
  try {
    const description = await fetchLiveJobDescription(job, source);
    if (hasDraft() && state.dirty) {
      const accepted = await confirmAction("공고를 불러올까요?", "현재 저장하지 않은 입력 내용이 바뀌어요.", "불러오기");
      if (!accepted) return;
    }
    resetAnalysis();
    const lines = source === "work24" ? [job.title, job.salary, description] : [job.title, description];
    $("#job-ad").value = lines.filter(Boolean).join("\n").slice(0, 8000);
    const sourceUrl = safeJobUrl(job.url, source);
    if (sourceUrl) {
      $("#import-source").hidden = false;
      $("#import-source-name").textContent = source === "work24" ? "정보 출처" : "정보 출처 · 쿠팡 채용";
      $("#work24-logo").hidden = source !== "work24";
      $("#import-source-link").href = sourceUrl;
      $("#import-source-link").textContent = source === "work24" ? "채용정보 제공사이트로 이동 ↗" : "채용 사이트로 이동 ↗";
      let attribution = $("#analysis-work24-attribution");
      if (!attribution) {
        attribution = work24Attribution(); attribution.id = "analysis-work24-attribution";
        $("#import-source").after(attribution);
      }
      attribution.hidden = source !== "work24";
    }
    markDirty();
    updateCharCount();
    go("analysis", 1);
    toast("공고를 불러왔어요. 원문과 조건을 확인해 주세요.");
  } catch (error) {
    toast("공고 본문을 불러오지 못했어요. 원문 보기에서 확인해 주세요.");
  } finally {
    button.disabled = false;
    button.textContent = originalLabel;
  }
}

$("#jobs-refresh").addEventListener("click", loadLiveJobs);
jobsSource.addEventListener("change", loadLiveJobs);
jobsEmployment.addEventListener("change", loadLiveJobs);
jobsKeyword.addEventListener("keydown", (event) => {
  if (event.key === "Enter") { event.preventDefault(); loadLiveJobs(); }
});
function activateJobsView() {
  if (location.hash === "#/jobs") loadLiveJobs();
}
window.addEventListener("hashchange", activateJobsView);
activateJobsView();

"use strict";

const MARKET_SAVED_KEY = "aljja.saved-jobs.v1";
const market = { jobs:[], searchJobs:[], category:"all", query:"", loaded:false, loading:false, errors:[], lastList:"home", searchRequest:0, checkedAt:"", indexComplete:true, liveStatus:"" };
let marketSearchTimer;
let publicSearchTimer;
let latestPublicRequest = null;
let sourceStatusPromise;
let sourceStatusAt = 0;
function marketSourceStatus(force = false) {
  if (force || (sourceStatusAt && Date.now() - sourceStatusAt > 60000)) sourceStatusPromise = null;
  if (!sourceStatusPromise) sourceStatusPromise = fetchJson(aljjaApi("status")).then((status) => {
    sourceStatusAt = Date.now();
    window.ALJJA_WORK24_ENABLED = status.work24 === true;
    window.ALJJA_SARAMIN_ENABLED = status.saramin === true;
    const option = jobsSource.querySelector('[value="work24"]');
    option.disabled = !window.ALJJA_WORK24_ENABLED;
    if (!option.disabled) option.textContent = "고용24";
    return status;
  }).catch(() => { sourceStatusPromise = null; return {}; });
  return sourceStatusPromise;
}
const marketCategories = { all:"전체", delivery:"택배·배송", food:"배달", postal:"우편·집배" };

function isDeliveryJob(title) {
  return /집배원|소포\s*배달원|택배\s*기사|배송\s*기사|배달\s*기사|납품\s*기사|배송원|배달원|택배원|납품운전원|라이더|(?:택배|배송|배달|납품)\s*(?:운전원|사원|직원|직)/i.test(title)
    && !/운영|모니터링|현황|관리자|관리직|기획|전략|합격|면접|서류전형|취소|operation|monitor|manager/i.test(title);
}

function marketJob(raw, source) {
  if (!raw || !["coupang", "work24", "public", "saramin", "vnet"].includes(source)) return null;
  const id = String(raw.id || "");
  if (!(["coupang", "public", "saramin", "vnet"].includes(source) ? /^\d{1,20}$/ : /^[a-z0-9]{5,30}$/i).test(id)) return null;
  const url = safeJobUrl(raw.url, source);
  if (!url || !raw.title) return null;
  return {
    id, source, url, title:String(raw.title).slice(0, 200),
    company:String(raw.company || (source === "coupang" ? "쿠팡 채용" : source === "public" ? "정책브리핑" : "회사명 미확인")).slice(0, 100),
    location:String(raw.location || "").slice(0, 120),
    locationSource:raw.locationSource === "notice" ? "notice" : "title",
    salary:String(raw.salary || "").slice(0, 100),
    stale:raw.stale === true,
    updated:String(raw.updated || raw.published || "").slice(0, 40),
    deadline:/^\d{4}-\d{2}-\d{2}$/.test(raw.deadline || "") ? raw.deadline : ""
  };
}
function marketKey(job) { return job.source + "/" + job.id; }
function readMarketSaved() {
  try {
    const saved = JSON.parse(localStorage.getItem(MARKET_SAVED_KEY) || "[]");
    return Array.isArray(saved) ? saved.slice(0, 200).map((job) => marketJob(job, job.source)).filter(Boolean) : [];
  } catch (error) { return []; }
}
function isMarketSaved(job) { return readMarketSaved().some((item) => marketKey(item) === marketKey(job)); }
function toggleMarketSaved(job) {
  const saved = readMarketSaved();
  const index = saved.findIndex((item) => marketKey(item) === marketKey(job));
  if (index >= 0) saved.splice(index, 1);
  else saved.unshift(job);
  try {
    localStorage.setItem(MARKET_SAVED_KEY, JSON.stringify(saved.slice(0, 200)));
    toast(index >= 0 ? "찜에서 뺐어요." : "찜한 공고에 담았어요.");
    return true;
  } catch (error) { toast("이 기기에 저장하지 못했어요."); return false; }
}
function marketKind(job) {
  const title = job.title;
  if (/집배원|소포\s*배달원/.test(title)) return "postal";
  if (/운영|모니터링|관리자|관리담당|operation|manager|management|product/i.test(title)) return "operations";
  if (/배달|라이더|rider|food delivery/i.test(title)) return "food";
  if (/택배|배송|courier|driver|delivery/i.test(title)) return "delivery";
  return "operations";
}
function marketMatchesCategory(job, category) {
  if (category === "all") return true;
  if (category === "postal") return marketKind(job) === "postal";
  if (category === "food") return marketKind(job) === "food";
  return marketKind(job) === "delivery";
}
function marketLocation(value) {
  const cities = [
    [/Seoul,?\s*South Korea/i, "서울"], [/Gyeonggi[^,]*/, "경기"], [/Incheon,?\s*South Korea/i, "인천"],
    [/Busan,?\s*South Korea/i, "부산"], [/Daegu,?\s*South Korea/i, "대구"], [/Daejeon,?\s*South Korea/i, "대전"]
  ];
  return cities.reduce((name, entry) => name.replace(entry[0], entry[1]), value || "지역 원문 확인");
}
function marketUpdated(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", {timeZone:"Asia/Seoul", month:"numeric", day:"numeric"}).format(date);
}
function marketSource(job) {
  if (job.source === "vnet") return "제대군인지원센터 · 민간";
  if (job.source === "saramin") return "사람인";
  if (job.source === "public") return job.url.includes("gojobs.go.kr") ? "나라일터 · 공공채용" : "정책브리핑 · 공공채용";
  return job.source === "coupang" ? "쿠팡 채용" : "고용24";
}
function marketIllustration(job) {
  if (marketKind(job) === "postal") return "postal";
  if (/모니터링|현황|tracking|monitor/i.test(job.title)) return "monitor";
  if (/최적화|전략|기획|optimization|strategy|product/i.test(job.title)) return "planning";
  if (marketKind(job) === "operations") return "route";
  return marketKind(job);
}
function marketDisplayTitle(job) {
  if (job.source !== "public") return job.title;
  const office = job.title.match(/([가-힣]{2,8})우체국/);
  const role = job.title.match(/농어촌\s*소포\s*배달원|상시계약집배원(?:\(실적급\))?|집배원|택배기사|배송기사|배달기사|납품기사|배송원|배달원/);
  if (!office || !role) return job.title;
  const contract = /기간제/.test(job.title) ? "기간제" : /공무직/.test(job.title) ? "공무직" : "";
  return office[1] + "우체국 " + role[0].replace(/\s/g, "") + (contract ? " · " + contract : "");
}

// Original category illustrations. All SVG content is static and contains no listing data.
function marketArt(kind) {
  const drawings = {
    postal: `<path d="M20 65h80" stroke="#a28553" stroke-width="2" stroke-linecap="round" opacity=".55"/>
      <path d="M37 32h43v29H37z" fill="#e6a341" stroke="#493c27" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M44 27h37v25H44z" fill="#fff9e9" stroke="#493c27" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="m44 29 18 13 19-13m-37 22 12-10m25 10-12-10" fill="none" stroke="#a47a38" stroke-width="2" stroke-linejoin="round"/>
      <path d="M28 42h44v20H28z" fill="#fff0c9" stroke="#493c27" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="m28 43 22 13 22-13" fill="none" stroke="#a47a38" stroke-width="2" stroke-linejoin="round"/>
      <path d="M60 47h7v5h-7z" fill="#f5b94b" stroke="#493c27" stroke-width="1.5"/>`,
    delivery: `<path d="M19 64h83" stroke="#a28553" stroke-width="2" stroke-linecap="round" opacity=".55"/>
      <path d="M25 37h47v23H25z" fill="#fff9e9" stroke="#493c27" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M72 43h15l11 12v5H72z" fill="#f6b83f" stroke="#493c27" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M78 46h8l7 9H78z" fill="#b4d6db" stroke="#493c27" stroke-width="2"/>
      <path d="M35 43h20v11H35z" fill="#efc57c" stroke="#493c27" stroke-width="1.8"/>
      <path d="M45 43v5" stroke="#493c27" stroke-width="1.8"/>
      <circle cx="38" cy="60" r="5.5" fill="#493c27"/><circle cx="83" cy="60" r="5.5" fill="#493c27"/>
      <circle cx="38" cy="60" r="2" fill="#fff9e9"/><circle cx="83" cy="60" r="2" fill="#fff9e9"/>`,
    food: `<path d="M18 65h83" stroke="#966d55" stroke-width="2" stroke-linecap="round" opacity=".55"/>
      <path d="M33 54h35l9-15h9l6 18-5 3H32z" fill="#f38b62" stroke="#49362d" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="m76 40 3-9h8m-54 21-5-8h-6" fill="none" stroke="#49362d" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M30 34h21v15H30z" fill="#fff0c9" stroke="#49362d" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M35 39h11" stroke="#bc7556" stroke-width="2" stroke-linecap="round"/>
      <circle cx="38" cy="60" r="6" fill="#49362d"/><circle cx="85" cy="60" r="6" fill="#49362d"/>
      <circle cx="38" cy="60" r="2" fill="#fff0c9"/><circle cx="85" cy="60" r="2" fill="#fff0c9"/>`,
    planning: `<path d="M23 67h75" stroke="#806745" stroke-width="2" stroke-linecap="round" opacity=".5"/>
      <path d="M39 25h39a4 4 0 0 1 4 4v32a4 4 0 0 1-4 4H39a4 4 0 0 1-4-4V29a4 4 0 0 1 4-4Z" fill="#fff8e5" stroke="#473a29" stroke-width="2.5"/>
      <path d="M48 24h21v6H48z" fill="#f2ba47" stroke="#473a29" stroke-width="2" stroke-linejoin="round"/>
      <path d="M44 54v-6m9 6V43m9 11V39m9 15V35" stroke="#9e7234" stroke-width="4" stroke-linecap="round"/>
      <path d="m79 48 7-7 6 6 9-10" fill="none" stroke="#473a29" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="101" cy="37" r="3" fill="#f2ba47" stroke="#473a29" stroke-width="1.8"/>`,
    monitor: `<path d="M20 67h81" stroke="#567b83" stroke-width="2" stroke-linecap="round" opacity=".5"/>
      <rect x="26" y="27" width="67" height="32" rx="4" fill="#fff9e8" stroke="#35484a" stroke-width="2.5"/>
      <path d="M32 33h55v19H32z" fill="#b7d8d8" stroke="#35484a" stroke-width="1.8"/>
      <path d="m38 46 11-6 10 5 14-9 8 4" fill="none" stroke="#426a66" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M55 59v6m10-6v6m-16 0h22" stroke="#35484a" stroke-width="2.5" stroke-linecap="round"/>
      <circle cx="73" cy="36" r="3" fill="#f5b94b" stroke="#35484a" stroke-width="1.6"/>`,
    route: `<path d="m27 32 21-7 23 7 22-7v34l-22 7-23-7-21 7z" fill="#fdf1d4" stroke="#493c2d" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M48 25v34m23-27v34" stroke="#9b825f" stroke-width="2"/>
      <path d="m35 51 11-6 11 5 13-10 13 3" fill="none" stroke="#c18046" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="3 4"/>
      <path d="M82 19a8 8 0 0 0-8 8c0 6 8 13 8 13s8-7 8-13a8 8 0 0 0-8-8z" fill="#f29168" stroke="#493c2d" stroke-width="2.3"/>
      <circle cx="82" cy="27" r="2.4" fill="#fff4d5" stroke="#493c2d" stroke-width="1.4"/>`,
    operations: `<path d="M20 65h80" stroke="#557982" stroke-width="2" stroke-linecap="round" opacity=".5"/>
      <path d="m27 43 18-8 18 8v18l-18 7-18-8z" fill="#f3c779" stroke="#463b31" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="m27 43 18 8 18-8m-18 8v17m-9-29 18 8v7" fill="none" stroke="#463b31" stroke-width="2"/>
      <path d="m54 28 16-7 16 7v16l-16 7-16-7z" fill="#fff4d8" stroke="#463b31" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="m54 28 16 7 16-7m-16 7v16m-8-27 16 8v6" fill="none" stroke="#463b31" stroke-width="2"/>
      <path d="m70 51 13-6 13 6v12l-13 5-13-6z" fill="#a2c2bc" stroke="#463b31" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="m70 51 13 6 13-6m-13 6v11" fill="none" stroke="#463b31" stroke-width="2"/>`
  };
  const art = element("span", "market-art market-art-" + kind);
  art.setAttribute("aria-hidden", "true");
  art.innerHTML = '<svg viewBox="0 0 120 90" focusable="false">' + drawings[kind] + '</svg>';
  return art;
}
function marketFavoriteButton(job) {
  const button = element("button", "market-heart");
  button.type = "button";
  const sync = () => {
    const saved = isMarketSaved(job);
    button.setAttribute("aria-pressed", String(saved));
    button.setAttribute("aria-label", (saved ? "찜 해제 · " : "찜하기 · ") + job.title);
  };
  button.append(icon("heart"));
  sync();
  button.addEventListener("click", () => {
    if (!toggleMarketSaved(job)) return;
    sync();
    if (state.view === "saved") renderMarketSaved();
  });
  return button;
}
function marketCard(job) {
  const row = element("article", "market-card");
  const link = element("a", "market-card-link");
  link.href = "#/listing/" + marketKey(job);
  const kind = marketIllustration(job);
  const body = element("div", "market-card-body");
  const top = element("div", "market-card-meta");
  top.append(element("span", "market-source", marketSource(job)), document.createTextNode(" · " + marketLocation(job.location)));
  const title = element("h3", "", marketDisplayTitle(job));
  const pay = element("p", job.salary ? "market-pay" : "market-pay-unset", job.salary || (job.source === "public" ? "보수 미확인 · 첨부 공고 확인" : "급여 원문 확인"));
  const updated = marketUpdated(job.deadline || job.updated);
  if (updated) pay.append(element("span", "market-date", (job.deadline ? " · 마감 " : " · 게시 ") + updated));
  if (job.stale) pay.append(element("span", "market-date", " · 이전 검색 결과"));
  body.append(title, top, pay);
  link.append(marketArt(kind), body);
  row.append(link, marketFavoriteButton(job));
  return row;
}
function marketSearchUrl(query) {
  return "https://www.work24.go.kr/wk/a/b/1200/retriveDtlEmpSrchList.do?srcKeyword=" + encodeURIComponent(query || "택배기사");
}
function marketEmpty(message, query, saved = false) {
  const box = element("div", "market-empty");
  box.append(element("strong", "", message));
  const help = element("p", "", saved ? "공고 옆 하트를 누르면 이곳에서 다시 볼 수 있어요." : "다른 검색어나 종류를 선택해 보세요.");
  const link = element("a", "market-empty-link", saved ? "공고 둘러보기 →" : "고용24에서 직접 검색 ↗");
  link.href = saved ? "#/home" : marketSearchUrl(query);
  if (!saved) { link.target = "_blank"; link.rel = "noopener noreferrer"; }
  box.append(help, link);
  return box;
}
function renderMarketList() {
  const query = market.query.trim().toLocaleLowerCase("ko-KR");
  const combined = new Map([...market.jobs, ...market.searchJobs].map((job) => [marketKey(job), job]));
  const terms = query.split(/\s+/).filter(Boolean);
  const matches = Array.from(combined.values()).filter((job) => marketMatchesCategory(job, market.category)
    && terms.every((term) => [job.title, job.company, job.location, marketLocation(job.location), marketSource(job)]
      .join(" ").toLocaleLowerCase("ko-KR").includes(term)));
  const list = $("#market-list");
  list.replaceChildren();
  $("#market-count").textContent = market.loaded ? matches.length.toLocaleString("ko-KR") + "개" : "";
  const status = $("#market-status");
  status.replaceChildren();
  if (market.loading) { status.textContent = "공개 공고를 불러오는 중이에요."; return; }
  if (market.liveStatus) status.append(document.createTextNode(market.liveStatus + " "));
  if (market.errors.length) {
    status.append(document.createTextNode("일부 공고 출처에 연결하지 못했어요. "));
    const retry = element("button", "market-retry", "다시 불러오기");
    retry.type = "button"; retry.addEventListener("click", () => loadMarketJobs(true)); status.append(retry);
  }
  if (!matches.length) {
    const search = query || ({delivery:"택배기사", food:"배달 라이더", postal:"집배원"}[market.category] || "택배기사");
    list.append(marketEmpty(query || market.category !== "all" ? "조건에 맞는 공고가 없어요" : "현재 불러온 공고가 없어요", search));
    return;
  }
  list.append(...matches.map(marketCard));
}
function renderMarketSaved() {
  const list = $("#saved-list");
  const saved = readMarketSaved();
  list.replaceChildren(...(saved.length ? saved.map(marketCard) : [marketEmpty("아직 찜한 공고가 없어요", "", true)]));
}
async function marketWork24Jobs(keyword) {
  const data = await fetchJson(aljjaApi("work24/jobs?keyword=" + encodeURIComponent(keyword) + "&employment=1"));
  if (!Array.isArray(data.jobs)) throw new Error("공고 목록 형식 오류");
  return data.jobs.map((job) => marketJob(job, "work24"))
    .filter((job) => job && isDeliveryJob(job.title));
}
async function publicNoticeJobs() {
  const local = new URL("public-notices.json", document.baseURI).href;
  const published = location.hostname === "kangdongwon134001.github.io" && location.pathname.startsWith("/delivery-fit-check/");
  const remote = "https://raw.githubusercontent.com/kangdongwon134001/delivery-fit-check/refs/heads/main/aljja/public-notices.json";
  let data;
  if (published) {
    try { data = await fetchJson(remote + "?v=" + Math.floor(Date.now() / 300000)); }
    catch (error) { data = await fetchJson(local); }
  } else data = await fetchJson(local);
  if (!Array.isArray(data.jobs) || !/^\d{4}-\d{2}-\d{2}T/.test(data.checkedAt || "")) throw new Error("공개 공고 목록 형식 오류");
  market.checkedAt = data.checkedAt;
  market.indexComplete = data.complete !== false;
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  return data.jobs.map((job) => marketJob(job, "public"))
    .filter((job) => job && isDeliveryJob(job.title) && job.deadline && job.deadline >= today);
}
async function refreshLiveMarket() {
  if (window.ALJJA_PUBLIC_SEARCH_ENABLED !== true || latestPublicRequest) return;
  const note = $("#market-index-note");
  if (note) note.textContent = "나라일터에서 최신 공고를 확인하는 중이에요.";
  latestPublicRequest = (async () => {
    try {
      const data = await fetchJson(aljjaApi("public-notices?mode=latest"));
      if (!Array.isArray(data.jobs) || !data.checkedAt) throw new Error("공고 목록 형식 오류");
      const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
      const jobs = data.jobs.map((job) => marketJob(job, "public"))
        .filter((job) => job && isDeliveryJob(job.title) && job.deadline >= today);
      // The index already retains older entries when a refresh is partial.
      const existing = data.mode === "index" ? market.jobs.filter((job) => job.source !== "public") : market.jobs;
      const merged = new Map(existing.map((job) => [marketKey(job), job]));
      jobs.forEach((job) => {
        const key = marketKey(job), prior = merged.get(key);
        if (prior?.locationSource === "notice" && job.locationSource !== "notice") {
          job.location = prior.location; job.locationSource = "notice";
        }
        merged.set(key, job);
      });
      market.checkedAt = data.checkedAt;
      market.indexComplete = data.complete !== false;
      market.jobs = Array.from(merged.values()).sort((a,b) => (Date.parse(b.updated) || 0) - (Date.parse(a.updated) || 0));
      if (note) note.textContent = (data.mode === "index" ? "공개 검색 색인 · " : "나라일터 검색 · ")
        + data.checkedAt.replace("T", " ").slice(0, 16) + " 확인"
        + (data.complete === false ? " · 일부 검색 지연" : "");
      renderMarketList();
    } catch (error) {
      if (note) note.textContent = "실시간 검색 연결 지연 · 게시 목록을 표시해요.";
    }
  })();
  try { await latestPublicRequest; } finally { latestPublicRequest = null; }
}
async function loadMarketJobs(force = false) {
  if (market.loading || (market.loaded && !force)) { renderMarketList(); return; }
  market.loading = true; market.errors = []; renderMarketList();
  const sourceStatus = await marketSourceStatus(force);
  const tasks = [publicNoticeJobs(), marketVnetJobs()];
  if (window.ALJJA_SARAMIN_ENABLED === true) tasks.push(marketSaraminJobs());
  if (window.ALJJA_WORK24_ENABLED === true) {
    ["택배기사", "배송기사", "배달기사"].forEach((keyword) => tasks.push(marketWork24Jobs(keyword)));
  }
  const results = await Promise.allSettled(tasks);
  const privateNote = $("#market-private-status");
    if (privateNote) privateNote.textContent = results[1].status === "fulfilled"
      ? "제대군인지원센터 민간 배송 공고 " + results[1].value.length.toLocaleString("ko-KR") + "개"
        + (market.vnetCheckedAt ? " · " + market.vnetCheckedAt.replace("T", " ").slice(0, 16) + " 확인" : "")
        + (market.vnetCheckedAt && Date.now() - Date.parse(market.vnetCheckedAt) > 36 * 3600000 ? " · 갱신 지연" : "")
        + " · 지원 자격은 원문에서 확인해 주세요."
      + (results.slice(2).some((result) => result.status === "rejected") ? " 다른 출처 일부 조회 실패." : "")
    : "제대군인지원센터 연결이 지연되고 있어요. 잠시 후 새로고침해 주세요.";
  market.errors = results.filter((result) => result.status === "rejected").map(() => true);
  const unique = new Map();
  results.filter((result) => result.status === "fulfilled").forEach((result) => {
    result.value.forEach((job) => unique.set(marketKey(job), job));
  });
  market.jobs = Array.from(unique.values()).sort((a, b) => (Date.parse(b.updated) || 0) - (Date.parse(a.updated) || 0));
  market.loading = false; market.loaded = true;
  const indexNote = $("#market-index-note");
  const delayed = market.checkedAt && Date.now() - Date.parse(market.checkedAt) > 36 * 3600000;
  if (indexNote) indexNote.textContent = market.checkedAt
    ? "공공 공고 자동 검색 · " + market.checkedAt.replace("T", " ").slice(0, 16) + " 기준"
      + (delayed || !market.indexComplete ? " · 갱신 지연" : "")
    : "공공 공고 검색 결과를 불러오지 못했어요.";
  renderMarketList();
  refreshLiveMarket();
}
async function marketSaraminJobs() {
  const data = await fetchJson(aljjaApi("saramin/jobs"));
  if (!Array.isArray(data.jobs)) throw new Error("공고 목록 형식 오류");
  return data.jobs.map((job) => marketJob(job, "saramin")).filter((job) => job && isDeliveryJob(job.title));
}
async function marketVnetJobs() {
    let data;
    if (location.hostname === "kangdongwon134001.github.io" && location.pathname.startsWith("/delivery-fit-check/")) {
      try {
        data = await fetchJson("https://raw.githubusercontent.com/kangdongwon134001/delivery-fit-check/refs/heads/main/aljja/vnet-jobs.json?v=" + Math.floor(Date.now() / 300000));
      } catch {
        try { data = await fetchJson(new URL("vnet-jobs.json", document.baseURI).href); } catch { /* Try the API. */ }
      }
    }
    if (!data) data = await fetchJson(aljjaApi("vnet/jobs"));
  if (!Array.isArray(data.jobs)) throw new Error("공고 목록 형식 오류");
    market.vnetCheckedAt = Number.isFinite(Date.parse(data.checkedAt)) ? data.checkedAt : "";
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    return data.jobs.map((job) => marketJob(job, "vnet"))
      .filter((job) => job && isDeliveryJob(job.title) && job.deadline >= today);
}
async function marketResolve(source, id) {
  const key = source + "/" + id;
  const found = market.jobs.concat(market.searchJobs, readMarketSaved()).find((job) => marketKey(job) === key);
  if (found) return found;
  if (source === "vnet") return (await marketVnetJobs()).find((job) => job.id === id) || null;
  if (source === "public") {
    const jobs = await publicNoticeJobs();
    return jobs.find((job) => job.id === id) || null;
  }
  if (source === "saramin") {
    await marketSourceStatus();
    if (!window.ALJJA_SARAMIN_ENABLED) return null;
    const jobs = await marketSaraminJobs();
    return jobs.find((job) => job.id === id) || null;
  }
  if (source === "coupang") {
    const data = await fetchJson(greenhouseBoard + "/" + encodeURIComponent(id));
    return marketJob({id, title:data.title, company:"쿠팡 채용", location:data.location && data.location.name,
      url:data.absolute_url, updated:data.updated_at}, source);
  }
  await marketSourceStatus();
  if (window.ALJJA_WORK24_ENABLED !== true) return null;
  const data = await fetchJson(aljjaApi("work24/job?id=" + encodeURIComponent(id)));
  const url = "https://www.work24.go.kr/wk/a/b/1500/empDetailAuthView.do?" +
    new URLSearchParams({wantedAuthNo:id, infoTypeCd:"VALIDATION", infoTypeGroup:"tb_workinfoworknet"});
  return marketJob({...data, id, url}, source);
}
async function renderMarketDetail() {
  const match = location.hash.match(/^#\/listing\/(coupang|work24|public|saramin|vnet)\/([a-z0-9]{1,30})$/i);
  const root = $("#listing-detail");
  if (!match) return;
  const key = match[1] + "/" + match[2];
  root.replaceChildren(element("p", "market-status", "공고를 불러오는 중이에요."));
  let job;
  try { job = await marketResolve(match[1], match[2]); } catch (error) { job = null; }
  if (location.hash !== "#/listing/" + key) return;
  if (!job) { root.replaceChildren(marketEmpty("공고를 불러오지 못했어요", "")); return; }
  const back = element("a", "market-back");
  back.href = market.lastList === "saved" ? "#/saved" : "#/home";
  back.append(icon("back"), document.createTextNode("목록으로"));
  const head = element("div", "market-detail-head");
  const identity = element("div");
  identity.append(element("p", "market-card-meta", marketSource(job) + " · " + marketLocation(job.location)));
  const title = element("h1", "", job.title); title.id = "listing-title";
  identity.append(title);
  head.append(identity, marketFavoriteButton(job));
  const hero = element("div", "market-detail-hero");
  hero.append(marketArt(marketIllustration(job)), head);
  const info = element("div", "market-detail-info");
  info.append(element("strong", "", job.salary || "보수 미확인"), element("span", "", marketLocation(job.location)));
  if (job.source === "public" && job.locationSource !== "notice") info.append(element("span", "", "근무지역 원문 확인"));
  if (job.stale) info.append(element("span", "", "이전 검색 결과 · 원문 재확인"));
  const actions = element("div", "market-detail-actions");
  const original = element("a", "market-primary", job.source === "work24" ? "채용정보 제공사이트로 이동 ↗" : "채용 원문 보기 ↗");
  original.href = job.url; original.target = "_blank"; original.rel = "noopener noreferrer";
  const compare = element("button", "market-secondary", "비교함에 담기");
  compare.type = "button";
  compare.addEventListener("click", async () => {
    const index = !compareOccupied(0) ? 0 : 1;
    if (job.source === "public" || job.source === "saramin" || job.source === "vnet") {
      if (compareOccupied(index) && !await confirmAction("비교 공고를 바꿀까요?", "기존 " + (index === 0 ? "A" : "B") + " 조건이 이 공고로 바뀌어요.", "공고 담기")) return;
      const card = cardFromValues({}, job.title.slice(0, 40));
      card.source = job.url;
      replaceCompareCard(index, card);
      compareTexts[index] = ""; compareEvidence[index] = [];
      go("compare");
      toast("비교함에 담았어요. 원문에서 보수와 근무 조건을 확인해 주세요.");
      return;
    }
    importLiveJobToCompare(job, job.source, index, compare);
  });
  actions.append(original, compare);
  const content = element("section", "market-detail-content");
  content.append(element("h2", "", "공고 내용"));
  const description = element("p", "market-description", job.source === "saramin"
    ? "사람인 채용정보 API에서 제공한 공고예요. 상세 직무와 근무 조건은 채용 원문에서 확인해 주세요."
    : job.source === "vnet"
    ? "국가보훈부 제대군인지원센터가 제공한 민간 채용정보예요. 지원 자격과 세부 근무 조건은 원문에서 확인해 주세요."
    : job.source === "public"
    ? "공공 채용 검색에서 찾은 공고예요. 접수 일정, 자격과 보수는 원문에서 확인해 주세요."
      + (job.deadline ? " 마감일은 " + job.deadline + "이에요." : "")
    : "공고 내용을 불러오는 중이에요.");
  content.append(description);
  if (job.source === "work24") content.append(work24Attribution());
  if (job.source === "public" && job.url.includes("korea.kr")) {
    const policy = element("a", "inline-link", "정책브리핑 저작권 정책 ↗");
    policy.href = "https://www.korea.kr/guide/copyRight.do"; policy.target = "_blank"; policy.rel = "noopener noreferrer";
    content.append(policy);
  }
  root.replaceChildren(back, hero, info, actions, content);
  if (job.source === "public" || job.source === "saramin" || job.source === "vnet") return;
  try {
    const text = await fetchLiveJobDescription(job, job.source);
    description.textContent = text;
  } catch (error) { description.textContent = "본문을 불러오지 못했어요. 채용 원문 보기에서 확인해 주세요."; }
}
$("#market-refresh").addEventListener("click", () => loadMarketJobs(true));
const liveSearchButton = $("#market-search-live");
liveSearchButton.hidden = window.ALJJA_PUBLIC_SEARCH_ENABLED !== true;
async function searchPublicMarket() {
  clearTimeout(publicSearchTimer);
  const query = market.query.trim();
  if (!/^[가-힣a-zA-Z0-9 ]{2,25}$/.test(query)) {
    market.liveStatus = "나라일터 검색어는 2~25자로 입력해 주세요."; renderMarketList(); return;
  }
  clearTimeout(marketSearchTimer);
  const request = ++market.searchRequest;
  market.liveStatus = "나라일터에서 공고를 찾는 중이에요."; renderMarketList();
  try {
    const data = await fetchJson(aljjaApi("public-notices?keyword=" + encodeURIComponent(query)));
    if (!Array.isArray(data.jobs)) throw new Error("공고 목록 형식 오류");
    const jobs = data.jobs.map((job) => marketJob(job, "public")).filter((job) => job && isDeliveryJob(job.title));
    if (request !== market.searchRequest) return;
    market.searchJobs = jobs;
    market.liveStatus = (data.mode === "index" ? "공개 색인 검색 결과 " : "나라일터 검색 결과 ")
      + jobs.length.toLocaleString("ko-KR") + "개를 확인했어요."
      + (data.complete === false ? " 일부 결과는 연결 지연으로 생략됐어요." : "");
  } catch (error) {
    if (request !== market.searchRequest) return;
    market.liveStatus = "나라일터 검색에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.";
  }
  renderMarketList();
}
liveSearchButton.addEventListener("click", searchPublicMarket);
$("#market-query").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !liveSearchButton.hidden) { event.preventDefault(); searchPublicMarket(); }
});
function renderMarketRoute(view) {
  if (view === "home") { market.lastList = "home"; renderMarketList(); loadMarketJobs(); }
  if (view === "saved") { market.lastList = "saved"; renderMarketSaved(); }
  if (view === "listing") renderMarketDetail();
}
$("#market-query").addEventListener("input", (event) => {
  market.query = event.target.value;
  market.searchJobs = [];
  market.liveStatus = "";
  const request = ++market.searchRequest;
  clearTimeout(marketSearchTimer);
  clearTimeout(publicSearchTimer);
  renderMarketList();
  if (window.ALJJA_PUBLIC_SEARCH_ENABLED === true && /^[가-힣a-zA-Z0-9 ]{2,25}$/.test(market.query.trim())) {
    publicSearchTimer = setTimeout(searchPublicMarket, 900);
  }
  if (window.ALJJA_WORK24_ENABLED === true && market.query.trim().length >= 2 && market.query.trim().length <= 40) {
    const query = market.query.trim();
    marketSearchTimer = setTimeout(async () => {
      try {
        const jobs = await marketWork24Jobs(query);
        if (request === market.searchRequest) { market.searchJobs = jobs; renderMarketList(); }
      } catch (error) { /* Existing results remain available. */ }
    }, 450);
  }
});
$$("[data-market-category]").forEach((button) => button.addEventListener("click", () => {
  market.category = button.dataset.marketCategory;
  $$("[data-market-category]").forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
  renderMarketList();
}));
window.addEventListener("storage", (event) => {
  if (event.key !== MARKET_SAVED_KEY) return;
  if (state.view === "saved") renderMarketSaved();
  else if (state.view === "home") renderMarketList();
  else if (state.view === "listing") renderMarketDetail();
});
renderMarketRoute(state.view);
marketSourceStatus();
