// =============================================================================
// mqtt-source.js  —  能源管理终端 MQTT 多通道数据源 v2
//
// 订阅 4 个节点 + system + voice + aggregate，汇总为统一数据帧。
// =============================================================================

import { DEFAULT_MQTT_CONFIG, MQTT_PREFIX, commandTopic, normalizeMqttConfig, topic } from "./protocol.js";

// ---- helpers ----------------------------------------------------------------

const MQTT_CONFIG_KEY = "energy-dashboard-mqtt-config";

function loadMqttConfig() {
  let cfg = {};
  try { cfg = JSON.parse(localStorage.getItem(MQTT_CONFIG_KEY) || "null") || {}; }
  catch (error) { console.warn("无法读取 MQTT 配置", error); }
  return normalizeMqttConfig({
    brokerUrl: cfg.brokerUrl || localStorage.getItem("mqtt_broker") || DEFAULT_MQTT_CONFIG.brokerUrl,
    deviceId: cfg.deviceId || localStorage.getItem("mqtt_device_id") || DEFAULT_MQTT_CONFIG.deviceId,
    username: cfg.username ?? localStorage.getItem("mqtt_username") ?? DEFAULT_MQTT_CONFIG.username,
    password: cfg.password ?? localStorage.getItem("mqtt_password") ?? DEFAULT_MQTT_CONFIG.password,
  });
}

// ---- 字段标准化 ------------------------------------------------------------

function normalizeMPPT(raw) {
  return {
    solar_voltage:  raw.solar_voltage  ?? raw.solarVin   ?? raw.vin_solar  ?? null,
    solar_current:  raw.solar_current  ?? raw.solarIin   ?? raw.iin_solar  ?? null,
    solar_power:    raw.solar_power    ?? raw.solarPin   ?? raw.pin_solar  ?? null,
    battery_voltage:raw.battery_voltage?? raw.batteryVout ?? raw.vout       ?? null,
    battery_current:raw.battery_current?? raw.batteryIout ?? raw.iout       ?? null,
    battery_power:  raw.battery_power  ?? raw.batteryPout?? raw.pout        ?? null,
    battery_soc:    raw.battery_soc    ?? raw.soc        ?? raw.SOC        ?? raw.batterySOC ?? null,
    battery_temp:   raw.battery_temp   ?? raw.temp       ?? raw.TEMP       ?? null,
    charge_mode:    raw.charge_mode    ?? raw.mode       ?? raw.chargeMode ?? null,
    pwm_duty:       raw.pwm_duty       ?? raw.duty       ?? raw.PWM        ?? null,
    efficiency:     raw.efficiency     ?? raw.eff        ?? null,
    error_code:     raw.error_code     ?? raw.error      ?? null,
    ts:             raw.ts ?? Date.now(),
  };
}

function normalizeChannel(raw) {
  const enabled = raw.enabled ?? raw.state ?? raw.output;
  return {
    enabled:        enabled === true || enabled === 1 ? true : enabled === false || enabled === 0 ? false : null,
    type:           raw.type,
    range:          raw.range,
    label:          raw.label          ?? raw.name      ?? "",
    set_voltage:    raw.set_voltage    ?? raw.setV      ?? raw.target_voltage ?? null,
    set_current:    raw.set_current    ?? raw.current_limit ?? raw.setI ?? raw.target_current ?? null,
    current_limit:  raw.current_limit  ?? raw.set_current ?? raw.setI ?? raw.target_current ?? null,
    actual_voltage: raw.actual_voltage ?? raw.voltage   ?? raw.Vout      ?? raw.v ?? null,
    actual_current: raw.actual_current ?? raw.current   ?? raw.Iout      ?? raw.i ?? null,
    actual_power:   raw.actual_power   ?? raw.power     ?? raw.Pout      ?? null,
    temperature:    raw.temperature    ?? raw.temp      ?? null,
    error_code:     raw.error_code     ?? raw.error     ?? null,
    ts:             raw.ts ?? Date.now(),
  };
}

function normalizeSystem(raw) {
  return {
    cpu_pct:       raw.cpu_pct       ?? raw.cpu  ?? null,
    mem_mb:        raw.mem_mb        ?? raw.mem  ?? null,
    disk_mb:       raw.disk_mb       ?? raw.disk ?? null,
    signal_dbm:    raw.signal_dbm    ?? raw.signal ?? raw.rssi ?? null,
    network_type:  raw.network_type  ?? raw.net   ?? null,
    uptime_s:      raw.uptime_s      ?? raw.uptime ?? null,
    ts:            raw.ts ?? Date.now(),
  };
}

// ---- 主类 ------------------------------------------------------------------

export function createMQTTSource(mqtt = globalThis.mqtt) {
  let client = null;
  let deviceId = "";
  let prefix = MQTT_PREFIX;
  let reconnectTimer = null;
  let reconnectAttempt = 0;
  let started = false;
  let topics = [];
  let onData = null;
  let onStatus = null;

  const cache = {
    mppt: {},
    channel_a: { letter: "a" },
    channel_b: { letter: "b" },
    channel_c: { letter: "c" },
    system: {},
    voice: null,
    aggregate: null,
  };

  function buildFrame() {
    return {
      mppt:       { ...cache.mppt },
      channel_a:  { ...cache.channel_a },
      channel_b:  { ...cache.channel_b },
      channel_c:  { ...cache.channel_c },
      system:     { ...cache.system },
      voice:      cache.voice ? { ...cache.voice } : null,
      aggregate:  cache.aggregate ? { ...cache.aggregate } : null,
    };
  }

  function emitFrame(node) { if (onData) onData(buildFrame(), node); }

  function dispatch(topic, payloadStr) {
    let obj;
    try { obj = JSON.parse(payloadStr); } catch (error) { console.warn("无法解析 MQTT 消息", error); return; }
    if (!obj || typeof obj !== "object") return;

    const rel = topic.replace(`${topicBase()}/`, "");

    if (rel === "mppt/telemetry") {
      cache.mppt = normalizeMPPT(obj);
      emitFrame("mppt");
    } else if (rel.startsWith("channel/") && rel.endsWith("/telemetry")) {
      const ch = rel.slice("channel/".length, -"/telemetry".length);
      const key = `channel_${ch}`;
      if (cache[key] !== undefined) {
        cache[key] = { ...normalizeChannel(obj), letter: ch };
        emitFrame(key);
      }
    } else if (rel === "system/status") {
      cache.system = { ...cache.system, ...normalizeSystem(obj) };
      emitFrame("system");
    } else if (rel === "system/voice/event") {
      cache.voice = obj;
      emitFrame("voice");
    } else if (rel === "aggregate") {
      cache.aggregate = obj;
    }
  }

  function connect() {
    if (!deviceId) return;

    const cfg = loadMqttConfig();
    const brokerUrl = cfg.brokerUrl;
    const username = cfg.username || "";
    const password = cfg.password || "";

    reportStatus("connecting");

    const base = topicBase();
    topics = [
      `${base}/mppt/telemetry`,
      `${base}/channel/a/telemetry`,
      `${base}/channel/b/telemetry`,
      `${base}/channel/c/telemetry`,
      `${base}/system/status`,
      `${base}/system/voice/event`,
      `${base}/aggregate`,
    ];

    try {
      const options = {
        protocolVersion: 5,
        clientId: `web_${deviceId}_${Date.now()}`,
        clean: true, keepalive: 30,
        connectTimeout: 10000,
        reconnectPeriod: 0,
      };
      if (username) options.username = username;
      if (password) options.password = password;
      client = mqtt.connect(brokerUrl, {
        ...options,
      });
    } catch (e) {
      reportStatus("error", `mqtt.connect 失败: ${e.message}`);
      return;
    }

    client.on("connect", () => {
      reportStatus("connected");
      reconnectAttempt = 0;
      topics.forEach((tp) => client.subscribe(tp, { qos: 1 }, (err) => {
        if (err) console.warn("[mqtt] sub fail:", tp, err.message);
      }));
    });

    client.on("message", (tp, payload) => dispatch(tp, payload.toString()));

    client.on("error", (err) => {
      console.error("[mqtt] error:", err.message);
      reportStatus("error", err.message);
    });

    client.on("close", () => {
      if (started) { reportStatus("disconnected", "连接已断开，自动重连中…"); scheduleReconnect(); }
      else reportStatus("disconnected");
    });
  }

  function disconnect() {
    clearReconnect();
    if (client) { client.end(true); client = null; }
  }

  function scheduleReconnect() {
    clearReconnect();
    const delay = Math.min(1000 * Math.pow(2, reconnectAttempt), 30000);
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => { if (started) connect(); }, delay);
  }

  function clearReconnect() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  }

  function reportStatus(state, detail) {
    if (onStatus) onStatus({ state, detail: detail || "", ts: Date.now() });
  }

  // ---- Public API ----------------------------------------------------------

  return {
    start(id, pfx) {
      const cfg = loadMqttConfig();
      deviceId = id || cfg.deviceId || DEFAULT_MQTT_CONFIG.deviceId;
      prefix   = pfx || MQTT_PREFIX;
      started  = true;
      disconnect();
      connect();
    },

    stop() { started = false; disconnect(); },

    /** 发送命令到指定节点: "mppt", "channel_a", "channel_b", "channel_c", "system" */
    sendCommand(node, cmd) {
      if (!client || !client.connected) {
        console.warn("[mqtt] sendCommand ignored — not connected");
        return false;
      }
      const cmdTopic = commandTopic(prefix, deviceId, node);

      client.publish(cmdTopic, JSON.stringify(cmd), { qos: 1 });
      return true;
    },

    onData(cb) { onData = cb; },
    onStatus(cb) { onStatus = cb; },
    getTopics() { return [...topics]; },
    getCache() { return buildFrame(); },
  };

  function topicBase() {
    return topic(prefix, deviceId, "");
  }
}
