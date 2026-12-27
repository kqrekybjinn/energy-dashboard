const wifiState = {ipv4_up:"已连接",setup:"配网模式",associating:"正在联网",waiting_for_hotspot:"等待联网",waiting_for_network:"等待联网"};
export const benchQuery = /功耗|子板电流|j6|外部测量口/i;

function duration(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return (h ? h+"小时" : "") + (m ? m+"分" : "") + s%60+"秒";
}

export function answerFromSample(question, sample, now) {
  const q = question.replace(/[\s-]/g,"").toLowerCase();
  if (/开启|打开|关闭|关机|调节|设置|重启|复位|启动电源|切换|清除|停机|使能|烧录|下发/.test(q))
    return "这里只能查询设备读数，未执行任何操作。";
  if (/j6|外部测量口/.test(q))
    return "历史验证中，J6 接地约 0.24 毫伏，接板内供电约 3.2712 伏。当前没有实时采样。";
  if (benchQuery.test(q))
    return globalThis.document?.getElementById("benchPower")?.dataset.answer || "未载入子板功耗记录。";
  if (/电压/.test(q) && sample?.source === "USB 采集" && now < sample.until) {
    const s = sample.row.supply;
    if (Number.isFinite(s?.vin_mv) && Number.isFinite(s.vout_mv))
      return "输入 " + (s.vin_mv/1000).toFixed(3) + " 伏，输出 " + (s.vout_mv/1000).toFixed(3) + " 伏。";
  }
  if (/电流|电压|电源|温度|功率|效率|电池|电量|pwm|adc|占空比/.test(q))
    return "当前遥测没有这项读数。可以查询运行时间、内存或网络状态。";
  if (!sample) return "当前没有可用的设备读数，请先连接设备或恢复监测。";
  if (now >= sample.until) return "读数已过期，请等待新数据后再查询。";

  const r = sample.row;
  const details = [];
  const overview = /概况|概览|怎么样了|查询状态|设备状态|开发板状态|运行状态|板子状态/.test(q);
  if (overview || /多久|开机|运行时间|运行时长|在线时长|几秒|几分钟|多少秒|uptime/.test(q))
    details.push("已运行"+duration(r.uptime_ms));
  if (overview || /内存|堆|heap|ram|可用空间/.test(q))
    details.push("空闲堆内存 "+(r.heap_free_bytes/1024).toFixed(1)+" KiB，启动以来最低 "+(r.heap_min_ever_bytes/1024).toFixed(1)+" KiB");
  if (overview || /wifi|网络|联网|热点|信号|无线|rssi/.test(q))
    details.push("Wi-Fi "+(wifiState[r.wifi] || "状态未知")+(r.rssi ? "，信号 "+r.rssi+" dBm" : "，信号强度未上报"));
  if (/dns|域名|网络/.test(q)) details.push("DNS "+({ok:"正常",failed:"解析失败"}[r.dns] || "未上报"));
  if (overview || /飞书|机器人/.test(q))
    details.push("飞书"+(r.feishu == null ? "状态未上报" : r.feishu ? "已连接" : "未连接"));
  if (/主频|时钟|频率|cpu/.test(q))
    details.push((sample.source==="EMQX" ? "配置主频 " : "上报主频 ")+r.clock_hz/1e6+" MHz");
  if (/调用|工具/.test(q)) details.push("工具调用 "+r.tool_calls+" 次");
  if (/报错|错误|异常/.test(q)) details.push("软件错误计数 "+r.errors+" 次");
  if (!details.length && /在线|连接/.test(q))
    return sample.source==="云端快照" ? "只有云端快照，无法确认此刻是否在线。" : "刚收到设备读数。";
  return details.length ? details.join("。")+"。" : "试试查询运行时间、剩余内存、网络或飞书状态。";
}
