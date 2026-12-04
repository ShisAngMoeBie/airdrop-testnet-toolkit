// Shared base for chain adapters: origin allowlist, audit log, approval gate.
export class Adapter {
  constructor(chain, { allowOrigins = null, approve = null, log = console.log } = {}) { this.chain = chain; this.allowOrigins = allowOrigins; this.approve = approve; this.log = log; this.audit = []; }
  rec(kind, origin, d = {}) { const e = { t: new Date().toISOString(), chain: this.chain, kind, origin, ...d }; this.audit.push(e); this.log('[ghostbird]', JSON.stringify(e, (_, v) => typeof v === 'bigint' ? v.toString() : v)); }
  err(code, message) { return { error: { code, message } }; }
  async ok(kind, origin, d) { this.rec(kind, origin, d); return this.approve ? !!(await this.approve(kind, origin, d)) : true; }
  originBlocked(origin, method) { if (this.allowOrigins && !this.allowOrigins.includes(origin)) { this.rec('blocked-origin', origin, { method }); return this.err(4100, 'origin not allowed'); } return null; }
}
export const parse = raw => typeof raw === 'string' ? JSON.parse(raw) : raw;
