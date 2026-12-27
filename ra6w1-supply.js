import { cloud } from "./cloud.js";

const el = id => document.getElementById(id);
const form = el("supplyForm");
const local = location.origin === "http://127.0.0.1:8766";
form.hidden = local;
el("usbReadings").hidden = !local;
document.body.classList.toggle("usb", local);
const reasons = ["", "电流采样未标定", "电压采样未标定", "故障锁存或外设占用",
  "超出恒压范围", "待本机确认", ""];
const voltage = el("mv");
const fixed = value => (value / 1000).toFixed(2);
const sources = { page: "网页", feishu: "飞书", boot: "板端启动" };

let board;
let connected = false;
let edited = false;
let baseRev = null;
let pending = null;
let feedback = "";

function targetMv() {
  return Math.round(voltage.valueAsNumber * 1000);
}

function problem() {
  if (!voltage.validity.valid) return "请填 1.00～3.00 V，步进 0.01 V。";
  if (board?.ovp_mv < targetMv()) return "预设电压超出板端保护值。";
  return "";
}

function copyBoard() {
  if (!board) return;
  voltage.value = fixed(board.mv);
  baseRev = board.rev;
  edited = false;
}

function renderControls() {
  const conflict = edited && board && baseRev !== board.rev;
  const error = edited ? problem() : "";
  const disabled = !connected || !!pending || board.enabled || !board.rev || board.mode !== "CV" || board.ma < 10 || board.ma > 1000;
  for (const button of form.querySelectorAll("[data-pre]")) {
    button.setAttribute("aria-pressed", targetMv() === Number(button.dataset.pre));
  }
  el("useLatest").disabled = !board || !!pending || !edited;
  el("applySupply").disabled = disabled || !edited || conflict || !!error;
  el("applySupply").textContent = pending ? "等待板端确认…" : "保存预设";
  const hint = el("draftHint");
  hint.classList.toggle("warning", !!(error || conflict || feedback));
  if (pending) hint.textContent = pending.ack ? "等待板端回传，最长 35 秒。" : "正在发送请求…";
  else if (feedback) hint.textContent = feedback;
  else if (conflict) hint.textContent = "板端设置已变更。请恢复板端值后重新调整。";
  else if (error) hint.textContent = (board ? "" : "草稿 · ") + error;
  else if (!connected && edited) hint.textContent = "草稿 · 连接恒压固件后可保存。";
  else if (connected && disabled) hint.textContent = board.enabled ? "运行中，暂不能修改预设。" : "当前板端配置不支持保存恒压预设。";
  else if (edited) hint.textContent = "预设尚未保存";
  else hint.textContent = "";
}

function edit() {
  feedback = "";
  edited = !board || !!problem() || targetMv() !== board.mv;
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
    if (button.dataset.dir === "1") input.stepUp();
    else input.stepDown();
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
  if (!connected || pending || !board || board.rev !== settings.rev || board.enabled) return;
  const request = { ack: null, timer: setTimeout(() => {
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
  if (!el("applySupply").disabled && connected && !board.enabled && !problem()) {
    submit({ mode:"CV", mv:targetMv(), ma:board.ma, ovp_mv: board.ovp_mv, ocp_ma: board.ocp_ma, enabled: false, rev: board.rev });
  }
};

export function updateSupply(sample, live) {
  const changed = sample?.rev !== board?.rev;
  board = sample;
  connected = !!(live && sample && !local);
  if (pending?.ack && connected && board.ack === pending.ack) {
    copyBoard();
    finish("");
  } else if (changed && !edited) {
    if (board) copyBoard();
    else form.reset();
  }

  const usb = local && board?.check !== undefined;
  const valid = usb || connected;
  const active = valid && board.enabled;
  const note = usb ? board.check : connected ? board.result : null;
  el("outState").textContent = !valid ? "输出状态未知" : active ? "电压环运行中" : "输出关闭";
  el("outReason").textContent = !valid ? board ? "仅有历史预设，等待实时状态" : "等待板端回传" :
    active ? "实际电压以 OUT 测量为准" : reasons[note] || (usb ? "驱动未启动" : "网页仅保存预设");
  el("supplyEvent").textContent = board ?
    (sources[board.source] ?? "设备") + " · " + board.mode + " 预设 " +
    fixed(board.mv) + " V" : "";
  if (local) {
    el("readVLabel").textContent = "输出 OUT";
    el("readALabel").textContent = "输入 IN";
    el("unitA").textContent = "V";
    const volts = mv => Number.isFinite(mv) ? (mv / 1000).toFixed(3) : "—";
    el("readV").textContent = volts(board?.vout_mv);
    el("readA").textContent = volts(board?.vin_mv);
    el("meterLabel").textContent = "电压预设";
    el("meterValue").textContent = board ? fixed(board.mv) + " V" : "—";
    el("cvMode").textContent = usb ? board.mode : "—";
    el("voltageFeedback").textContent = !usb ? "—" : Number.isFinite(board.vout_mv) ? "ADC" : "输入超出采样范围";
    el("padState").textContent = !usb ? "—" : board.pads === 0 ? "四路低电平" : "检测到高电平";
  } else {
    el("readV").textContent = board ? fixed(board.mv) : "—";
    el("readA").textContent = "—";
    el("meterValue").textContent = "万用表 · OUT 端";
  }
  renderControls();
}
updateSupply(null, false);
