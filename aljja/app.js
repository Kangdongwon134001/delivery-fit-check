const $ = (selector) => document.querySelector(selector);
const form = {
  ad: $("#job-ad"), payType: $("#pay-type"), payAmount: $("#pay-amount"), dailyCount: $("#daily-count"),
  workDays: $("#work-days"), hoursPerDay: $("#hours-per-day"),
  fuel: $("#fuel-cost"), vehicle: $("#vehicle-cost"), other: $("#other-cost"),
  fuelNone: $("#fuel-none"), vehicleNone: $("#vehicle-none"), otherNone: $("#other-none")
};

const examples = {
  incomplete: `[시험용 가상 공고]\n택배 배송 기사 모집\n건당 730원 지급\n근무시간 오전 6시 30분부터 오후 6시까지\n차량과 유류비 본인 부담\n배송 물량과 월 근무일 수는 별도 협의`,
  complete: `[시험용 가상 계산 예시]\n건당 850원 지급\n하루 260건 기준\n월 25일 근무\n하루 총 투입시간 10시간\n유류·주행비 월 40만원\n차량 임대·보험 월 55만원\n정비·통행료 등 기타비 월 20만원\n※ 실제 채용 조건이 아닌 기능 확인용 가상 수치입니다.`
};

const won = (value) => Number(value).toLocaleString("ko-KR") + "원";
const numberValue = (input) => input.value.trim() === "" ? null : Number(input.value);
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[char]));

function toWon(rawValue, unitValue) {
  const raw = String(rawValue).replaceAll(",", "");
  const unit = String(unitValue).replaceAll(" ", "");
  const multiplier = unit.startsWith("만") ? 10000 : unit.startsWith("천") ? 1000 : 1;
  return Math.round(Number(raw) * multiplier);
}
function amountFromMatch(match) { return toWon(match[2], match[3]); }

function firstMatch(text, patterns) {
  for (const [regex, transform] of patterns) {
    const found = text.match(regex);
    if (found) return transform ? transform(found) : found;
  }
  return null;
}

function extractConditions(text) {
  const found = [];
  const payMatch = text.match(/(건당|개당|박스당|배송\s*1건당|월\s*급여|월급|월\s*보수|월\s*수입|월\s*)?\s*([\d,]+(?:\.\d+)?)\s*(만원|만\s*원|천원|천\s*원|원)/);
  if (payMatch) {
    const prefix = payMatch[1] || "";
    const type = /건당|개당|박스당/.test(prefix) ? "per-delivery" : /월/.test(prefix) ? "monthly" : "unknown";
    const value = amountFromMatch(payMatch);
    if (type !== "unknown") {
      form.payType.value = type;
      form.payAmount.value = value;
      const label = type === "per-delivery" ? "건당 지급" : "월 보수 후보";
      found.push({label, value: type === "per-delivery" ? won(value) + " / 건" : won(value) + " / 월", quote: payMatch[0]});
    } else {
      found.push({label:"급여 숫자", value:won(value), quote:payMatch[0], warning:true});
    }
  }

  const count = firstMatch(text, [
    [/(?:하루|일일|1일|일\s*평균)\s*([\d,]+)\s*(건|개|박스)/, (m) => ({n:Number(m[1].replaceAll(",","")), quote:m[0]})],
    [/([\d,]+)\s*(?:건|개|박스)\s*(?:\/\s*일|\/일|하루)/, (m) => ({n:Number(m[1].replaceAll(",","")), quote:m[0]})]
  ]);
  if (count) { form.dailyCount.value = count.n; found.push({label:"하루 배송량", value:count.n.toLocaleString("ko-KR")+"건", quote:count.quote}); }

  const days = firstMatch(text, [
    [/월\s*(?:근무일\s*)?([\d]{1,2})\s*일/, (m) => ({n:Number(m[1]), quote:m[0]})],
    [/근무일\s*([\d]{1,2})\s*일/, (m) => ({n:Number(m[1]), quote:m[0]})]
  ]);
  if (days && days.n > 0 && days.n <= 31) { form.workDays.value = days.n; found.push({label:"월 근무일", value:days.n+"일", quote:days.quote}); }

  const hours = firstMatch(text, [
    [/(?:하루|일일|1일|총\s*근무시간|하루\s*총\s*투입시간)[^\d]{0,12}([\d]+(?:\.\d+)?)\s*시간/, (m) => ({n:Number(m[1]), quote:m[0]})],
    [/([\d]+(?:\.\d+)?)\s*시간\s*(?:근무|\/\s*일|하루)/, (m) => ({n:Number(m[1]), quote:m[0]})]
  ]);
  if (hours) { form.hoursPerDay.value = hours.n; found.push({label:"하루 투입시간", value:hours.n+"시간", quote:hours.quote}); }

  for (const line of text.split(/\r?\n/)) {
    const expenseMatch = line.match(/([\d,]+(?:\.\d+)?)\s*(만원|만\s*원|천원|천\s*원|원)/);
    if (!expenseMatch) continue;
    const hasMonth = /월|매월/.test(line);
    const amount = toWon(expenseMatch[1], expenseMatch[2]);
    const kind = /유류|기름|주행비/.test(line) ? ["유류·주행비",form.fuel]
      : /차량|임대|보험/.test(line) ? ["차량·임대·보험",form.vehicle]
      : /정비|통행료|기타비/.test(line) ? ["정비·통행료·기타",form.other]
      : null;
    if (!kind) continue;
    if (hasMonth) kind[1].value = amount;
    found.push({label:hasMonth ? kind[0] : kind[0]+" 금액", value:hasMonth ? won(amount)+" / 월" : won(amount)+" · 기간 확인", quote:line.trim(), warning:!hasMonth});
  }

  const interval = text.match(/((?:오전|오후)?\s*\d{1,2}(?:\s*시(?:\s*\d{1,2}\s*분)?|:\d{2}))\s*(?:부터|~|∼|～|-)\s*((?:오전|오후)?\s*\d{1,2}(?:\s*시(?:\s*\d{1,2}\s*분)?|:\d{2}))/);
  const timeNote = $("#time-note");
  if (interval && !hours) {
    const quote = interval[0].trim();
    timeNote.hidden = false;
    timeNote.textContent = `시간 범위 ${quote}를 찾았어요. 휴게·상차·대기·이동 시간이 포함되는지 확인해야 총 투입시간을 계산할 수 있습니다.`;
    found.push({label:"공고상 시간 범위", value:"포함 시간 확인 필요", quote, warning:true});
  } else {
    timeNote.hidden = true;
    timeNote.textContent = "";
  }

  const burden = text.match(/(?:차량|유류비|기름값|임대료|보험|정비)[^\n.]{0,18}(?:본인\s*부담|개인\s*부담|별도\s*부담)/);
  if (burden) found.push({label:"비용 부담 문구", value:"기사 부담 가능성 · 금액 확인", quote:burden[0], warning:true});
  const vehicleProvided = text.match(/(?:차량|차량비)[^\n.]{0,15}(?:제공|지원|회사\s*부담)/);
  if (vehicleProvided) found.push({label:"차량 제공 문구", value:"세부 비용 조건 확인", quote:vehicleProvided[0]});
  return found;
}

function showEvidence(items) {
  const list = $("#evidence-list");
  const count = $("#scan-count");
  const summary = $("#scan-summary");
  list.innerHTML = "";
  if (!items.length) {
    count.textContent = "후보 없음";
    summary.innerHTML = `<span class="scan-icon" aria-hidden="true">!</span><p>숫자나 조건을 찾지 못했어요. 아래 입력 칸에 공고 내용을 직접 옮겨 적어 주세요.</p>`;
    return;
  }
  count.textContent = `${items.length}개 후보`;
  summary.innerHTML = `<span class="scan-icon" aria-hidden="true">↳</span><p>아래는 공고 문구에서 찾은 후보예요. 금액과 단위를 확인하고, 잘못 찾은 값은 직접 고쳐 주세요.</p>`;
  list.innerHTML = items.map(item => `<li class="evidence-item"><div class="evidence-title"><span>${escapeHtml(item.label)}</span><span class="evidence-state">${item.warning ? "확인 필요" : "원문 후보"}</span></div><span class="evidence-quote">${escapeHtml(item.value)} · “${escapeHtml(item.quote)}”</span></li>`).join("");
}

function costValue(input, noneCheckbox) {
  if (noneCheckbox.checked) return 0;
  return numberValue(input);
}

function missingFields() {
  const missing = [];
  const type = form.payType.value;
  const amount = numberValue(form.payAmount);
  if (type === "unknown") missing.push("보수 지급 방식 확인");
  if (amount === null || amount <= 0) missing.push(type === "per-delivery" ? "건당 단가" : "월 보수");
  if (type === "per-delivery") {
    if (numberValue(form.dailyCount) === null) missing.push("하루 배송 건수");
    if (numberValue(form.workDays) === null) missing.push("월 근무일");
  }
  const missingCosts = [];
  [["유류·주행비",form.fuel,form.fuelNone],["차량·임대·보험",form.vehicle,form.vehicleNone],["정비·통행료·기타",form.other,form.otherNone]].forEach(([label,input,none]) => {
    if (costValue(input,none) === null) missingCosts.push(label);
  });
  if (missingCosts.length) missing.push("내 부담 비용 확인 ("+missingCosts.join(", ")+")");
  return missing;
}

function calculate() {
  const type = form.payType.value;
  const amount = numberValue(form.payAmount);
  let gross = null;
  if (type === "monthly" && amount !== null && amount > 0) gross = amount;
  if (type === "per-delivery" && amount !== null && amount > 0 && numberValue(form.dailyCount) !== null && numberValue(form.workDays) !== null) {
    gross = amount * numberValue(form.dailyCount) * numberValue(form.workDays);
  }
  const costs = [costValue(form.fuel,form.fuelNone),costValue(form.vehicle,form.vehicleNone),costValue(form.other,form.otherNone)];
  const knownCosts = costs.every(value => value !== null);
  const totalCosts = knownCosts ? costs.reduce((sum,value)=>sum+value,0) : null;
  const missing = missingFields();

  $("#gross-output").textContent = gross === null ? "—" : won(gross);
  $("#cost-output").textContent = totalCosts === null ? "미확인" : won(totalCosts);
  const result = $("#result-number");
  const explainer = $("#result-explainer");
  if (gross !== null && totalCosts !== null && missing.length === 0) {
    const balance = gross - totalCosts;
    result.textContent = won(balance);
    explainer.textContent = "확인한 월 보수에서 직접 부담한다고 입력한 비용을 뺀 세금 전 추정치입니다.";
    const days = numberValue(form.workDays);
    const hours = numberValue(form.hoursPerDay);
    $("#hourly-output").textContent = days && hours ? won(Math.round(balance/(days*hours)))+" / 시간" : "근무일·시간 입력 필요";
  } else {
    result.textContent = "계산 보류";
    explainer.textContent = missing.length ? "계산에 필요한 조건이 남아 있어요. 아래 목록에서 확인해 주세요." : "보수 방식과 금액을 먼저 확인해 주세요.";
    $("#hourly-output").textContent = "—";
  }
  renderQuestions(missing);
}

function renderQuestions(missing) {
  const questions = [];
  const type = form.payType.value;
  if (type === "unknown") questions.push("공고의 월 수입은 고정 급여인가요, 배송 건수에 따른 매출인가요?");
  if (type === "per-delivery" && numberValue(form.dailyCount) === null) questions.push("하루 평균 배송 건수와 최소 보장 물량은 얼마인가요?");
  if (type === "per-delivery" && numberValue(form.workDays) === null) questions.push("월 근무일과 휴무일은 어떻게 정해지나요?");
  if (type !== "unknown" && numberValue(form.payAmount) !== null) questions.push("표시된 금액은 세전 급여인가요, 수수료·공제 전 매출인가요?");
  if (numberValue(form.hoursPerDay) === null) questions.push("근무시간에 상차·분류·대기·출퇴근 시간이 포함되나요?");
  if (!form.fuelNone.checked && numberValue(form.fuel) === null) questions.push("유류비나 주행비는 누가 부담하며 월 평균 얼마인가요?");
  if (!form.vehicleNone.checked && numberValue(form.vehicle) === null) questions.push("차량 임대료·보험·정비 비용은 별도 공제되나요?");
  if (!questions.length) questions.push("계약서에 공고의 보수·물량·비용 조건이 같은 내용으로 적혀 있는지 확인하세요.");
  const limited = questions.slice(0,5);
  $("#question-count").textContent = `${limited.length}개 질문`;
  $("#question-list").innerHTML = limited.map(question=>`<li>${escapeHtml(question)}</li>`).join("");
}

function syncNoneToggle(checkbox, input) {
  input.disabled = checkbox.checked;
  if (checkbox.checked) input.value = "";
}

function loadExample(type) {
  form.ad.value = examples[type];
  if (type === "incomplete") {
    form.payType.value = "unknown";
    form.payAmount.value = "";
    form.dailyCount.value = "";
    form.workDays.value = "";
    form.hoursPerDay.value = "";
    [form.fuelNone,form.vehicleNone,form.otherNone].forEach(box=>box.checked=false);
    [form.fuel,form.vehicle,form.other].forEach(input=>{input.value="";input.disabled=false;});
  } else {
    form.payType.value = "per-delivery";
    form.payAmount.value = "850";
    form.dailyCount.value = "260";
    form.workDays.value = "25";
    form.hoursPerDay.value = "10";
    form.fuel.value = "400000";
    form.vehicle.value = "550000";
    form.other.value = "200000";
    [form.fuelNone,form.vehicleNone,form.otherNone].forEach(box=>box.checked=false);
    [form.fuel,form.vehicle,form.other].forEach(input=>input.disabled=false);
  }
  $("#time-note").hidden = true;
  showEvidence([]);
  form.ad.focus();
  window.scrollTo({top:$("#job-ad").getBoundingClientRect().top+window.scrollY-100,behavior:"smooth"});
}

$("#analyze-button").addEventListener("click", () => {
  const text = form.ad.value.trim();
  if (!text) {
    form.ad.focus();
    $("#scan-count").textContent = "공고 입력 필요";
    $("#scan-summary").innerHTML = `<span class="scan-icon" aria-hidden="true">!</span><p>공고 문구를 붙여 넣거나 예시를 불러와 주세요.</p>`;
    return;
  }
  showEvidence(extractConditions(text));
  calculate();
});

$("#load-incomplete").addEventListener("click",()=>loadExample("incomplete"));
$("#load-complete").addEventListener("click",()=>loadExample("complete"));
$("#calculate-button").addEventListener("click",calculate);
[[form.fuelNone,form.fuel],[form.vehicleNone,form.vehicle],[form.otherNone,form.other]].forEach(([checkbox,input])=>checkbox.addEventListener("change",()=>{syncNoneToggle(checkbox,input);calculate();}));
document.querySelectorAll("input,select").forEach(input=>input.addEventListener("input",calculate));
form.payType.addEventListener("change",calculate);

// 첫 화면은 질문 목록 대신 입력 시작점을 보여 준다. 분석 또는 값 변경 후 결과를 갱신한다.

