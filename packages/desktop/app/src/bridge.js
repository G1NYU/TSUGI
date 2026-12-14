(() => {
  if (window.top !== window || window.aiostreamsApp) return;
  const listeners = new Set();
  let idle = true;
  const send = (message) => window.ipc.postMessage(JSON.stringify(message));

  Object.defineProperty(window, '__aiostreamsAppReceive', {
    value(message) {
      const own = message.type === 'player-state' && !message.external;
      if (own && 'idle' in message) idle = message.idle !== false;
      for (const listener of listeners) {
        try {
          listener(message);
        } catch (error) {
          console.error(error);
        }
      }
    },
  });

  window.aiostreamsApp = Object.freeze({
    protocol: __PROTOCOL__,
    version: __VERSION__,
    platform: __PLATFORM__,
    miniPlayer: true,
    youtubeMusic: true,
    vaultYouTubePlaylists: __PLATFORM__ === 'windows',
    youtubeMusicMoods: true,
    youtubeMusicPaging: true,
    youtubeMusicDiscography: true,
    youtubeMusicArtistRadio: true,
    youtubeMusicAlbumRadio: true,
    youtubeMusicLyrics: true,
    storyCatalogue: __PLATFORM__ === 'windows',
    amvCatalogue: __PLATFORM__ === 'windows',
    soundcloudMusic: __PLATFORM__ === 'windows',
    nativeMusicAudio: true,
    nativeMusicCrossfade: true,
    torbox: __PLATFORM__ === 'windows',
    reading: __READING__,
    readingWebview: __READING_WEBVIEW__,
    readingSetup: __READING_SETUP__,
    novelSources: __PLATFORM__ === 'windows' && __READING_SETUP__,
    backupStore: __BACKUP_STORE__,
    musicFloating: __PLATFORM__ === 'windows' && __BACKUP_STORE__,
    musicBrainzAlbum: __PLATFORM__ === 'windows' && __BACKUP_STORE__,
    musicBrainzCatalogue: __PLATFORM__ === 'windows' && __BACKUP_STORE__,
    musicBrainzCredits: __PLATFORM__ === 'windows' && __BACKUP_STORE__,
    musicBrainzEditions: __PLATFORM__ === 'windows' && __BACKUP_STORE__,
    musicBrainzAppearances: __PLATFORM__ === 'windows' && __BACKUP_STORE__,
    musicFloatingCatalogue: __PLATFORM__ === 'windows' && __BACKUP_STORE__,
    musicTaskbar: __PLATFORM__ === 'windows' && __BACKUP_STORE__,
    browserAudioMeter: __PLATFORM__ === 'windows' && __BACKUP_STORE__,
    stremioAddons: __BACKUP_STORE__,
    simkl: __PLATFORM__ === 'windows' && __BACKUP_STORE__,
    tsugiReleaseCheck: __TSUGI_RELEASE_CHECK__,
    subtitleFontFiles: __PLATFORM__ === 'windows' && __BACKUP_STORE__,
    readerPocket: __PLATFORM__ === 'windows' && __BACKUP_STORE__,
    pip: __PIP__,
    hours24: __HOURS24__,
    device: __DEVICE__,
    send,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });

  // Errors go to the app's log file, where a user can find them for a report.
  const MAX_REPORTS = 100;
  let reports = 0;
  let lastReport = '';
  const describe = (value) =>
    value instanceof Error
      ? value.stack || `${value.name}: ${value.message}`
      : typeof value === 'string'
        ? value
        : (() => {
            try {
              return JSON.stringify(value);
            } catch {
              return String(value);
            }
          })();
  const report = (message) => {
    if (!message || message === lastReport || reports >= MAX_REPORTS) return;
    lastReport = message;
    reports++;
    send({ type: 'web-error', message });
    if (reports === MAX_REPORTS)
      send({
        type: 'web-error',
        message: 'further errors from this page are not logged',
      });
  };
  window.addEventListener('error', (e) =>
    report(
      e.error ? describe(e.error) : `${e.message} (${e.filename}:${e.lineno})`
    )
  );
  window.addEventListener('unhandledrejection', (e) =>
    report(`unhandled rejection: ${describe(e.reason)}`)
  );
  const consoleError = console.error;
  console.error = (...args) => {
    report(args.map(describe).join(' '));
    consoleError.apply(console, args);
  };

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'F11') {
        e.preventDefault();
        send({ type: 'fullscreen' });
      }
    },
    true
  );

  const KEY_NAMES = {
    ' ': 'SPACE',
    '#': 'SHARP',
    Enter: 'ENTER',
    Escape: 'ESC',
    Tab: 'TAB',
    Backspace: 'BS',
    Delete: 'DEL',
    Insert: 'INS',
    Home: 'HOME',
    End: 'END',
    PageUp: 'PGUP',
    PageDown: 'PGDWN',
    ArrowLeft: 'LEFT',
    ArrowRight: 'RIGHT',
    ArrowUp: 'UP',
    ArrowDown: 'DOWN',
  };
  const mpvKey = (e) => {
    const key =
      KEY_NAMES[e.key] ??
      (e.key.length === 1 || /^F\d{1,2}$/.test(e.key) ? e.key : null);
    if (!key) return null;
    const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.metaKey && 'Meta'];
    // mpv names a shifted character by the character itself.
    if (e.shiftKey && key.length > 1) mods.push('Shift');
    return [...mods.filter(Boolean), key].join('+');
  };

  // Keys the page leaves alone reach mpv, so input.conf bindings still work.
  window.addEventListener('keydown', (e) => {
    const target = e.target;
    if (idle || target?.closest?.('input, textarea, select, [contenteditable]'))
      return;
    setTimeout(() => {
      const key = !e.defaultPrevented && mpvKey(e);
      if (key) send({ type: 'player-key', key });
    });
  });
})();
