# Spielanalyse einrichten

Der Bereich «Spielanalyse» liegt in der Spielerübersicht Stäfa und ist nur mit Anmeldung sichtbar: für die Leitung und für die Trainer des jeweiligen Teams.

## Einmal einrichten (etwa zwei Minuten)

Voraussetzung: Der Trainer-Zugang (ANLEITUNG-TRAINER.md) ist eingerichtet. Öffne Supabase, dann **SQL Editor → New query**, füge diesen Text ein und klicke auf **Run**. Bestehende Daten bleiben unverändert.

```sql
begin;

-- 1. Trainer sehen und bearbeiten die Spielanalysen ihrer Teams
create or replace function public.eintrag_lesen(art text, pid bigint, daten jsonb, von text) returns boolean language sql stable security definer set search_path = public as $$
  select case
    when not public.ist_person() then false
    when public.ist_leitung() or public.ist_sicherung() then true
    when art in ('training', 'raus') then true
    when art in ('trainingda', 'spielanalyse') then public.mein_team(daten ->> 'team')
    when art in ('tspieler', 'anwesend') then public.mein_spieler(pid) or public.mein_team(daten ->> 'team')
    when art in ('ausfall', 'ziel', 'gespraech', 'kontakt') then public.mein_spieler(pid)
    when art in ('mitteilung', 'dokument') then public.teams_mein(daten, false)
    when art = 'kader' then public.meine_klasse(daten ->> 'team') and public.saison_offen(daten ->> 'saison')
    when art = 'kaderweg' then coalesce(daten ->> 'team', '') = '' or (public.meine_klasse(daten ->> 'team') and public.saison_offen(daten ->> 'saison'))
    when art = 'probe' then public.mein_team(daten ->> 'team')
    when art = 'beobachtung' then von = public.ich() or public.mein_spieler(pid)
      or exists (select 1 from eintraege e where e.art = 'probe' and (e.player_id = pid or e.id::text = daten ->> 'probe') and public.mein_team(e.daten ->> 'team'))
    else false end
$$;
create or replace function public.eintrag_schreiben(art text, pid bigint, daten jsonb, von text) returns boolean language sql stable security definer set search_path = public as $$
  select case
    when not public.ist_person() or public.ist_sicherung() then false
    when art = 'beobachtung' then von = public.ich()
    when public.ist_leitung() then true
    when art in ('training', 'trainingda', 'anwesend', 'probe', 'spielanalyse') then public.mein_team(daten ->> 'team')
    when art in ('tspieler', 'ausfall', 'ziel', 'gespraech', 'kontakt') then public.mein_spieler(pid)
    when art in ('mitteilung', 'dokument') then von = public.ich() and public.teams_mein(daten, true)
    when art in ('kader', 'kaderweg') then public.meine_klasse(daten ->> 'team') and public.saison_offen(daten ->> 'saison')
    else false end
$$;

-- 2. Ablage für die Szenen: nicht öffentlich, nur Videos (MP4) und die älteren Bilder (JPEG), höchstens 15 MB pro Szene
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('spielanalyse', 'spielanalyse', false, 15728640, array['image/jpeg', 'video/mp4'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- Ein Bild gehört immer zu genau einer Analyse: Der Ordner ist deren Nummer
create or replace function public.analysebild_erlaubt(n text, schreiben boolean) returns boolean language sql stable security definer set search_path = public as $$
  select n ~ '^[0-9a-f-]{36}/[0-9]{1,4}\.(jpg|mp4)$' and exists (select 1 from eintraege e where e.art = 'spielanalyse' and e.id::text = split_part(n, '/', 1)
    and case when schreiben then public.eintrag_schreiben(e.art, e.player_id, e.daten, e.erstellt_email) else public.eintrag_lesen(e.art, e.player_id, e.daten, e.erstellt_email) end)
$$;
drop policy if exists "analysebild lesen"    on storage.objects;
drop policy if exists "analysebild ablegen"  on storage.objects;
drop policy if exists "analysebild ersetzen" on storage.objects;
drop policy if exists "analysebild loeschen" on storage.objects;
create policy "analysebild lesen"    on storage.objects for select to authenticated using (bucket_id = 'spielanalyse' and public.analysebild_erlaubt(name, false));
create policy "analysebild ablegen"  on storage.objects for insert to authenticated with check (bucket_id = 'spielanalyse' and public.analysebild_erlaubt(name, true));
create policy "analysebild ersetzen" on storage.objects for update to authenticated using (bucket_id = 'spielanalyse' and public.analysebild_erlaubt(name, true)) with check (bucket_id = 'spielanalyse' and public.analysebild_erlaubt(name, true));
create policy "analysebild loeschen" on storage.objects for delete to authenticated using (bucket_id = 'spielanalyse' and public.analysebild_erlaubt(name, true));

commit;
notify pgrst, 'reload schema';
```

## Umstellen auf Videos (einmal nötig, wenn die Spielanalyse schon vor dem 26.12.2026 eingerichtet war)

Im Supabase SQL Editor ausführen. Vorhandene Spiele, Bilder und Antworten bleiben unverändert.

```sql
begin;
update storage.buckets set file_size_limit = 15728640, allowed_mime_types = array['image/jpeg', 'video/mp4'] where id = 'spielanalyse';
create or replace function public.analysebild_erlaubt(n text, schreiben boolean) returns boolean language sql stable security definer set search_path = public as $$
  select n ~ '^[0-9a-f-]{36}/[0-9]{1,4}\.(jpg|mp4)$' and exists (select 1 from eintraege e where e.art = 'spielanalyse' and e.id::text = split_part(n, '/', 1)
    and case when schreiben then public.eintrag_schreiben(e.art, e.player_id, e.daten, e.erstellt_email) else public.eintrag_lesen(e.art, e.player_id, e.daten, e.erstellt_email) end)
$$;
commit;
```

## Ein Spiel holen

1. In Handball-Stats unter «Spielanalyse» auf «Neues Spiel holen» klicken und den Knopf «Spiel holen» einmal in die Lesezeichenleiste ziehen.
2. Das Spiel in Spiideo öffnen, warten, bis das Video zu sehen ist, und das Lesezeichen anklicken. Das dauert je nach Halle und Internet etwa 15 bis 30 Minuten. Lass das Fenster dabei offen und sichtbar.
3. «An Handball-Stats senden» anklicken, Team wählen, speichern.

Das Lesezeichen enthält das ganze Skript. Nach einer Verbesserung am Holen (zuletzt am 26.12.2026: scharfe Videos statt Einzelbilder, Laufwege in allen Hallen) musst du das alte löschen und das neue hineinziehen. Die Website warnt dich, wenn es veraltet ist.

Ein Spiel kannst du jederzeit nochmals holen: Die Videos ersetzen die alten Bilder, die Antworten bleiben.

Das geht an jedem Computer mit einer eigenen Anmeldung bei Spiideo. Danach sind Analyse und Bilder jederzeit und auf jedem Gerät da. Das Skript liest nur und speichert kein Passwort.

## Gut zu wissen

- Ein Spiel braucht rund 130 MB Speicherplatz (Videos seit dem 26.12.2026, vorher Bilder mit 16 bis 90 MB). Alte Analysen löschen, wenn der Platz bei Supabase knapp wird.
- Dasselbe Spiel sollten nicht zwei Personen gleichzeitig einordnen: Es zählt, was zuletzt gespeichert wurde.
- Der Ausschnitt um das Tor wird in jeder Halle aus den Kameradaten von Spiideo berechnet. Fehlen sie, zeigt das Video das ganze Feld.
- Im Frohberg misst das Skript ausserdem, wo unsere Spieler stehen (nur mit gelbem Trikot). Daraus entstehen das Taktikboard und der Hinweis auf Lemgo und «1». Gespeichert werden nur Punkte auf dem Feld, keine Namen. Der Hinweis erscheint erst nach deiner Antwort, und deine Antwort zählt.
- Das Zahlenverhältnis (zum Beispiel 6 gegen 5) wird aus den Zeitstrafen in Spiideo berechnet, in jeder Halle.
- Die tägliche Sicherung enthält die Einordnungen, aber keine Bilder.
- Auf den Bildern sind Jugendliche zu sehen. Lösche Analysen, die ihr nicht mehr braucht: Bericht → «Analyse löschen» entfernt auch die Bilder.
