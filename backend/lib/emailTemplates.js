// HTML + plain-text emails. All dynamic values are HTML-escaped. Never put passwords, OTPs, tokens or internal notes in complaint emails.
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
exports.esc = esc;
const fmt = (d, tz) => { try { return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: tz || 'Asia/Kolkata' }).format(new Date(d)) + (tz === 'Asia/Kolkata' || !tz ? ' IST' : ''); } catch { return new Date(d).toISOString(); } };
exports.fmt = fmt;
const safeUrl = u => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '');
exports.trackUrl = (clientUrl, complaintId) => `${String(clientUrl).replace(/\/+$/, '')}/?complaint=${encodeURIComponent(String(complaintId))}`;

/* renderComplaintEmail({ content, complaint, from, to, at, clientUrl, supportText, appName, timezone }) -> { subject, html, text } */
exports.renderComplaintEmail = ({ content, complaint: c, from, to, at, clientUrl, supportText, appName = 'DMWPS', timezone, complaintId }) => {
  const link = exports.trackUrl(clientUrl, complaintId || c._id), when = fmt(at || Date.now(), timezone), title = content.title;
  const rows = [['Reference number', c.referenceNo], ['Complaint', `${c.workType}${c.address ? ' - ' + c.address : ''}`], ['Submitted', c.createdAt ? fmt(c.createdAt, timezone) : ''],
    ['Status', from && to && from !== to ? `${from} → ${to}` : (to || c.status || '')], ['Date and time of this update', when]];
  const d = content.details || {};
  if (d.assignment) { if (d.assignment.department) rows.push(['Department', d.assignment.department]); if (d.assignment.officer) rows.push(['Officer', d.assignment.officer]); if (d.assignment.assignedAt) rows.push(['Assigned on', fmt(d.assignment.assignedAt, timezone)]); }
  if (d.description) rows.push(['Your description', d.description]);
  const blocks = [];
  if (content.reason) blocks.push([content.type === 'rejected' ? 'Reason for rejection' : content.type === 'info_requested' ? 'What we need from you' : 'Reason', content.reason]);
  if (content.note) blocks.push(['Progress note from the team', content.note]);
  if (d.resolution && d.resolution.summary) blocks.push(['Resolution summary', d.resolution.summary]);
  const photo = d.resolution && safeUrl(d.resolution.imageUrl);
  const html = `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
<div style="max-width:620px;margin:0 auto;padding:20px"><div style="background:#0f766e;color:#fff;padding:16px 22px;border-radius:12px 12px 0 0"><div style="font-size:13px;opacity:.85">${esc(appName)}</div><div style="font-size:20px;font-weight:600">${esc(title)}</div></div>
<div style="background:#fff;padding:22px;border-radius:0 0 12px 12px;border:1px solid #e2e8f0;border-top:0">
<p style="margin:0 0 14px;font-size:15px;line-height:1.5">${esc(content.summary)}</p>
<table style="width:100%;border-collapse:collapse;font-size:14px">${rows.filter(r => r[1]).map(r => `<tr><td style="padding:6px 8px;color:#64748b;width:38%;border-bottom:1px solid #f1f5f9">${esc(r[0])}</td><td style="padding:6px 8px;border-bottom:1px solid #f1f5f9"><b>${esc(r[1])}</b></td></tr>`).join('')}</table>
${blocks.map(b => `<div style="margin:16px 0;padding:12px 14px;background:#f8fafc;border-left:4px solid #0f766e;border-radius:6px"><div style="font-size:12px;color:#64748b;margin-bottom:4px">${esc(b[0])}</div><div style="font-size:14px;line-height:1.5;white-space:pre-wrap">${esc(b[1])}</div></div>`).join('')}
${photo ? `<p style="font-size:14px">Photo evidence: <a href="${esc(photo)}">view the photo</a></p>` : ''}
${content.nextSteps.length ? `<div style="margin-top:16px"><div style="font-weight:600;margin-bottom:6px">What happens next</div><ul style="margin:0;padding-left:20px;font-size:14px;line-height:1.55">${content.nextSteps.map(s => `<li>${esc(s)}</li>`).join('')}</ul></div>` : ''}
<p style="margin:22px 0"><a href="${esc(link)}" style="background:#0f766e;color:#fff;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:600;display:inline-block">Track your complaint</a></p>
<p style="font-size:12px;color:#64748b;line-height:1.5;margin:0">You need to sign in to see the full details. If the button does not work, copy this link into your browser:<br>${esc(link)}</p>
<hr style="border:0;border-top:1px solid #e2e8f0;margin:18px 0"><p style="font-size:12px;color:#64748b;margin:0">${esc(supportText)}</p></div></div></body></html>`;
  const text = [title, '='.repeat(Math.min(60, title.length)), '', content.summary, '', ...rows.filter(r => r[1]).map(r => `${r[0]}: ${r[1]}`), '',
    ...blocks.flatMap(b => [`${b[0]}:`, b[1], '']), ...(photo ? [`Photo evidence: ${photo}`, ''] : []),
    ...(content.nextSteps.length ? ['What happens next:', ...content.nextSteps.map(s => `- ${s}`), ''] : []), `Track your complaint (sign-in required): ${link}`, '', supportText].join('\n');
  return { subject: `[${c.referenceNo}] ${title}`, html, text };
};
// One-time codes: sent directly, never stored in the outbox or written to logs.
exports.renderOtpEmail = ({ code, purpose, minutes, appName = 'DMWPS' }) => {
  const what = purpose === 'login' ? 'finish signing in to the administrator console' : purpose === 'reset' ? 'reset your password' : purpose === 'email_change' ? 'confirm this as your new notification address' : 'verify your email address', head = purpose === 'login' ? 'Administrator sign-in code' : purpose === 'reset' ? 'Password reset code' : purpose === 'email_change' ? 'Confirm your new email address' : 'Email verification code';
  return { subject: `${head}: ${appName}`,
    html: `<!doctype html><html><body style="font-family:Segoe UI,Arial,sans-serif;color:#0f172a"><div style="max-width:480px;margin:auto;padding:20px"><h2 style="margin:0 0 12px">${esc(head)}</h2><p>Use this code to ${what}:</p>
<p style="font-size:30px;letter-spacing:6px;font-weight:700;background:#f1f5f9;padding:12px 16px;border-radius:8px;display:inline-block">${esc(code)}</p>
<p style="font-size:13px;color:#475569">The code expires in ${esc(minutes)} minutes. Never share it with anyone; our staff will never ask for it. If you did not request it, you can ignore this email.</p></div></body></html>`,
    text: `${head}\n\nUse this code to ${what}: ${code}\nIt expires in ${minutes} minutes. Never share it with anyone. If you did not request it, ignore this email.` };
};
