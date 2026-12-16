"use strict";

// 국토교통부·한국교통연구원 2025 생활물류 서비스 보고서.
const researchData = {
  parcel: {label:"택배차주", keyword:"택배", titlePattern:/택배\s*(?:배송\s*)?(?:기사|차주|운전)/, days:24.3, hours:10.7, hoursLabel:"일평균 작업시간", income:538.2, expense:102.0, count:"273.8박스", countLabel:"일평균 집배송 물량", fee:842.5, sample:819, pages:"24·27쪽"},
  delivery: {label:"배달대행", keyword:"배달대행", titlePattern:/배달\s*대행|라이더|음식\s*배달/, days:24.5, hours:10.6, hoursLabel:"일평균 근무시간", income:381.2, expense:70.5, count:"42.7건", countLabel:"일평균 배달 건수", sample:503, pages:"55~58쪽"},
  quick: {label:"퀵서비스", keyword:"퀵서비스", titlePattern:/퀵\s*서비스|퀵\s*기사/, days:24.6, hours:11.5, hoursLabel:"일평균 근무시간", income:396.4, expense:173.1, count:"16.7건", countLabel:"일평균 배송 건수", sample:100, pages:"70~71쪽"}
};
const researchSource = "https://www.koti.re.kr/user/bbs/pBookView.do?bbs_no=74696";
const researchLabels = {"work-days":"월 근무일", "hours-per-day":"하루 투입시간"};
let liveRole = "";
let liveRequest = 0;

function inferResearchRole(text) {
  if (/택배|택배차주/.test(text)) return "parcel";
  if (/퀵서비스|퀵\s*기사/.test(text)) return "quick";
  if (/배달\s*대행|배달대행|음식\s*배달|라이더/.test(text)) return "delivery";
  return "";
}
function validResearchRole(role) {
  return Object.prototype.hasOwnProperty.call(researchData, role) ? role : "";
}
function currentAssumptions() {
  return Object.entries(state.assumptions || {}).filter(([id, item]) =>
    Object.prototype.hasOwnProperty.call(researchLabels, id) && item &&
    validResearchRole(item.role) && String(item.value) === $("#" + id).value
  );
}
function missingResearchFields() {
  const values = readValues();
  const missing = [];
  if (values["pay-type"] === "unknown") missing.push("보수 지급 방식");
  if (!values["pay-amount"]) missing.push("보수 금액");
  if (values["pay-type"] === "per-delivery" && !values["daily-count"]) missing.push("하루 배송 건수");
  if (!values["work-days"]) missing.push("월 근무일");
  if (!values["hours-per-day"]) missing.push("하루 투입시간");
  return missing;
}
function resetLiveResearch(role) {
  if (liveRole === role) return;
  liveRole = role;
  liveRoleLoaded = "";
  liveRequest += 1;
  $("#research-live-results").replaceChildren();
}
function renderResearch() {
  const role = validResearchRole(state.researchRole);
  const data = researchData[role];
  const missing = missingResearchFields();
  const assumed = currentAssumptions();
  $("#research-panel").hidden = !missing.length && !assumed.length;
  $("#research-shortcut").hidden = !missing.length;
  $("#research-role").value = role;
  $("#research-missing").textContent = missing.length
    ? "확인되지 않은 조건 · " + missing.join(" · ")
    : "참고값을 사용한 조건이 있어요.";
  $("#research-reference").hidden = !data;
  $("#research-unknown").hidden = Boolean(data);
  $("#research-live").hidden = !data || window.ALJJA_WORK24_ENABLED !== true;
  $("#research-search").href = "https://www.work24.go.kr/wk/a/b/1200/retriveDtlEmpSrchList.do" +
    (data ? "?srcKeyword=" + encodeURIComponent(data.keyword) : "");
  resetLiveResearch(role);
  if (!data) return;
  const stats = [
    ["월평균 근무일", data.days + "일"],
    [data.hoursLabel, data.hours + "시간"],
    ["월평균 총수입", data.income.toLocaleString("ko-KR") + "만 원"]
  ];
  $("#research-stats").replaceChildren(...stats.map(([label, value]) => {
    const item = element("div", "research-stat");
    item.append(element("span", "", label), element("strong", "", value));
    return item;
  }));
  $("#research-extra").textContent = data.countLabel + " " + data.count +
    " · 월평균 지출 " + data.expense.toLocaleString("ko-KR") + "만 원" +
    (data.fee ? " · 배송수수료 " + data.fee + "원/박스" : "");
  $("#research-source").textContent = "2025 생활물류 서비스 보고서 · " + data.pages + " ↗";
  $("#research-sample").textContent = "2025년 조사 평균 · 응답자 " + data.sample.toLocaleString("ko-KR") + "명";
  $("#research-apply").hidden = Boolean($("#work-days").value && $("#hours-per-day").value);
  $("#research-apply").textContent = "빈 근무 조건을 참고값으로 가정";
  if (window.ALJJA_WORK24_ENABLED === true && !$("#research-panel").hidden && !liveRoleLoaded) {
    loadResearchJobs(role);
  }
}
let liveRoleLoaded = "";
async function loadResearchJobs(role) {
  if (!validResearchRole(role) || window.ALJJA_WORK24_ENABLED !== true) return;
  const data = researchData[role];
  const request = ++liveRequest;
  liveRoleLoaded = role;
  const list = $("#research-live-results");
  list.replaceChildren(element("p", "research-note", "고용24 유사 공고를 조회하고 있어요."));
  try {
    const response = await fetchJson(aljjaApi("work24/jobs?keyword=" + encodeURIComponent(data.keyword)));
    if (request !== liveRequest || validResearchRole(state.researchRole) !== role) return;
    if (!Array.isArray(response.jobs)) throw new Error("공고 형식 오류");
    const jobs = response.jobs.filter((job) => job && data.titlePattern.test(job.title || "") && safeJobUrl(job.url, "work24")).slice(0, 3);
    list.replaceChildren(element("p", "research-note", jobs.length
      ? "다른 공고의 조건이에요. 현재 공고의 보수에 자동 적용하지 않아요."
      : "조회된 공고가 없어요. 고용24에서 검색어를 바꿔 보세요."));
    jobs.forEach((job) => {
      const row = element("div", "research-job");
      const link = element("a", "inline-link", job.title || "공고 원문");
      link.href = safeJobUrl(job.url, "work24");
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      row.append(link, element("small", "", [job.company, job.location, job.salary].filter(Boolean).join(" · ") || "조건은 원문 확인"));
      list.append(row);
    });
  } catch (error) {
    if (request !== liveRequest) return;
    list.replaceChildren(element("p", "research-note", "고용24 조회에 실패했어요. 다시 조회하거나 검색 링크를 이용해 주세요."));
  }
}
$("#research-role").addEventListener("change", (event) => {
  state.researchRole = validResearchRole(event.target.value);
  liveRoleLoaded = "";
  markDirty();
  renderResearch();
});
$("#research-shortcut").addEventListener("click", () => {
  $("#research-panel").scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"});
  $("#research-panel").focus({preventScroll:true});
});
$("#research-live").addEventListener("click", () => loadResearchJobs(validResearchRole(state.researchRole)));
$("#research-apply").addEventListener("click", async () => {
  const role = validResearchRole(state.researchRole);
  const data = researchData[role];
  if (!data) return;
  const choices = [["work-days", Math.round(data.days)], ["hours-per-day", data.hours]]
    .filter(([id]) => !$("#" + id).value);
  if (!choices.length) return;
  const description = choices.map(([id, value]) => researchLabels[id] + " " + value + (id === "work-days" ? "일" : "시간")).join(", ");
  const accepted = await confirmAction("조사값을 가정으로 적용할까요?",
    "2025년 " + data.label + " 조사 평균을 참고해 " + description + "으로 가정해요. 근무일은 정수로 반올림해요. 실제 근무와 휴게시간은 직접 확인해야 해요.", "가정 적용");
  if (!accepted || role !== state.researchRole) return;
  choices.forEach(([id, value]) => {
    if ($("#" + id).value) return;
    $("#" + id).value = String(value);
    state.assumptions[id] = {role, value:String(value)};
  });
  markDirty();
  renderResearch();
  toast("빈 항목에 조사 참고값을 가정으로 적용했어요.");
});
function renderAssumptionResult() {
  const panel = $("#result-assumptions");
  const assumptions = currentAssumptions();
  panel.hidden = !assumptions.length;
  if (!assumptions.length) { panel.replaceChildren(); return; }
  const labels = assumptions.map(([id, item]) =>
    researchLabels[id] + " " + item.value + (id === "work-days" ? "일" : "시간") + " (" + researchData[item.role].label + ")");
  const link = element("a", "inline-link", "조사 출처 ↗");
  link.href = researchSource;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  panel.replaceChildren(element("span", "", "조사값 가정 포함 · " + labels.join(", ") + ". 2025년 평균을 참고했어요. "), link);
}
renderResearch();
if (state.view === "analysis" && state.step === 4) renderResult();
