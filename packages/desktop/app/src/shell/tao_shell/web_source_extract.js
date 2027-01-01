/*
 * Copyright 2026 finnuen (Lemonary), portions adapted for TSUGI.
 * SPDX-License-Identifier: Apache-2.0
 * Modified: bounded, explicit DOM-only extraction with no global hooks,
 * request interception, hidden browsing, credentials or inferred progress.
 * See packages/web/public/third-party/lemonary/LICENSE and NOTICE.
 */
(() => {
  const clean = v => String(v ?? '').replace(/\s+/g,' ').trim();
  const chrome = 'nav,header,footer,[role="navigation"],[role="banner"],[role="contentinfo"]';
  const nonTitle = /^(click here(?: to (?:find it|read|view|open))?|read( now| online| more)?|continue|view( all| more)?|latest|follow|following|unfollow|bookmark|bookmarked|save|saved|remove|delete|more|next|prev|previous|comments?|reviews?|report|share|login|log in|sign in|sign up|register|all|home|browse|library|history|notifications?|settings?|profile|search|menu|close|open|reading|completed|ongoing|finished|dropped|manga|manhwa|manhua|webtoon|novel|movie|anime)$/i;
  const progress = /^(?:(?:last|latest|current|new|read|watched)\s+)?(?:chapter|ch\.?|episode|ep\.?|vol(?:ume)?\.?)\s*:?\s*\d+(?:\.\d+)?(?:\s*(?:\/|of)\s*\d+(?:\.\d+)?)?$/i;
  const fraction = /^\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?$/;
  // A chapter update tooltip is not a series title even if it includes a cover in its parent.
  const chapterAction = /^(?:season[.\s]*\d+[.\s]+)?(?:(?:last|latest|current|new|read|watched|start reading|continue reading)\s+)?(?:chapter|ch\.?|episode|ep\.?|vol(?:ume)?\.?)\s*:?\s*\d/i;
  const usableTitle = text => text.length >= 2 && text.length <= 180 && !nonTitle.test(text) && !chapterAction.test(text) && !fraction.test(text) && !/^\d+(?:\.\d+)?$/.test(text);
  const same = raw => {
    if (!raw) return '';
    try {
      const u = new URL(raw, location.href);
      return u.origin === location.origin && u.protocol === 'https:' && u.href.length <= 2048 ? u.href : '';
    } catch { return ''; }
  };
  const imageUrl = raw => {
    try {
      const u = new URL(raw, location.href);
      return u.protocol === 'https:' && !u.port && !u.username && !u.password &&
        (u.origin === location.origin || u.hostname.endsWith('.' + location.hostname) ||
          (location.hostname==='www.mangago.me' && /^(?:i[0-9]|pic1)\.mangapicgallery\.com$/.test(u.hostname))) &&
        u.href.length <= 2048 ? u.href : '';
    } catch { return ''; }
  };
  const rendered = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  // Access-check pages are not empty libraries. Never attempt to solve or bypass them.
  const blocked=/attention required.*cloudflare|verify (?:that )?you are human|just a moment|checking your browser|access denied/i.test(document.title) || !!document.querySelector('#cf-challenge-running, #challenge-form');
  if(blocked) return {url:location.href,login:false,blocked:true,truncated:false,items:[]};
  const login = /(^|\/)(login|signin|sign-in|register|signup|sign-up|auth)(\/|$)/i.test(location.pathname) ||
    [...document.querySelectorAll('input[type="password"]')].some(rendered);
  if (login) return { url:location.href, login:true, truncated:false, items:[] };
  const items = new Map(), anchors = document.querySelectorAll('a[href]');
  if (typeof tsugiMode !== 'undefined' && tsugiMode === 'chapters') {
    // The viewer may have opened before the document has finished its initial
    // parse. Keep the explicit action; never poll, navigate or expand for users.
    if(document.readyState==='loading') return {url:location.href,login:false,loading:true,truncated:false,items:[]};
    const chapterLabel=/^(?:(?:season|volume|vol\.?)[.\s]*\d+[.\s]+)?(?:chapter|ch\.?|episode|eps?\.?|ep\.?)\s*[:#]?\s*\d/i;
    let truncated = anchors.length > 5000;
    for (let i=0;i<Math.min(anchors.length,5000);i++) {
      const node=anchors[i];
      if (!rendered(node) || node.closest(chrome+',aside,[hidden],[aria-hidden="true"],button') || /(?:^|\s)(?:next|prev|previous)(?:\s|$)/i.test(node.rel)) continue;
      const url=same(node.href);
      if(!url || url===location.href || items.has(url) || /\.(?:css|js|json|pdf|zip|png|jpe?g|webp|gif|avif|svg|ico)$/i.test(new URL(url).pathname)) continue;
      // Actual explicit on-link text/accessible labels only. A date or action
      // line must not mask a chapter label, and URLs alone prove no title.
      const visible=(node.innerText||'').slice(0,1000);
      const title=[clean(visible),...visible.split(/\n+/).map(clean),clean(node.getAttribute('aria-label')),clean(node.getAttribute('title'))].find(label=>chapterLabel.test(label));
      if (!title) continue;
      if (items.size>=2000) { truncated=true; break; }
      items.set(url,{title:Array.from(title).slice(0,120).join(''),url});
    }
    return {url:location.href,login:false,truncated,items:[...items.values()]};
  }
  let truncated = anchors.length > 2000;
  for (let i=0;i<Math.min(anchors.length,2000);i++) {
    const a=anchors[i], url=same(a.getAttribute('href'));
    if (!url || url === location.href || a.closest(chrome) || !rendered(a)) continue;
    if (/\.(css|js|json|pdf|zip|png|jpe?g|webp|gif|svg|ico)(?:\?|#|$)/i.test(url)) continue;
    let card=a.closest('article,li,[role="listitem"],[data-card]') || a;
    // Some card layouts use a sibling cover and heading rather than semantic articles.
    if(card===a && !a.querySelector('img')) {
      for(let node=a.parentElement,depth=0; node && depth<3; node=node.parentElement,depth++){
        if(node.matches('main,body,section')||node.querySelectorAll('a[href]').length>4)break;
        if(node.querySelector('img')){card=node;break;}
      }
    }
    if (card.querySelectorAll('a[href]').length > 4) continue;
    const ownImage=a.querySelector('img'), img=ownImage || card.querySelector('img');
    const anchorText=(a.innerText||'').slice(0,500).split(/\n+/).map(clean).filter(Boolean);
    const labels=[clean(a.getAttribute('aria-label')),clean(a.getAttribute('title')),...anchorText];
    // Never inherit a series cover/title for a separate chapter/action link.
    if(labels.some(text=>chapterAction.test(text))&&!ownImage) continue;
    const path=new URL(url).pathname;
    // Mangago title links have one slug; chapter/page URLs append reader segments.
    if(location.hostname==='www.mangago.me' && !/^\/read-manga\/[^/]+\/?$/i.test(path)) continue;
    if(/\/(?:chapter|chapters|episode|episodes|read|reader|watch|play)\/(?:[^/]+)$/i.test(path) || /\/playlists?\/[^/]+/i.test(path)) continue;
    // Do not mistake chrome or unrelated links for series. A genuine cover or
    // explicitly labelled progress is required, and users review every capture.
    const lines=(card.innerText || '').slice(0,2000).split(/\n+/).map(clean).filter(Boolean);
    const label=lines.find(line=>progress.test(line)) || '';
    const heading=clean(a.querySelector('h1,h2,h3,h4,strong')?.textContent);
    const alt=clean(ownImage?.getAttribute('alt')).replace(/\s+cover$/i,'');
    const candidate=[heading,...anchorText,clean(a.getAttribute('aria-label')),clean(a.getAttribute('title')),alt].find(usableTitle);
    if (!candidate || (!img && !label)) continue;
    let cover='';
    if(img && rendered(img) && img.getBoundingClientRect().width>=24 && img.getBoundingClientRect().height>=24) cover=imageUrl(img.currentSrc||img.getAttribute('src')||img.getAttribute('data-src')||'');
    if(!cover&&!label)continue;
    if(items.has(url)) continue;
    if(items.size>=80){truncated=true;break;}
    items.set(url,{title:candidate,url,cover,lines:label?[label]:[]});
  }
  return {url:location.href,login:false,truncated,items:[...items.values()]};
})()
