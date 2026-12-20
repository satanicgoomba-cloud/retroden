// Player 2 sees and hears the same game as whoever started it: every piece of its stream goes to them as well.
// Someone with slower Wi-Fi skips pictures of their own; the other player never waits for them.
'use strict';
const MAX_BEHIND = 8, MAX_WATCHERS = 3;

function createWatchers({ onLeave = () => {} } = {}) {
  const all = new Map(); // the name a headset gave itself → { res, seq, ack }
  return {
    add(id, res, seq) {
      if (!/^[\w-]{1,40}$/.test(id)) throw Object.assign(new Error('bad request'), { code: 400 });
      const old = all.get(id);
      if (!old && all.size >= MAX_WATCHERS) throw Object.assign(new Error('Too many players'), { code: 400 });
      const w = { res, seq, ack: seq }; all.set(id, w);
      try { old?.res.end(); } catch {}
      res.on('close', () => { if (all.get(id) === w) { all.delete(id); onLeave(); } });
    },
    ack(id, n) { const w = all.get(String(id)); if (w && Number.isInteger(n) && n > w.ack && n <= w.seq) w.ack = n; },
    /** type 1 is a picture: skipped when this one is behind. */
    put(head, type, seq, parts) {
      for (const w of all.values()) {
        const r = w.res; if (r.destroyed) continue;
        if (type === 1) { if (seq - w.ack > MAX_BEHIND || r.writableLength > 400000) continue; w.seq = seq; }
        else if (type === 2 && r.writableLength > 1e6) continue;
        r.cork(); r.write(head); for (const b of parts) r.write(b); r.uncork();
      }
    },
    has: (id) => all.has(String(id)),
    end() { for (const w of all.values()) try { w.res.end(); } catch {} all.clear(); },
  };
}
module.exports = { createWatchers };
