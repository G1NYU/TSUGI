(() => {
  'use strict';
  const dialog = document.getElementById('screenshot-dialog');
  const full = document.getElementById('full-screenshot');
  const title = document.getElementById('dialog-title');
  const names = { home: 'Main Home', watch: 'Movies & TV (AIOStreams)', anime: 'Anime Hub', music: 'Music Discover', reader: 'Manga Library' };
  let opener = null;
  // Use the source of the existing screenshot, which also works in the offline HTML.
  document.querySelectorAll('button[data-screen]').forEach((button) => {
    button.addEventListener('click', () => {
      const image = button.querySelector('.screen-image');
      if (!image || typeof dialog.showModal !== 'function') return;
      opener = button;
      full.src = image.currentSrc || image.src;
      full.alt = image.alt;
      title.textContent = `TSUGI · ${names[button.dataset.screen]}`;
      dialog.showModal();
      document.body.classList.add('no-scroll');
      document.getElementById('close-dialog').focus();
    });
  });
  document.getElementById('close-dialog').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) { const rect = dialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close(); } });
  dialog.addEventListener('close', () => { if (dialog.open) return; document.body.classList.remove('no-scroll'); opener?.focus({preventScroll: true}); opener = null; });
  const filters = [...document.querySelectorAll('.vault-filters button')];
  const transfers = [...document.querySelectorAll('.transfer')];
  const count = document.getElementById('transfer-count');
  filters.forEach((button) => button.addEventListener('click', () => {
    const filter = button.dataset.filter;
    filters.forEach((other) => other.setAttribute('aria-pressed', String(other === button)));
    transfers.forEach((row) => { row.hidden = filter !== 'all' && row.dataset.state !== filter; });
    const visible = transfers.filter(row => !row.hidden).length;
    count.textContent = `${visible} sample transfer${visible === 1 ? '' : 's'}`;
  }));
})();
