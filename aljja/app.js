"use strict";

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));
const STORAGE_KEY = "aljja.records.v2";
const DRAFT_KEY = "aljja.draft.v2";
const fieldIds = ["pay-type", "pay-amount", "daily-count", "work-days", "hours-per-day", "fuel-cost", "vehicle-cost", "other-cost"];
const costFields = [
  ["유류·주행비", "fuel-cost", "fuel-none"],
  ["차량·임대·보험", "vehicle-cost", "vehicle-none"],
  ["정비·통행료·기타", "other-cost", "other-none"]
];
const examples = {
  incomplete: "[시험용 가상 공고]\n택배 배송 기사 모집\n건당 730원 지급\n근무시간 오전 6시 30분부터 오후 6시까지\n차량과 유류비 본인 부담\n배송 물량과 월 근무일 수는 별도 협의",
  complete: "[시험용 가상 계산 예시]\n건당 850원 지급\n하루 260건 기준\n월 25일 근무\n하루 총 투입시간 10시간\n유류·주행비 월 40만원\n차량 임대·보험 월 55만원\n정비·통행료 등 기타비 월 20만원\n※ 실제 채용 조건이 아닌 기능 확인용 가상 수치입니다."
};
const state = {
  view: "home", step: 1, maxStep: 1, analyzed: false, restored: false,
  lastText: "", evidence: [], recordId: null, dirty: false, assumptions: {}, researchRole: "", example: false
};
let installPrompt = null;
let toastTimer;
let dialogResolve = null;

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function aljjaApi(path) {
  return (window.ALJJA_API_BASE || ".").replace(/\/$/, "") + "/api/" + path;
}
function won(value) {
  return Math.round(value).toLocaleString("ko-KR") + "원";
}
function number(id) {
  const value = $("#" + id).value.trim();
  if (value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function amountInWon(raw, unit) {
  const value = Number(raw.replaceAll(",", ""));
  const compact = unit.replaceAll(" ", "");
  return Math.round(value * (compact.startsWith("만") ? 10000 : compact.startsWith("천") ? 1000 : 1));
}
function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 3200);
}
function readRecords() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(value) ? value.filter((item) => item && typeof item.id === "string" && item.values) : [];
  } catch (error) {
    return [];
  }
}
function writeRecords(records) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
    return true;
  } catch (error) {
    toast("기기에 기록을 저장할 수 없어요. 브라우저 저장 공간 설정을 확인해 주세요.");
    return false;
  }
}
function readValues() {
  const values = {};
  fieldIds.forEach((id) => { values[id] = $("#" + id).value; });
  costFields.forEach((entry) => { values[entry[2]] = $("#" + entry[2]).checked; });
  return values;
}
function applyValues(values) {
  fieldIds.forEach((id) => {
    const fallback = id === "pay-type" ? "unknown" : "";
    $("#" + id).value = values && values[id] != null ? String(values[id]) : fallback;
  });
  costFields.forEach((entry) => { $("#" + entry[2]).checked = Boolean(values && values[entry[2]]); });
  syncFields();
}
function syncFields() {
  const type = $("#pay-type").value;
  $("#count-field").hidden = type !== "per-delivery";
  $("#daily-count").disabled = type !== "per-delivery";
  $("#pay-label").textContent = type === "per-delivery" ? "건당 단가" : type === "monthly" ? "월 고정액" : "월 보수 또는 건당 단가";
  costFields.forEach((entry) => { $("#" + entry[1]).disabled = $("#" + entry[2]).checked; });
}
function markDirty() {
  state.dirty = true;
  updateSaveButton();
  saveDraft();
}
function clearDraft() {
  try { sessionStorage.removeItem(DRAFT_KEY); } catch (error) {}
}
function saveDraft() {
  if (!state.dirty || !state.analyzed) { clearDraft(); return; }
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
      values:readValues(), name:$("#record-name").value, step:state.step,
      maxStep:state.maxStep, recordId:state.recordId, assumptions:state.assumptions, researchRole:state.researchRole, example:state.example
    }));
  } catch (error) {}
}
function restoreDraft() {
  try {
    const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "null");
    if (!draft || !draft.values || typeof draft.values !== "object") return;
    applyValues(draft.values);
    state.assumptions = draft.assumptions || {};
    state.researchRole = draft.researchRole || "";
    state.example = draft.example === true;
    $("#record-name").value = typeof draft.name === "string" ? draft.name : "";
    state.analyzed = true;
    state.restored = true;
    state.dirty = true;
    state.maxStep = Math.max(2, Math.min(4, Number(draft.maxStep) || 2));
    state.step = Math.max(1, Math.min(state.maxStep, Number(draft.step) || 1));
    state.recordId = typeof draft.recordId === "string" ? draft.recordId : null;
    renderEvidence();
    updateSaveButton();
  } catch (error) { clearDraft(); }
}
function updateSaveButton() {
  const button = $("#save-record");
  const saved = Boolean(state.recordId && !state.dirty);
  button.disabled = saved;
  button.replaceChildren(document.createTextNode(saved ? "저장됨" : state.recordId ? "기록 업데이트" : "기록 저장"), icon("check"));
}
function updateCharCount() {
  $("#char-count").textContent = $("#job-ad").value.length.toLocaleString("ko-KR") + " / 8,000";
}
function hasDraft() {
  return Boolean($("#job-ad").value.trim() || state.analyzed || $("#record-name").value.trim());
}
function resetAnalysis(removeDraft = true) {
  if (removeDraft) clearDraft();
  $("#analysis-form").reset();
  state.step = 1;
  state.maxStep = 1;
  state.analyzed = false;
  state.restored = false;
  state.lastText = "";
  state.evidence = [];
  state.assumptions = {};
  state.researchRole = "";
  state.example = false;
  state.recordId = null;
  state.dirty = false;
  $("#ad-error").hidden = true;
  $("#import-source").hidden = true;
  $("#work24-logo").hidden = true;
  const attribution = $("#analysis-work24-attribution");
  if (attribution) attribution.hidden = true;
  $("#import-source-link").removeAttribute("href");
  $("#job-ad").removeAttribute("aria-invalid");
  syncFields();
  updateCharCount();
  renderEvidence();
  updateSaveButton();
}
function extractConditions(text) {
  const values = {};
  const evidence = [];
  const add = (label, value, quote) => evidence.push({label, value, quote: quote.trim()});
  const explicitPay = text.match(/(건당|개당|박스당|월\s*(?:급여|급|보수|수입|매출))\s*([\d,]+(?:\.\d+)?)\s*(만원|만\s*원|천\s*원|원)/);
  const shortPay = text.match(/(?:^|\n)[ \t]*(월)\s*([\d,]+(?:\.\d+)?)\s*(만원|만\s*원|천\s*원|원)/m);
  const shortLine = shortPay ? text.slice(shortPay.index).split("\n").filter(Boolean)[0] || "" : "";
  const pay = explicitPay || (shortPay && !/유류|보험|차량|정비|비용|임대|수수료|통행료/.test(shortLine) ? shortPay : null);
  if (pay) {
    const suffix = text.slice(pay.index + pay[0].length).match(/^[ \t]*(?:~|∼|～|–|—|-|부터|이상|미만)/);
    if (suffix) {
      add("보수 범위", "확정 금액 확인 필요", pay[0] + suffix[0]);
    } else {
      const per = /건당|개당|박스당/.test(pay[1]);
      const amount = amountInWon(pay[2], pay[3]);
      values["pay-type"] = per ? "per-delivery" : "monthly";
      values["pay-amount"] = amount;
      add(per ? "건당 단가" : "월 고정액", won(amount), pay[0]);
    }
  }
  const count = text.match(/(?:하루|일일|1일|일\s*평균)\s*([\d,]+)\s*(?:건|개|박스)/)
    || text.match(/([\d,]+)\s*(?:건|개|박스)\s*(?:\/\s*일|하루)/);
  if (count) {
    const value = Number(count[1].replaceAll(",", ""));
    values["daily-count"] = value;
    add("하루 배송 건수", value.toLocaleString("ko-KR") + "건", count[0]);
  }
  const days = text.match(/월\s*(?:근무일\s*)?(\d{1,2})\s*일/) || text.match(/근무일\s*(\d{1,2})\s*일/);
  if (days && Number(days[1]) > 0 && Number(days[1]) <= 31) {
    values["work-days"] = Number(days[1]);
    add("월 근무일", days[1] + "일", days[0]);
  }
  const hours = text.match(/(?:하루|일일|1일|총\s*근무시간|하루\s*총\s*투입시간)[^\d\n]{0,16}(\d+(?:\.\d+)?)\s*시간/)
    || text.match(/(\d+(?:\.\d+)?)\s*시간\s*(?:근무|\/\s*일|하루)/);
  if (hours) {
    values["hours-per-day"] = Number(hours[1]);
    add("하루 투입시간", hours[1] + "시간", hours[0]);
  }
  text.split(/\r?\n/).forEach((line) => {
    const amount = line.match(/([\d,]+(?:\.\d+)?)\s*(만원|만\s*원|천\s*원|원)/);
    if (!amount) return;
    const category = /유류|기름|주행비/.test(line) ? costFields[0]
      : /차량|임대|보험/.test(line) ? costFields[1]
      : /정비|통행료|기타비/.test(line) ? costFields[2] : null;
    if (!category) return;
    const value = amountInWon(amount[1], amount[2]);
    if (/월|매월/.test(line)) {
      values[category[1]] = value;
      add(category[0], won(value) + " / 월", line);
    } else {
      add(category[0], won(value) + " · 기간 확인", line);
    }
  });
  const interval = text.match(/((?:오전|오후)?\s*\d{1,2}(?:\s*시(?:\s*\d{1,2}\s*분)?|:\d{2}))\s*(?:부터|~|∼|～|-)\s*((?:오전|오후)?\s*\d{1,2}(?:\s*시(?:\s*\d{1,2}\s*분)?|:\d{2}))/);
  if (interval && !hours) add("공고상 시간 범위", "총 투입시간 확인 필요", interval[0]);
  const burden = text.match(/(?:차량|유류비|기름값|임대료|보험|정비)[^\n.]{0,18}(?:본인\s*부담|개인\s*부담|별도\s*부담)/);
  if (burden) add("비용 부담 문구", "부담액 확인 필요", burden[0]);
  const provided = text.match(/(?:차량|차량비)[^\n.]{0,15}(?:제공|지원|회사\s*부담)/);
  if (provided) add("차량 제공 문구", "세부 조건 확인", provided[0]);
  return {values, evidence};
}
function renderEvidence() {
  const list = $("#evidence-list");
  list.replaceChildren();
  $("#evidence-count").textContent = state.evidence.length + "개";
  if (state.restored && !state.evidence.length) {
    $("#evidence-summary").textContent = "이전에 입력한 조건을 불러왔어요. 공고 원문은 저장하지 않아요.";
  } else if (!state.evidence.length) {
    $("#evidence-summary").textContent = "자동으로 찾은 후보가 없어요. 왼쪽에서 조건을 직접 입력해 주세요.";
  } else {
    $("#evidence-summary").textContent = "공고에서 찾은 " + state.evidence.length + "개 후보예요. 원문과 비교해 주세요.";
  }
  state.evidence.forEach((item) => {
    const row = element("li");
    row.append(element("strong", "", item.label + " · " + item.value), element("small", "", "“" + item.quote + "”"));
    list.append(row);
  });
}
function analyze() {
  const text = $("#job-ad").value.trim();
  if (!text && state.restored && state.analyzed) {
    go("analysis", 2);
    return;
  }
  if (!text) {
    $("#ad-error").textContent = "공고 문구를 입력하거나 예시를 선택해 주세요.";
    $("#ad-error").hidden = false;
    $("#job-ad").setAttribute("aria-invalid", "true");
    $("#job-ad").focus();
    return;
  }
  $("#ad-error").hidden = true;
  $("#job-ad").removeAttribute("aria-invalid");
  if (!state.analyzed || text !== state.lastText) {
    const parsed = extractConditions(text);
    applyValues(parsed.values);
    state.assumptions = {};
    state.researchRole = typeof inferResearchRole === "function" ? inferResearchRole(text) : "";
    state.example = /^\[시험용 가상/.test(text);
    state.evidence = parsed.evidence;
    state.lastText = text;
    state.restored = false;
    state.analyzed = true;
    state.maxStep = 2;
    markDirty();
  }
  renderEvidence();
  $("#evidence-box").open = !window.matchMedia("(max-width: 600px)").matches;
  go("analysis", 2);
}
function calculateValues(values) {
  const numeric = (id) => {
    const raw = values[id];
    if (raw == null || String(raw).trim() === "") return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const type = values["pay-type"];
  const amount = numeric("pay-amount");
  const count = numeric("daily-count");
  const days = numeric("work-days");
  const hours = numeric("hours-per-day");
  let gross = null;
  if (type === "monthly" && amount !== null && amount > 0) gross = amount;
  if (type === "per-delivery" && amount !== null && amount > 0 && count !== null && count > 0 && days !== null && days > 0) {
    gross = amount * count * days;
  }
  const costs = costFields.map((entry) => values[entry[2]] ? 0 : numeric(entry[1]));
  const total = costs.every((value) => value !== null && value >= 0) ? costs.reduce((sum, value) => sum + value, 0) : null;
  const balance = gross !== null && total !== null ? gross - total : null;
  const hourly = balance !== null && days > 0 && hours > 0 ? Math.round(balance / (days * hours)) : null;
  return {gross, total, balance, hourly, type, amount, count, days, hours, costs};
}
function questionsFor(result) {
  const questions = [];
  if (result.type === "unknown") questions.push("보수는 월 고정액인가요, 배송 건수에 따른 매출인가요?");
  if (result.amount === null) questions.push("지급 단가나 월 보수는 얼마인가요?");
  if (result.type === "per-delivery" && result.count === null) questions.push("하루 평균 배송 건수와 최소 보장 물량은 얼마인가요?");
  if (result.days === null) questions.push("월 근무일과 휴무일은 어떻게 정해지나요?");
  if (result.hours === null) questions.push("상차와 대기를 포함한 하루 총 투입시간은 얼마인가요?");
  result.costs.forEach((value, index) => {
    if (value === null) questions.push(costFields[index][0] + "은 누가 부담하며 월 예상액은 얼마인가요?");
  });
  if (result.type !== "unknown" && result.amount !== null) questions.push("표시된 금액은 세전 급여인가요, 수수료와 공제 전 매출인가요?");
  if (!questions.length) questions.push("계약서의 보수, 물량, 비용 조건이 공고와 같은지 확인하세요.");
  return questions.slice(0, 5);
}
function renderResult() {
  const result = calculateValues(readValues());
  $("#result-example").hidden = !state.example;
  $("#result-number").textContent = result.balance === null ? "계산 보류" : won(result.balance);
  $("#result-explainer").textContent = result.balance === null
    ? "보수나 비용에 필요한 값이 남아 있어요. 아래 질문을 확인해 주세요."
    : Object.keys(state.assumptions || {}).length
      ? "조사 참고값을 포함한 입력 조건에서 직접 부담하는 비용을 뺀 추정치예요."
      : "입력한 월 보수에서 직접 부담하는 비용을 뺀 세금 전 추정치예요.";
  $("#gross-output").textContent = result.gross === null ? "미확인" : won(result.gross);
  $("#cost-output").textContent = result.total === null ? "미확인" : won(result.total);
  $("#hourly-output").textContent = result.hourly === null ? "근무일과 시간 필요" : won(result.hourly) + " / 시간";
  const list = $("#question-list");
  list.replaceChildren(...questionsFor(result).map((question) => element("li", "", question)));
  if (typeof renderAssumptionResult === "function") renderAssumptionResult();
  updateSaveButton();
}
function validateStep(step) {
  const panel = $('[data-panel="' + step + '"]');
  return Array.from(panel.querySelectorAll("input, select, textarea")).find((input) => !input.disabled && !input.checkValidity());
}
function validateBeforeStep(step) {
  for (let previous = 2; previous < step; previous += 1) {
    const invalid = validateStep(previous);
    if (invalid) {
      go("analysis", previous);
      setTimeout(() => invalid.reportValidity(), 0);
      return false;
    }
  }
  return true;
}
function go(view, step) {
  const hash = view === "analysis" ? "#/analysis/" + (step || 1) : "#/" + view;
  if (location.hash === hash) renderRoute();
  else location.hash = hash;
}
function renderRoute() {
  const listing = location.hash.match(/^#\/listing\/(coupang|work24|public)\/([a-z0-9]{1,30})$/i);
  const match = listing ? [location.hash, "listing"] : location.hash.match(/^#\/(home|saved|jobs|analysis|compare|history|guide)(?:\/([1-4]))?$/);
  const view = match ? match[1] : "home";
  let step = match && match[2] ? Number(match[2]) : 1;
  if (!match) history.replaceState(null, "", "#/home");
  if (view === "analysis" && step > state.maxStep) {
    step = state.maxStep;
    history.replaceState(null, "", "#/analysis/" + step);
  }
  if (view === "analysis" && step > 2) {
    for (let previous = 2; previous < step; previous += 1) {
      const invalid = validateStep(previous);
      if (invalid) {
        step = previous;
        history.replaceState(null, "", "#/analysis/" + step);
        setTimeout(() => invalid.reportValidity(), 0);
        break;
      }
    }
  }
  state.view = view;
  if (view === "analysis") state.step = step;
  $$(".view").forEach((section) => { section.hidden = section.id !== "view-" + view; });
  const names = {home:"공고 둘러보기", saved:"찜한 공고", listing:"공고 상세", jobs:"출처별 검색", analysis:"공고 분석", compare:"비교함", history:"저장한 분석", guide:"사용 안내"};
  $("#breadcrumb-current").textContent = names[view];
  $$("[data-nav]").forEach((link) => {
    if (link.dataset.nav === (view === "listing" ? "home" : view)) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (view === "analysis") {
    $$("[data-panel]").forEach((panel) => { panel.hidden = Number(panel.dataset.panel) !== step; });
    $$("[data-step]").forEach((button) => {
      const n = Number(button.dataset.step);
      button.disabled = n > state.maxStep;
      button.classList.toggle("completed", n < step);
      if (n === step) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    });
    if (step === 2 && typeof renderResearch === "function") renderResearch();
    if (step === 4) renderResult();
  }
  $("#restored-note").hidden = !state.restored;
  if (view === "home" || view === "history") renderRecords();
  if (view === "compare" && typeof renderCompare === "function") renderCompare();
  if (typeof renderMarketRoute === "function") renderMarketRoute(view);
  saveDraft();
  window.scrollTo({top:0, behavior:"auto"});
}
function emptyState() {
  const empty = element("div", "empty-state");
  const badge = element("span", "empty-icon");
  badge.append(icon("history"));
  const button = element("button", "text-action", "분석 시작하기");
  button.type = "button";
  button.dataset.start = "true";
  empty.append(badge, element("strong", "", "저장된 분석이 없어요"), element("p", "", "공고를 분석하고 결과를 저장해 보세요."), button);
  return empty;
}
function dateText(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "날짜 확인 필요" : new Intl.DateTimeFormat("ko-KR", {year:"numeric", month:"short", day:"numeric"}).format(date);
}
function recordRow(record, compact) {
  const row = element("div", "record-row");
  const open = element("button", "record-open");
  open.type = "button";
  open.dataset.open = record.id;
  const badge = element("span", "record-icon");
  badge.append(icon("analysis"));
  const text = element("span", "record-text");
  const hasAssumptions = Object.entries(record.assumptions || {}).some(([id, item]) =>
    item && String(item.value) === String(record.values[id]));
  text.append(element("strong", "", record.name || "배송 일자리 분석"),
    element("small", "", dateText(record.updatedAt) + (hasAssumptions ? " · 조사값 가정 포함" : "") + (record.example ? " · 가상 예시" : "")));
  open.append(badge, text);
  const result = calculateValues(record.values);
  row.append(open, element("span", "record-value", result.balance === null ? "계산 보류" : won(result.balance)));
  if (!compact) {
    const remove = element("button", "icon-button delete-record");
    remove.type = "button";
    remove.dataset.delete = record.id;
    remove.setAttribute("aria-label", (record.name || "배송 일자리 분석") + " 기록 삭제");
    remove.append(icon("trash"));
    row.append(remove);
  }
  return row;
}
function renderRecords() {
  const records = readRecords().sort((a,b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  [["#recent-list", records.slice(0,3), true], ["#history-list", records, false]].forEach(([selector, items, compact]) => {
    const list = $(selector);
    list.replaceChildren(...(items.length ? items.map((record) => recordRow(record, compact)) : [emptyState()]));
  });
  $("#record-count").textContent = records.length + "개 기록";
  $("#resume-draft").hidden = !(hasDraft() && state.dirty);
}
function confirmAction(title, message, label) {
  const dialog = $("#confirm-dialog");
  if (typeof dialog.showModal !== "function") return Promise.resolve(window.confirm(message));
  $("#dialog-title").textContent = title;
  $("#dialog-message").textContent = message;
  $("#dialog-confirm").textContent = label || "확인";
  return new Promise((resolve) => {
    dialogResolve = resolve;
    dialog.showModal();
  });
}
function closeDialog(answer) {
  const resolve = dialogResolve;
  dialogResolve = null;
  $("#confirm-dialog").close();
  if (resolve) resolve(answer);
}
async function startNew() {
  if (hasDraft() && state.dirty) {
    const accepted = await confirmAction("새 분석을 시작할까요?", "현재 저장하지 않은 입력 내용이 지워져요.", "새로 시작");
    if (!accepted) return;
  }
  resetAnalysis();
  go("analysis", 1);
}
async function loadExample(type) {
  if (hasDraft() && state.dirty) {
    const accepted = await confirmAction("예시를 불러올까요?", "현재 입력한 공고 문구와 조건이 바뀌어요.", "예시 불러오기");
    if (!accepted) return;
  }
  resetAnalysis();
  $("#job-ad").value = examples[type];
  markDirty();
  updateCharCount();
  $("#job-ad").focus();
}
function saveRecord() {
  const records = readRecords();
  const now = new Date().toISOString();
  const id = state.recordId || (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(36).slice(2));
  const existing = records.find((record) => record.id === id);
  const record = {
    id, name:$("#record-name").value.trim() || "배송 일자리 분석",
    createdAt:existing ? existing.createdAt : now, updatedAt:now, values:readValues(),
    assumptions:state.assumptions, researchRole:state.researchRole, example:state.example
  };
  const next = records.filter((item) => item.id !== id);
  next.unshift(record);
  if (!writeRecords(next)) return;
  state.recordId = id;
  state.dirty = false;
  clearDraft();
  $("#record-name").value = record.name;
  updateSaveButton();
  renderRecords();
  toast("분석 기록을 이 기기에 저장했어요.");
}
async function openRecord(id) {
  const record = readRecords().find((item) => item.id === id);
  if (!record) { renderRecords(); toast("기록을 찾을 수 없어요."); return; }
  if (hasDraft() && state.dirty) {
    const accepted = await confirmAction("저장한 기록을 열까요?", "현재 저장하지 않은 입력 내용이 바뀌어요.", "기록 열기");
    if (!accepted) return;
  }
  resetAnalysis();
  applyValues(record.values);
  state.assumptions = record.assumptions || {};
  state.researchRole = record.researchRole || "";
  state.example = record.example === true;
  $("#record-name").value = record.name || "";
  state.analyzed = true;
  state.restored = true;
  state.maxStep = 4;
  state.recordId = id;
  state.dirty = false;
  renderEvidence();
  go("analysis", 4);
}
async function deleteRecord(id) {
  const record = readRecords().find((item) => item.id === id);
  if (!record) return;
  const accepted = await confirmAction("기록을 삭제할까요?", "이 기기에 저장된 기록을 삭제해요.", "삭제");
  if (!accepted) return;
  if (!writeRecords(readRecords().filter((item) => item.id !== id))) return;
  if (state.recordId === id) { state.recordId = null; state.dirty = true; updateSaveButton(); }
  renderRecords();
  toast("기록을 삭제했어요.");
}

$("#analysis-form").addEventListener("submit", (event) => event.preventDefault());
$("#job-ad").addEventListener("input", () => {
  if ($("#job-ad").value.trim() !== state.lastText) {
    state.analyzed = false;
    state.restored = false;
    state.maxStep = 1;
  }
  $("#ad-error").hidden = true;
  $("#job-ad").removeAttribute("aria-invalid");
  updateCharCount();
  markDirty();
});
fieldIds.forEach((id) => {
  $("#" + id).addEventListener("input", () => {
    delete state.assumptions[id];
    syncFields();
    markDirty();
    if (typeof renderResearch === "function") renderResearch();
  });
});
costFields.forEach((entry) => {
  $("#" + entry[2]).addEventListener("change", () => { syncFields(); markDirty(); });
});
$("#record-name").addEventListener("input", markDirty);
$("#analyze-button").addEventListener("click", analyze);
$("#calculate-button").addEventListener("click", () => {
  if (!validateBeforeStep(4)) return;
  state.maxStep = 4;
  go("analysis", 4);
});
$("#save-record").addEventListener("click", saveRecord);
$("#start-new").addEventListener("click", startNew);
$("#resume-draft").addEventListener("click", (event) => {
  event.preventDefault();
  go("analysis", Math.min(state.step, state.maxStep));
});
$("#dialog-confirm").addEventListener("click", () => closeDialog(true));
$("#dialog-cancel").addEventListener("click", () => closeDialog(false));
$("#dialog-close").addEventListener("click", () => closeDialog(false));
$("#confirm-dialog").addEventListener("cancel", (event) => { event.preventDefault(); closeDialog(false); });
$(".skip-link").addEventListener("click", (event) => {
  event.preventDefault();
  $("#main").focus();
});

document.addEventListener("click", (event) => {
  const target = event.target.closest("button, a");
  if (!target) return;
  if (target.dataset.nav === "analysis") {
    event.preventDefault();
    go("analysis", Math.min(state.step, state.maxStep));
  } else if (target.dataset.example) {
    loadExample(target.dataset.example);
  } else if (target.dataset.start) {
    startNew();
  } else if (target.dataset.open) {
    openRecord(target.dataset.open);
  } else if (target.dataset.delete) {
    deleteRecord(target.dataset.delete);
  } else if (target.dataset.back) {
    go("analysis", Number(target.dataset.back));
  } else if (target.dataset.next) {
    const next = Number(target.dataset.next);
    if (validateBeforeStep(next)) {
      state.maxStep = Math.max(state.maxStep, next);
      go("analysis", next);
    }
  } else if (target.dataset.step) {
    const step = Number(target.dataset.step);
    if (step <= state.maxStep && validateBeforeStep(step)) go("analysis", step);
  }
});
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
});
window.addEventListener("appinstalled", () => {
  installPrompt = null;
  toast("알짜 앱을 설치했어요.");
});
$("#install-button").addEventListener("click", async () => {
  if (installPrompt) {
    const prompt = installPrompt;
    installPrompt = null;
    await prompt.prompt();
    return;
  }
  go("guide");
  toast("앱처럼 사용하기에서 설치 방법을 확인하세요.");
});
window.addEventListener("hashchange", () => {
  renderRoute();
  $("#main").focus({preventScroll:true});
});
window.addEventListener("storage", (event) => { if (event.key === STORAGE_KEY) renderRecords(); });
window.addEventListener("beforeunload", (event) => {
  if (state.dirty && !state.analyzed && $("#job-ad").value.trim()) {
    event.preventDefault();
    event.returnValue = "";
  }
});
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => { navigator.serviceWorker.register("./sw.js?v=20").catch(() => {}); });
}
if (window.matchMedia("(display-mode: standalone)").matches || navigator.standalone) $("#install-button").hidden = true;
resetAnalysis(false);
restoreDraft();
renderRoute();

