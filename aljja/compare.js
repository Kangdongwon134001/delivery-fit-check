"use strict";

const COMPARE_KEY = "aljja.compare.v1";
const compareFields = ["pay-type", "pay-amount", "daily-count", "work-days", "hours-per-day", "fuel-cost", "vehicle-cost", "other-cost"];
const compareCosts = ["fuel-cost", "vehicle-cost", "other-cost"];
const compareLabels = {
  "pay-type":"보수 지급 방식", "pay-amount":"보수 금액", "daily-count":"하루 배송 건수",
  "work-days":"월 근무일", "hours-per-day":"하루 투입시간",
  "fuel-cost":"월 유류·주행비", "vehicle-cost":"월 차량·보험비", "other-cost":"월 정비·기타비"
};
function emptyCompareCard() {
  return {name:"", source:"", values:Object.fromEntries(compareFields.map((id) => [id, id === "pay-type" ? "unknown" : ""])), assumed:{}, example:false, fuel:{product:"B027", km:"", efficiency:"", price:"", date:"", source:""}};
}
function cleanCompareCard(raw) {
  const card = emptyCompareCard();
  if (!raw || typeof raw !== "object") return card;
  card.name = typeof raw.name === "string" ? raw.name.slice(0, 40) : "";
  card.source = typeof raw.source === "string" ? raw.source.slice(0, 1000) : "";
  compareFields.forEach((id) => {
    const value = raw.values && raw.values[id];
    if (id === "pay-type") card.values[id] = ["monthly", "per-delivery"].includes(value) ? value : "unknown";
    else if (value != null && String(value).length <= 16 && /^\d+(?:\.\d+)?$/.test(String(value))) card.values[id] = String(value);
    if (raw.assumed && (raw.assumed[id] === true ||
        (raw.assumed[id] && String(raw.assumed[id].value) === card.values[id]))) card.assumed[id] = true;
  });
  card.example = raw.example === true;
  if (raw.fuel && typeof raw.fuel === "object") {
    if (["B027", "D047", "K015"].includes(raw.fuel.product)) card.fuel.product = raw.fuel.product;
    ["km", "efficiency", "price"].forEach((key) => {
      const value = String(raw.fuel[key] ?? "");
      if (/^\d{1,8}(?:\.\d{1,2})?$/.test(value)) card.fuel[key] = value;
    });
    if (/^\d{8}$/.test(raw.fuel.date || "")) card.fuel.date = raw.fuel.date;
    if (["live", "snapshot"].includes(raw.fuel.source)) card.fuel.source = raw.fuel.source;
  }
  return card;
}
function emptyComparison() {
  return {cards:[emptyCompareCard(), emptyCompareCard()], sharedCosts:false};
}
function readComparison() {
  try {
    const saved = JSON.parse(localStorage.getItem(COMPARE_KEY) || "null");
    if (saved && Array.isArray(saved.cards) && saved.cards.length === 2) {
      return {cards:saved.cards.map(cleanCompareCard), sharedCosts:saved.sharedCosts === true};
    }
  } catch (error) {}
  return emptyComparison();
}
let comparison = readComparison();
let compareTexts = ["", ""];
let compareEvidence = [[], []];

function persistComparison() {
  try { localStorage.setItem(COMPARE_KEY, JSON.stringify(comparison)); }
  catch (error) { toast("이 기기에 비교 조건을 저장하지 못했어요."); }
}
function compareOccupied(index) {
  const card = comparison.cards[index];
  return Boolean(card.name || card.source || compareTexts[index] || card.example ||
    compareFields.some((id) => card.values[id] && card.values[id] !== "unknown"));
}
function compareHasValues(index) {
  return compareFields.some((id) => comparison.cards[index].values[id] && comparison.cards[index].values[id] !== "unknown");
}
function compareValues(index) {
  const values = {...comparison.cards[index].values};
  if (index === 1 && comparison.sharedCosts) {
    compareCosts.forEach((id) => { values[id] = comparison.cards[0].values[id]; });
  }
  return values;
}
function compareNumber(values, id, min, max = Infinity, integer = false) {
  const raw = values[id];
  if (raw === "" || raw == null) return null;
  const number = Number(raw);
  return Number.isFinite(number) && number >= min && number <= max && (!integer || Number.isInteger(number)) ? number : null;
}
function evaluateComparison(index) {
  const values = compareValues(index);
  const type = values["pay-type"];
  const amount = compareNumber(values, "pay-amount", 1, 1000000000, true);
  const count = compareNumber(values, "daily-count", 1, Infinity, true);
  const days = compareNumber(values, "work-days", 1, 31, true);
  const hours = compareNumber(values, "hours-per-day", 0.5, 24);
  const costs = compareCosts.map((id) => compareNumber(values, id, 0, 1000000000, true));
  const gross = type === "monthly" ? amount : type === "per-delivery" && amount !== null && count !== null && days !== null
    ? amount * count * days : null;
  const total = costs.every((value) => value !== null) ? costs.reduce((sum, value) => sum + value, 0) : null;
  const balance = gross !== null && total !== null ? gross - total : null;
  const hourly = balance !== null && days !== null && hours !== null ? balance / (days * hours) : null;
  const missing = [];
  if (!["monthly", "per-delivery"].includes(type)) missing.push("보수 지급 방식");
  if (amount === null) missing.push("보수 금액");
  if (type === "per-delivery" && count === null) missing.push("하루 배송 건수");
  if (days === null) missing.push("월 근무일");
  if (hours === null) missing.push("하루 투입시간");
  costs.forEach((value, index) => { if (value === null) missing.push(compareLabels[compareCosts[index]]); });
  const assumed = Object.keys(comparison.cards[index].assumed).length > 0 ||
    (index === 1 && comparison.sharedCosts && compareCosts.some((id) => comparison.cards[0].assumed[id]));
  return {gross, total, balance, hourly, days, hours, missing, assumed};
}
function compareName(index) {
  return comparison.cards[index].name.trim() || "공고 " + (index === 0 ? "A" : "B");
}
function safeCompareSource(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch (error) { return ""; }
}
function comparisonTarget(results) {
  const reference = results[0];
  const candidate = results[1];
  const values = compareValues(1);
  const type = values["pay-type"];
  if (reference.hourly === null || candidate.total === null || candidate.days === null || candidate.hours === null) return null;
  const required = Math.max(0, reference.hourly * candidate.days * candidate.hours + candidate.total);
  if (type === "monthly") return {amount:Math.ceil(required), unit:"월 보수"};
  const count = compareNumber(values, "daily-count", 1, Infinity, true);
  if (type === "per-delivery" && count !== null) return {amount:Math.ceil(required / (count * candidate.days)), unit:"건당 단가"};
  return null;
}
function renderCompareResult() {
  const root = $("#compare-result");
  const results = [evaluateComparison(0), evaluateComparison(1)];
  const table = element("table", "compare-table");
  const head = element("thead");
  const headRow = element("tr");
  ["항목", compareName(0), compareName(1)].forEach((name, index) => {
    const cell = element("th", "", name); cell.scope = "col";
    const source = index ? safeCompareSource(comparison.cards[index - 1].source) : "";
    if (source) {
      const link = element("a", "inline-link compare-source-link", "원문 ↗");
      link.href = source; link.target = "_blank"; link.rel = "noopener noreferrer"; cell.append(link);
    }
    headRow.append(cell);
  });
  head.append(headRow);
  const body = element("tbody");
  const metrics = [["월 보수", "gross"], ["월 부담 비용", "total"], ["월 잔액", "balance"], ["시간당 잔액", "hourly"]];
  metrics.forEach(([label, key]) => {
    const row = element("tr", key === "hourly" ? "compare-highlight" : "");
    const title = element("th", "", label); title.scope = "row"; row.append(title);
    results.forEach((result) => row.append(element("td", "", result[key] === null ? "미확인" : won(result[key]))));
    body.append(row);
  });
  table.append(head, body);
  let message = "두 공고의 시간당 잔액이 계산되면 차이를 보여 드려요.";
  if (results.every((result) => result.hourly !== null)) {
    const difference = Math.round(results[0].hourly) - Math.round(results[1].hourly);
    message = difference === 0 ? "입력 기준 시간당 잔액이 같아요."
      : compareName(difference > 0 ? 0 : 1) + "의 시간당 잔액이 " + won(Math.abs(difference)) + " 높아요.";
  }
  const note = element("p", "compare-insight", message);
  const flags = [];
  if (results.some((result) => result.assumed)) flags.push("조사값 가정 포함");
  if (comparison.cards.some((card) => card.example)) flags.push("가상 예시 포함");
  if (comparison.sharedCosts) flags.push("B 비용은 A와 동일하게 설정");
  const questions = element("div", "compare-questions");
  results.forEach((result, index) => {
    if (result.missing.length) questions.append(element("p", "", compareName(index) + " 확인 필요 · " + result.missing.join(", ")));
  });
  const complete = results.every((result) => result.hourly !== null);
  if (complete) root.replaceChildren(table, note);
  else {
    const details = element("details", "compare-edit");
    details.append(element("summary", "", "현재 확인된 조건 보기"), table);
    if (questions.childElementCount) details.append(questions);
    root.replaceChildren(note, details);
  }
  if (flags.length) root.append(element("p", "research-note", flags.join(" · ")));
  if (results.some((result) => result.assumed)) {
    const link = element("a", "inline-link", "2025년 조사 출처 ↗");
    link.href = researchSource; link.target = "_blank"; link.rel = "noopener noreferrer";
    root.append(link);
  }
  const target = comparisonTarget(results);
  if (target) {
    const threshold = element("div", "compare-target");
    threshold.append(element("strong", "", compareName(0) + " 수준을 맞추려면"),
      element("p", "", compareName(1) + "의 " + target.unit + "가 최소 " + won(target.amount) + " 필요해요."),
      element("small", "", "두 번째 공고의 입력 근무시간과 월 비용을 기준으로 계산했어요."));
    root.append(threshold);
  }
  if (complete && questions.childElementCount) root.append(questions);
}
function replaceCompareCard(index, card) {
  comparison.cards[index] = cleanCompareCard(card);
  if (index === 1) comparison.sharedCosts = false;
  compareEvidence[index] = [];
  persistComparison();
}
function cardFromValues(values, name, assumed = {}) {
  const card = emptyCompareCard();
  card.name = name || "";
  compareFields.forEach((id) => {
    if (values[id] != null) card.values[id] = String(values[id]);
    const cost = costFields.find((entry) => entry[1] === id);
    if (cost && values[cost[2]]) card.values[id] = "0";
    if (assumed[id] && String(assumed[id].value) === card.values[id]) card.assumed[id] = true;
  });
  return card;
}
function compareInput(index, id, label, options = {}) {
  const card = comparison.cards[index];
  const wrap = element("div", "compare-field");
  const inputId = "compare-" + index + "-" + id;
  const title = element("label", "", label);
  title.htmlFor = inputId;
  const input = options.choices ? element("select") : element("input");
  input.id = inputId;
  if (options.choices) {
    options.choices.forEach(([value, text]) => {
      const option = element("option", "", text); option.value = value; input.append(option);
    });
  } else {
    input.type = options.type || "number";
    if (input.type === "number") {
      input.min = String(options.min ?? 0);
      input.step = options.step || "1";
      if (options.max != null) input.max = String(options.max);
      input.inputMode = options.step === "0.1" ? "decimal" : "numeric";
    }
    if (options.maxLength) input.maxLength = options.maxLength;
    input.placeholder = options.placeholder || "";
  }
  input.value = id === "name" || id === "source" ? card[id] : card.values[id];
  input.addEventListener("input", () => {
    if (id === "name" || id === "source") card[id] = input.value;
    else {
      card.values[id] = input.value;
      delete card.assumed[id];
      renderCompareAssumption(index);
    }
    if (id === "pay-type") {
      $("#" + "compare-" + index + "-count-wrap").hidden = input.value !== "per-delivery";
    }
    if (id === "source") {
      const link = $("#compare-source-" + index);
      const url = safeCompareSource(input.value);
      link.hidden = !url;
      if (url) link.href = url; else link.removeAttribute("href");
      renderCompareAttribution(index);
    }
    persistComparison();
    renderCompareResult();
  });
  wrap.append(title, input);
  return wrap;
}
function compareCardView(index) {
  const card = comparison.cards[index];
  const section = element("section", "surface compare-card");
  const heading = element("div", "compare-card-heading");
    heading.append(element("span", "compare-letter", index === 0 ? "A" : "B"),
      element("h2", "", card.name || (index === 0 ? "첫 번째 공고" : "두 번째 공고")));
  if (card.example) heading.append(element("span", "research-tag", "가상 예시"));
  section.append(heading, compareInput(index, "name", "공고 이름", {type:"text", maxLength:40, placeholder:"예를 들어 김포 택배 노선"}));
  const source = compareInput(index, "source", "원문 링크 (선택)", {type:"url", maxLength:1000, placeholder:"https://"});
  const sourceLink = element("a", "inline-link", "원문 열기 ↗");
  sourceLink.id = "compare-source-" + index;
  sourceLink.target = "_blank"; sourceLink.rel = "noopener noreferrer";
  const url = safeCompareSource(card.source);
  sourceLink.hidden = !url;
  if (url) sourceLink.href = url;
  source.append(sourceLink);
  section.append(source);
  const attribution = element("div"); attribution.id = "compare-attribution-" + index;
  section.append(attribution);
  const importBox = element("details", "compare-import");
  importBox.open = !compareHasValues(index);
  importBox.append(element("summary", "", "공고 문구 또는 저장 기록에서 가져오기"));
  const textarea = element("textarea");
  textarea.rows = 4; textarea.maxLength = 8000; textarea.value = compareTexts[index];
  textarea.setAttribute("aria-label", (index === 0 ? "A" : "B") + " 공고 문구");
  textarea.placeholder = "보수와 근무 조건이 적힌 문구를 붙여 넣으세요.";
  textarea.addEventListener("input", () => { compareTexts[index] = textarea.value; });
  const parse = element("button", "outline-button", "문구에서 조건 읽기");
  parse.type = "button";
  parse.addEventListener("click", async () => {
    if (!textarea.value.trim()) { toast("공고 문구를 먼저 입력해 주세요."); return; }
    const parsed = extractConditions(textarea.value);
    if (!Object.keys(parsed.values).length) { toast("인식한 값이 없어요. 아래 조건을 직접 입력해 주세요."); return; }
    if (compareHasValues(index)) {
      const accepted = await confirmAction("공고 조건을 바꿀까요?", "이 공고의 기존 조건이 추출한 값으로 바뀌어요.", "조건 가져오기");
      if (!accepted) return;
    }
    const updated = cardFromValues(parsed.values, card.name);
    updated.source = card.source;
    updated.example = /^\[시험용 가상/.test(textarea.value.trim());
    replaceCompareCard(index, updated);
    compareEvidence[index] = parsed.evidence;
    renderCompare();
    toast("찾은 조건을 가져왔어요. 빠진 값은 확인해 주세요.");
  });
  importBox.append(textarea, parse);
  const records = readRecords();
  if (records.length) {
    const select = element("select");
    select.setAttribute("aria-label", "가져올 저장 기록");
    const placeholder = element("option", "", "저장한 기록 선택"); placeholder.value = ""; select.append(placeholder);
    records.forEach((record) => { const option = element("option", "", record.name); option.value = record.id; select.append(option); });
    select.addEventListener("change", async () => {
      const record = records.find((item) => item.id === select.value);
      if (!record) return;
      if (compareOccupied(index) && !await confirmAction("저장 기록을 가져올까요?", "이 공고의 기존 조건이 바뀌어요.", "기록 가져오기")) {
        select.value = ""; return;
      }
      const imported = cardFromValues(record.values, record.name, record.assumptions);
      imported.example = record.example === true;
      replaceCompareCard(index, imported);
      compareTexts[index] = "";
      renderCompare();
    });
    importBox.append(select);
  }
  section.append(importBox);
  if (compareEvidence[index].length) {
    const evidence = element("details", "compare-import");
    evidence.append(element("summary", "", "문구에서 찾은 근거"));
    compareEvidence[index].forEach((item) => evidence.append(element("p", "research-note", item.label + " · " + item.quote)));
    section.append(evidence);
  }
  const grid = element("div", "compare-field-grid");
  grid.append(compareInput(index, "pay-type", "보수 지급 방식", {choices:[["unknown","확인 필요"],["monthly","월 고정액"],["per-delivery","건당 지급"]]}));
  grid.append(compareInput(index, "pay-amount", "보수 금액 (원)", {min:1, placeholder:"월액 또는 건당 단가"}));
  const count = compareInput(index, "daily-count", "하루 배송 건수", {min:1});
  count.id = "compare-" + index + "-count-wrap"; count.hidden = card.values["pay-type"] !== "per-delivery";
  grid.append(count, compareInput(index, "work-days", "월 근무일", {min:1, max:31}),
    compareInput(index, "hours-per-day", "하루 투입시간", {min:0.5, max:24, step:"0.1"}));
  section.append(grid);
  if (index === 1) {
    const shared = element("label", "check-label compare-shared");
    const checkbox = element("input"); checkbox.type = "checkbox"; checkbox.id = "compare-shared"; checkbox.checked = comparison.sharedCosts;
    checkbox.addEventListener("change", () => {
      comparison.sharedCosts = checkbox.checked;
      persistComparison(); renderCompare(); $("#compare-shared").focus({preventScroll:true});
    });
    shared.append(checkbox, document.createTextNode("A와 같은 비용 사용"));
    section.append(shared);
  }
  if (index !== 1 || !comparison.sharedCosts) {
    const costs = element("div", "compare-field-grid compare-costs");
    costs.append(element("p", "research-note", "월 본인 부담액을 입력하세요. 부담이 없다고 확인한 항목은 0원이에요."));
    compareCosts.forEach((id) => costs.append(compareInput(index, id, compareLabels[id] + " (원)")));
    section.append(costs);
    section.append(compareFuelView(index));
  }
  const assumption = element("p", "research-note");
  assumption.id = "compare-assumption-" + index;
  section.append(assumption);
  const resultButton = element("button", "outline-button", "비교 결과 보기");
  resultButton.type = "button";
  resultButton.addEventListener("click", () => {
    $("#compare-summary").scrollIntoView({behavior:"auto"});
    $("#compare-summary").focus({preventScroll:true});
  });
    section.append(resultButton);
    const editable = element("details", "compare-edit");
    editable.append(element("summary", "", compareOccupied(index) ? "조건 확인 · 수정" : "직접 입력하기"));
    Array.from(section.children).slice(1).forEach((child) => editable.append(child));
    if (url) {
      const original = element("a", "inline-link compare-browse", "채용 원문 보기 ↗");
      original.href = url; original.target = "_blank"; original.rel = "noopener noreferrer";
      section.append(original);
    }
    if (!compareOccupied(index)) {
      const browse = element("a", "market-primary compare-browse", "공고에서 고르기");
      browse.href = "#/home"; section.append(browse);
    } else if (evaluateComparison(index).missing.length) {
      section.append(element("p", "compare-missing", "비교에 필요한 조건을 확인해 주세요."));
    }
    section.append(editable);
  return section;
}
function compareFuelView(index) {
  const card = comparison.cards[index];
  const fuel = card.fuel;
  const box = element("details", "compare-import fuel-calculator");
  box.append(element("summary", "", "월 유류비 계산기"));
  box.append(element("p", "research-note", "월 주행거리와 차량 연비를 입력하면 유류비를 계산해요."));
  const grid = element("div", "fuel-grid");
  const fields = {};
  function field(key, label, choices, placeholder) {
    const wrap = element("label", "compare-field", label);
    const input = element(choices ? "select" : "input");
    input.id = "fuel-" + index + "-" + key;
    if (choices) choices.forEach(([value, text]) => {
      const option = element("option", "", text); option.value = value; input.append(option);
    });
    else {
      input.type = "number"; input.min = "0"; input.step = "0.01"; input.inputMode = "decimal";
      input.placeholder = placeholder;
    }
    input.value = fuel[key];
    input.addEventListener("input", () => {
      fuel[key] = input.value;
      if (key === "product" || key === "price") {
        fuel.date = "";
        fuel.source = "";
        if (key === "product") { fuel.price = ""; fields.price.value = ""; }
      }
      persistComparison(); update();
    });
    fields[key] = input; wrap.append(input); grid.append(wrap);
  }
  field("product", "유종", [["B027", "휘발유"], ["D047", "경유"], ["K015", "자동차용 LPG"]]);
  field("km", "월 주행거리 (km)", null, "예: 2500");
  field("efficiency", "연비 (km/L)", null, "예: 10");
  field("price", "단가 (원/L)", null, "직접 입력");
  const priceNote = element("p", "research-note");
  const result = element("p", "fuel-result");
  const apply = element("button", "outline-button", "월 유류비에 반영"); apply.type = "button";
  function estimate() {
    const km = Number(fuel.km), efficiency = Number(fuel.efficiency), price = Number(fuel.price);
    if (!(km > 0 && efficiency > 0 && price > 0 && km <= 1000000 && efficiency <= 1000 && price < 10000)) return null;
    const value = Math.round(km / efficiency * price);
    return Number.isSafeInteger(value) && value <= 1000000000 ? value : null;
  }
  function update() {
    const value = estimate();
    result.textContent = value === null ? "입력 후 예상 유류비가 표시돼요." : "월 예상 유류비 " + won(value);
    priceNote.textContent = fuel.date ? "한국석유공사 오피넷 전국 평균 · " + fuel.date.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1.$2.$3") + " 기준" + (fuel.source === "snapshot" ? " · 게시 자료" : "") : "단가는 직접 입력할 수 있어요.";
    apply.disabled = value === null;
  }
  box.append(grid);
  {
    const live = window.ALJJA_OPINET_ENABLED === true;
    const fetchPrice = element("button", "outline-button", live ? "오피넷 평균가 조회" : "게시된 평균가 불러오기"); fetchPrice.type = "button";
    fetchPrice.addEventListener("click", async () => {
      fetchPrice.disabled = true;
      const product = fuel.product;
      try {
        const data = await fetchJson(live ? aljjaApi("opinet/prices") : "./fuel-prices.json");
        const item = data.prices && data.prices[product];
        if (!item || !Number.isFinite(item.price) || !/^\d{8}$/.test(item.date)) throw new Error("가격 형식 오류");
        if (fuel.product !== product) { toast("유종이 바뀌었어요. 다시 조회해 주세요."); return; }
        if (fields.price.value && !await confirmAction("단가를 바꿀까요?", "입력한 단가가 오피넷 전국 평균가로 바뀌어요.", "평균가 적용")) return;
        fuel.price = String(item.price); fuel.date = item.date; fuel.source = live && data.mode !== "snapshot" ? "live" : "snapshot"; fields.price.value = fuel.price;
        persistComparison(); update();
      } catch (error) { toast("평균가를 불러오지 못했어요. 단가를 직접 입력할 수 있어요."); }
      finally { fetchPrice.disabled = false; }
    });
    box.append(fetchPrice);
    if (!live) box.append(element("p", "research-note", "게시 시점의 공시 자료예요. 실시간 조회는 인증 서버에서 지원해요."));
  }
  const source = element("a", "inline-link", "오피넷 전국 평균가 ↗");
  source.href = "https://www.opinet.co.kr/user/custapi/openApiInfoDtl.do?apiId=4";
  source.target = "_blank"; source.rel = "noopener noreferrer";
  box.append(priceNote, source, result, apply);
  apply.addEventListener("click", async () => {
    const value = estimate();
    if (value === null) return;
    const input = $("#compare-" + index + "-fuel-cost");
    if (input.value && Number(input.value) !== value && !await confirmAction("유류비를 바꿀까요?", "기존 월 유류비가 계산값으로 바뀌어요.", "반영")) return;
    input.value = String(value); input.dispatchEvent(new Event("input", {bubbles:true}));
    toast("월 유류비에 반영했어요.");
  });
  update();
  return box;
}
function renderCompareAssumption(index) {
  const node = $("#compare-assumption-" + index);
  if (!node) return;
  const keys = Object.keys(comparison.cards[index].assumed);
  node.hidden = !keys.length;
  node.textContent = keys.length ? "조사값 가정 · " + keys.map((id) => compareLabels[id]).join(", ") : "";
}
function renderCompareAttribution(index) {
  const node = $("#compare-attribution-" + index);
  if (!node) return;
  const url = safeCompareSource(comparison.cards[index].source);
  const work24 = url && new URL(url).hostname === "www.work24.go.kr";
  node.hidden = !work24;
  if (work24) {
    const link = element("a", "inline-link", "채용정보 제공사이트로 이동 ↗");
    link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer";
    node.replaceChildren(link, work24Attribution());
  } else node.replaceChildren();
}
function renderCompare() {
  $("#compare-cards").replaceChildren(compareCardView(0), compareCardView(1));
  renderCompareAttribution(0); renderCompareAttribution(1);
  renderCompareAssumption(0); renderCompareAssumption(1);
  renderCompareResult();
}
$("#compare-example").addEventListener("click", async () => {
  if ((compareOccupied(0) || compareOccupied(1)) &&
      !await confirmAction("가상 예시로 바꿀까요?", "현재 비교 조건이 예시로 바뀌어요.", "예시 보기")) return;
  comparison = emptyComparison();
  const samples = [
    {"pay-type":"monthly","pay-amount":"4600000","work-days":"25","hours-per-day":"10","fuel-cost":"250000","vehicle-cost":"450000","other-cost":"150000"},
    {"pay-type":"per-delivery","pay-amount":"900","daily-count":"250","work-days":"24","hours-per-day":"9","fuel-cost":"350000","vehicle-cost":"500000","other-cost":"200000"}
  ];
  comparison.cards = samples.map((values, index) => ({...cardFromValues(values, index === 0 ? "가상 월 고정 노선" : "가상 건당 노선"), example:true}));
  compareTexts = ["", ""]; compareEvidence = [[], []];
  persistComparison(); renderCompare();
});
$("#compare-reset").addEventListener("click", async () => {
  if ((compareOccupied(0) || compareOccupied(1)) &&
      !await confirmAction("비교를 초기화할까요?", "이 기기에 저장한 비교 조건이 지워져요.", "초기화")) return;
  comparison = emptyComparison(); compareTexts = ["", ""]; compareEvidence = [[], []];
  persistComparison(); renderCompare();
});
$("#compare-current").addEventListener("click", async () => {
  const index = !compareOccupied(0) ? 0 : 1;
  if (compareOccupied(index) &&
      !await confirmAction("공고 B를 바꿀까요?", "비교함의 B 조건을 현재 분석으로 바꿔요.", "B에 담기")) return;
  const card = cardFromValues(readValues(), $("#record-name").value.trim() || "현재 분석", state.assumptions);
  card.source = safeCompareSource($("#import-source-link").getAttribute("href") || "");
  card.example = state.example === true;
  replaceCompareCard(index, card);
  compareTexts[index] = "";
  go("compare");
  toast("현재 조건을 비교함에 담았어요.");
});
if (state.view === "compare") renderCompare();
