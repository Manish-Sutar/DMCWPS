// Tiny dependency-free PDF writer (A4, Helvetica) for the acknowledgment slip and the closure note.
// LIMITATION: the built-in PDF fonts only cover Latin-1. Text in other scripts (Devanagari etc.) cannot be drawn, so it is replaced by "?" or,
// when most of a field is non-Latin, by "(text in another script - see the portal)". The portal itself shows every language correctly.
const W = 595, H = 842, M = 50;
const NOTE = '(text in another script - see the portal)';
exports.latin = (s, max = 600) => {
  const t = String(s == null ? '' : s).normalize('NFC').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); if (!t) return '';
  let bad = 0, out = ''; for (const ch of t) { const c = ch.codePointAt(0); if (c >= 32 && c <= 126 || c >= 161 && c <= 255) out += ch; else if (c === 0x2013 || c === 0x2014) out += '-'; else if (c === 0x2018 || c === 0x2019) out += "'"; else if (c === 0x201c || c === 0x201d) out += '"'; else if (c === 0x20b9) out += 'Rs.'; else { out += '?'; bad++; } }
  return bad > Math.max(2, out.length * 0.3) ? NOTE : out;
};
const esc = s => s.replace(/[\\()]/g, '\\$&');
const wchar = ch => ('il.,:;\'!|jtfI '.includes(ch) ? 0.28 : 'mwMW@%'.includes(ch) ? 0.85 : ch >= 'A' && ch <= 'Z' ? 0.68 : ch >= '0' && ch <= '9' ? 0.556 : 0.5);
const width = (s, size) => [...s].reduce((a, c) => a + wchar(c), 0) * size;
const wrap = (text, size, maxW) => { const out = []; let line = ''; for (const word of text.split(' ')) { const t = line ? line + ' ' + word : word; if (width(t, size) <= maxW) line = t; else { if (line) out.push(line); line = word; while (width(line, size) > maxW) { let i = line.length; while (i > 1 && width(line.slice(0, i), size) > maxW) i--; out.push(line.slice(0, i)); line = line.slice(i); } } } if (line) out.push(line); return out; };
/* build({ title, subtitle, blocks, footer }) -> Buffer.   blocks: { kv: [[label, value]...] } | { p: text } | { h: heading } | { big: text } | { gap: n } | { rule: true } */
exports.build = ({ title, subtitle = '', blocks = [], footer = '' }) => {
  const pages = []; let ops, y;
  const newPage = () => { ops = []; pages.push(ops); y = H - M;
    ops.push(`0.07 0.45 0.45 rg ${0} ${H - 78} ${W} 78 re f`, `1 1 1 rg BT /F2 20 Tf ${M} ${H - 42} Td (${esc(exports.latin(title, 80))}) Tj ET`, `BT /F1 10 Tf ${M} ${H - 62} Td (${esc(exports.latin(subtitle, 110))}) Tj ET`, '0 0 0 rg'); y = H - 110; };
  const text = (s, size, bold, x = M, color) => { if (y < M + 40) newPage(); ops.push(`${color || '0.1 0.1 0.1'} rg BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${esc(s)}) Tj ET`); y -= size + 5; };
  newPage();
  for (const b of blocks) {
    if (b.gap) y -= b.gap; else if (b.rule) { if (y < M + 40) newPage(); ops.push(`0.8 0.8 0.8 RG ${M} ${y} m ${W - M} ${y} l S`); y -= 12; }
    else if (b.h) { y -= 6; text(exports.latin(b.h, 80), 13, true, M, '0.07 0.45 0.45'); }
    else if (b.big) text(exports.latin(b.big, 60), 22, true);
    else if (b.p) for (const l of wrap(exports.latin(b.p, 1500), 11, W - 2 * M)) text(l, 11, false);
    else if (b.kv) for (const [k, v] of b.kv) { const lines = wrap(exports.latin(v, 600) || '-', 11, W - 2 * M - 140); if (y < M + 40 + lines.length * 14) newPage();
      ops.push(`0.4 0.4 0.4 rg BT /F2 10 Tf ${M} ${y} Td (${esc(exports.latin(k, 40))}) Tj ET`); lines.forEach((l, i) => { ops.push(`0.1 0.1 0.1 rg BT /F1 11 Tf ${M + 140} ${y} Td (${esc(l)}) Tj ET`); y -= 14; }); y -= 3; }
  }
  pages.forEach((p, i) => p.push(`0.5 0.5 0.5 rg BT /F1 8 Tf ${M} 28 Td (${esc(exports.latin(footer, 120))}   Page ${i + 1} of ${pages.length}) Tj ET`));
  // objects: 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, then per page: page object + content stream
  const objs = [null, '<< /Type /Catalog /Pages 2 0 R >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  const kids = []; pages.forEach(p => { const content = p.join('\n'), pid = objs.length, cid = pid + 1; kids.push(`${pid} 0 R`);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cid} 0 R >>`, `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`); });
  objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;
  let out = '%PDF-1.4\n', off = [0]; for (let i = 1; i < objs.length; i++) { off[i] = Buffer.byteLength(out, 'latin1'); out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = Buffer.byteLength(out, 'latin1'); out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + off.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
};
const fmt = (d, tz) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: tz || 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '-');
exports.slip = ({ c, citizenName, appName = 'DMWPS', clientUrl = '', tz, expectedBy }) => exports.build({ title: 'Complaint Acknowledgment Slip', subtitle: `${appName} - Municipal complaint portal`, footer: `Generated ${fmt(new Date(), tz)}`, blocks: [
  { big: c.referenceNo || String(c._id) }, { p: 'Your complaint has been received and registered. Keep this reference number to track it.' }, { rule: true },
  { kv: [['Reported by', citizenName || '-'], ['Filed on', fmt(c.createdAt, tz)], ['Problem type', c.workType], ['Severity', c.severity], ['Address / landmark', c.address || '-'], ['Location', `${Number(c.latitude).toFixed(5)}, ${Number(c.longitude).toFixed(5)}`], ['Current status', c.status], ['Expected by', expectedBy ? fmt(expectedBy, tz) : 'Will be shown in the portal once scheduled']] },
  { rule: true }, { h: 'Description' }, { p: c.description || 'No description given.' }, { gap: 8 }, { rule: true },
  { p: `Track this complaint any time at ${clientUrl || 'the portal'} using your account. The expected-by date is a target, not a guarantee. This slip acknowledges receipt only.` }] });
exports.closure = ({ c, citizenName, officerName, rating, appName = 'DMWPS', tz, reopenDays }) => exports.build({ title: 'Complaint Closure Note', subtitle: `${appName} - Municipal complaint portal`, footer: `Generated ${fmt(new Date(), tz)}`, blocks: [
  { big: c.referenceNo || String(c._id) }, { p: `Outcome: ${c.status}` }, { rule: true },
  { kv: [['Reported by', citizenName || '-'], ['Filed on', fmt(c.createdAt, tz)], ['Problem type', c.workType], ['Address / landmark', c.address || '-'], ['Handled by', [c.assignedDepartment, officerName].filter(Boolean).join(' - ') || '-'], ['Resolved on', fmt(c.resolution && c.resolution.at, tz)], ['Closed on', fmt(c.closedAt, tz)], ['Citizen rating', rating != null ? `${rating} / 5` : 'not rated']] },
  { rule: true }, { h: 'What was done' }, { p: (c.resolution && c.resolution.summary) || 'No resolution summary recorded.' }, { gap: 8 }, { rule: true },
  { p: reopenDays ? `If the problem is not fixed you can reopen the complaint in the portal within ${reopenDays} days of resolution, or appeal after a Poor rating.` : 'If the problem is not fixed, please contact the help desk.' }] });
