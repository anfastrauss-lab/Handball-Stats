// Holt ein Spiel aus Spiideo für die «Spielanalyse». Läuft im Browser des Trainers auf der geöffneten Spielseite, mit dessen eigener Anmeldung.
// Liest nur, ändert in Spiideo nichts und sieht kein Passwort. __ZIEL__ ersetzt die Website durch ihre eigene Adresse.
(async () => {
  const ZIEL = '__ZIEL__', alt = document.getElementById('hs-holen'); if (alt) alt.remove();
  const box = document.createElement('div'); box.id = 'hs-holen';
  box.style.cssText = 'position:fixed;right:16px;top:16px;z-index:2147483647;width:340px;max-width:92vw;background:#fff;color:#161616;border-radius:14px;box-shadow:0 8px 40px rgba(0,0,0,.45);padding:16px;font:15px/1.45 system-ui,sans-serif';
  const el = (t, txt, css) => { const e = document.createElement(t); if (txt) e.textContent = txt; if (css) e.style.cssText = css; return e; };
  const kopf = el('b', 'Spiel für Handball-Stats holen'), text = el('p', 'Spieldaten werden gelesen …', 'margin:8px 0'), balken = el('progress', '', 'width:100%'), knopf = el('div', '', 'display:grid;gap:8px;margin-top:10px');
  const btn = (t, f, gelb) => { const b = el('button', t, 'padding:10px;border-radius:10px;border:1px solid #ccc;font:inherit;font-weight:600;cursor:pointer;color:#161616;background:' + (gelb ? '#FFDC1C' : '#fff')); b.onclick = f; knopf.append(b); return b; };
  let stopp = false; box.append(kopf, text, balken, knopf); document.body.append(box); btn('Abbrechen', () => { stopp = true; box.remove(); });
  try {
    const G = (location.pathname.split('/recordings/')[1] || '').split(/[/?]/)[0], ACC = (location.pathname.split('/accounts/')[1] || '').split('/')[0], api = 'https://api.spiideo.net';
    if (!G || !ACC) throw new Error('Öffne in Spiideo zuerst das Spiel und starte dann nochmals.');
    const j = async (u) => { const r = await fetch(api + u, { credentials: 'include' }); if (!r.ok) throw new Error('Spiideo antwortet nicht (' + r.status + '). Bist du angemeldet?'); return r.json(); };
    const tagUrl = '/v2/games/' + G + '/tags?includeHidden=false&requestingAccountId=' + ACC + '&pageSize=500';
    let r = await j(tagUrl); const raw = [...r.content]; while (r.nextParameters && r.nextParameters.nextToken) { r = await j(tagUrl + '&nextToken=' + encodeURIComponent(r.nextParameters.nextToken)); raw.push(...r.content); }
    const game = await j('/v2/games/' + G), cont = (await j('/v2/games/' + G + '/contenders')).content, streams = (await j('/v1/streams?gameId=' + G + '&type=output&type=aggregated')).content;
    const st = cont.find((c) => /ST[ÄA]FA/i.test(c.teamName || '')), geg = cont.find((c) => /home|away/.test(c.type) && c !== st);
    if (!st || !geg) throw new Error('In diesem Spiel ist kein Team von Handball Stäfa.');
    const spieler = {}; for (const c of [st, geg]) for (const p of (await j('/v2/contenders/' + c.id + '/participants?pageSize=100&type=player')).content) spieler[p.id] = p;
    // Ausführliche Quelle = die mit den meisten Ballbesitz-Wechseln
    const je = {}; for (const t of raw) if (t.action && t.action.type === 'possession_changed') je[t.tagSourceId] = (je[t.tagSourceId] || 0) + 1;
    const idA = Object.keys(je).sort((a, b) => je[b] - je[a])[0]; if (!idA) throw new Error('Für dieses Spiel gibt es in Spiideo keine Ballbesitz-Daten.');
    const alle = raw.filter((t) => t.action).map((t) => ({ ...t.action, s: Math.round((t.timestamp - game.startTime) / 1e5) / 10, A: t.tagSourceId === idA, team: [t.action.contender, t.action.toContender].includes(st.id) ? 'S' : 'G' })).sort((a, b) => a.s - b.s), A = alle.filter((t) => t.A);
    const nr = (id) => (spieler[id] ? spieler[id].number : null), zone = (p) => { if (!p) return ''; const ax = Math.abs(p.x), d = Math.hypot(p.x, 20 - Math.abs(p.y)); return ax >= 4.5 && d < 9 ? 'aussen' : d <= 7.5 ? 'hoch' : 'tief'; };
    let a = 0, b = 0; const tore = A.filter((t) => t.type === 'goal').map((t) => { if (t.team === 'S') a++; else b++; return { s: t.s, st: a + ':' + b, phase: t.phase }; });
    const enden = A.filter((t) => t.type === 'stop_phase').map((t) => t.s), beginn2 = (A.find((t) => t.type === 'start_phase' && t.phase === 2) || { s: Infinity }).s;
    const uhr = (s) => { const h2 = s >= beginn2; let u = h2 ? 1800 : 0, an = null; for (const t of A) { if (t.s > s) break; if ((t.s >= beginn2) !== h2) continue; if (/^start_(active_play|phase)$/.test(t.type)) { if (an == null) an = t.s; } else if (/^stop_(active_play|phase)$/.test(t.type) && an != null) { u += t.s - an; an = null; } } if (an != null) u += s - an; return Math.floor(u / 60) + ':' + String(Math.floor(u % 60)).padStart(2, '0'); };
    // Eigener Torhüter draussen
    const twAus = []; let auf = null; for (const t of A) if (t.team === 'S') { if (t.type === 'goalkeeper_left_goal') auf = t.s; else if (t.type === 'goalkeeper_returned_to_goal' && auf != null) { twAus.push([auf, t.s]); auf = null; } } if (auf != null) twAus.push([auf, Infinity]);
    // Zeitstrafen beider Teams: Daraus ergibt sich das Zahlenverhältnis jedes Angriffs
    const straf = [], laufend = []; for (const t of A) { if (t.type === 'start_serve_penalty') laufend.push(t); if (t.type === 'stop_serve_penalty') { const i = laufend.findIndex((o) => o.team === t.team && (!t.participant || o.participant === t.participant)); if (i >= 0) { const o = laufend.splice(i, 1)[0]; straf.push([o.team, o.s, t.s]); } } } for (const o of laufend) straf.push([o.team, o.s, o.s + 180]);
    const pc = A.filter((t) => t.type === 'possession_changed').map((t, i) => ({ s: t.s, team: t.team, phase: t.phase, nr: i + 1 }));
    // Der erste Angriff einer Halbzeit hat in den Daten oft keinen Ballbesitz-Eintrag: aus dem Anwurf ergänzen (Nummern ab 901, die übrigen bleiben gleich)
    for (const [k, h] of [[1, (A.find((t) => t.type === 'start_phase' && t.phase !== 2) || {}).s], [2, isFinite(beginn2) ? beginn2 : null]]) { if (h == null) continue; const aw = A.find((t) => t.type === 'throw_off' && t.s >= h - 1), ers = pc.find((t) => t.s >= h - 1); if (aw && aw.s - h < 30 && (!ers || ers.s > aw.s + 3)) pc.push({ s: aw.s, team: aw.team, phase: k, nr: 900 + k }); }
    pc.sort((x, y) => x.s - y.s);
    const phasen = pc.map((p, i) => {
      const von = p.s, bis = Math.min((pc[i + 1] || { s: Infinity }).s, enden.find((e) => e > von) || Infinity), ev = A.filter((t) => t.s >= von && t.s <= bis + 0.05), sh = ev.filter((t) => t.type === 'shot' && t.team === p.team).pop(), tor = ev.some((t) => t.type === 'goal' && t.team === p.team), sm = ev.some((t) => t.type === 'penalty' && t.team === p.team);
      const end = sh ? sh.s : bis, mess = Math.max(von, end - 6), fehlt = (k) => straf.filter(([t, a, b]) => t === k && a <= mess && mess < b).length, dau = Math.round((end - von) * 10) / 10, aus = twAus.reduce((n, [x, y]) => n + Math.max(0, Math.min(y, end) - Math.max(x, von)), 0);
      return { nr: p.nr, t: p.team, hz: p.phase || (von >= beginn2 ? 2 : 1), von, end, dau, min: uhr(end), st: (tore.filter((t) => t.s <= bis).pop() || { st: '0:0' }).st, erg: tor ? 'tor' : sh ? (sh.outcome === 'saved' ? 'gehalten' : 'daneben') : sm ? 'daneben' : 'bv', w: sh ? nr(sh.participant) : null, z: sm ? '7m' : sh ? zone(sh.fromPosition) : '', y: sh && sh.fromPosition ? sh.fromPosition.y : null, fw: ev.filter((t) => t.type === 'free_throw' && t.team === p.team).length, tw: p.team === 'S' && dau > 0 && aus / dau >= 0.3 ? 1 : 0, zs: fehlt('S'), zg: fehlt('G'), to: A.some((t) => t.type === 'turnover' && t.team === p.team && Math.abs(t.s - bis) < 0.6) ? 1 : 0 };
    }).filter((p) => isFinite(p.end));
    const wuerfe = A.filter((t) => t.type === 'shot' || t.type === 'penalty').map((t) => ({ t: t.team, nr: nr(t.participant), z: t.type === 'penalty' ? '7m' : zone(t.fromPosition), tor: t.outcome === 'goal' ? 1 : 0 }));
    const assists = {}; for (const t of A) if (t.type === 'goal' && t.team === 'S' && t.assistedBy && nr(t.assistedBy) != null) assists[nr(t.assistedBy)] = (assists[nr(t.assistedBy)] || 0) + 1;
    const kader = {}; for (const p of Object.values(spieler)) if (p.contenderId === st.id && p.number != null) kader[p.number] = p.name || '';
    const paket = { format: 'spielanalyse-v1', spiideo: G, datum: new Date(game.startTime / 1e3).toISOString(), ort: game.sceneTitle || '', eigenes: st.teamName, gegner: geg.teamName, stand: (tore[tore.length - 1] || { st: '0:0' }).st, hzstand: (tore.filter((t) => t.s < beginn2).pop() || { st: '0:0' }).st, kader, phasen, wuerfe, assists };

    // Bilder: Zeitpunkte in Sekunden vor (-) oder nach dem Ende der Szene, als Läufe [Beginn, Schritt, Anzahl]. Sie gehen als «bz» mit, damit die Website den Film im richtigen Tempo zeigt.
    // Angriffe: zuerst alle 2, dann jede Sekunde, am Schluss doppelt so dicht. Gegnerwürfe: vor dem Wurf vier Bilder pro Sekunde. Dazu alle eigenen Ballverluste, auch aus schnellen Angriffen.
    const laeufe = (p) => { const bv = p.t === 'S' && p.erg === 'bv', ab = p.t === 'G' ? -99 : p.von - p.end + (p.dau > 15 ? 3 : 0); return (p.t === 'G' ? [[-5.5, 0.5, 7], [-2.25, 0.25, 12]] : [[-44, 2, 12], [-20, 1, 17], [-3, 0.5, bv ? 10 : 8]]).map(([a, s, n]) => { while (n > 0 && a < ab) { a += s; n--; } return [a, s, n]; }).filter((l) => l[2] > 0); };
    const v = document.querySelector('video'), pano = streams.find((s) => s.projection === 'spd' && s.streamName === 'Virtual Panorama') || streams.find((s) => s.projection === 'spd'), bilder = {};
    const frohberg = game.sceneId === '2999d239-1438-4622-a3f1-cb1cca072e3e' && v && v.videoWidth === 3840;
    if (v && v.videoWidth && pano) {
      const off = (pano.startTime - game.startTime) / 1e6, W = v.videoWidth, H = v.videoHeight; v.pause();
      const seek = async (ct) => { await new Promise((ok, nein) => { const t = setTimeout(() => nein(new Error('Das Video lädt zu langsam. Versuch es nochmals.')), 15000); v.addEventListener('seeked', () => { clearTimeout(t); ok(); }, { once: true }); v.currentTime = ct; }); for (let i = 0; i < 50 && v.readyState < 2; i++) await new Promise((x) => setTimeout(x, 100)); await new Promise((x) => setTimeout(x, 60)); };
      const seite = {}; for (const p of phasen) if (p.y != null) { const k = p.t + p.hz; seite[k] = (seite[k] || 0) + Math.sign(p.y); }
      // Positionen unserer Spieler (gelbe Trikots) in Metern, nur Halle Frohberg: Die Kamera ist an den Feldlinien eingemessen, der leere Hallenboden wird abgezogen.
      // Alles rechnet im Browser, es werden nur Punkte ohne Namen gespeichert (p.pos, je Bild die Spieler als x und y in Dezimetern zur Basis 36).
      const POS = frohberg ? (() => {
        const Q = { L: [-14.53269, -0.27127, 6.95546, -0.51939, 0.49841, 0.25494, 1927.40753, 544.52568, 2143.25455, 1.09357], R: [-14.10889, -0.07365, 6.63733, 0.45467, 0.57279, -0.24117, 1925.47628, 1666.94157, 2054.4578, 1.18424] }, R = { L: [260, 170], R: [1420, 1190] }, B = 1200, T = 440, HG = {}, cv = document.createElement('canvas'); cv.width = B; cv.height = T; const cg = cv.getContext('2d', { willReadFrequently: true });
        const feld = (k, u, w, h) => { const [cx, cy, cz, ya, pi, ro, u0, v0, f, wo] = Q[k], a = (u - u0) / f, b = (w - v0) / (f * 0.55), el = b * (1 + wo * b * b), X0 = Math.sin(a), Z0 = Math.cos(a), X = Math.cos(ro) * X0 - Math.sin(ro) * el, Y0 = Math.sin(ro) * X0 + Math.cos(ro) * el, Y = Math.cos(pi) * Y0 + Math.sin(pi) * Z0, Z = Math.cos(pi) * Z0 - Math.sin(pi) * Y0; if (Y < 1e-3) return [99, 99, 99]; const t = (cz - h) / Y, dx = Math.cos(ya) * X + Math.sin(ya) * Z, dz = Math.cos(ya) * Z - Math.sin(ya) * X; return [cx + dz * t, cy - dx * t, Math.hypot(dx, dz) * t]; };
        const pix = (k) => { cg.drawImage(v, R[k][0], R[k][1], 2 * B, 2 * T, 0, 0, B, T); return cg.getImageData(0, 0, B, T).data; };
        const leer = async (k, zeiten) => { const F = []; for (const s of zeiten) { if (stopp) return; await seek(s - off); F.push(new Uint8ClampedArray(pix(k))); } const O = new Uint8ClampedArray(B * T * 3), n = F.length, a = new Uint8Array(n); for (let i = 0; i < B * T; i++) for (let c = 0; c < 3; c++) { for (let j = 0; j < n; j++) a[j] = F[j][4 * i + c]; a.sort(); O[3 * i + c] = a[n >> 1]; } HG[k] = O; };
        const lies = (k) => { const D = pix(k), H0 = HG[k]; if (!H0) return null; const M = new Uint8Array(B * T), S = []; for (let i = 0; i < M.length; i++) { const r = D[4 * i], g = D[4 * i + 1], b = D[4 * i + 2]; if (r > 95 && r > g * 1.08 && g > b * 1.45 && r - b > 62 && g > r * 0.62 && Math.abs(r - H0[3 * i]) + Math.abs(g - H0[3 * i + 1]) + Math.abs(b - H0[3 * i + 2]) > 60) M[i] = 1; }
          for (let i = 0; i < M.length; i++) { if (M[i] !== 1) continue; const q = [i]; M[i] = 2; let n = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, sx = 0, sy = 0; while (q.length) { const c = q.pop(), x = c % B, y = (c / B) | 0; n++; sx += x; sy += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; for (let b = Math.max(0, y - 4); b <= Math.min(T - 1, y + 4); b++) for (let a = Math.max(0, x - 2); a <= Math.min(B - 1, x + 2); a++) if (M[b * B + a] === 1) { M[b * B + a] = 2; q.push(b * B + a); } }
            if (n < 10) continue; const u = R[k][0] + (2 * sx) / n, w = R[k][1] + (2 * sy) / n, [x, y, d] = feld(k, u, w, 1.25); let a = w, b = w + 260; for (let j = 0; j < 14; j++) { const m = (a + b) / 2; if (feld(k, u, m, 0)[2] > d) a = m; else b = m; } const m = ((a + b) / 2 - w) / 2.5, fl = n / (m * m), yy = k === 'L' ? y : -y; if (x < -10.9 || x > 11.5 || yy > 21.2 || yy < -4 || fl < (yy > 12 && x < -6 ? 0.025 : 0.05) || (y1 - y0 + 1) / m < 0.12 || (y1 - y0 + 1) / m > 1.7 || (x1 - x0 + 1) / m > 2.2) continue; S.push([x, yy, fl]); }
          S.sort((a, b) => b[2] - a[2]); const E = []; for (const p of S) if (!E.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.6)) E.push(p); return E.slice(0, 8).map(([x, y]) => [x, y].map((z) => Math.max(0, Math.round((z + 15) * 10)).toString(36).padStart(2, '0')).join('')).join(''); };
        return { leer, lies };
      })() : null;
      if (POS) { text.textContent = 'Die Halle wird eingemessen …'; for (const k of ['L', 'R']) { const c = phasen.filter((p) => p.dau > 12 && ((seite[p.t + p.hz] || 0) > 0 ? 'L' : 'R') !== k); if (c.length > 8) await POS.leer(k, Array.from({ length: 15 }, (_, i) => c[Math.floor((i * c.length) / 15)].end - 4)); if (stopp) return; } }
      const L = phasen.filter((p) => (p.dau > 15 && (p.t === 'S' || p.w != null)) || (p.t === 'S' && p.erg === 'bv')); balken.max = L.length;
      for (let i = 0; i < L.length; i++) {
        if (stopp) return; const p = L[i], links = (seite[p.t + p.hz] || 0) > 0, ang = p.t === 'S'; text.textContent = 'Bilder: Szene ' + (i + 1) + ' von ' + L.length + '. Lass dieses Fenster offen und sichtbar, klick das Video nicht an.'; balken.value = i;
        const bz = laeufe(p), Z = bz.flatMap(([a, s, n]) => Array.from({ length: n }, (_, k) => p.end + a + k * s)); p.bz = bz;
        const A1 = [340, 170, 2000, 796], A2 = [1700, 1210, 2000, 796], F = !frohberg ? [[0, 0, W, H]] : ang ? (p.dau > 15 ? [links ? A1 : A2] : links ? [A1, A2] : [A2, A1]) : [links ? [350, 180, 1760, 990] : [2080, 1170, 1760, 990]]; // schnelle Angriffe: beide Hälften untereinander, unsere Angriffshälfte oben
        const cw = ang ? 880 : 1100, eh = Math.round((cw * F[0][3]) / F[0][2]), ch = eh * F.length, c = document.createElement('canvas'); c.width = cw * 3; c.height = ch * Math.ceil(Z.length / 3); const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.font = '600 26px system-ui';
        for (let n = 0; n < Z.length; n++) { if (stopp) return; await seek(Z[n] - off); if (POS && ang && p.dau > 15) { const s = POS.lies(links ? 'L' : 'R'); if (s != null) (p.pos = p.pos || []).push(s); } const x = (n % 3) * cw, y = Math.floor(n / 3) * ch; F.forEach((f, k) => g.drawImage(v, f[0], f[1], f[2], f[3], x, y + k * eh, cw, eh)); g.fillStyle = '#000'; g.fillRect(x, y, 98, 36); g.fillStyle = '#fff'; g.fillText(uhr(Z[n]), x + 10, y + 27); }
        const jpg = (q) => new Promise((ok, nein) => c.toBlob((x) => (x ? ok(x) : nein(new Error('Bild liess sich nicht speichern'))), 'image/jpeg', q)); let b = await jpg(0.55); for (const q of [0.4, 0.3]) if (b.size > 3e6) b = await jpg(q); bilder[p.nr] = b; // Die Ablage nimmt höchstens 3 MB
      }
      balken.value = L.length;
    }
    for (const p of phasen) delete p.y; window.__hsPaket = { paket, bilder }; knopf.replaceChildren(); balken.remove();
    const n = Object.keys(bilder).length; text.textContent = paket.eigenes + ' – ' + paket.gegner + ' ' + paket.stand + ': ' + phasen.length + ' Ballbesitze, ' + n + ' Bildreihen.' + (n ? '' : ' Ohne Bilder: Das Video war nicht geladen.') + (n && !frohberg ? ' Diese Halle ist noch nicht eingerichtet, die Bilder zeigen das ganze Feld.' : '');
    btn('An Handball-Stats senden', () => {
      const w = window.open(ZIEL, 'handballstats-empfang'); if (!w) { text.textContent = 'Der Browser hat das neue Fenster blockiert. Erlaube Pop-ups oder nimm «Als Datei speichern».'; return; }
      text.textContent = 'Handball-Stats öffnet sich …'; const hoeren = (e) => { if (e.origin !== new URL(ZIEL).origin || e.source !== w || !e.data) return; if (e.data.hs === 'bereit') w.postMessage({ hs: 'paket', paket, bilder }, e.origin); if (e.data.hs === 'erhalten') { window.removeEventListener('message', hoeren); text.textContent = 'Übertragen. Weiter geht es im Fenster von Handball-Stats.'; } }; window.addEventListener('message', hoeren);
    }, true);
    btn('Als Datei speichern', async () => { const B = {}; for (const [k, x] of Object.entries(bilder)) B[k] = await new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(x); }); const l = document.createElement('a'); l.href = URL.createObjectURL(new Blob([JSON.stringify({ ...paket, bilder: B })], { type: 'application/json' })); l.download = 'spielanalyse-' + paket.datum.slice(0, 10) + '.json'; l.click(); });
    btn('Schliessen', () => box.remove());
  } catch (e) { text.textContent = 'Das hat nicht geklappt: ' + (e.message || e); text.style.color = '#B03A2A'; }
})();
