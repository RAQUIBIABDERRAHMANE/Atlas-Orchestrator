// The only things a page of Atlas can ask of the application.
(() => {
  const ask = (name, args) => window.__TAURI_INTERNALS__.invoke(name, args);
  Object.defineProperty(window, 'atlasDesktop', {
    value: Object.freeze({ options: () => ask('options'), change: (patch) => ask('change', { patch }), retry: () => ask('retry'), openLogs: () => ask('logs') }),
  });
  const keys = { w: 'close', q: 'quit' };
  addEventListener('keydown', (e) => {
    const name = e.key === 'F11' ? 'fullscreen' : e.altKey && e.key === 'Home' ? 'home' : e.ctrlKey && !e.shiftKey && !e.altKey && keys[e.key.toLowerCase()];
    if (!name) return;
    e.preventDefault();
    void ask('shortcut', { name });
  });
})();
