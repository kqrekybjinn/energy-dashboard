const panel = document.getElementById("benchPower");
const titles = {waitwifi:"等待联网", normal1:"联网 1", normal2:"联网 2", eco1:"慢报 1", eco2:"慢报 2"};

async function showMeasurements() {
  const res = await fetch("./ra6w1-power.json");
  if (!res.ok) throw new Error("台架记录读取失败 " + res.status);
  const runs = await res.json();
  const [wait, first, eco1, eco2, last] = runs;
  const online = ((first.mw + last.mw) / 2).toFixed(1);
  const eco = ((eco1.mw + eco2.mw) / 2).toFixed(1);
  panel.dataset.answer = "校准前，子板等待联网时平均功耗约 "+wait.mw.toFixed(1)+" 毫瓦。校准后，联网时约 "+online+
    " 毫瓦，平均电流 "+((first.ma+last.ma)/2).toFixed(1)+" 毫安。降低上报频率后约 "+eco+" 毫瓦，短时测试未见明显节电。";
  panel.innerHTML = `
    <div class="row"><h3>子板功耗</h3><small class="tag">台架记录 · 2026-12-26</small></div>
    <p class="pm-note">USB 供电 · VBAT_A · 每组 4 秒。联网和慢报均已做空板零点校准，等待联网为校准前参考。</p>
    <div class="pm-tabs" role="group" aria-label="选择历史采样"></div>
    <div class="pm-values"></div>
    <div class="row"><small>电流 · mA</small><small><b style="color:#195fca">━ 均值</b>　<b style="color:#8b5b12">┃ 峰值</b>　每格约 40 ms</small></div>
    <svg viewBox="0 0 400 140" role="img" aria-label="历史电流变化"></svg>
    <p class="pm-note" id="pmCompare"></p>
    <details class="pm-note"><summary>如何测量？查看 J6 验证结果</summary>
    <p>主板独立测量电路以 128 kS/s 采集，逐点计算电压与电流的乘积再取平均。空底板校准后残余均值为 3.41 µA。只测子板电源轨，不包含功率板。</p>
    <p>J6 外部输入接地两次均约 0.24 mV，接 VDDIO 两次均约 3.2712 V。仅做通道对照，未校验绝对精度。</p></details>`;
  const tabs = panel.querySelector(".pm-tabs");
  const plot = panel.querySelector("svg");
  const values = panel.querySelector(".pm-values");
  panel.querySelector("#pmCompare").textContent = "MQTT 上报间隔从 0.5 秒延长到 2 秒。两轮平均功耗从 "+online+
    " 变为 "+eco+" mW，短时测试未见明显节电。无线省电保持关闭。";
  for (const run of runs) {
    const button = document.createElement("button");
    button.textContent = titles[run.id];
    tabs.append(button);
    button.onclick = () => {
      for (const b of tabs.children) b.setAttribute("aria-pressed", b === button);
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
        '<path d="'+bars+'" stroke="#e7a736" stroke-width="1.8"/><path d="'+line+'" stroke="#195fca" stroke-width="2" fill="none"/>';
    };
  }
  tabs.children[1].click();
  panel.hidden = false;
}

showMeasurements().catch(error => {
  console.error(error);
  panel.hidden = false;
  panel.textContent = "未能加载历史台架记录。刷新页面可重试。";
});
