import { cloud } from "./cloud.js";

const el = id => document.getElementById(id);
const form = el("supplyForm");
const dialog = el("supplyConfirm");
const fields = ["mv", "ma", "ovp_mv", "ocp_ma"];
const labels = ["电压", "电流", "过压保护", "过流保护"];
const fixed = value => (value / 1000).toFixed(2);
const sources = { page: "网页", feishu: "飞书", boot: "板端启动" };

let board;
let connected = false;
let edited = false;
let baseRev = null;
let pending = null;
let feedback = "";

function draft() {
  const values = { mode: form.elements.mode.value };
  for (const key of fields) values[key] = Math.round(el(key).valueAsNumber * 1000);
  return values;
}

function problem() {
  for (const [i, key] of fields.entries()) {
    const field = el(key);
    if (!field.validity.valid) {
      if (field.validity.valueMissing) return "请输入"+labels[i]+"。";
      const unit = i % 2 === 0 ? "V" : "A";
      return labels[i] + "范围 " + field.min + "–" + field.max + " " + unit + "，步进 0.01 " + unit;
    }
  }
  const d = draft();
  if (d.ovp_mv < d.mv) return "过压保护值不能低于设定电压。";
  if (d.ocp_ma < d.ma) return "过流保护值不能低于设定电流。";
  return "";
}

function copyBoard() {
  if (!board) return;
  for (const key of fields) el(key).value = fixed(board[key]);
  form.elements.mode.value = board.mode;
  baseRev = board.rev;
  edited = false;
}

function renderControls() {
  const conflict = edited && board && baseRev !== board.rev;
  const error = edited ? problem() : "";
  const disabled = !connected || !!pending;
  const cv = form.elements.mode.value === "CV";
  el("vLabel").textContent = cv ? "电压" : "限压";
  el("iLabel").textContent = cv ? "限流" : "电流";
  for (const button of form.querySelectorAll("[data-pre]")) {
    button.setAttribute("aria-pressed", el("mv").valueAsNumber * 1000 === Number(button.dataset.pre));
  }
  el("useLatest").disabled = !board || !!pending || !edited;
  el("applySupply").disabled = disabled || !edited || conflict || !!error;
  el("applySupply").textContent = pending ? "等待板端确认…" : "应用设置";
  el("outToggle").disabled = disabled || (!board?.enabled && edited);
  el("outToggle").classList.toggle("is-on", connected && board.enabled);
  el("outToggle").querySelector("span").textContent =
    !connected ? "输出开关" : board.enabled ? "关闭输出" : "开启输出";
  const hint = el("draftHint");
  hint.classList.toggle("warning", !!(error || conflict || feedback));
  if (pending) hint.textContent = pending.ack ? "等待板端回传，最长 35 秒。" : "正在发送请求…";
  else if (feedback) hint.textContent = feedback;
  else if (conflict) hint.textContent = "板端设置已变更。请恢复板端值后重新调整。";
  else if (error) hint.textContent = (board ? "" : "草稿 · ") + error;
  else if (!connected && edited) hint.textContent = "草稿 · 收到实时数据后可应用。";
  else if (edited) hint.textContent = board.enabled ? "应用后模拟输出保持开启。" : "草稿未应用";
  else hint.textContent = "";
}

function edit() {
  feedback = "";
  const d = draft();
  edited = !board || !!problem() || d.mode !== board.mode || fields.some(k => d[k] !== board[k]);
  if (!edited) baseRev = board.rev;
  renderControls();
}
form.addEventListener("input", edit);
el("useLatest").onclick = () => {
  feedback = "";
  copyBoard();
  renderControls();
};
for (const button of form.querySelectorAll("[data-dir]")) {
  button.onclick = () => {
    const input = button.parentElement.querySelector("input");
    const steps = input.id === "mv" ? 10 : 1;
    if (button.dataset.dir === "1") input.stepUp(steps);
    else input.stepDown(steps);
    if (input.value !== "") input.value = input.valueAsNumber.toFixed(2);
    edit();
  };
}
for (const button of form.querySelectorAll("[data-pre]")) {
  button.onclick = () => {
    el("mv").value = fixed(Number(button.dataset.pre));
    edit();
  };
}

function finish(message) {
  clearTimeout(pending.timer);
  pending = null;
  for (const node of form.querySelectorAll("input,[data-dir],[data-pre]")) node.disabled = false;
  feedback = message;
}

async function submit(settings) {
  if (!connected || pending || !board || board.rev !== settings.rev) return;
  const request = { ack: null, keepDraft: edited && board.enabled && !settings.enabled, timer: setTimeout(() => {
    finish("未收到板端确认。请核对最新设定后再操作。");
    renderControls();
  }, 35000) };
  pending = request;
  for (const node of form.querySelectorAll("input,[data-dir],[data-pre]")) node.disabled = true;
  renderControls();
  try {
    const id = await cloud.requestSupply(settings);
    if (pending !== request) return;
    if (!Number.isSafeInteger(id) || id < 1) throw new Error("未取得有效请求编号");
    request.ack = id;
    renderControls();
    updateSupply(board, connected);
  } catch (error) {
    if (pending !== request) return;
    const reason = {
      "Invalid settings": "请核对设定值和保护阈值。",
      "Request pending": "另一条请求正在等待板端确认。",
      "Refresh device state": "板端状态已变化或正在同步，请核对最新值再试。",
      "Board owner only": "请使用绑定设备的 GitHub 账号。"
    };
    finish(reason[error.message] || "未能确认提交结果，请核对板端最新设定。");
    renderControls();
  }
}

form.onsubmit = event => {
  event.preventDefault();
  if (!el("applySupply").disabled) submit({ ...draft(), enabled: board.enabled, rev: board.rev });
};

el("outToggle").onclick = () => {
  const { mv, ma, ovp_mv, ocp_ma, mode, enabled, rev } = board;
  const target = { mv, ma, ovp_mv, ocp_ma, mode, enabled: !enabled, rev };
  if (enabled) return submit(target);
  el("confirmSet").textContent = mode + "　" + fixed(mv) + " V　" + fixed(ma) + " A";
  el("outAccept").onclick = () => {
    dialog.close();
    submit(target);
  };
  dialog.showModal();
};
el("outCancel").onclick = () => dialog.close();

export function updateSupply(sample, canControl) {
  const changed = sample?.rev !== board?.rev;
  if (board !== undefined && !changed && sample?.ack === board?.ack && connected === !!(sample && canControl)
      && !(pending?.ack && pending.ack === sample?.ack)) return;
  board = sample;
  connected = !!(sample && canControl);
  if (dialog.open && (!connected || changed)) {
    dialog.close();
    feedback = "连接或设定已变更，请重新确认。";
  }
  const confirmed = pending && pending.ack !== null && connected && board.ack === pending.ack;
  if (confirmed) {
    if (pending.keepDraft) baseRev = board.rev;
    else copyBoard();
    finish("");
  } else if (changed && !edited) {
    if (board) copyBoard();
    else form.reset();
  }

  el("readVLabel").textContent = board?.mode === "CC" ? "限压" : "设定电压";
  el("readALabel").textContent = board?.mode === "CC" ? "设定电流" : "限流";
  el("readV").textContent = board ? fixed(board.mv) : "—";
  el("readA").textContent = board ? fixed(board.ma) : "—";
  el("voltageBar").style.width = board ? board.mv / board.ovp_mv * 100 + "%" : "0";
  el("currentBar").style.width = board ? board.ma / board.ocp_ma * 100 + "%" : "0";
  el("readOVP").textContent = board ? fixed(board.ovp_mv) + " V" : "— V";
  el("readOCP").textContent = board ? fixed(board.ocp_ma) + " A" : "— A";
  el("outState").textContent = !board ? "模拟输出未同步" :
    (connected ? "模拟输出" : "上次模拟输出") + (board.enabled ? " · 开启" : " · 关闭");
  el("supplyEvent").textContent = !board ? "" :
    sources[board.source] + " · " + (board.enabled ? "模拟输出开启" : "模拟输出关闭") + " · " +
    board.mode + " " + fixed(board.mv) + " V / " + fixed(board.ma) + " A";
  renderControls();
}
updateSupply(null, false);
