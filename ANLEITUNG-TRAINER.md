# Trainer-Zugang einrichten

Ab jetzt sieht nicht mehr jedes Login alles. Es gibt drei Arten von Zugängen:

- **Leitung** sieht und ändert alles und vergibt die Zugänge.
- **Trainer** sieht Akten, Entwicklungspläne, Ausfälle und Anwesenheit nur von den Spielern seiner Teams und den Kaderplaner seines Teams für diese und die nächste Saison.
- **Sicherung** darf alles lesen, aber nichts ändern. Das ist der Zugang für die tägliche automatische Sicherung.

Statistiken, Wurfbilder und Merklisten bleiben, wie sie sind.

## Einmal einrichten

1. Öffne Supabase und dort den **SQL Editor**.
2. Füge den ganzen Block ein und klicke auf **Run**.
3. Lade die Website neu. In der «Spielerübersicht Stäfa» gibt es dann den Bereich **Zugänge**.

Alle bisherigen Logins sind danach **Leitung**, niemand wird ausgesperrt. Stufe die Trainer im Bereich «Zugänge» um und gib ihnen ihre Teams.

**Neue Logins** sehen zuerst gar nichts. Leg das Login in Supabase unter «Authentication» an und schalte die Person danach im Bereich «Zugänge» frei.

**Kontakte, Mitteilungen und Dokumente** (seit 23.12.2026): Wer den Trainer-Zugang schon früher eingerichtet hat, führt den ganzen Block einmal neu aus. Kontaktdaten sieht nur die Leitung und der Trainer des Spielers.

Du kannst den Block jederzeit erneut ausführen, vergebene Zugänge bleiben erhalten. Wenn du später einmal das SQL aus einer der anderen Anleitungen noch einmal ausführst, führe danach auch dieses hier wieder aus.

```sql
begin;

-- 1. Tabellen: wer darf was, und welcher Spieler gehört zu welchem Team
create table if not exists public.zugang (
  email         text primary key,
  rolle         text not null check (rolle in ('leitung', 'trainer')),
  teams         text[] not null default '{}',
  klassen       text[] not null default '{}',
  geaendert_von text not null default '',
  geaendert_am  timestamptz not null default now()
);
create table if not exists public.zugang_spieler (
  player_id bigint  not null,
  team      text    not null,
  hand      boolean not null default false,
  primary key (player_id, team, hand)
);
create table if not exists public.zugang_stand (id int primary key check (id = 1), stand text not null, am timestamptz not null default now());

-- Nur beim allerersten Mal: alle bisherigen Personen werden Leitung
insert into public.zugang (email, rolle)
select distinct lower(p.email), 'leitung' from public.personen p
where p.aktiv and lower(coalesce(p.rolle, '')) <> 'sicherung' and not exists (select 1 from public.zugang);

-- 2. Hilfsfunktionen
create or replace function public.ist_sicherung() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from personen p where p.aktiv and lower(p.email) = public.ich() and lower(coalesce(p.rolle, '')) = 'sicherung')
$$;
-- Freigeschaltet ist nur, wer aktiv ist und einen Zugang hat
create or replace function public.ist_person() returns boolean language sql stable security definer set search_path = public as $$
  select public.ist_sicherung() or exists (select 1 from personen p join zugang z on z.email = lower(p.email) where p.aktiv and z.email = public.ich())
$$;
create or replace function public.ist_mitglied() returns boolean language sql stable security definer set search_path = public as $$
  select public.ist_person()
$$;
create or replace function public.ist_leitung() returns boolean language sql stable security definer set search_path = public as $$
  select public.ist_person() and not public.ist_sicherung() and exists (select 1 from zugang z where z.email = public.ich() and z.rolle = 'leitung')
$$;
create or replace function public.mein_team(t text) returns boolean language sql stable security definer set search_path = public as $$
  select public.ist_person() and not public.ist_sicherung() and exists (select 1 from zugang z where z.email = public.ich() and t = any (z.teams))
$$;
create or replace function public.meine_klasse(k text) returns boolean language sql stable security definer set search_path = public as $$
  select public.ist_person() and not public.ist_sicherung() and exists (select 1 from zugang z where z.email = public.ich() and k = any (z.klassen))
$$;
create or replace function public.mein_spieler(p bigint) returns boolean language sql stable security definer set search_path = public as $$
  select public.ist_person() and not public.ist_sicherung() and exists (select 1 from zugang z join zugang_spieler s on s.team = any (z.teams) where z.email = public.ich() and s.player_id = p)
$$;
-- Diese und die nächste Saison (eine Saison beginnt am 1. Juli)
create or replace function public.saison_offen(s text) returns boolean language sql stable as $$
  select s in (select (j + n)::text || '/' || right((j + n + 1)::text, 2)
    from (select extract(year from now() - interval '6 months')::int as j) x, generate_series(0, 1) n)
$$;

-- Mitteilungen und Dokumente gehören zu einem oder mehreren Teams. alle = true: jedes Team muss meines sein, sonst reicht eines
create or replace function public.teams_mein(daten jsonb, alle boolean) returns boolean language sql stable security definer set search_path = public as $$
  select case
    when coalesce(jsonb_typeof(daten -> 'teams'), '') <> 'array' then false
    when jsonb_array_length(daten -> 'teams') = 0 then not alle
    when alle then not exists (select 1 from jsonb_array_elements_text(daten -> 'teams') t where not public.mein_team(t))
    else exists (select 1 from jsonb_array_elements_text(daten -> 'teams') t where public.mein_team(t)) end
$$;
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

-- Trainer können einen bestehenden Eintrag nicht auf einen anderen Spieler, ein anderes Team oder eine andere Saison umschreiben
create or replace function public.eintrag_schutz() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.ist_leitung() then return new; end if;
  if new.art is distinct from old.art or new.player_id is distinct from old.player_id
    or (new.art in ('kader', 'kaderweg') and ((new.daten ->> 'team') is distinct from (old.daten ->> 'team') or (new.daten ->> 'saison') is distinct from (old.daten ->> 'saison')))
  then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  return new;
end $$;
drop trigger if exists eintrag_schutz on public.eintraege;
create trigger eintrag_schutz before update on public.eintraege for each row execute function public.eintrag_schutz();

-- 3. Alte Regeln dieser Tabellen entfernen, neue setzen
do $$ declare r record; begin
  for r in select tablename, policyname from pg_policies where schemaname = 'public'
    and tablename in ('spieler_akten', 'techniktests', 'verlauf', 'eintraege', 'personen', 'zugang', 'zugang_spieler', 'zugang_stand')
  loop execute format('drop policy %I on public.%I', r.policyname, r.tablename); end loop;
end $$;
alter table public.spieler_akten  enable row level security;
alter table public.techniktests   enable row level security;
alter table public.verlauf        enable row level security;
alter table public.eintraege      enable row level security;
alter table public.personen       enable row level security;
alter table public.zugang         enable row level security;
alter table public.zugang_spieler enable row level security;
alter table public.zugang_stand   enable row level security;
revoke all on public.zugang, public.zugang_spieler, public.zugang_stand from anon, authenticated;
grant select on public.zugang, public.zugang_spieler to authenticated;

create policy "personen lesen" on public.personen for select to authenticated using ((select public.ist_person()));

create policy "akten lesen"  on public.spieler_akten for select to authenticated using ((select public.ist_leitung() or public.ist_sicherung()) or public.mein_spieler(player_id));
create policy "akten neu"    on public.spieler_akten for insert to authenticated with check ((select public.ist_leitung()) or public.mein_spieler(player_id));
create policy "akten aendern" on public.spieler_akten for update to authenticated using ((select public.ist_leitung()) or public.mein_spieler(player_id)) with check ((select public.ist_leitung()) or public.mein_spieler(player_id));

create policy "tests lesen"  on public.techniktests for select to authenticated using ((select public.ist_leitung() or public.ist_sicherung()) or public.mein_spieler(player_id));
create policy "tests neu"    on public.techniktests for insert to authenticated with check ((select public.ist_leitung()) or public.mein_spieler(player_id));
create policy "tests aendern" on public.techniktests for update to authenticated using ((select public.ist_leitung()) or public.mein_spieler(player_id)) with check ((select public.ist_leitung()) or public.mein_spieler(player_id));

create policy "verlauf lesen" on public.verlauf for select to authenticated using ((select public.ist_leitung() or public.ist_sicherung()) or public.mein_spieler(player_id));

create policy "eintraege lesen"    on public.eintraege for select to authenticated using ((select public.ist_leitung() or public.ist_sicherung()) or public.eintrag_lesen(art, player_id, daten, erstellt_email));
create policy "eintraege anlegen"  on public.eintraege for insert to authenticated with check (public.eintrag_schreiben(art, player_id, daten, erstellt_email));
create policy "eintraege aendern"  on public.eintraege for update to authenticated using (public.eintrag_schreiben(art, player_id, daten, erstellt_email)) with check (public.eintrag_schreiben(art, player_id, daten, erstellt_email));
create policy "eintraege loeschen" on public.eintraege for delete to authenticated using (public.eintrag_schreiben(art, player_id, daten, erstellt_email) and (art <> 'probe' or public.ist_leitung()));

create policy "zugang lesen"         on public.zugang for select to authenticated using ((select public.ist_leitung() or public.ist_sicherung()));
create policy "zugang_spieler lesen" on public.zugang_spieler for select to authenticated using ((select public.ist_leitung() or public.ist_sicherung()));

-- 4. Funktionen für die Website
create or replace function public.zugang_ich() returns jsonb language sql stable security definer set search_path = public as $$
  select case when public.ist_sicherung() then jsonb_build_object('rolle', 'sicherung', 'teams', '[]'::jsonb, 'klassen', '[]'::jsonb, 'spieler', '[]'::jsonb)
    when public.ist_person() then (select jsonb_build_object('rolle', z.rolle, 'teams', to_jsonb(z.teams), 'klassen', to_jsonb(z.klassen),
      'spieler', coalesce((select jsonb_agg(distinct s.player_id) from zugang_spieler s where s.team = any (z.teams)), '[]'::jsonb)) from zugang z where z.email = public.ich())
    else jsonb_build_object('rolle', '') end
$$;
create or replace function public.zugang_liste() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.ist_leitung() then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  return jsonb_build_object(
    'personen', (select coalesce(jsonb_agg(jsonb_build_object('name', p.name, 'email', lower(p.email),
        'rolle', case when not p.aktiv then '' when lower(coalesce(p.rolle, '')) = 'sicherung' then 'sicherung' else coalesce(z.rolle, '') end,
        'teams', coalesce(to_jsonb(z.teams), '[]'::jsonb)) order by p.name), '[]'::jsonb)
      from personen p left join zugang z on z.email = lower(p.email)),
    'hand', (select coalesce(jsonb_agg(jsonb_build_object('player_id', s.player_id, 'team', s.team)), '[]'::jsonb) from zugang_spieler s where s.hand),
    'stand', (select am from zugang_stand where id = 1));
end $$;
create or replace function public.zugang_setzen(p_email text, p_rolle text, p_teams text[], p_klassen text[]) returns void language plpgsql security definer set search_path = public as $$
declare e text := lower(p_email);
begin
  if not public.ist_leitung() then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  if p_rolle not in ('leitung', 'trainer', 'sicherung', '') then raise exception 'Unbekannte Rolle'; end if;
  if not exists (select 1 from personen p where lower(p.email) = e) then raise exception 'Diese Person gibt es nicht'; end if;
  lock table zugang in share row exclusive mode;
  if p_rolle <> 'leitung' and not exists (select 1 from zugang z join personen p on lower(p.email) = z.email
      where z.rolle = 'leitung' and z.email <> e and p.aktiv and lower(coalesce(p.rolle, '')) <> 'sicherung')
  then raise exception 'Mindestens eine Person muss Leitung bleiben'; end if;
  if p_rolle = 'sicherung' then update personen set rolle = 'Sicherung', aktiv = true where lower(email) = e; delete from zugang where email = e; return; end if;
  update personen set rolle = 'Trainer' where lower(email) = e and lower(coalesce(rolle, '')) = 'sicherung';
  if p_rolle = '' then delete from zugang where email = e; return; end if;
  update personen set aktiv = true where lower(email) = e and not aktiv;
  insert into zugang (email, rolle, teams, klassen, geaendert_von, geaendert_am)
  values (e, p_rolle, case when p_rolle = 'trainer' then coalesce(p_teams, '{}') else '{}' end, case when p_rolle = 'trainer' then coalesce(p_klassen, '{}') else '{}' end, public.mein_name(), now())
  on conflict (email) do update set rolle = excluded.rolle, teams = excluded.teams, klassen = excluded.klassen, geaendert_von = excluded.geaendert_von, geaendert_am = now();
end $$;
create or replace function public.zugang_hand(p_player bigint, p_team text, p_da boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.ist_leitung() then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  if p_da then insert into zugang_spieler values (p_player, p_team, true) on conflict do nothing;
  else delete from zugang_spieler where player_id = p_player and team = p_team and hand; end if;
end $$;
-- Die Website der Leitung meldet, wer in welchem Team spielt. Ältere Daten überschreiben nie neuere.
create or replace function public.zugang_abgleich(p_stand text, p_spieler jsonb) returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not public.ist_leitung() then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  if jsonb_typeof(p_spieler) <> 'array' or jsonb_array_length(p_spieler) = 0 then return false; end if;
  perform pg_advisory_xact_lock(20261222);
  if exists (select 1 from zugang_stand where id = 1 and stand > p_stand) then return false; end if;
  delete from zugang_spieler where not hand;
  insert into zugang_spieler (player_id, team, hand) select distinct (x ->> 'p')::bigint, x ->> 't', false from jsonb_array_elements(p_spieler) x where coalesce(x ->> 't', '') <> '' and x ->> 'p' is not null;
  insert into zugang_stand values (1, p_stand, now()) on conflict (id) do update set stand = excluded.stand, am = now();
  return true;
end $$;

revoke execute on function public.zugang_ich(), public.zugang_liste(), public.zugang_setzen(text, text, text[], text[]), public.zugang_hand(bigint, text, boolean), public.zugang_abgleich(text, jsonb) from public, anon;
grant execute on function public.zugang_ich(), public.zugang_liste(), public.zugang_setzen(text, text, text[], text[]), public.zugang_hand(bigint, text, boolean), public.zugang_abgleich(text, jsonb) to authenticated;

commit;

-- 5. Ablage für Dokumente (höchstens 20 MB pro Datei, nicht öffentlich)
begin;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('dokumente', 'dokumente', false, 20971520, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- Eine Datei gehört immer zu genau einem Eintrag «dokument»: Der Ordner ist dessen Nummer
create or replace function public.datei_erlaubt(n text, schreiben boolean) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from eintraege e where e.art = 'dokument' and e.id::text = split_part(n, '/', 1) and e.daten ->> 'pfad' = n
    and case when schreiben then public.eintrag_schreiben(e.art, e.player_id, e.daten, e.erstellt_email) else public.eintrag_lesen(e.art, e.player_id, e.daten, e.erstellt_email) end)
$$;
drop policy if exists "dokumente lesen" on storage.objects;
drop policy if exists "dokumente ablegen" on storage.objects;
drop policy if exists "dokumente loeschen" on storage.objects;
create policy "dokumente lesen"    on storage.objects for select to authenticated using (bucket_id = 'dokumente' and public.datei_erlaubt(name, false));
create policy "dokumente ablegen"  on storage.objects for insert to authenticated with check (bucket_id = 'dokumente' and public.datei_erlaubt(name, true));
create policy "dokumente loeschen" on storage.objects for delete to authenticated using (bucket_id = 'dokumente' and public.datei_erlaubt(name, true));
commit;
notify pgrst, 'reload schema';
```

## Schlüssel für die tägliche Sicherung

Die Sicherung läuft jeden Tag im privaten GitHub-Projekt «Handball-Stats-Sicherung» und ist dort zusätzlich verschlüsselt. Dieses Projekt muss privat bleiben. Sie braucht einen eigenen Schlüssel, den nur die Leitung kennt. Das Scouting-Passwort geht dafür nicht, denn das kennen auch die Trainer.

1. Denk dir einen Schlüssel mit mindestens 16 Zeichen aus oder lass ihn vom Passwort-Manager erzeugen. **Bewahre ihn sicher auf.** Ohne ihn lässt sich keine Sicherung öffnen.
2. Öffne auf GitHub im Projekt «Handball-Stats-Sicherung» **Settings → Secrets and variables → Actions** und klicke auf **New repository secret**.
3. Name: `SICHERUNG_SCHLUESSEL`, bei «Secret» den Schlüssel eintragen und speichern.
4. Unter **Actions → Sicherung → Run workflow** einmal von Hand starten. Der Lauf muss grün werden.

Dateien aus der Ablage «Dokumente» und die Logins sind in der Sicherung nicht enthalten.
