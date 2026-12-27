// Only MC_VTEST frames identify a physical controller. Byte 3 is the
// firmware marker plus its last request result, not a measured voltage.
export function decodeSupply(bytes) {
  if (bytes.length !== 20 || bytes[0] !== 2 || bytes[3] < 0x80 || bytes[3] > 0x86) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const s = { rev:v.getUint32(4), ack:v.getUint32(8), mv:v.getUint16(12), ma:v.getUint16(14),
    ovp_mv:v.getUint16(16), ocp_ma:v.getUint16(18), mode:bytes[1]&1?"CC":"CV",
    enabled:Boolean(bytes[1]&2), source:["boot","page","feishu"][bytes[2]], result:bytes[3]&0x7f };
  if (!s.source || bytes[1]>3 || s.enabled !== (s.result===6) ||
      s.mv>24000 || s.ma>3000 || s.ovp_mv>26000 || s.ocp_ma>3500 ||
      s.ovp_mv<s.mv || s.ocp_ma<s.ma) return null;
  return s;
}
