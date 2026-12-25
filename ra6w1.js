import { cloud } from "./cloud.js";

const el = id => document.getElementById(id);
const local = location.origin === "http://127.0.0.1:8766";
const rows = [];
const canvas = document.querySelector("canvas");
const dialog = document.querySelector("dialog");
const time = at => new Date(at).toTimeString().slice(0,8);
let running = false, timer;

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
  if (rows.length && r.uptime_ms<rows.at(-1).uptime_ms) rows.length=0;
  rows.push(r);
  if (rows.length>60) rows.shift();
  const seconds=Math.floor(r.uptime_ms/1000);
  el("up").textContent=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,"0")).join(":");
  el("heap").innerHTML=(r.heap_free_bytes/1024).toFixed(1)+" <span>KiB</span>";
  el("low").textContent="最低 "+(r.heap_min_ever_bytes/1024).toFixed(1)+" KiB";
  el("clock").innerHTML=(r.clock_hz/1e6)+" <span>MHz</span>";
  el("wifi").textContent=({ipv4_up:"已连接",setup:"配网中",associating:"连接中",waiting_for_hotspot:"等待热点"})[r.wifi] || "未就绪";
  el("dns").textContent="DNS "+(r.dns==="ok"?"正常":r.dns || "未知");
  el("stamp").textContent="最近采集 "+time(r.at);
  el("count").textContent=rows.length+" 个采样点";
  el("export").disabled=false;
  draw();
}

function stop(label) {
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
  if (document.hidden && running) stop("已暂停 · 页面切到后台");
});
let monitoring=false, generation=0, expiry;
const columns="uptime_ms,clock_hz,heap_free_bytes,heap_min_ever_bytes,tool_calls,errors,wifi,dns,at";

let stream, watchdog, receiving=false;

function closeStream() {
  clearTimeout(watchdog);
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
      if (current!==generation || topic!=="ra6w1/live" || packet.retain || bytes.length!==24 || bytes[0]!==1) return;
      const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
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
      render(r);
      el("stamp").textContent="收到于 "+time(r.at)+"."+String(r.at%1000).padStart(3,"0");
      showServices(r);
      clearTimeout(watchdog);
      watchdog=setTimeout(()=>{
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
      state("等待首次上报");
      notice("还没有收到板子的读数。");
    } else {
      if (rows.at(-1)?.at>r.at) rows.length=0;
      if (rows.at(-1)?.at!==r.at) render(r);
      el("stamp").textContent="收到于 "+new Date(r.at).toLocaleString();
      showServices(r);
      const stale=()=>{
        state("数据已过期 · 设备可能离线");
        notice("超过 45 秒没有新上报，以下为最后一次读数。");
      };
      if (r.age_s>=45) stale();
      else {
        state("云端快照 · Supabase",true);
        notice("");
        expiry=setTimeout(stale,(45-r.age_s)*1000);
      }
    }
  } catch (error) {
    if (current!==generation || receiving) return;
    clearTimeout(expiry);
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
  el("stamp").textContent="仅在当前浏览器读取文件";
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
    notice("使用绑定的 GitHub 账号查看实板数据。家庭 Wi-Fi 配网无需登录。");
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
