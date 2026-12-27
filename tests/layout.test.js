import assert from "node:assert/strict";
import fs from "node:fs";
import { createMQTTSource } from "../mqtt-source.js";

const app = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");

function functionBody(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} must exist`);
  const bodyStart = app.indexOf("{", start);
  let depth = 0;
  for (let i = bodyStart; i < app.length; i += 1) {
    if (app[i] === "{") depth += 1;
    if (app[i] === "}") depth -= 1;
    if (depth === 0) return app.slice(bodyStart + 1, i);
  }
  throw new Error(`${name} body was not closed`);
}

const dashboard = functionBody("renderDashboard");
const data = functionBody("renderData");

assert.equal(
  dashboard.includes("renderNodeCardMPPT()"),
  false,
  "dashboard output page must not render MPPT monitoring"
);
assert.equal(
  data.includes("renderNodeCardMPPT()"),
  true,
  "second data page must render MPPT monitoring"
);
assert.match(
  app,
  /selectedNode:\s*"channel_a"/,
  "output page charts should default to an output channel, not MPPT"
);

assert.doesNotMatch(app, /createSimulationSource|Math\.random\(/);
assert.match(app, /onDeviceData\(frame, node\)/);

// Only the reporting node contributes a new sample. Keep missing values distinct from zero.
const events = {};
const frames = [];
const client = { on: (event,fn) => events[event] = fn, end() {} };
Object.defineProperty(globalThis, "localStorage", { configurable:true, value:{ getItem: () => null } });
const source = createMQTTSource({ connect: () => client });
source.onData((frame,node) => frames.push([node,frame]));
source.start("ui-check");
events.message("energy/ui-check/channel/a/telemetry", '{"enabled":true,"actual_voltage":0}');
events.message("energy/ui-check/channel/b/telemetry", '{"type":"ac_switch","voltage":230}');
events.message("energy/ui-check/mppt/telemetry", '{"soc":0}');
events.message("energy/ui-check/system/status", '{"uptime":0}');
assert.deepEqual(frames.map(([key]) => key), ["channel_a", "channel_b", "mppt", "system"]);
assert.equal(frames[0][1].channel_a.actual_voltage, 0);
assert.equal(frames[0][1].channel_a.actual_current, null);
assert.equal(frames[1][1].channel_b.type, "ac_switch");
assert.equal(frames[1][1].channel_b.actual_voltage, 230);
assert.equal(frames[1][1].channel_b.enabled, null);
assert.equal(frames[2][1].mppt.battery_soc, 0);
assert.equal(frames[2][1].mppt.solar_power, null);
assert.equal(frames[3][1].system.network_type, null);
events.message("energy/ui-check/channel/c/telemetry", '{"state":0}');
assert.equal(frames.at(-1)[1].channel_c.enabled, false);
events.message("energy/ui-check/channel/c/telemetry", '{"state":"unknown"}');
assert.equal(frames.at(-1)[1].channel_c.enabled, null);
source.stop();
console.log("layout and independent telemetry tests passed");
