import { cloud } from "./cloud.js";
import { updateSupply } from "./ra6w1-supply.js";
import { answerFromSample, benchQuery } from "./ra6w1-ask.js";
import "./ra6w1-power.js";

const el = id => document.getElementById(id);
const local = location.origin === "http://127.0.0.1:8766";
const rows = [];
const canvas = document.querySelector("canvas");
const dialog = document.querySelector("dialog");
const time = at => new Date(at).toTimeString().slice(0,8);
let running = false, timer;
let sample, benchReply=false;
const question = el("question");
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const canListen = window.isSecureContext && Boolean(Recognition);
const canSpeak = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
const hint = (canListen ? "语音可能由浏览器在线识别。确认文字后点查询。"
  : "当前浏览器无法语音输入，可打字或使用键盘听写。") + (canSpeak ? "" : "当前浏览器无法朗读。");
el("voiceHint").textContent = hint;
el("mic").hidden = !canListen;
el("speak").hidden = !canSpeak;
let listening, speaking;

function updateInput() {
  const active = Boolean(listening);
  question.readOnly = active;
  el("mic").setAttribute("aria-pressed",String(active));
  el("mic").setAttribute("aria-label",active ? "结束录音" : "语音输入");
  el("send").disabled = active || !question.value.trim();
}
question.oninput = updateInput;

function stopPlayback() {
  if (!speaking) return;
  speaking = null;
  speechSynthesis.cancel();
  el("speak").textContent = "朗读";
}

function stopListening() {
  if (!listening) return;
  listening.abort();
  listening = null;
  el("voiceHint").textContent = hint;
  updateInput();
}

el("mic").onclick = () => {
  if (listening) {
    listening.stop();
    el("voiceHint").textContent = "正在识别…";
    return;
  }
  stopPlayback();
  const input = new Recognition();
  input.lang = "zh-CN";
  input.interimResults = true;
  input.onresult = event => {
    if (input!==listening) return;
    question.value = Array.from(event.results,part=>part[0].transcript).join("").slice(0,question.maxLength);
  };
  input.onerror = event => {
    if (input!==listening) return;
    const errors = {
      "not-allowed":"请在浏览器设置中允许麦克风访问，或直接打字。",
      "service-not-allowed":"浏览器不允许语音识别，请用键盘听写。",
      "audio-capture":"麦克风不可用，请检查设备或使用键盘。",
      "network":"语音服务连接失败，可用键盘听写。",
      "no-speech":"没有听清，请再试一次或打字。"
    };
    el("voiceHint").textContent = errors[event.error] || "语音识别不可用，请改用文字。";
    listening = null;
    updateInput();
  };
  input.onend = () => {
    if (input!==listening) return;
    listening = null;
    el("voiceHint").textContent = question.value.trim() ? "请确认识别文字，再点查询。" : hint;
    updateInput();
  };
  try {
    input.start();
    listening = input;
    el("voiceHint").textContent = "正在听，说完后停顿或点方块结束。";
    updateInput();
  } catch (error) {
    console.warn("无法启动语音识别",error.name);
    el("voiceHint").textContent = "无法启动麦克风，可改用键盘听写。";
  }
};

for (const button of document.querySelectorAll("[data-query]")) {
  button.onclick = () => {
    stopListening();
    question.value = button.dataset.query;
    updateInput();
  };
}

el("ask").onsubmit = event => {
  event.preventDefault();
  if (listening || !question.value.trim()) return;
  question.blur();
  stopPlayback();
  const now = Date.now();
  const text = answerFromSample(question.value,sample,now);
  benchReply = benchQuery.test(question.value.replace(/\s/g,""));
  el("seePower").hidden = !benchReply || !el("benchPower").dataset.answer;
  el("replyAt").textContent = benchReply ? "台架记录 · 历史数据" : sample && now<sample.until
    ? sample.source+" · "+time(sample.row.at) : "设备查询";
  el("answer").textContent = text;
  el("reply").hidden = false;
  el("voiceHint").textContent = hint;
};

el("speak").onclick = () => {
  if (speaking) return stopPlayback();
  stopListening();
  const voice = new SpeechSynthesisUtterance(el("replyAt").textContent+"。"+el("answer").textContent);
  voice.lang = "zh-CN";
  voice.onend = voice.onerror = event => {
    if (voice!==speaking) return;
    if (event.type==="error") el("voiceHint").textContent = "朗读失败，请检查系统中文语音设置。";
    el("speak").textContent = "朗读";
    speaking = null;
  };
  speaking = voice;
  el("speak").textContent = "停止";
  speechSynthesis.speak(voice);
};

function setSample(row,source,ttl) {
  if (!row) updateSupply(null,false);
  else if (source==="云端快照") updateSupply(row.supply ?? null,false);
  if (!row && sample && !benchReply) {
    stopPlayback();
    el("reply").hidden = true;
  }
  sample = row ? {row,source,until:Date.now()+ttl} : null;
  el("askMode").textContent = row ? "只读 · "+source : "只读 · 暂无新数据";
}

el("setup").onclick = () => dialog.showModal();
el("close").onclick = () => dialog.close();
el("user").href = "./index.html?view=settings";
if (local && cloud.session) {
  cloud.getUser().then(user => {
    el("user").textContent = (user.user_metadata?.user_name || "已登录") + " · 设置";
  }).catch(error => {
    console.warn("账号连接失败",error);
    el("user").textContent = "账号未连接 · 设置";
  });
}

function state(label, live=false) {
  el("state").textContent = label;
  el("state").classList.toggle("live",live);
}

function notice(text) {
  el("notice").textContent = text;
  el("notice").hidden = !text;
}

function draw() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * devicePixelRatio;
  canvas.height = h * devicePixelRatio;
  const c = canvas.getContext("2d");
  c.scale(devicePixelRatio,devicePixelRatio);
  c.font = "12px Segoe UI, sans-serif";
  c.fillStyle = "#62758d";
  if (!rows.length) {
    c.textAlign = "center";
    c.fillText("连接设备后显示实测曲线",w/2,h/2);
    return;
  }
  const min = Math.floor(Math.min(...rows.map(r=>r.heap_min_ever_bytes))/1024)-1;
  const max = Math.ceil(Math.max(...rows.map(r=>r.heap_free_bytes))/1024)+1;
  const y = k => 12+(max-k)/(max-min)*(h-44);
  const x = i => 64+(w-96)*(rows[i].at-rows[0].at)/(rows.at(-1).at-rows[0].at || 1);
  for (let i=0;i<=4;i++) {
    const k = min+(max-min)*i/4;
    c.fillText(k.toFixed(1)+" KiB",0,y(k)+4);
    c.fillStyle="#e4edf6"; c.fillRect(60,y(k),w-82,1); c.fillStyle="#62758d";
  }
  c.textAlign="center";
  let last=-100;
  rows.forEach((r,i)=>{
    if(x(i)-last>=76) {
      c.fillText(time(r.at),x(i),h-6);
      last=x(i);
    }
  });
  for (const [field,color] of [["heap_min_ever_bytes","#12a391"],["heap_free_bytes","#2465ed"]]) {
    c.beginPath();
    rows.forEach((r,i)=>{
      const gap=i && r.at-rows[i-1].at>(receiving?1800:monitoring?45000:10000);
      if (!i || gap) c.moveTo(x(i),y(r[field]/1024));
      else c.lineTo(x(i),y(r[field]/1024));
    });
    c.strokeStyle=color; c.lineWidth=2; c.stroke();
    c.fillStyle=color;
    rows.forEach((r,i)=>{
      c.beginPath(); c.arc(x(i),y(r[field]/1024),rows.length<20?3:1.5,0,2*Math.PI); c.fill();
    });
  }
}
new ResizeObserver(draw).observe(canvas);

function render(r) {
  canvas.closest(".chart").hidden=false;
  if (rows.length && r.uptime_ms<rows.at(-1).uptime_ms) rows.length=0;
  rows.push(r);
  if (rows.length>60) rows.shift();
  const seconds=Math.floor(r.uptime_ms/1000);
  el("up").textContent=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,"0")).join(":");
  el("heap").innerHTML=(r.heap_free_bytes/1024).toFixed(1)+" <span>KiB</span>";
  el("low").textContent="最低 "+(r.heap_min_ever_bytes/1024).toFixed(1)+" KiB";
  el("clock").innerHTML=(r.clock_hz/1e6)+" <span>MHz</span>";
  el("clockSource").textContent=receiving ? "固件配置值" : "上报值";
  el("wifi").textContent=({ipv4_up:"已连接",setup:"配网模式",associating:"正在联网",waiting_for_network:"等待联网",waiting_for_hotspot:"等待联网"})[r.wifi] || "未就绪";
  el("dns").textContent="DNS "+(r.dns==="ok"?"正常":r.dns || "未知");
  el("stamp").textContent="最近采集 "+time(r.at);
  el("count").textContent=rows.length+" 个采样点";
  el("export").disabled=false;
  draw();
}

function stop(label) {
  setSample(null);
  running=false;
  clearTimeout(timer);
  el("toggle").textContent="连接设备";
  state(label);
}

async function read() {
  el("refresh").disabled=el("toggle").disabled=true;
  if (!running || !rows.length) state("正在读取设备…");
  try {
    const response=await fetch("./api/status",{headers:{"X-RA6W1":"read"},cache:"no-store",signal:AbortSignal.timeout(8000)});
    if (!response.ok) throw new Error("读取失败 "+response.status);
    const r=await response.json();
    setSample(r,"USB 采集",10000);
    render(r);
    notice("");
    state(running?"实时采集中 · J-Link RTT":"单次采样完成",running);
  } catch (e) {
    console.warn("采集失败",e);
    stop("设备不可用");
    notice("请检查 USB、调试器占用和固件版本。"+(rows.length?"页面保留上一次读数。":""));
  } finally {
    el("refresh").disabled=el("toggle").disabled=false;
    if (running) timer=setTimeout(read,4000);
  }
}
el("toggle").onclick=()=>{
  if (running) return stop("已暂停 · 保留最后读数");
  running=true;
  el("toggle").textContent="暂停采集";
  read();
};
el("refresh").onclick=()=>{clearTimeout(timer);read()};
document.addEventListener("visibilitychange",()=>{
  if (document.hidden) {
    stopListening();
    stopPlayback();
    setSample(null);
  }
  if (document.hidden && running) stop("已暂停 · 页面切到后台");
});
let monitoring=false, generation=0, expiry;
const columns="uptime_ms,clock_hz,heap_free_bytes,heap_min_ever_bytes,tool_calls,errors,wifi,dns,at";

let stream, watchdog, supplyTimeout, receiving=false;

function closeStream() {
  clearTimeout(watchdog);
  clearTimeout(supplyTimeout);
  updateSupply(null,false);
  receiving=false;
  stream?.end(true);
  stream=null;
}

async function openStream() {
  const current=generation;
  try {
    const [{default:mqtt},password]=await Promise.all([
      import("./vendor/mqtt-5.10.3.js"),cloud.viewerSecret()
    ]);
    if (current!==generation || !password) return;
    const client=mqtt.connect("wss://hcf10352.ala.cn-shenzhen.emqxsl.cn:8084/mqtt",{
      username:"ra6w1_view",password,clean:true,protocolVersion:4,
      keepalive:30,reconnectPeriod:5000,connectTimeout:8000,resubscribe:false
    });
    stream=client;
    client.on("connect",()=>client.subscribe("ra6w1/live",{qos:0},(error,grants)=>{
      if (error || grants[0]?.qos!==0) console.warn("实时订阅未获确认");
    }));
    client.on("error",()=>console.warn("MQTT 连接失败，使用 Supabase 快照"));
    client.on("message",(topic,bytes,packet)=>{
      if (current!==generation || topic!=="ra6w1/live" || packet.retain) return;
      const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      if (bytes.length===20 && bytes[0]===2 && receiving) {
        const s={rev:v.getUint32(4),ack:v.getUint32(8),mv:v.getUint16(12),ma:v.getUint16(14),
          ovp_mv:v.getUint16(16),ocp_ma:v.getUint16(18),mode:bytes[1]&1?"CC":"CV",
          enabled:Boolean(bytes[1]&2),source:["boot","page","feishu"][bytes[2]]};
        if (!s.rev || !s.source || bytes[1]>3 || s.mv>24000 || s.ma>3000 ||
            s.ovp_mv>26000 || s.ocp_ma>3500 || s.ovp_mv<s.mv || s.ocp_ma<s.ma) return;
        clearTimeout(supplyTimeout);
        updateSupply(s,true);
        supplyTimeout=setTimeout(()=>updateSupply(null,false),5000);
        return;
      }
      if (bytes.length!==24 || bytes[0]!==1) return;
      const r={at:Date.now(),uptime_ms:v.getUint32(4),clock_hz:160000000,
        heap_free_bytes:v.getUint32(8),heap_min_ever_bytes:v.getUint32(12),
        tool_calls:v.getUint32(16),errors:v.getUint32(20),wifi:"ipv4_up",
        dns:bytes[2]&2?"ok":"failed",feishu:Boolean(bytes[2]&1),rssi:v.getInt8(1)||null};
      if (!receiving) {
        rows.length=0;
        clearTimeout(timer);
        clearTimeout(expiry);
        receiving=true;
        state("实时监测 · EMQX",true);
        notice("");
      }
      setSample(r,"EMQX",4000);
      render(r);
      el("stamp").textContent="收到于 "+time(r.at)+"."+String(r.at%1000).padStart(3,"0");
      showServices(r);
      clearTimeout(watchdog);
      watchdog=setTimeout(()=>{
        clearTimeout(supplyTimeout);
        setSample(null);
        receiving=false;
        state("实时数据中断 · 正在获取快照");
        readCloud();
      },4000);
    });
  } catch (error) {
    console.warn("实时通道不可用，保留快照",error.message);
  }
}

function showServices(r) {
  el("services").hidden=false;
  el("services").textContent="Wi-Fi "+(r.rssi==null?"信号未知":r.rssi+" dBm")+"  ·  飞书 "+(r.feishu?"已连接":"未连接")+"  ·  工具调用 "+r.tool_calls+" 次";
}

function pauseCloud() {
  setSample(null);
  closeStream();
  monitoring=false;
  generation++;
  clearTimeout(timer);
  clearTimeout(expiry);
  el("remote").textContent="云端监测";
}

async function readCloud() {
  const current=generation;
  try {
    const r=await cloud.boardStatus();
    if (current!==generation || receiving) return;
    clearTimeout(expiry);
    if (!r) {
      setSample(null);
      state("等待首次上报");
      notice("还没有收到板子的读数。");
    } else {
      if (rows.at(-1)?.at>r.at) rows.length=0;
      if (rows.at(-1)?.at!==r.at) render(r);
      el("stamp").textContent="收到于 "+new Date(r.at).toLocaleString();
      showServices(r);
      const stale=()=>{
        setSample(null);
        state("数据已过期 · 设备可能离线");
        notice("超过 45 秒没有新上报，以下为最后一次读数。");
      };
      if (r.age_s>=45) stale();
      else {
        setSample(r,"云端快照",(45-r.age_s)*1000);
        state("云端快照 · Supabase",true);
        notice("");
        expiry=setTimeout(stale,(45-r.age_s)*1000);
      }
    }
  } catch (error) {
    if (current!==generation || receiving) return;
    clearTimeout(expiry);
    setSample(null);
    state("云端读取失败");
    notice(error.message==="Board owner only"?"请用绑定开发板的 GitHub 账号登录。":"请检查网络和登录状态。已有读数仅供参考。");
    if (/owner only|refresh token|JWT|登录|permission denied|invalid claim/i.test(error.message)) {
      pauseCloud();
      el("remote").textContent="重新登录";
      el("remote").onclick=login;
    }
  }
  if (current===generation) timer=setTimeout(readCloud,10000);
}

function login() {
  sessionStorage.setItem("returnToBoard","1");
  cloud.signInWithOAuth("github");
}

function startCloud() {
  pauseCloud();
  monitoring=true;
  rows.length=0;
  for (const key of ["up","heap","clock","wifi","low","dns","stamp"]) el(key).textContent="—";
  el("count").textContent="0 个采样点";
  canvas.closest(".chart").hidden=true;
  el("export").disabled=true;
  el("services").hidden=true;
  draw();
  notice("");
  state("正在读取 Supabase…");
  el("remote").textContent="暂停监测";
  readCloud();
  openStream();
}

if (!local) {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js")
    .catch(error=>console.warn("离线缓存不可用",error));
  el("stamp").textContent="支持登录查看或导入历史数据";
  el("import").hidden=false;
  el("import").onclick=()=>el("file").click();
  el("file").onchange=async event=>{
    const file=event.target.files[0];
    if (!file) return;
    event.target.value="";
    try {
      const fields=columns;
      if (file.size>65536) throw new Error("文件过大");
      const [header,...lines]=(await file.text()).trim().split(/\r?\n/);
      if (header!==fields || !lines.length || lines.length>60) throw new Error("文件格式不符");
      let previous=0;
      const samples=lines.map(line=>{
        const values=line.split(",");
        if (values.length!==9 || !/^\w+$/.test(values[6]) || !/^\w*$/.test(values[7])) throw new Error("网络字段无效");
        const row={};
        fields.split(",").forEach((key,i)=>{
          if (i===6 || i===7) row[key]=values[i];
          else {
            if (!/^\d{1,13}$/.test(values[i])) throw new Error("数值无效");
            row[key]=Number(values[i]);
          }
        });
        if (row.at<=previous || row.heap_free_bytes<row.heap_min_ever_bytes) throw new Error("采样记录异常");
        previous=row.at;
        return row;
      });
      pauseCloud();
      if (!cloud.session) el('remote').textContent='GitHub 登录';
      el('services').hidden=true;
      rows.length=0;
      rows.push(...samples.slice(0,-1));
      render(samples.at(-1));
      state("历史记录 · 非实时");
      el("stamp").textContent=new Date(rows.at(-1).at).toLocaleString();
      notice("以下为导入文件的历史读数，文件仅在当前页面处理。");
    } catch (e) {
      notice(e.message+"，请使用本机上位机导出的原始 CSV。");
    }
  };
  state("登录后查看云端状态");
  el("remote").hidden=false;
  el("toggle").hidden=el("refresh").hidden=true;
  if (!cloud.session) {
    el("remote").textContent="GitHub 登录";
    el("remote").onclick=login;
    notice("请用绑定开发板的 GitHub 账号登录。配网无需登录。");
  } else {
    el("remote").onclick=()=>{
      if (monitoring) { pauseCloud(); state("已暂停 · 保留最后读数"); }
      else startCloud();
    };
    document.addEventListener("visibilitychange",()=>{
      if (!monitoring) return;
      generation++;
      clearTimeout(timer);
      closeStream();
      clearTimeout(expiry);
      if (!document.hidden) { state("正在更新…"); readCloud(); openStream(); }
    });
    startCloud();
  }
}
el("export").onclick=()=>{
  const keys=columns.split(',');
  const csv=[keys.join(","),...rows.map(row=>keys.map(key=>row[key]).join(","))].join("\r\n");
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));
  link.download="RA6W1-"+rows.at(-1).at+".csv";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
