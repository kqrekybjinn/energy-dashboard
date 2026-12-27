import { cloud } from "./cloud.js";
import mqtt from "./vendor/mqtt-5.10.3.js";
import { createMQTTSource } from "./mqtt-source.js";
import { DASHBOARD_RUNTIME_DEFAULTS, DEFAULT_MQTT_CONFIG, normalizeMqttConfig } from "./protocol.js";

const APP_VERSION_KEY = "energy-dashboard-app-version";
const SW_CACHE_PREFIX = "energy-dashboard-";
const MQTT_CONFIG_KEY = "energy-dashboard-mqtt-config";
function loadMqttConfig() {
  let cfg = {};
  try { cfg = JSON.parse(localStorage.getItem(MQTT_CONFIG_KEY) || "null") || {}; }
  catch (error) { console.warn("无法读取 MQTT 配置", error); }
  cfg = {
    brokerUrl: cfg.brokerUrl || localStorage.getItem("mqtt_broker") || DEFAULT_MQTT_CONFIG.brokerUrl,
    deviceId: cfg.deviceId || localStorage.getItem("mqtt_device_id") || DEFAULT_MQTT_CONFIG.deviceId,
    username: cfg.username ?? localStorage.getItem("mqtt_username") ?? DEFAULT_MQTT_CONFIG.username,
    password: cfg.password ?? localStorage.getItem("mqtt_password") ?? DEFAULT_MQTT_CONFIG.password,
  };
  return normalizeMqttConfig(cfg);
}
function saveMqttConfig(cfg) {
  localStorage.setItem(MQTT_CONFIG_KEY, JSON.stringify(cfg));
  localStorage.setItem("mqtt_broker", cfg.brokerUrl || "");
  localStorage.setItem("mqtt_device_id", cfg.deviceId || "");
  localStorage.setItem("mqtt_username", cfg.username || "");
  localStorage.setItem("mqtt_password", cfg.password || "");
}


const pages = { dashboard: "输出", data: "光伏", settings: "设置" };
const series = {
  channels: [
    ["actual_voltage", "实测电压", "V", "#125fd1", 2],
    ["set_voltage", "设定电压", "V", "#008477", 2],
    ["actual_current", "电流", "A", "#007f80", 3],
    ["actual_power", "功率", "W", "#a65a0e", 2]
  ],
  mppt: [
    ["solar_power", "光伏功率", "W", "#125fd1", 1],
    ["battery_power", "电池功率", "W", "#008477", 1],
    ["solar_voltage", "光伏电压", "V", "#125fd1", 1],
    ["battery_voltage", "电池电压", "V", "#008477", 1],
    ["solar_current", "光伏电流", "A", "#125fd1", 2],
    ["battery_current", "电池电流", "A", "#008477", 2]
  ]
};
const units = { V: "电压", A: "电流", W: "功率" };
const modes = { MPPT: "MPPT", FLOAT: "浮充", OFF: "关闭" };
const state = {
  view: "dashboard",
  cloudConfigured: cloud.configured,
  cloudUser: null, cloudProfile: null, cloudReady: false,
  appVersion: { current: localStorage.getItem(APP_VERSION_KEY) || "", latest: "", checking: true, updateAvailable: false, error: "" },
  mqtt: loadMqttConfig(),
  mqttStatus: "idle",
  selectedNode: "channel_a",
  sampleCount: 300, chartMode: "wave", unit: "V",
  nodes: {},
  nodeSeries: { mppt:[], channel_a:[], channel_b:[], channel_c:[] }
};
const view = document.querySelector("#view");
const toast = document.querySelector("#toast");
const nav = document.querySelector("#siteNav");
let toastTimer;
let dataSource;
let pendingPaint;
const formatTime = new Intl.DateTimeFormat("zh-CN", { hour:"2-digit", minute:"2-digit", second:"2-digit", hour12:false });

function currentPage() {
  const page = new URLSearchParams(location.search).get("view");
  return Object.hasOwn(pages, page) ? page : "dashboard";
}

function navigate(page) {
  state.view = page;
  if (page === "data") { state.selectedNode = "mppt"; state.unit = "W"; }
  if (page === "dashboard" && state.selectedNode === "mppt") {
    state.selectedNode = "channel_a";
    state.unit = "V";
  }
  for (const a of nav.querySelectorAll("nav a")) {
    if (a.dataset.view === page) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  document.title = pages[page] + " · 能源管理终端";
  render();
  window.scrollTo(0,0);
}

async function boot() {
  if (state.cloudConfigured && cloud.handleAuthRedirect() && sessionStorage.getItem("returnToBoard")) {
    sessionStorage.removeItem("returnToBoard");
    location.replace("./ra6w1.html");
    return;
  }
  nav.addEventListener("click", event => {
    const link = event.target.closest("a[data-view]");
    if (!link || link.dataset.view === "supply" || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    history.pushState(null, "", link.href);
    navigate(link.dataset.view);
  });
  window.addEventListener("popstate", () => navigate(currentPage()));
  window.addEventListener("resize", drawWave);
  view.addEventListener("click", handleViewClick);
  view.addEventListener("input", event => {
    const input = event.target;
    if (input.matches(".traces input")) drawWave();
    if (input.id === "sampleCount" && input.value && input.validity.valid) state.sampleCount = input.valueAsNumber;
    if (input.matches(".stepper input")) {
      input.dataset.edited = "yes";
      input.closest(".adjust").querySelector("[data-channel]").disabled = !input.value || !input.validity.valid;
    }
  });
  navigate(currentPage());
  if (DASHBOARD_RUNTIME_DEFAULTS.autoConnect) startDefaultDeviceConnection();
  registerServiceWorker();
  checkAppVersion();
  await initCloud();
  if (state.view === "settings") document.querySelector("#account").innerHTML = renderAccount();
}

async function initCloud() {
  if (!state.cloudConfigured) { state.cloudReady = true; return; }
  if (!cloud.session?.access_token) { state.cloudReady = true; return; }
  try {
    const user = await cloud.getUser();
    state.cloudUser = user;
    try {
      state.cloudProfile = await cloud.getMyProfile(user.id);
    } catch (error) {
      console.warn("个人资料不可用", error);
      state.cloudProfile = null;
    }
  } catch (error) {
    console.warn("云端会话失效", error);
    cloud.clearSession();
    state.cloudUser = null; state.cloudProfile = null;
  } finally { state.cloudReady = true; }
}


async function handleViewClick(event) {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const { action, node, channel, mode, kind } = target.dataset;
  switch (action) {
    case "sign-in-provider": await signInProvider("github"); break;
    case "sign-out": await signOutCloud(); break;
    case "save-profile": await saveProfile(); break;
    case "refresh-app": await refreshAppAssets(); break;
    case "mqtt-save": saveMqttConfigToState(); break;
    case "select-node":
      if (state.selectedNode !== node) { state.selectedNode = node; renderDashboard(); }
      break;
    case "chart-mode": state.chartMode = mode; refreshChartPanel(); break;
    case "chart-unit": state.unit = target.dataset.unit; refreshChartPanel(); break;
    case "step": {
      const field = target.parentElement.querySelector("input");
      if (target.dataset.dir === "up") field.stepUp(); else field.stepDown();
      field.dispatchEvent(new Event("input",{bubbles:true}));
      break;
    }
    case "ch-toggle":
      sendDeviceCommand("channel_" + channel,{ cmd:"set_enabled", value:!state.nodes["channel_" + channel].enabled });
      break;
    case "ch-set": {
      const field = document.getElementById(kind + "_" + channel);
      if (!field.reportValidity()) return;
      if (sendDeviceCommand("channel_" + channel, {cmd:"set_" + kind, value:field.valueAsNumber})) {
        delete field.dataset.edited;
      }
      break;
    }
    case "mppt-set-mode": sendDeviceCommand("mppt", {cmd:"set_charge_mode",value:mode}); break;
    case "system-restart": sendDeviceCommand("system",{cmd:"restart"}); break;
    case "system-fwupdate": sendDeviceCommand("system",{cmd:"firmware_update"}); break;
  }
}

function render() {
  if (state.view === "dashboard") renderDashboard();
  else if (state.view === "data") renderData();
  else renderSettings();
}

function numberText(value, places=0) {
  return Number.isFinite(value) ? value.toFixed(places) : "—";
}

function connectionText() {
  switch (state.mqttStatus) {
    case "connected": return "MQTT 已连接";
    case "connecting": return "正在连接";
    case "error": return "连接失败";
    case "disconnected": return "等待重连";
    default: return "网关未连接";
  }
}

function connectionStatus() {
  return `<span class="connection" role="status" data-state="${state.mqttStatus}">${connectionText()}</span>`;
}

function heading(title) {
  return `<div class="heading"><h1>${title}</h1>
    <a class="device" href="./index.html?view=settings">
      <span class="device-id">${escapeHtml(state.mqtt.deviceId)}</span>${connectionStatus()}
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
    </a>
  </div>`;
}

function renderDashboard() {
  view.innerHTML = `${heading("输出通道")}
    <section class="instrument">
      <div class="display">
        <div class="channel-picker" role="group" aria-label="选择输出通道">
          ${["a","b","c"].map(renderNodeCardChannel).join("")}
        </div>
        <div id="outputMeasurements">${outputMeasurements()}</div>
      </div>
      <div id="controls" class="controls">${outputControls()}</div>
    </section>
    ${renderChartPanel()}
    ${renderSystemBar()}`;
  drawWave();
}

function renderNodeCardChannel(letter) {
  const key = "channel_" + letter;
  return `<button type="button" data-action="select-node" data-node="${key}" aria-pressed="${key === state.selectedNode}">
    <i class="indicator" data-enabled="${state.nodes[key]?.enabled}"></i>通道 ${letter.toUpperCase()}
  </button>`;
}

function received(row) {
  return row.receivedAt ? "收到于 " + formatTime.format(row.receivedAt) : "等待读数";
}

function fault(code) {
  return code ? `<strong class="fault">故障 ${escapeHtml(code)}</strong>` : "";
}

function isAC(channel) {
  return channel.type === "ac_switch" || /交流/.test(channel.label);
}

function outputMeasurements() {
  const ch = state.nodes[state.selectedNode] || {};
  const name = ch.label || (isAC(ch) ? "交流输出" : "输出实测");
  const status = ch.enabled == null ? "" : ch.enabled ? "输出开启" : "输出关闭";
  return `<div class="meter-heading">
      <b>${escapeHtml(name)}</b>${fault(ch.error_code)}
      <span>${received(ch)}</span>
    </div>
    <div class="dials">
      <div><small>电压</small><output>${numberText(ch.actual_voltage,2)}</output><span>V</span></div>
      <div><small>电流</small><output>${numberText(ch.actual_current,3)}</output><span>A</span></div>
    </div>
    <div class="meter-bottom">
      <span>功率 <b>${numberText(ch.actual_power,2)} W</b></span>
      <span>温度 <b>${numberText(ch.temperature,1)} °C</b></span>
      <b class="output-state">${status}</b>
    </div>`;
}

function adjustment(letter, kind, value, max) {
  const voltage = kind === "voltage";
  const label = voltage ? "设定电压" : "限流";
  const id = kind + "_" + letter;
  const inactive = state.nodes[state.selectedNode] ? "" : "disabled";
  return `<div class="adjust">
    <label for="${id}">${label}</label>
    <div class="stepper">
      <button type="button" data-action="step" data-dir="down" aria-label="调低${label}" ${inactive}>−</button>
      <input id="${id}" type="number" step="0.1" min="0" max="${max}" required inputmode="decimal"
        value="${Number.isFinite(value)?value:""}" placeholder="—" ${inactive}>
      <span>${voltage?"V":"A"}</span>
      <button type="button" data-action="step" data-dir="up" aria-label="调高${label}" ${inactive}>+</button>
    </div>
    <button class="secondary" type="button" data-action="ch-set" data-kind="${kind}" data-channel="${letter}"
      aria-label="应用${label}" disabled>应用</button>
  </div>`;
}

function outputControls() {
  const ch = state.nodes[state.selectedNode] || {};
  const letter = state.selectedNode.at(-1);
  const maxV = letter === "b" ? 60 : 30;
  const maxA = letter === "b" ? 3 : 5;
  return `<h2>通道 ${letter.toUpperCase()} 设置</h2>
    ${isAC(ch) ? `<p>额定电压 <b>${numberText(ch.set_voltage,2)} V</b></p>` :
      adjustment(letter, "voltage", ch.set_voltage, Math.min(ch.range?.voltage_max ?? maxV, maxV)) +
      adjustment(letter, "current", ch.set_current, Math.min(ch.range?.current_max ?? maxA, maxA))}
    <button class="toggle" type="button" data-action="ch-toggle" data-channel="${letter}"
      ${ch.enabled == null ? "disabled" : ""} data-on="${!!ch.enabled}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v9M7 5a9 9 0 1 0 10 0"/></svg>
      ${ch.enabled == null ? "输出开关" : ch.enabled ? "关闭输出" : "开启输出"}
    </button>`;
}

function renderData() {
  view.innerHTML = `${heading("光伏充电")}
    <section class="instrument">
      <div class="display" id="solarMeasurements">${renderNodeCardMPPT()}</div>
      <div id="solarControls" class="controls">${solarControls()}</div>
    </section>
    ${renderChartPanel()}
    ${renderSystemBar()}`;
  drawWave();
}

function renderNodeCardMPPT() {
  const m = state.nodes.mppt || {};
  const soc = Number.isFinite(m.battery_soc) && m.battery_soc >= 0 && m.battery_soc <= 100 ? m.battery_soc : null;
  return `<div class="meter-heading">
      <b>充电状态</b>${fault(m.error_code)}
      <span>${received(m)}</span>
    </div>
    <div class="dials solar">
      <div>
        <small><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/></svg>光伏输入</small>
        <output>${numberText(m.solar_power,1)}</output><span>W</span>
        <small>${numberText(m.solar_voltage,1)} V　${numberText(m.solar_current,2)} A</small>
      </div>
      <div>
        <small><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 6h17v12H2zM22 10v4M5 9v6m4-6v6"/></svg>电池端</small>
        <output>${numberText(m.battery_power,1)}</output><span>W</span>
        <small>${numberText(m.battery_voltage,1)} V　${numberText(m.battery_current,2)} A</small>
      </div>
    </div>
    <div class="soc">
      <span>电池电量</span>
      <div class="track">${soc == null ? "" : `<i style="width:${soc}%"></i>`}</div>
      <b>${numberText(soc)} %</b>
    </div>`;
}

function solarControls() {
  const m = state.nodes.mppt || {};
  return `<h2>充电模式</h2>
    <div class="modes" role="group" aria-label="充电模式">
      ${Object.entries(modes).map(([key,title])=>`<button type="button" data-action="mppt-set-mode" data-mode="${key}"
        aria-pressed="${m.charge_mode === key}" ${m.charge_mode == null ? "disabled" : ""}>${title}</button>`).join("")}
    </div>
    <dl class="pv-readings">
      <div><dt>转换效率</dt><dd>${numberText(m.efficiency,1)} %</dd></div>
      <div><dt>电池温度</dt><dd>${numberText(m.battery_temp,1)} °C</dd></div>
      <div><dt>PWM 占空比</dt><dd>${numberText(Number.isFinite(m.pwm_duty)?m.pwm_duty*100/255:null,1)} %</dd></div>
    </dl>`;
}

function renderSystemBar() {
  return `<section class="system">
    <div id="gateway">${gatewayStats()}</div>
    <div class="actions">
      <button type="button" data-action="system-restart" ${state.nodes.system?"":"disabled"}>重启网关</button>
      <button type="button" data-action="system-fwupdate" ${state.nodes.system?"":"disabled"}>升级固件</button>
    </div>
  </section>`;
}

function gatewayStats() {
  const s = state.nodes.system;
  if (!s) return "<span>尚未收到网关状态</span>";
  const seconds = s.uptime_s;
  const uptime = Number.isFinite(seconds) ? [Math.floor(seconds/3600), Math.floor(seconds/60)%60, Math.floor(seconds)%60]
    .map(x=>String(x).padStart(2,"0")).join(":") : "—";
  return `<span>${escapeHtml(s.network_type || "网络")} <b>${numberText(s.signal_dbm)} dBm</b></span>
    <span>运行 <b>${uptime}</b></span>
    <span>CPU <b>${numberText(s.cpu_pct)} %</b></span>
    <span>内存 <b>${numberText(s.mem_mb)} MB</b></span>`;
}

function currentSeries() {
  return state.selectedNode === "mppt" ? series.mppt : series.channels;
}

function renderChartPanel() {
  const source = state.selectedNode === "mppt" ? "光伏" : "通道 " + state.selectedNode.at(-1).toUpperCase() + " ";
  const wave = state.chartMode === "wave";
  const data = state.nodeSeries[state.selectedNode];
  const head = wave ? "趋势" : "读数";
  return `<section class="chart">
    <div class="chart-bar">
      <h2>${source}${head}${data.length && !state.nodes[state.selectedNode] ? '<small id="history"> · 历史</small>' : ""}</h2>
      <div role="group" class="switch" aria-label="数据视图">
        <button type="button" data-action="chart-mode" data-mode="wave" aria-pressed="${wave}">曲线</button>
        <button type="button" data-action="chart-mode" data-mode="raw" aria-pressed="${!wave}">原始数据</button>
      </div>
    </div>
    ${wave ? `<div class="chart-tools">
      <div role="group" class="unit-picker" aria-label="测量项">
        ${Object.entries(units).map(([unit,name])=>`<button type="button" data-action="chart-unit" data-unit="${unit}"
          aria-pressed="${state.unit===unit}">${name}</button>`).join("")}
      </div>
      <div class="traces">
        ${currentSeries().filter(c=>c[2]===state.unit).map(([key,name,unit,color])=>
          `<label style="--trace:${color}"><input type="checkbox" checked value="${key}">${name} / ${unit}</label>`).join("")}
      </div>
    </div>
    <div class="plot">
      <canvas id="waveChart" aria-label="${source}${units[state.unit]}趋势" role="img"></canvas>
      <p class="empty" hidden></p>
    </div>` : `<div class="raw">${renderRawView(data)}</div>`}
  </section>`;
}

function refreshChartPanel() {
  document.querySelector(".chart").outerHTML = renderChartPanel();
  drawWave();
}

function renderRawView(data) {
  const cfg = currentSeries();
  return `<table>
    <thead><tr><th>接收时间</th>${cfg.map(([,name,unit])=>`<th>${name} / ${unit}</th>`).join("")}</tr></thead>
    <tbody>${data.slice(-50).reverse().map(row=>`<tr><td>${formatTime.format(row.receivedAt)}</td>
      ${cfg.map(([key,,,,places])=>`<td>${numberText(row[key],places)}</td>`).join("")}</tr>`).join("")}</tbody>
    </table>${data.length ? "" : '<p class="empty">暂未收到读数</p>'}`;
}

// One physical dimension per chart. Missing measurements break the line.
function drawWave() {
  const canvas = document.getElementById("waveChart");
  if (!canvas) return;
  const checked = Array.from(view.querySelectorAll(".traces input:checked"), el=>el.value);
  const traces = currentSeries().filter(([key])=>checked.includes(key));
  const rows = state.nodeSeries[state.selectedNode].slice(-state.sampleCount);
  let min = Infinity, max = -Infinity;
  for (const row of rows) for (const [key] of traces) {
    if (!Number.isFinite(row[key])) continue;
    min = Math.min(row[key], min);
    max = Math.max(row[key], max);
  }

  const empty = canvas.nextElementSibling;
  empty.hidden = Number.isFinite(min);
  canvas.hidden = !empty.hidden;
  if (!empty.hidden) {
    empty.textContent = !traces.length ? "勾选一条曲线" : "尚无" + units[state.unit] + "读数";
    return;
  }

  const w = canvas.clientWidth, h = canvas.clientHeight;
  const ctx = canvas.getContext("2d");
  canvas.width = w * devicePixelRatio;
  canvas.height = h * devicePixelRatio;
  ctx.scale(devicePixelRatio,devicePixelRatio);
  ctx.font = '12px system-ui, sans-serif';
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#52677b";
  const pad = (max-min)*.1 || Math.max(.1, Math.abs(min)*.05);
  min -= pad; max += pad;
  const digits = max-min < 1 ? 3 : max-min < 10 ? 2 : 1;
  const left = Math.max(ctx.measureText(min.toFixed(digits)).width, ctx.measureText(max.toFixed(digits)).width) + 10;
  const top = 10, bottom = h-27, right = w-10;
  const first = rows[0].receivedAt, last = rows.at(-1).receivedAt;
  const x = t => last === first ? (left+right)/2 : left + (t-first)/(last-first)*(right-left);
  const y = v => top + (max-v)/(max-min)*(bottom-top);
  ctx.strokeStyle = "#e3e9ee";
  ctx.textAlign = "right";
  for (let i=0; i<=4; i++) {
    const value = min + (max-min)*i/4;
    ctx.fillText(value.toFixed(digits),left-10,y(value));
    ctx.beginPath(); ctx.moveTo(left,y(value)); ctx.lineTo(right,y(value)); ctx.stroke();
  }
  ctx.textAlign = "left";
  ctx.fillText(formatTime.format(first),left,h-9);
  if (formatTime.format(last)!==formatTime.format(first)) {
    ctx.textAlign = "right";
    ctx.fillText(formatTime.format(last),right,h-9);
  }
  for (const [key,,,color] of traces) {
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    let previous;
    for (const row of rows) {
      if (!Number.isFinite(row[key])) {previous = null; continue;}
      const px=x(row.receivedAt), py=y(row[key]);
      if (previous && !row.resumed) ctx.lineTo(px,py);
      else {ctx.moveTo(px,py);ctx.fillRect(px-1.5,py-1.5,3,3);}
      previous = row;
    }
    ctx.stroke();
    if (previous) {
      ctx.beginPath();
      ctx.arc(x(previous.receivedAt),y(previous[key]),3,0,Math.PI*2);
      ctx.fill();
    }
  }
}

function startDefaultDeviceConnection() {
  dataSource?.stop();
  const source = createMQTTSource(mqtt);
  dataSource = source;
  state.nodes = {};
  state.nodeSeries = {mppt:[],channel_a:[],channel_b:[],channel_c:[]};
  source.onData((frame,node) => {
    if (source===dataSource) onDeviceData(frame,node);
  });
  source.onStatus(event => {
    if (source!==dataSource) return;
    state.mqttStatus = event.state;
    const wasReading = Object.keys(state.nodes).length > 0;
    if (event.state !== "connected") state.nodes = {};
    if (state.view !== "settings" && wasReading && event.state !== "connected") render();
    else {
      const status = view.querySelector(".connection");
      status.textContent = connectionText();
      status.dataset.state = state.mqttStatus;
    }
  });
  source.start(state.mqtt.deviceId);
}

function onDeviceData(frame, node) {
  if (state.mqttStatus !== "connected" || node === "voice") return;
  const previous = state.nodes[node];
  const row = {...frame[node], receivedAt:Date.now(), resumed:!previous};
  state.nodes[node] = row;
  if (DASHBOARD_RUNTIME_DEFAULTS.autoRecord && node !== "system") {
    const data = state.nodeSeries[node];
    data.push(row);
    if (data.length > state.sampleCount) data.splice(0,data.length-state.sampleCount);
  }
  if (state.view === "settings") return;
  if (node === "system") {
    document.getElementById("gateway").innerHTML = gatewayStats();
    view.querySelectorAll(".system button").forEach(button => button.disabled = false);
    return;
  }
  const dot = view.querySelector(`[data-node="${node}"] .indicator`);
  if (dot) dot.dataset.enabled = row.enabled;
  if (node !== state.selectedNode) return;
  if (!previous) document.getElementById("history")?.remove();
  if (node === "mppt") {
    document.getElementById("solarMeasurements").innerHTML = renderNodeCardMPPT();
    document.getElementById("solarControls").innerHTML = solarControls();
  } else {
    document.getElementById("outputMeasurements").innerHTML = outputMeasurements();
    if (!previous || isAC(row)!==isAC(previous) || previous.enabled!==row.enabled) {
      document.getElementById("controls").innerHTML = outputControls();
    } else if (!isAC(row)) {
      for (const kind of ["voltage","current"]) {
        const input = document.getElementById(kind + "_" + row.letter);
        if (!input.dataset.edited && input !== document.activeElement) {
          const value = row["set_"+kind];
          input.value = Number.isFinite(value) ? value : "";
          input.closest(".adjust").querySelector("[data-channel]").disabled = true;
        }
      }
    }
  }
  if (!pendingPaint) pendingPaint = requestAnimationFrame(() => {
    pendingPaint = null;
    if (state.view === "settings") return;
    if (state.chartMode === "wave") drawWave();
    else view.querySelector(".raw").innerHTML = renderRawView(state.nodeSeries[state.selectedNode]);
  });
}

function sendDeviceCommand(node, command) {
  const sent = state.nodes[node] && state.mqttStatus === "connected" && dataSource.sendCommand(node,command);
  showToast(sent ? "请求已发出，等设备回传" : "未发送，请检查网关连接");
  return sent;
}

function saveMqttConfigToState() {
  const form = document.getElementById("mqttConfig");
  if (!form.reportValidity()) return;
  const url = form.elements.mqttBroker.value.trim();
  if (!/^wss?:\/\//i.test(url)) {showToast("服务器地址需以 ws:// 或 wss:// 开头");return;}
  if (location.protocol === "https:" && !/^wss:/i.test(url)) {showToast("当前页面需要 wss:// 地址");return;}
  state.mqtt = normalizeMqttConfig({
    brokerUrl:url,
    deviceId:form.elements.mqttDeviceId.value.trim(),
    username:form.elements.mqttUsername.value.trim(),
    password:form.elements.mqttPassword.value
  });
  saveMqttConfig(state.mqtt);
  startDefaultDeviceConnection();
  showToast("网关配置已保存");
}

function renderSettings() {
  const m = state.mqtt;
  view.innerHTML = `<h1 class="heading">设置</h1>
    <div class="settings">
      <section class="config">
        <div class="row"><h2>MQTT 网关</h2>${connectionStatus()}</div>
        <form id="mqttConfig">
          <label>服务器地址<input id="mqttBroker" type="url" required spellcheck="false" autocomplete="off" value="${escapeHtml(m.brokerUrl)}"></label>
          <label>设备 ID<input id="mqttDeviceId" required pattern=".*\\S.*" spellcheck="false" autocomplete="off" value="${escapeHtml(m.deviceId)}"></label>
          <div class="field-pair">
            <label>用户名<input id="mqttUsername" type="text" autocomplete="username" value="${escapeHtml(m.username)}"></label>
            <label>密码<input id="mqttPassword" type="password" autocomplete="current-password"></label>
          </div>
          <div class="form-actions"><button class="primary" type="button" data-action="mqtt-save">保存并连接</button></div>
        </form>
        <label class="sample-setting">曲线采样点数<input id="sampleCount" type="number" value="${state.sampleCount}" min="300" max="10000" step="100"></label>
      </section>
      <div class="settings-side">
        <section id="account">${renderAccount()}</section>
        <section class="settings-links">
          <a class="row" href="./ra6w1.html">RA6W1 电源控制台<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></a>
          <a class="row" href="./setup.html">Wi-Fi 配网<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></a>
          <div id="version" class="row">${renderVersionPanel()}</div>
        </section>
      </div>
    </div>`;
  document.getElementById("mqttPassword").value = m.password;
  document.getElementById("mqttConfig").onsubmit = event => {event.preventDefault();saveMqttConfigToState();};
}

function renderAccount() {
  if (!state.cloudConfigured) return "<h2>云端账号</h2><p>尚未配置云端连接</p>";
  if (!state.cloudReady) return "<h2>云端账号</h2><p>正在读取账号…</p>";
  if (!state.cloudUser) return `
    <h2>云端账号</h2>
    <p>登录绑定开发板的账号，查看 RA6W1 实时读数。</p>
    <button class="login" type="button" data-action="sign-in-provider" data-provider="github">使用 GitHub 登录</button>`;

  const p = state.cloudProfile || {};
  const name = p.display_name || p.username || state.cloudUser.email || "云端账号";
  return `<div class="row">
      <div class="profile">
        <b class="avatar">${escapeHtml(getAvatarText(name))}</b>
        <div><h2>${escapeHtml(name)}</h2>${state.cloudUser.email && name!==state.cloudUser.email ? `<small>${escapeHtml(state.cloudUser.email)}</small>` : ""}</div>
      </div>
      <button type="button" class="logout" data-action="sign-out">退出登录</button>
    </div>
    <details>
      <summary>编辑个人资料</summary>
      <label>用户名<input id="profileUsername" type="text" value="${escapeHtml(p.username||"")}"></label>
      <label>昵称<input id="profileDisplay" type="text" value="${escapeHtml(p.display_name||"")}"></label>
      <label>简介<input id="profileBio" type="text" value="${escapeHtml(p.bio||"")}"></label>
      <button class="primary" type="button" data-action="save-profile">保存资料</button>
    </details>`;
}

function renderVersionPanel() {
  const v = state.appVersion;
  const label = v.checking ? "检查更新中" : v.error ? "无法检查更新" : escapeHtml(v.current || "—");
  return `<span>应用版本</span>${v.updateAvailable?
    `<button type="button" data-action="refresh-app">更新到 ${escapeHtml(v.latest)}</button>` :
    `<span>${label}</span>`}`;
}
async function signInProvider(provider) {
  try { cloud.signInWithOAuth(provider); } catch (e) { showToast(`登录失败：${e.message}`); }
}
async function signOutCloud() {
  await cloud.signOut(); state.cloudUser = null; state.cloudProfile = null; showToast("已退出登录"); document.getElementById("account").innerHTML=renderAccount();
}
async function saveProfile() {
  try {
    if (!state.cloudUser) throw new Error("请先登录");
    const u = cleanText(document.querySelector("#profileUsername")?.value || "");
    const d = cleanText(document.querySelector("#profileDisplay")?.value || "");
    if (!u) throw new Error("用户名不能为空");
    if (!d) throw new Error("昵称不能为空");
    state.cloudProfile = await cloud.upsertProfile({ id:state.cloudUser.id, username:u, display_name:d, bio:cleanText(document.querySelector("#profileBio")?.value||"") });
    showToast("个人资料已保存"); document.getElementById("account").innerHTML=renderAccount();
  } catch (e) { showToast(`保存失败：${e.message}`); }
}

async function checkAppVersion() {
  state.appVersion.checking = true; state.appVersion.error = ""; rerenderVersion();
  try {
    const r = await fetch(`./version.json?t=${Date.now()}`, { cache:"no-store" });
    if (!r.ok) throw new Error(`version.json ${r.status}`);
    const latest = String((await r.json()).version || "").trim();
    if (!latest) throw new Error("version.json 缺少 version 字段");
    const cur = localStorage.getItem(APP_VERSION_KEY) || "";
    if (!cur) { localStorage.setItem(APP_VERSION_KEY, latest); state.appVersion.current = latest; state.appVersion.latest = latest; }
    else { state.appVersion.current = cur; state.appVersion.latest = latest; state.appVersion.updateAvailable = cur !== latest; }
  } catch (e) { state.appVersion.error = e.message; }
  finally { state.appVersion.checking = false; rerenderVersion(); }
}
function rerenderVersion() { if (state.view === "settings") document.getElementById("version").innerHTML=renderVersionPanel(); }

async function refreshAppAssets() {
  const latest = state.appVersion.latest;
  try {
    if ("caches" in window) { const keys = await caches.keys(); await Promise.all(keys.filter((k) => k.startsWith(SW_CACHE_PREFIX)).map((k) => caches.delete(k))); }
    if ("serviceWorker" in navigator) { const regs = await navigator.serviceWorker.getRegistrations(); await Promise.all(regs.map((r) => r.unregister())); }
    if (latest) localStorage.setItem(APP_VERSION_KEY, latest);
    showToast("正在更新应用"); setTimeout(() => location.reload(), 300);
  } catch (e) { showToast(`未完成更新，${e.message}`); }
}
function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("./sw.js").catch(error => console.warn("无法启用离线缓存", error));
}

// ============================================================
//  Utils
// ============================================================

function showToast(msg) {
  if (toastTimer) clearTimeout(toastTimer);
  toast.textContent = msg; toast.classList.add("is-visible");
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2800);
}
function escapeHtml(v) { return String(v ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
function getAvatarText(l) { const t = String(l||"").trim(); return t ? t.slice(0,1).toUpperCase() : "?"; }
function cleanText(v) { return String(v||"").trim().replace(/\s+/g," "); }


boot();
