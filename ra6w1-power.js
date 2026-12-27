const panel = document.getElementById("benchPower");
const titles = {waitwifi:"等待联网", normal1:"联网 1", normal2:"联网 2", eco1:"慢报 1", eco2:"慢报 2"};

async function showMeasurements() {
  const res = await fetch("./ra6w1-power.json");
  if (!res.ok) throw new Error("功耗记录读取失败 " + res.status);
  const runs = await res.json();
  const [, first, eco1, eco2, last] = runs;
  const online = ((first.mw + last.mw) / 2).toFixed(1);
  const eco = ((eco1.mw + eco2.mw) / 2).toFixed(1);
  panel.dataset.answer = "子板联网时平均功耗 "+online+" 毫瓦，平均电流 "+((first.ma+last.ma)/2).toFixed(1)+
    " 毫安。上报间隔从 0.5 秒延长到 2 秒后，平均功耗 "+eco+" 毫瓦。";
  panel.innerHTML = `
    <div class="row"><h2>子板功耗</h2><small>历史记录 · <time datetime="2026-12-26">2026-12-26</time></small></div>
    <div class="pm-tabs" role="group" aria-label="选择历史采样"></div>
    <div class="pm-values"></div>
    <div class="row"><small id="pmCondition"></small>
      <div class="legend"><span>均值</span><span>峰值</span></div>
    </div>
    <svg viewBox="0 0 400 140" role="img" aria-label="历史电流变化"></svg>
    <details class="pm-note"><summary>采样条件与 J6 读数</summary>
    <p id="pmCompare"></p>
    <p>USB 供电，测量子板 VBAT_A。每组 4 秒，曲线每格约 40 毫秒。等待联网为校准前数据，其余已扣除空板零点。</p>
    <p>采样率 128 kS/s。逐点计算电压与电流的乘积后取平均。空底板校准后残余均值为 3.41 µA。</p>
    <p>J6 外部输入接地两次均约 0.24 mV，接 VDDIO 两次均约 3.2712 V。仅做通道对照，未校验绝对精度。</p></details>`;
  const tabs = panel.querySelector(".pm-tabs");
  const plot = panel.querySelector("svg");
  const values = panel.querySelector(".pm-values");
  panel.querySelector("#pmCompare").textContent = "MQTT 上报间隔从 0.5 秒延长到 2 秒。两轮平均功耗从 "+online+
    " 变为 "+eco+" mW，两组差异小于重复测量的波动。";
  for (const run of runs) {
    const button = document.createElement("button");
    button.textContent = titles[run.id];
    tabs.append(button);
    button.onclick = () => {
      for (const b of tabs.children) b.setAttribute("aria-pressed", b === button);
      panel.querySelector("#pmCondition").textContent = "电流 mA · " +
        (run.id === "waitwifi" ? "校准前" : run.id.startsWith("eco") ? "每 2 秒上报" : "每 0.5 秒上报");
      values.replaceChildren();
      for (const [label,value] of [["平均功耗",run.mw.toFixed(1)+" mW"],["平均电流",run.ma.toFixed(2)+" mA"],
        ["峰值电流",run.peak.toFixed(1)+" mA"],["平均电压",run.volts.toFixed(3)+" V"]]) {
        const item = document.createElement("div");
        item.innerHTML = "<small></small><b></b>";
        item.firstChild.textContent = label;
        item.lastChild.textContent = value;
        values.append(item);
      }
      const x = i => 35 + 348 * i * 5120 / run.samples;
      const y = ma => 116 - 0.28 * ma;
      let bars = "", line = "";
      run.trace.forEach(([avg,peak],i) => {
        bars += "M"+x(i)+","+y(avg)+"V"+y(peak);
        line += (i?"L":"M")+x(i)+","+y(avg);
      });
      plot.innerHTML = [0,175,350].map(n =>
        '<path stroke="#dbe3ed" d="M35 '+y(n)+'h348"/><text x="0" y="'+(y(n)+4)+'">'+n+'</text>').join("")+
        '<text x="33" y="137">0 s</text><text x="201" y="137">2 s</text><text x="367" y="137">4 s</text>'+
        '<path d="'+bars+'" stroke="#d58e13" stroke-width="1.8"/><path d="'+line+'" stroke="#2465ed" stroke-width="2" fill="none"/>';
    };
  }
  tabs.children[1].click();
  panel.hidden = false;
}

showMeasurements().catch(error => {
  console.error(error);
  panel.hidden = false;
  panel.textContent = "未能加载历史功耗记录。刷新页面可重试。";
});
