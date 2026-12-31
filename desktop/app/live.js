// The application's own line to Atlas. While it is there, Atlas knows that somebody still follows, even with the window closed.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Calls `changed` at each piece of news, and once connected; `down` when nothing answers for a while. Returns a way to stop. */
export function follow(base, { changed, down, patienceMs = 8000 }) {
  const over = new AbortController();
  void (async () => {
    let since = Date.now();
    while (!over.signal.aborted) {
      try {
        const r = await fetch(`${base}/api/live`, { signal: over.signal });
        if (!r.ok) throw new Error(String(r.status));
        changed();
        const words = new TextDecoder();
        let text = '';
        for await (const part of r.body) {
          since = Date.now();
          text += words.decode(part, { stream: true });
          const events = text.split('\n\n');
          text = events.pop();
          if (events.some((e) => e.includes('event: change'))) changed();
        }
      } catch {
        // told below
      }
      if (over.signal.aborted) return;
      if (Date.now() - since > patienceMs) {
        since = Date.now();
        await down();
      }
      await wait(1000);
    }
  })();
  return () => over.abort();
}
