// Phones show tables as cards (see index.css). For that every cell needs its column title: copy it from the table header into data-label.
// Runs once at start and again whenever the page changes (React re-renders, new rows, tab switches).
export function labelTables(root = document) {
  root.querySelectorAll('table.rtable').forEach(t => {
    const heads = Array.from(t.querySelectorAll('thead th')).map(th => (th.textContent || '').trim());
    t.querySelectorAll('tbody tr').forEach(tr => Array.from(tr.children).forEach((td, i) => { if (td.tagName === 'TD' && td.getAttribute('data-label') == null) td.setAttribute('data-label', heads[i] || ''); }));
  });
}
export function startResponsiveTables() {
  let queued = false; const run = () => { queued = false; labelTables(); };
  const schedule = () => { if (!queued) { queued = true; (window.requestAnimationFrame || setTimeout)(run); } };
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });   // only added/removed nodes, so setting an attribute does not re-trigger it
  schedule();
}
