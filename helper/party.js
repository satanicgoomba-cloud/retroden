// Two players in one room. Every headset or browser that has the room open keeps one WebSocket to this helper; a second
// player joins the first, and from then on this passes their messages to each other: where they are, what they move,
// and the picture and sound of a game that runs in one of the headsets (js/together.js). Nothing is stored.
'use strict';
const crypto = require('crypto');

const MAX_MESSAGE = 4e6, AWAY_MS = 45000, QUIET_MS = 25000; // away: long enough to change rooms, which reloads the page
const short = (s, n) => String(s ?? '').replace(/[\x00-\x1f<>]/g, '').slice(0, n);

const tint = (c) => (Number.isInteger(c) && c >= 0 && c < 8 ? c : 0);

function createParty({ log = console.log } = {}) {
  const people = new Map(); // public id → person
  const peerOf = (p) => (p.joined ? people.get(p.joined) : [...people.values()].find((q) => q.joined === p.id)) || null;
  const card = (p) => p && { id: p.id, name: p.name, color: p.color, room: p.room, vr: p.vr };

  function frame(op, data) {
    const n = data.length, h = Buffer.alloc(n < 126 ? 2 : n < 65536 ? 4 : 10);
    h[0] = 0x80 | op;
    if (n < 126) h[1] = n; else if (n < 65536) { h[1] = 126; h.writeUInt16BE(n, 2); } else { h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
    return [h, data];
  }
  function write(p, op, data) {
    const s = p?.socket; if (!s || s.destroyed) return;
    if (op === 2 && data[0] === 1 && s.writableLength > 250000) return; // a picture, and their Wi-Fi is behind: skip it
    if (s.writableLength > 8e6) return s.destroy();
    const [h, d] = frame(op, data); s.cork(); s.write(h); s.write(d); s.uncork();
  }
  const tell = (p, o) => write(p, 1, Buffer.from(JSON.stringify(o)));

  function part(p) { // this player goes their own way again
    const q = peerOf(p);
    if (q) { tell(q, { t: 'gone', name: p.name }); if (q.joined === p.id) q.joined = null; }
    p.joined = null;
  }
  function hello(conn, o) {
    if (!/^[0-9a-f]{32}$/.test(o.key || '')) return conn.socket.destroy();
    const id = crypto.createHash('sha256').update(o.key).digest('hex').slice(0, 12); // the key stays between that browser and this helper
    let p = people.get(id); const back = !!p;
    if (!p) { if (people.size >= 12) return conn.socket.destroy(); people.set(id, p = { id, joined: null }); }
    clearTimeout(p.timer);
    const old = p.socket; p.socket = conn.socket; conn.person = p; if (old && old !== conn.socket) old.destroy();
    Object.assign(p, { name: short(o.name, 24) || 'Player', color: tint(o.color), room: short(o.room, 200), vr: !!o.vr, inside: !!o.inside, wifi: conn.wifi });
    const q = peerOf(p);
    tell(p, { t: 'you', id, guest: !!p.joined, peer: card(q) });
    if (back && q) tell(q, { t: 'back', peer: card(p) });
  }
  function join(p, to) {
    const h = people.get(String(to)), no = (error) => tell(p, { t: 'join', error });
    if (!h || h === p || !h.socket) return no('That player isn’t there any more.');
    if (h.joined) return no(`${h.name} is in someone else’s room.`);
    const there = peerOf(h); if (there && there !== p) return no(`${h.name} already has a second player.`);
    if (there !== p) { part(p); p.joined = h.id; log('[retroden] a second player joined'); }
    tell(p, { t: 'join', peer: card(h) }); tell(h, { t: 'joined', peer: card(p) });
  }
  function message(conn, op, data) {
    const p = conn.person;
    if (op === 2) return void (p && write(peerOf(p), 2, data));
    if (data[0] === 0x3e) return void (p && write(peerOf(p), 1, data.subarray(1))); // ">…": for the other player
    let o; try { o = JSON.parse(data.toString('utf8')); } catch { return; }
    if (o?.t === 'hello') return hello(conn, o);
    if (!p || !o) return;
    if (o.t === 'me') { if (o.room !== undefined) p.room = short(o.room, 200); if (o.vr !== undefined) p.vr = !!o.vr; if (o.name !== undefined) p.name = short(o.name, 24) || 'Player'; if (o.color !== undefined) p.color = tint(o.color); if (o.name !== undefined || o.color !== undefined) tell(peerOf(p), { t: 'card', peer: card(p) }); if (o.inside !== undefined) p.inside = !!o.inside; }
    else if (o.t === 'join') join(p, o.to);
    else if (o.t === 'leave') part(p);
  }

  /** The caller has already checked who is asking (helper/server.js). */
  function accept(req, socket, head, wifi) {
    const key = req.headers['sec-websocket-key'];
    if (!/^websocket$/i.test(req.headers.upgrade || '') || !/^[A-Za-z0-9+/]{22}==$/.test(key || '')) return socket.destroy();
    const sum = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${sum}\r\n\r\n`);
    socket.setNoDelay(true); socket.setTimeout(0);
    const conn = { socket, wifi, person: null }; let buf = [], have = 0, parts = [], size = 0, op0 = 0, heard = Date.now();
    const beat = setInterval(() => { if (Date.now() - heard > QUIET_MS) socket.destroy(); else { const [h, d] = frame(9, Buffer.alloc(0)); socket.write(h); socket.write(d); } }, 6000);
    const read = (b) => {
      heard = Date.now(); if (b.length) { buf.push(b); have += b.length; }
      while (have >= 2) {
        if (buf.length > 1 && buf[0].length < 14) buf = [Buffer.concat(buf)];
        const a = buf[0], op = a[0] & 15, fin = a[0] & 128; let n = a[1] & 127, at = 2;
        if (!(a[1] & 128)) return socket.destroy(); // a browser always masks what it sends
        if (n === 126) { if (have < 4) return; n = a.readUInt16BE(2); at = 4; } else if (n === 127) { if (have < 10) return; n = Number(a.readBigUInt64BE(2)); at = 10; }
        if (size + n > MAX_MESSAGE) return socket.destroy();
        if (have < at + 4 + n) return;
        const all = buf.length > 1 ? Buffer.concat(buf) : a, mask = all.subarray(at, at + 4), d = Buffer.from(all.subarray(at + 4, at + 4 + n));
        for (let i = 0; i < n; i++) d[i] ^= mask[i & 3];
        have -= at + 4 + n; buf = have ? [all.subarray(at + 4 + n)] : [];
        if (op === 8) { socket.end(); return; }
        if (op === 9) { const [h, x] = frame(10, d); socket.write(h); socket.write(x); continue; }
        if (op === 10) continue;
        if (op) op0 = op; parts.push(d); size += n;
        if (fin) { const m = parts.length > 1 ? Buffer.concat(parts) : parts[0]; parts = []; size = 0; message(conn, op0, m); }
      }
    };
    socket.on('data', read); socket.on('error', () => {});
    socket.on('close', () => {
      clearInterval(beat);
      const p = conn.person; if (!p || p.socket !== socket) return;
      p.socket = null;
      const q = peerOf(p); if (q) tell(q, { t: 'away' });
      p.timer = setTimeout(() => { if (!p.socket) { part(p); people.delete(p.id); } }, q ? AWAY_MS : 3000); p.timer.unref?.();
    });
    if (head?.length) read(head);
  }
  return {
    accept,
    /** Who is in a room someone could join. */
    list: () => ({ players: [...people.values()].filter((p) => p.socket && p.inside && !p.joined).map((p) => ({ ...card(p), full: !!peerOf(p) })) }),
    busy: () => [...people.values()].some((p) => p.joined && p.socket),
    dropWifi: () => { for (const p of people.values()) if (p.wifi) p.socket?.destroy(); },
  };
}
module.exports = { createParty };
