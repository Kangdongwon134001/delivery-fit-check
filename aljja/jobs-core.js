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
