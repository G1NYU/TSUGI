(() => {
  // Read only the loaded document, never fetch, scroll, expand, or bypass a check.
  // Capture is explicitly not a complete chapter manifest.
  const page = location.href;
  const text = (document.title || '').toLowerCase();
  const blocked = /just a moment|attention required|access denied|verify you are human/.test(text) || !!document.querySelector('#cf-challenge-running, #challenge-form');
  const login = !!document.querySelector('input[type="password"]');
  const root = document.querySelector('main') || document.querySelector('article') || document.body;
  if(document.readyState==='loading') return {page,login,blocked,loading:true,truncated:true,urls:[]};
  const urls = []; let truncated = false;
  for (const img of root ? root.querySelectorAll('img') : []) {
    const rect = img.getBoundingClientRect();
    const style = getComputedStyle(img);
    if (rect.width < 160 || rect.height < 160 || style.display === 'none' || style.visibility !== 'visible') continue;
    if (!img.complete || !img.naturalWidth || !img.naturalHeight || !img.currentSrc) { truncated = true; continue; }
    if (img.naturalWidth < 160 || img.naturalHeight < 160) continue;
    if (urls.length >= 512 || img.currentSrc.length > 2048) { truncated = true; break; }
    // Preserve DOM order and duplicate occurrences; never inspect cookies.
    urls.push(img.currentSrc);
  }
  return { page, login, blocked, truncated, urls };
})()
