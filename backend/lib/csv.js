// CSV with formula-injection protection (cells starting with = + - @ are neutralised) and RFC-4180 quoting.
const cell = v => { let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
exports.cell = cell;
exports.toCsv = (head, rows) => [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
