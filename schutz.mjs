// Sperre gegen fremden Code: schreibt beim Veröffentlichen eine Regel (Content-Security-Policy) in die Website.
// Der Browser führt danach nur noch genau die Skripte aus, deren Prüfsumme hier berechnet wurde, und spricht nur mit dem eigenen Zentralspeicher.
// Aufruf: node schutz.mjs <Eingabe.html> <Ausgabe.html> <app-config.json>. Geht etwas schief, bricht das Veröffentlichen ab und die alte Fassung bleibt online.
import fs from 'node:fs';

const [ein, aus, cfg] = process.argv.slice(2);
const html = fs.readFileSync(ein, 'utf8').replace(/\r\n?/g, '\n'); // der Browser rechnet die Prüfsumme mit einfachen Zeilenenden
const speicher = new URL(JSON.parse(fs.readFileSync(cfg, 'utf8')).supabaseUrl).origin;
if (!/^https:\/\/[a-z0-9.-]+$/.test(speicher)) throw new Error('Adresse des Zentralspeichers ist ungültig.');

const skripte = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
if (skripte.length !== 2) throw new Error('Erwartet sind 2 Skripte, gefunden: ' + skripte.length + '. Bitte schutz.mjs anpassen.');
if (/<script[^>]*\ssrc=/.test(html.replace(/<script>[\s\S]*?<\/script>/g, ''))) throw new Error('Skripte aus eigenen Dateien sind hier nicht vorgesehen.');
const summe = async (t) => { const b = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))); return "'sha256-" + btoa(String.fromCharCode(...b)) + "'"; };
const regel = [
  "default-src 'none'",
  'script-src ' + (await Promise.all(skripte.map(summe))).join(' '),
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  "img-src 'self' data: blob: " + speicher,
  "media-src blob: " + speicher,
  "connect-src 'self' " + speicher,
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
const marke = '<meta charset="utf-8">\n';
if (html.split(marke).length !== 2) throw new Error('Die Stelle für die Regel fehlt im Kopf der Website.');
fs.writeFileSync(aus, html.replace(marke, () => marke + '<meta http-equiv="Content-Security-Policy" content="' + regel + '">\n<meta name="referrer" content="no-referrer">\n'));
console.log('Sperre eingebaut: ' + regel);
