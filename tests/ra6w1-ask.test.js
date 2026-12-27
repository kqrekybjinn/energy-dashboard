import assert from "node:assert/strict";
import {answerFromSample} from "../ra6w1-ask.js";

const row = {uptime_ms:7384250, clock_hz:160000000, heap_free_bytes:153600,
  heap_min_ever_bytes:122880, wifi:"ipv4_up", dns:"ok", rssi:-65, feishu:false,
  tool_calls:16, errors:0};
const live = {row, source:"EMQX", until:4000};
const ask = question => answerFromSample(question,live,3999);

assert.match(ask("开机多久了，还剩多少内存？"),/2小时3分4秒.*150.0 KiB.*120.0 KiB/);
assert.match(ask("Wi-Fi 信号和 DNS 正常吗？"),/-65 dBm.*DNS 正常/);
assert.match(ask("飞书状态和工具调用次数，有错误吗？"),/飞书未连接.*16 次.*0 次/);
assert.match(ask("CPU 频率"),/配置主频 160 MHz/);
assert.match(ask("请打开电源"),/未执行/);
assert.match(ask("输入电压呢"),/没有这项/);
assert.match(ask("子板电流是多少"),/未载入/);
assert.match(ask("J6 外部测量口"),/历史验证.*3.2712.*没有实时/);
assert.match(ask("明天天气"),/试试查询/);
assert.match(answerFromSample("设备状态",null,1),/没有可用/);
assert.match(answerFromSample("内存",live,4000),/过期/);
assert.match(answerFromSample("设备在线吗",{...live,source:"云端快照"},100),/无法确认/);
assert.match(answerFromSample("飞书和信号",{...live,row:{...row,rssi:0,feishu:undefined}},1),/强度未上报.*飞书状态未上报/);
const usb = { ...live, source:"USB 采集", row:{...row,supply:{vin_mv:11996,vout_mv:-6}} };
assert.match(answerFromSample("现在的电压",usb,3999),/11.996.*-0.006/);
assert.match(answerFromSample("现在的电压",usb,4000),/过期|没有这项/);
console.log("RA6W1 read-only question tests passed");
