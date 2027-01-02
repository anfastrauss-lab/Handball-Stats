# Spieler-Zugang einrichten

Jeder Spieler bekommt einen eigenen Zugang zu einer eigenen, einfachen Seite: `spieler.html`. Er sieht dort nur sich selbst:

- seine Trainings und seine Anwesenheit
- Ziele und Gespräche, die ein Trainer für ihn freigegeben hat
- Videos, die ein Trainer ihm geschickt hat
- seinen Kraftplan (Teil 4)

Er sieht **nie**: Noten und Lernziel-Bewertungen, Statistiken, Notizen aus der Akte, den Kaderplaner und andere Spieler. Ändern kann er nur sein Passwort.

**Bevor echte Spieler einen Zugang bekommen**, müssen die Eltern informiert sein und zustimmen.

## Teil 1: Speicher vorbereiten (einmal)

Voraussetzung: `ANLEITUNG-TRAINER.md` ist eingerichtet.

1. Öffne Supabase und dort den **SQL Editor**.
2. Füge den ganzen Block ein und klicke auf **Run**.

Du kannst den Block jederzeit erneut ausführen, vorhandene Zugänge und Videos bleiben erhalten. Wenn du später das SQL aus einer anderen Anleitung noch einmal ausführst, führe danach auch dieses hier wieder aus.

```sql
begin;

-- 1. Tabellen
create table if not exists public.spielerzugang (
  player_id   bigint primary key,
  user_id     uuid not null unique references auth.users (id) on delete cascade,
  benutzer    text not null unique,
  name        text not null default '',
  team        text not null default '',
  neu         boolean not null default true,   -- Startpasswort noch nicht geändert
  aktiv       boolean not null default true,
  erstellt_am timestamptz not null default now()
);
create table if not exists public.spielerteam (team text primary key, name text not null);
create table if not exists public.spielervideo (
  id             uuid primary key,
  player_id      bigint not null,
  titel          text not null default '',
  notiz          text not null default '',
  pfad           text not null unique,
  groesse        bigint not null default 0,
  fertig         boolean not null default false,  -- erst sichtbar, wenn das Hochladen geklappt hat
  erstellt_von   text not null default '',
  erstellt_email text not null default '',
  erstellt_am    timestamptz not null default now(),
  check (pfad = player_id::text || '/' || id::text || '.mp4')
);
create index if not exists spielervideo_spieler on public.spielervideo (player_id);

-- 2. Ein Spieler gilt nirgends als Trainer, auch wenn er die E-Mail-Adresse seines Zugangs ändern würde
create or replace function public.ich() returns text language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from spielerzugang s where s.user_id = auth.uid()) then '' else lower(coalesce(auth.jwt() ->> 'email', '')) end
$$;
-- Spieler gehören nicht in die Liste der Personen
create or replace function public.spieler_keine_person() returns trigger language plpgsql set search_path = public as $$
begin if lower(new.email) like '%@spieler.handballstaefa.ch' then return null; end if; return new; end $$;
drop trigger if exists spieler_keine_person on public.personen;
create trigger spieler_keine_person before insert on public.personen for each row execute function public.spieler_keine_person();

create or replace function public.spieler_pid() returns bigint language sql stable security definer set search_path = public as $$
  select player_id from spielerzugang where user_id = auth.uid() and aktiv
$$;

-- 3. Alles, was ein Spieler sehen darf, kommt aus dieser einen Funktion. Jedes Feld ist einzeln aufgezählt.
create or replace function public.spieler_ich() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s spielerzugang; pid bigint; heim text; T text[]; ab text := (extract(year from now() - interval '6 months')::int)::text || '-07-01'; gestern text := (current_date - 1)::text;
begin
  select * into s from spielerzugang where user_id = auth.uid() and aktiv; if not found then return null; end if; pid := s.player_id;
  select daten ->> 'team' into heim from eintraege where art = 'tspieler' and player_id = pid and daten ->> 'modus' = 'stamm' and coalesce(daten ->> 'team', '') <> '' order by geaendert_am desc limit 1;
  heim := coalesce(heim, s.team);
  select array_agg(distinct x) into T from (select heim x union select daten ->> 'team' from eintraege where art = 'tspieler' and player_id = pid union select daten ->> 'team' from eintraege where art = 'anwesend' and player_id = pid) y where coalesce(x, '') <> '';
  return jsonb_build_object('name', s.name, 'neu', s.neu, 'team', heim,
    'teams', (select coalesce(jsonb_object_agg(team, name), '{}'::jsonb) from spielerteam where team = any (T)),
    'training', (select coalesce(jsonb_agg(jsonb_build_object('team', daten ->> 'team', 'tag', daten ->> 'tag', 'von', daten ->> 'von', 'bis', daten ->> 'bis', 'ort', daten ->> 'ort')), '[]'::jsonb) from eintraege where art = 'training' and daten ->> 'team' = any (T)),
    'ausnahmen', (select coalesce(jsonb_agg(jsonb_build_object('modus', daten ->> 'modus', 'tag', daten ->> 'tag', 'datum', daten ->> 'datum', 'team', daten ->> 'team', 'von', daten ->> 'von', 'bis', daten ->> 'bis')), '[]'::jsonb) from eintraege where art = 'tspieler' and player_id = pid and daten ->> 'modus' <> 'stamm'),
    'ausfall', (select coalesce(jsonb_agg(jsonb_build_object('grund', daten ->> 'grund', 'von', daten ->> 'von', 'bis', daten ->> 'bis')), '[]'::jsonb) from eintraege where art = 'ausfall' and player_id = pid and (coalesce(daten ->> 'bis', '') = '' or daten ->> 'bis' >= gestern)),
    'faelltaus', (select coalesce(jsonb_agg(jsonb_build_object('team', daten ->> 'team', 'datum', daten ->> 'datum', 'von', daten ->> 'von')), '[]'::jsonb) from eintraege where art = 'trainingda' and daten ->> 'aus' = 'true' and daten ->> 'team' = any (T) and daten ->> 'datum' >= gestern),
    'gemeldet', (select coalesce(jsonb_agg(jsonb_build_object('team', daten ->> 'team', 'datum', daten ->> 'datum', 'von', daten ->> 'von', 's', daten ->> 's', 'grund', daten ->> 'grund', 'gast', daten ->> 'gast' = 'true')), '[]'::jsonb) from eintraege where art = 'anwesend' and player_id = pid and daten ->> 'datum' >= gestern),
    'war', (select coalesce(jsonb_agg(jsonb_build_object('team', daten ->> 'team', 'datum', daten ->> 'datum', 'von', daten ->> 'von', 'bis', daten ->> 'bis', 'da', (daten -> 'ab' -> pid::text) is null, 'grund', daten -> 'ab' ->> pid::text) order by daten ->> 'datum' desc), '[]'::jsonb)
      from eintraege where art = 'trainingda' and coalesce(daten ->> 'aus', '') <> 'true' and daten ->> 'datum' >= ab and (daten -> 'soll') @> to_jsonb(pid)),
    'ziele', (select coalesce(jsonb_agg(jsonb_build_object('bereich', daten ->> 'bereich', 'ziel', daten ->> 'ziel', 'weg', daten ->> 'weg', 'messung', daten ->> 'messung', 'bis', daten ->> 'bis', 'stand', daten ->> 'stand', 'erreicht', daten ->> 'erreicht') order by daten ->> 'bis'), '[]'::jsonb) from eintraege where art = 'ziel' and player_id = pid and daten -> 'frei' = 'true'::jsonb),
    'gespraeche', (select coalesce(jsonb_agg(jsonb_build_object('datum', daten ->> 'datum', 'gut', daten ->> 'gut', 'arbeit', daten ->> 'arbeit', 'braucht', daten ->> 'braucht') order by daten ->> 'datum' desc), '[]'::jsonb) from eintraege where art = 'gespraech' and player_id = pid and daten -> 'frei' = 'true'::jsonb and coalesce(daten ->> 'geplant', '') <> 'true'),
    'termin', (select min(x) from (select daten ->> case when daten ->> 'geplant' = 'true' then 'datum' else 'naechstes' end x from eintraege where art = 'gespraech' and player_id = pid) y where x >= current_date::text),
    'videos', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'titel', titel, 'notiz', notiz, 'pfad', pfad, 'am', erstellt_am, 'von', erstellt_von) order by erstellt_am desc), '[]'::jsonb) from spielervideo where player_id = pid and fertig));
end $$;
-- Nach dem ersten Ändern des Passworts
create or replace function public.spieler_fertig() returns void language sql security definer set search_path = public as $$
  update spielerzugang set neu = false where user_id = auth.uid()
$$;

-- 4. Für die Website der Trainer und die Kontoverwaltung
create or replace function public.spieler_verwalten() returns boolean language sql stable security definer set search_path = public as $$ select public.ist_leitung() $$;
create or replace function public.spielerzugang_liste() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.ist_person() then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('player_id', s.player_id, 'benutzer', s.benutzer, 'team', s.team, 'neu', s.neu, 'aktiv', s.aktiv, 'zuletzt', u.last_sign_in_at)), '[]'::jsonb)
    from spielerzugang s join auth.users u on u.id = s.user_id where public.ist_leitung() or public.mein_spieler(s.player_id));
end $$;
-- Die Leitung meldet beim Öffnen, wer in welchem Team spielt und wie die Teams heissen
create or replace function public.spielerzugang_stand(p_spieler jsonb, p_teams jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.ist_leitung() then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  update spielerzugang s set team = x ->> 't' from jsonb_array_elements(p_spieler) x where s.player_id = (x ->> 'p')::bigint and coalesce(x ->> 't', '') <> '' and s.team is distinct from x ->> 't';
  insert into spielerteam (team, name) select key, value from jsonb_each_text(p_teams) on conflict (team) do update set name = excluded.name;
end $$;
create or replace function public.spielerzugang_aktiv(p_player bigint, p_da boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.ist_leitung() then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  update spielerzugang set aktiv = p_da where player_id = p_player;
end $$;

-- 5. Regeln: Die Zugänge sind nur über die Funktionen erreichbar, Videos nur für Leitung, Trainer des Spielers und den Spieler selbst
alter table public.spielerzugang enable row level security;
alter table public.spielerteam   enable row level security;
alter table public.spielervideo  enable row level security;
revoke all on public.spielerzugang, public.spielerteam, public.spielervideo from anon, authenticated;
grant select, insert, update, delete on public.spielervideo to authenticated;
grant all on public.spielerzugang, public.spielerteam, public.spielervideo to service_role;
create or replace function public.video_verwalten(pid bigint) returns boolean language sql stable security definer set search_path = public as $$
  select public.ist_leitung() or public.mein_spieler(pid)
$$;
create or replace function public.videodatei(n text, schreiben boolean) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from spielervideo v where v.pfad = n and (public.video_verwalten(v.player_id) or (not schreiben and v.fertig and v.player_id = public.spieler_pid())))
$$;
do $$ declare r record; begin
  for r in select policyname from pg_policies where schemaname = 'public' and tablename = 'spielervideo' loop execute format('drop policy %I on public.spielervideo', r.policyname); end loop;
end $$;
create policy "spielervideo lesen"    on public.spielervideo for select to authenticated using (public.video_verwalten(player_id) or public.ist_sicherung());
create policy "spielervideo anlegen"  on public.spielervideo for insert to authenticated with check (public.video_verwalten(player_id) and erstellt_email = public.ich());
create policy "spielervideo aendern"  on public.spielervideo for update to authenticated using (public.video_verwalten(player_id)) with check (public.video_verwalten(player_id));
create policy "spielervideo loeschen" on public.spielervideo for delete to authenticated using (public.video_verwalten(player_id));

revoke execute on function public.spieler_pid(), public.spieler_ich(), public.spieler_fertig(), public.spieler_verwalten(), public.spielerzugang_liste(), public.spielerzugang_stand(jsonb, jsonb), public.spielerzugang_aktiv(bigint, boolean), public.video_verwalten(bigint), public.videodatei(text, boolean) from public, anon;
grant execute on function public.spieler_pid(), public.spieler_ich(), public.spieler_fertig(), public.spieler_verwalten(), public.spielerzugang_liste(), public.spielerzugang_stand(jsonb, jsonb), public.spielerzugang_aktiv(bigint, boolean), public.video_verwalten(bigint), public.videodatei(text, boolean) to authenticated;

-- 6. Ablage für die Videos: nicht öffentlich, höchstens 50 MB pro Video
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('spielervideos', 'spielervideos', false, 52428800, array['video/mp4', 'video/quicktime'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "spielervideo datei lesen"    on storage.objects;
drop policy if exists "spielervideo datei ablegen"  on storage.objects;
drop policy if exists "spielervideo datei loeschen" on storage.objects;
create policy "spielervideo datei lesen"    on storage.objects for select to authenticated using (bucket_id = 'spielervideos' and public.videodatei(name, false));
create policy "spielervideo datei ablegen"  on storage.objects for insert to authenticated with check (bucket_id = 'spielervideos' and public.videodatei(name, true));
create policy "spielervideo datei loeschen" on storage.objects for delete to authenticated using (bucket_id = 'spielervideos' and public.videodatei(name, true));

commit;
notify pgrst, 'reload schema';
```

## Teil 2: Kontoverwaltung einrichten (einmal)

Die Website selbst darf keine Logins anlegen, das wäre zu gefährlich. Das macht ein kleines Programm bei Supabase. Es gehorcht nur der Leitung.

1. Klicke in Supabase links auf **Edge Functions**, dann auf **Deploy a new function** und **Via Editor**.
2. Name der Funktion: `spieler-zugang` (genau so geschrieben).
3. Lösche den vorgeschlagenen Code, füge diesen ein und klicke auf **Deploy function**.

```ts
// Legt Logins für Spieler an, setzt Passwörter neu und löscht Zugänge. Nur für die Leitung.
const env = (k: string) => Deno.env.get(k) || '';
const aus = (k: string) => { try { return JSON.parse(env(k) || '{}').default || ''; } catch { return ''; } };
const URL_ = env('SUPABASE_URL'), GEHEIM = aus('SUPABASE_SECRET_KEYS') || env('SUPABASE_SERVICE_ROLE_KEY');
const KOPF = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const antwort = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { ...KOPF, 'Content-Type': 'application/json' } });
async function chef(pfad: string, method = 'GET', body?: unknown) {
  const r = await fetch(URL_ + pfad, { method, headers: { apikey: GEHEIM, Authorization: 'Bearer ' + GEHEIM, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(), j = t ? JSON.parse(t) : null; if (!r.ok) throw Object.assign(new Error((j && (j.msg || j.message || j.error_code)) || 'Fehler ' + r.status), { status: r.status, code: j && (j.error_code || j.code) }); return j;
}
// Startpasswort ohne leicht verwechselbare Zeichen, z. B. hk7m-4rpx-9tnw
function passwort() { const Z = 'abcdefghkmnpqrstuvwxyz23456789', o: string[] = []; while (o.length < 12) for (const b of crypto.getRandomValues(new Uint8Array(24))) if (b < 240 && o.length < 12) o.push(Z[b % 30]); return [0, 4, 8].map((i) => o.slice(i, i + 4).join('')).join('-'); }
const schlicht = (s: string) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: KOPF });
  try {
    if (req.method !== 'POST') return antwort({ fehler: 'Nicht erlaubt' }, 405);
    const wer = req.headers.get('Authorization') || '', key = req.headers.get('apikey') || '';
    const darf = await fetch(URL_ + '/rest/v1/rpc/spieler_verwalten', { method: 'POST', headers: { apikey: key, Authorization: wer, 'Content-Type': 'application/json' }, body: '{}' });
    if (!darf.ok || (await darf.json()) !== true) return antwort({ fehler: 'Nur die Leitung darf Zugänge verwalten.' }, 403);
    const b = await req.json(), tun = String(b.tun || '');
    if (tun === 'anlegen') {
      const L = Array.isArray(b.spieler) ? b.spieler.slice(0, 10) : [], fertig = [], fehler = [];
      const da = new Set((await chef('/rest/v1/spielerzugang?select=player_id')).map((x: { player_id: number }) => Number(x.player_id)));
      const namen = new Set((await chef('/rest/v1/spielerzugang?select=benutzer')).map((x: { benutzer: string }) => x.benutzer));
      for (const s of L) {
        const pid = Number(s.player_id), name = String(s.name || '').slice(0, 80); if (!Number.isSafeInteger(pid) || !name || da.has(pid)) continue;
        const basis = [s.vorname, s.nachname].map((x) => schlicht(String(x || ''))).filter(Boolean).join('.') || 'spieler' + Math.abs(pid);
        let benutzer = basis; for (let n = 2; namen.has(benutzer); n++) benutzer = basis + n;
        const pw = passwort(); let user = '';
        try {
          const u = await chef('/auth/v1/admin/users', 'POST', { email: benutzer + '@spieler.handballstaefa.ch', password: pw, email_confirm: true }); user = u.id;
          await chef('/rest/v1/spielerzugang', 'POST', { player_id: pid, user_id: user, benutzer, name, team: String(s.team || '') });
          namen.add(benutzer); da.add(pid); fertig.push({ player_id: pid, benutzer, passwort: pw });
        } catch (e) { if (user) await chef('/auth/v1/admin/users/' + user, 'DELETE').catch(() => {}); fehler.push({ player_id: pid, fehler: (e as Error).message }); }
      }
      return antwort({ fertig, fehler });
    }
    const pid = Number(b.player_id); if (!Number.isSafeInteger(pid)) return antwort({ fehler: 'Spieler fehlt' }, 400);
    const [z] = await chef('/rest/v1/spielerzugang?select=user_id,benutzer&player_id=eq.' + pid); if (!z) return antwort({ fehler: 'Dieser Spieler hat keinen Zugang.' }, 404);
    if (tun === 'passwort') { const pw = passwort(); await chef('/auth/v1/admin/users/' + z.user_id, 'PUT', { password: pw }); await chef('/rest/v1/spielerzugang?player_id=eq.' + pid, 'PATCH', { neu: true }); return antwort({ player_id: pid, benutzer: z.benutzer, passwort: pw }); }
    if (tun === 'loeschen') { await chef('/auth/v1/admin/users/' + z.user_id, 'DELETE'); return antwort({ ok: true }); }
    return antwort({ fehler: 'Unbekannt' }, 400);
  } catch (e) { return antwort({ fehler: (e as Error).message || 'Fehler' }, 500); }
});
```

## Teil 3: Zugänge verteilen

1. Lade die Website neu und öffne **Stäfa → Zugänge → Spieler-Zugänge**.
2. Wähle das Team und klicke auf **Zugänge erstellen**. Vorgeschlagen werden die Spieler aus dem Kaderplaner dieser Saison.
3. Drucke die Zettel **sofort** aus. Die Startpasswörter werden nur dieses eine Mal angezeigt und nirgends gespeichert.
4. Beim ersten Anmelden wählt jeder Spieler sein eigenes Passwort.

Hat jemand sein Passwort vergessen, erstellst du dort mit **Neues Passwort** einen neuen Zettel. **Sperren** wirkt sofort und lässt sich rückgängig machen.

## Teil 4: Krafttraining (einmal)

Damit sehen die Spieler ihren Kraftplan, und Trainer können Pläne für ihre Teams und Spieler schreiben. Voraussetzung ist Teil 1. Im **SQL Editor** einfügen und auf **Run** klicken. Wenn du später das SQL aus `ANLEITUNG-TRAINER.md` neu ausführst, führe danach auch diesen Block wieder aus.

```sql
begin;
-- Ein Plan gehört einem Team (ohne Spieler) oder einem einzelnen Spieler. Die Leitung darf ohnehin alles.
create or replace function public.kraft_erlaubt(art text, pid bigint, daten jsonb) returns boolean language sql stable security definer set search_path = public as $$
  select art = 'kraft' and case when pid is null then public.mein_team(daten ->> 'team') else public.mein_spieler(pid) end
$$;
drop policy if exists "kraft lesen"    on public.eintraege;
drop policy if exists "kraft anlegen"  on public.eintraege;
drop policy if exists "kraft aendern"  on public.eintraege;
drop policy if exists "kraft loeschen" on public.eintraege;
create policy "kraft lesen"    on public.eintraege for select to authenticated using (public.kraft_erlaubt(art, player_id, daten));
create policy "kraft anlegen"  on public.eintraege for insert to authenticated with check (public.kraft_erlaubt(art, player_id, daten));
create policy "kraft aendern"  on public.eintraege for update to authenticated using (public.kraft_erlaubt(art, player_id, daten)) with check (public.kraft_erlaubt(art, player_id, daten));
create policy "kraft loeschen" on public.eintraege for delete to authenticated using (public.kraft_erlaubt(art, player_id, daten));

-- Der Plan, der für den angemeldeten Spieler gilt: der eigene, sonst der seines Teams
create or replace function public.spieler_kraft() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare pid bigint := public.spieler_pid(); heim text; e eintraege;
begin
  if pid is null then return null; end if;
  select daten ->> 'team' into heim from eintraege where art = 'tspieler' and player_id = pid and daten ->> 'modus' = 'stamm' and coalesce(daten ->> 'team', '') <> '' order by geaendert_am desc limit 1;
  if heim is null then select team into heim from spielerzugang where player_id = pid; end if;
  select * into e from eintraege where art = 'kraft' and daten -> 'sichtbar' = 'true'::jsonb and (coalesce(daten ->> 'bis', '') = '' or daten ->> 'bis' >= current_date::text)
    and (player_id = pid or (player_id is null and daten ->> 'team' = heim)) order by player_id is null, geaendert_am desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('titel', e.daten ->> 'titel', 'hinweis', e.daten ->> 'hinweis', 'bis', e.daten ->> 'bis', 'eigen', e.player_id is not null, 'einheiten', e.daten -> 'einheiten');
end $$;
revoke execute on function public.kraft_erlaubt(text, bigint, jsonb), public.spieler_kraft() from public, anon;
grant execute on function public.kraft_erlaubt(text, bigint, jsonb), public.spieler_kraft() to authenticated;
commit;
notify pgrst, 'reload schema';
```

## Teil 5: Geänderte Trainings und Ferien (einmal)

Damit sehen die Spieler auf ihrer Seite, wenn ein Training ausfällt, verschoben ist oder dazukommt, und wann Ferien sind. Voraussetzung ist Teil 1. Im **SQL Editor** einfügen und auf **Run** klicken. Die Trainer brauchen diesen Teil nicht, bei ihnen funktioniert es schon vorher.

```sql
begin;
create or replace function public.spieler_training() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare pid bigint := public.spieler_pid(); heim text; T text[]; gestern text := (current_date - 1)::text;
begin
  if pid is null then return null; end if;
  select daten ->> 'team' into heim from eintraege where art = 'tspieler' and player_id = pid and daten ->> 'modus' = 'stamm' and coalesce(daten ->> 'team', '') <> '' order by geaendert_am desc limit 1;
  if heim is null then select team into heim from spielerzugang where player_id = pid; end if;
  select array_agg(distinct x) into T from (select heim x union select daten ->> 'team' from eintraege where art = 'tspieler' and player_id = pid union select daten ->> 'team' from eintraege where art = 'anwesend' and player_id = pid) y where coalesce(x, '') <> '';
  return jsonb_build_object(
    'aend', (select coalesce(jsonb_agg(jsonb_build_object('team', daten ->> 'team', 'datum', daten ->> 'datum', 'alt', daten ->> 'alt', 'von', daten ->> 'von', 'bis', daten ->> 'bis', 'ort', daten ->> 'ort', 'text', daten ->> 'text', 'teile', daten -> 'teile', 'normal', daten ->> 'normal' = 'true', 'plus', daten ->> 'plus' = 'true', 'trotz', daten ->> 'trotz' = 'true') order by geaendert_am desc), '[]'::jsonb)
      from eintraege where art = 'training' and daten ->> 'team' = any (T) and daten ->> 'datum' >= gestern),
    'teile', (select coalesce(jsonb_agg(jsonb_build_object('team', daten ->> 'team', 'tag', daten ->> 'tag', 'von', daten ->> 'von', 'teile', daten -> 'teile')), '[]'::jsonb)
      from eintraege where art = 'training' and coalesce(daten ->> 'tag', '') <> '' and daten -> 'teile' is not null and daten ->> 'team' = any (T)),
    'ferien', (select coalesce(jsonb_agg(jsonb_build_object('team', daten ->> 'team', 'ab', daten ->> 'ab', 'bis', daten ->> 'fbis', 'titel', daten ->> 'titel') order by daten ->> 'ab'), '[]'::jsonb)
      from eintraege where art = 'training' and daten ->> 'ferien' = 'true' and daten ->> 'team' = any (T) and daten ->> 'fbis' >= gestern),
    'aus', (select coalesce(jsonb_agg(jsonb_build_object('team', daten ->> 'team', 'datum', daten ->> 'datum', 'von', daten ->> 'von', 'text', daten ->> 'text')), '[]'::jsonb)
      from eintraege where art = 'trainingda' and daten ->> 'aus' = 'true' and daten ->> 'team' = any (T) and daten ->> 'datum' >= gestern));
end $$;
revoke execute on function public.spieler_training() from public, anon;
grant execute on function public.spieler_training() to authenticated;
commit;
notify pgrst, 'reload schema';
```

## Teil 6: Benachrichtigungen aufs Handy (einmal)

Voraussetzung sind Teil 1 und Teil 5.

**Schritt 1:** Im **SQL Editor** einfügen und auf **Run** klicken.

```sql
begin;
-- Geräte, auf denen ein Spieler Benachrichtigungen eingeschaltet hat. Nur Adressen der bekannten Dienste von Google, Apple, Mozilla und Microsoft.
create table if not exists public.spielerpush (
  endpoint  text primary key check (length(endpoint) < 1000 and endpoint ~ '^https://([a-z0-9-]+\.)+(googleapis\.com|google\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)/'),
  player_id bigint not null references public.spielerzugang (player_id) on delete cascade,
  p256dh    text not null check (length(p256dh) between 80 and 100),
  auth      text not null check (length(auth) between 20 and 30),
  am        timestamptz not null default now()
);
create index if not exists spielerpush_spieler on public.spielerpush (player_id);
-- Das Schlüsselpaar für den Versand. Das kleine Programm legt es beim ersten Mal selbst an.
create table if not exists public.pushschluessel (id int primary key default 1 check (id = 1), oeffentlich text not null, geheim jsonb not null);
alter table public.spielerpush    enable row level security;
alter table public.pushschluessel enable row level security;
revoke all on public.spielerpush, public.pushschluessel from anon, authenticated;
grant all on public.spielerpush, public.pushschluessel to service_role;

-- Für den Spieler: öffentlicher Schlüssel, Gerät anmelden (höchstens fünf), Gerät abmelden
create or replace function public.spieler_push_key() returns text language sql stable security definer set search_path = public as $$
  select oeffentlich from pushschluessel where public.spieler_pid() is not null
$$;
create or replace function public.spieler_push_an(p_endpoint text, p_p256dh text, p_auth text) returns void language plpgsql security definer set search_path = public as $$
declare pid bigint := public.spieler_pid();
begin
  if pid is null then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  insert into spielerpush (endpoint, player_id, p256dh, auth) values (p_endpoint, pid, p_p256dh, p_auth)
    on conflict (endpoint) do update set player_id = excluded.player_id, p256dh = excluded.p256dh, auth = excluded.auth, am = now();
  delete from spielerpush where player_id = pid and endpoint not in (select endpoint from spielerpush where player_id = pid order by am desc limit 5);
end $$;
create or replace function public.spieler_push_aus(p_endpoint text) returns void language sql security definer set search_path = public as $$
  delete from spielerpush where endpoint = p_endpoint and player_id = public.spieler_pid()
$$;
-- Wem darf die angemeldete Person etwas schicken? Leitung: allen. Trainer: Spielern ihrer Teams und Gästen in ihren Trainings.
create or replace function public.push_erlaubt(p_team text, p_spieler bigint[]) returns bigint[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(z.player_id), '{}') from spielerzugang z where z.aktiv and z.player_id = any (p_spieler)
    and (public.ist_leitung() or public.mein_spieler(z.player_id) or (public.mein_team(p_team)
      and exists (select 1 from eintraege e where e.player_id = z.player_id and e.art in ('tspieler', 'anwesend') and e.daten ->> 'team' = p_team)))
$$;
-- Welche Spieler haben es eingeschaltet? Nur die Nummern, keine Geräteangaben.
create or replace function public.push_stand() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(distinct p.player_id), '[]'::jsonb) from spielerpush p where public.ist_leitung() or public.mein_spieler(p.player_id)
$$;
revoke execute on function public.spieler_push_key(), public.spieler_push_an(text, text, text), public.spieler_push_aus(text), public.push_erlaubt(text, bigint[]), public.push_stand() from public, anon;
grant execute on function public.spieler_push_key(), public.spieler_push_an(text, text, text), public.spieler_push_aus(text), public.push_erlaubt(text, bigint[]), public.push_stand() to authenticated;
commit;
notify pgrst, 'reload schema';
```

**Schritt 2:** Klicke in Supabase links auf **Edge Functions**, dann auf **Deploy a new function** und **Via Editor**. Name der Funktion: `spieler-melden` (genau so geschrieben). Lösche den vorgeschlagenen Code, füge diesen ein und klicke auf **Deploy function**.

```ts
// Schickt Benachrichtigungen auf die Handys der Spieler und Erinnerungen an Trainer und Leitung. Wer wem etwas schicken darf, entscheidet der Speicher (push_erlaubt).
const env = (k: string) => Deno.env.get(k) || '';
const aus = (k: string) => { try { return JSON.parse(env(k) || '{}').default || ''; } catch { return ''; } };
const URL_ = env('SUPABASE_URL'), GEHEIM = aus('SUPABASE_SECRET_KEYS') || env('SUPABASE_SERVICE_ROLE_KEY');
const SEITE = 'https://anfastrauss-lab.github.io/Handball-Stats/';
const KOPF = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const antwort = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { ...KOPF, 'Content-Type': 'application/json' } });
async function rest(pfad: string, kopf: Record<string, string>, method = 'GET', body?: unknown) {
  const r = await fetch(URL_ + '/rest/v1/' + pfad, { method, headers: { 'Content-Type': 'application/json', ...kopf }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(), j = t ? JSON.parse(t) : null; if (!r.ok) throw Object.assign(new Error((j && j.message) || 'Fehler ' + r.status), { status: r.status }); return j;
}
const chef = (pfad: string, method = 'GET', body?: unknown, mehr = {}) => rest(pfad, { apikey: GEHEIM, Authorization: 'Bearer ' + GEHEIM, ...mehr }, method, body);
const txt = (s: string) => new TextEncoder().encode(s);
const zu64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const von64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const kette = (...L: Uint8Array[]) => { const o = new Uint8Array(L.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of L) { o.set(x, i); i += x.length; } return o; };
const EC = { name: 'ECDSA', namedCurve: 'P-256' }, DH = { name: 'ECDH', namedCurve: 'P-256' };

// Schlüsselpaar des Vereins: einmal anlegen, danach immer dasselbe
async function schluessel() {
  const lies = async () => (await chef('pushschluessel?select=oeffentlich,geheim&id=eq.1'))[0]; let s = await lies();
  if (!s) {
    const k = await crypto.subtle.generateKey(EC, true, ['sign', 'verify']) as CryptoKeyPair;
    await chef('pushschluessel', 'POST', { id: 1, oeffentlich: zu64(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey))), geheim: await crypto.subtle.exportKey('jwk', k.privateKey) }, { Prefer: 'resolution=ignore-duplicates' });
    s = await lies();
  }
  return s;
}
async function ausweis(ziel: string, k: CryptoKey) { // zeigt Google oder Apple, dass die Nachricht von uns kommt
  const t = zu64(txt(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))) + '.' + zu64(txt(JSON.stringify({ aud: ziel, exp: Math.floor(Date.now() / 1000) + 43200, sub: SEITE })));
  return t + '.' + zu64(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, txt(t))));
}
async function ableiten(salz: Uint8Array, basis: Uint8Array, info: Uint8Array, n: number) {
  const k = await crypto.subtle.importKey('raw', basis, 'HKDF', false, ['deriveBits']); return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salz, info }, k, n * 8));
}
// Verschlüsselt so, dass nur das Gerät des Spielers die Nachricht lesen kann (RFC 8291)
async function verschluesseln(p256dh: string, auth: string, inhalt: Uint8Array) {
  const ua = von64(p256dh), ich = await crypto.subtle.generateKey(DH, true, ['deriveBits']) as CryptoKeyPair, mein = new Uint8Array(await crypto.subtle.exportKey('raw', ich.publicKey));
  const gem = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', ua, DH, false, []) }, ich.privateKey, 256));
  const basis = await ableiten(von64(auth), gem, kette(txt('WebPush: info\0'), ua, mein), 32), salz = crypto.getRandomValues(new Uint8Array(16));
  const k = await crypto.subtle.importKey('raw', await ableiten(salz, basis, txt('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']), iv = await ableiten(salz, basis, txt('Content-Encoding: nonce\0'), 12);
  return kette(salz, new Uint8Array([0, 0, 16, 0, 65]), mein, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, kette(inhalt, new Uint8Array([2])))));
}
const DIENST = /^https:\/\/([a-z0-9-]+\.)+(googleapis\.com|google\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//;
type Geraet = { endpoint: string; player_id?: number; email?: string; p256dh: string; auth: string };
async function schicken(pids: number[], nachricht: unknown) {
  if (!pids.length) return { spieler: 0, fehler: 0 };
  return an(await chef('spielerpush?select=endpoint,player_id,p256dh,auth&player_id=in.(' + pids.join(',') + ')'), nachricht, 'spielerpush');
}
async function an(G: Geraet[], nachricht: unknown, tabelle: string, ttl = 86400) {
  if (!G.length) return { spieler: 0, fehler: 0 };
  const s = await schluessel(), k = await crypto.subtle.importKey('jwk', s.geheim, EC, false, ['sign']), P = new Map<string, Promise<string>>(), da = new Set<number | string>(); let fehler = 0;
  await Promise.all(G.map(async (g) => {
    try {
      if (!DIENST.test(g.endpoint)) return; const ziel = new URL(g.endpoint).origin; if (!P.has(ziel)) P.set(ziel, ausweis(ziel, k));
      const r = await fetch(g.endpoint, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { Authorization: 'vapid t=' + (await P.get(ziel)) + ', k=' + s.oeffentlich, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: 'high' }, body: await verschluesseln(g.p256dh, g.auth, txt(JSON.stringify(nachricht))) });
      if (r.ok) da.add(g.player_id ?? g.email ?? ''); else if (r.status === 404 || r.status === 410) await chef(tabelle + '?endpoint=eq.' + encodeURIComponent(g.endpoint), 'DELETE'); else { fehler++; console.error(ziel, r.status, (await r.text()).slice(0, 200)); }
    } catch (e) { fehler++; console.error((e as Error).message); }
  }));
  return { spieler: da.size, fehler };
}
// ---------- Erinnerungen für Trainer und Leitung ----------
// Zeiten als Minuten in Schweizer Zeit, damit Sommer- und Winterzeit stimmen
type Plan = { team: string; tag?: string; datum?: string; von: string; bis: string; ort?: string; alt?: string; normal?: unknown; plus?: unknown; trotz?: unknown; ferien?: unknown; ab?: string; fbis?: string; spiel?: number; fertig?: boolean; gegen?: string; heim?: boolean };
type Tr = { team: string; ds: string; k: string; von: string; bis: string; ort: string; art: string };
type Spiel = { id: number; team: string; datum: string; heim: boolean; gegen: string; halle?: string; res?: unknown };
type Person = { email: string; teams: string[]; faellig: string[]; wahl: Record<string, unknown> };
type Post = { was: string; titel: string; text: string; bis: number };
const WT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'], WL = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const z5 = (s: unknown) => String(s || '').slice(0, 5), mi = (ds: string, t: string) => Date.parse(ds + 'T' + t + ':00Z') / 60000, plusT = (ds: string, n: number) => new Date(Date.parse(ds + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const wt = (ds: string) => new Date(ds + 'T12:00:00Z').getUTCDay(), tagL = (ds: string) => WL[wt(ds)] + ', ' + Number(ds.slice(8)) + '.' + Number(ds.slice(5, 7)) + '.';
// Gleiche Regeln wie in der App (trAm): Wochenzeiten, Änderungen an einem Datum, Zusatztrainings, Ferien, Absagen
function trainings(P: Plan[], aus: Set<string>, team: string, ds: string): Tr[] {
  const M = P.filter((r) => String(r.team) === team && !r.spiel), X = M.filter((r) => r.datum === ds), F = M.some((r) => r.ferien && String(r.ab) <= ds && String(r.fbis) >= ds), L: Tr[] = [];
  for (const r of M) {
    if (r.datum || r.ferien || r.tag !== WT[wt(ds)]) continue; const k = z5(r.von), a = X.filter((x) => !x.plus && x.alt === k).pop(), n = a && !a.normal ? a : null; if (F && !(a && a.trotz)) continue;
    L.push({ team, ds, k, von: z5(n ? n.von : r.von), bis: z5(n ? n.bis : r.bis), ort: (n ? n.ort : r.ort) || '', art: aus.has(team + '|' + ds + '|' + k) ? 'aus' : n ? 'geändert' : '' });
  }
  for (const r of X) if (r.plus) { const k = z5(r.alt); L.push({ team, ds, k, von: z5(r.von), bis: z5(r.bis), ort: r.ort || '', art: aus.has(team + '|' + ds + '|' + k) ? 'aus' : 'zusätzlich' }); }
  return L.sort((a, b) => a.von.localeCompare(b.von));
}
const zeit = (t: Tr) => t.von + (t.bis ? ' bis ' + t.bis : '') + (t.ort ? ', ' + t.ort : ''), kurzL = (L: string[], n: number) => L.slice(0, n).join('\n') + (L.length > n ? '\nund ' + (L.length - n) + ' weitere' : '');
// Was ist jetzt für diese Person fällig? «was» ist die Kennung, damit jede Erinnerung nur einmal kommt.
function faelliges(p: Person, P: Plan[], DA: { team: string; datum: string; von: string; aus: boolean }[], S: Spiel[], heute: string, uhr: string): Post[] {
  const jetzt = mi(heute, uhr), w = p.wahl, an = (k: string) => w[k] !== false, vor = (k: string, n: number) => { const x = Number(w[k]); return x >= 15 && x <= 720 ? x : n; }, O: Post[] = [];
  const namen = (w.namen || {}) as Record<string, string>, nm = (t: string) => String(namen[t] || 'Training').slice(0, 40), T = p.teams.map(String), aus = new Set<string>(), da = new Set<string>();
  for (const r of DA) { const k = r.team + '|' + r.datum + '|' + z5(r.von); da.add(k); if (r.aus) aus.add(k); }
  const am = (ds: string) => T.flatMap((t) => trainings(P, aus, t, ds)).sort((a, b) => a.von.localeCompare(b.von)), EIGEN: Spiel[] = P.filter((r) => r.datum && String(r.alt)[0] === 's' && !DA.some((a) => a.aus && a.von === r.alt && String(a.team) === String(r.team))).map((r) => ({ id: Number(String(r.alt).slice(1)), team: String(r.team), datum: r.datum + 'T' + z5(r.von), heim: !!r.heim, gegen: r.gegen || '', halle: r.ort })), gg = (s: Spiel) => (s.gegen ? (s.heim ? ' gegen ' : ' bei ') + s.gegen : ''), meine = [...S, ...EIGEN].filter((s) => T.includes(String(s.team)) && !s.res);
  if (an('training')) for (const ds of [heute, plusT(heute, 1)]) for (const t of am(ds)) {
    const b = mi(ds, t.von); if (t.art === 'aus' || jetzt < b - vor('vorTraining', 120) || jetzt >= b) continue;
    O.push({ was: 'tr|' + t.team + '|' + ds + '|' + t.k + '|' + t.von + '|' + t.ort, titel: 'Training um ' + t.von + (t.art ? ' (' + t.art + ')' : ''), text: nm(t.team) + ', ' + zeit(t), bis: b });
  }
  if (an('spiel')) for (const s of meine) { // Spiele ohne Zeit stehen im Spielplan mit 00:00
    const ds = s.datum.slice(0, 10), u = s.datum.slice(11, 16), b = mi(ds, u); if (u === '00:00' || jetzt < b - vor('vorSpiel', 180) || jetzt >= b) continue;
    O.push({ was: 'sp|' + s.team + '|' + s.id + '|' + s.datum, titel: 'Spiel um ' + u, text: nm(s.team) + gg(s) + (s.halle ? ', ' + s.halle : ''), bis: b });
  }
  if (an('geaendert') && uhr >= '18:00' && uhr < '22:00') {
    const ende = mi(heute, '23:59'), G = am(plusT(heute, 1)).filter((t) => t.art), zl = (t: Tr) => nm(t.team) + ': ' + (t.art === 'aus' ? t.von + ' fällt aus' : zeit(t) + (t.art === 'zusätzlich' ? ' (zusätzlich)' : ''));
    if (wt(heute) === 0) { // Sonntag: die ganze kommende Woche, der Montag ist dabei
      const W = [1, 2, 3, 4, 5, 6, 7].flatMap((i) => am(plusT(heute, i)).filter((t) => t.art)); if (W.length) O.push({ was: 'wo|' + heute, titel: W.length === 1 ? 'Kommende Woche: 1 Training anders' : 'Kommende Woche: ' + W.length + ' Trainings anders', text: kurzL(W.map((t) => WT[wt(t.ds)] + ' ' + zl(t)), 8), bis: ende });
    } else if (G.length) O.push({ was: 'mo|' + heute, titel: G.length === 1 ? (G[0].art === 'aus' ? 'Morgen fällt ein Training aus' : 'Morgen: Training ' + G[0].art) : 'Morgen: ' + G.length + ' Trainings anders', text: kurzL(G.map(zl), 6), bis: ende });
  }
  if (an('offen') && uhr >= '07:30' && uhr < '22:45') {
    for (const ds of [plusT(heute, -1), heute]) for (const t of am(ds)) {
      const e = mi(ds, t.bis || t.von), k = t.team + '|' + ds + '|' + t.k; if (t.art === 'aus' || da.has(k) || jetzt < e + 15 || jetzt > e + 1440) continue;
      O.push({ was: 'of|' + k, titel: 'Wer war im Training?', text: nm(t.team) + ', ' + tagL(ds) + ': Bitte die Anwesenheit bestätigen.', bis: e + 1440 });
    }
    for (const s of meine) { // Aufgebot: ab 18 Uhr zwei Tage vorher
      const ds = s.datum.slice(0, 10), u = s.datum.slice(11, 16), b = mi(ds, u === '00:00' ? '23:59' : u); if (jetzt < mi(plusT(ds, -2), '18:00') || jetzt >= b || P.some((r) => Number(r.spiel) === Number(s.id) && String(r.team) === String(s.team) && r.fertig)) continue;
      O.push({ was: 'au|' + s.team + '|' + s.id, titel: 'Aufgebot noch offen', text: nm(s.team) + ', ' + tagL(ds) + gg(s), bis: b });
    }
    const n = (p.faellig || []).filter((x) => x <= heute).length; // Gespräche: einmal pro Woche, am Montag
    if (n && wt(heute) === 1 && uhr >= '08:00') O.push({ was: 'ge|' + heute, titel: n === 1 ? '1 Gespräch ist fällig' : n + ' Gespräche sind fällig', text: 'In der App unter Gespräche siehst du, mit wem.', bis: mi(heute, '23:59') });
  }
  return O;
}
// Private Termine aus dem Kalender: gleiche Regeln wie in der App (kalStart). «er» = Minuten vor Beginn, bei ganzen Tagen vor Mitternacht. Die Notiz steht nie in der Nachricht.
type Privat = { id: string; daten: { titel?: string; datum?: string; dbis?: string; von?: string; bis?: string; ort?: string; wdh?: string; wbis?: string; ohne?: string[]; er?: unknown } };
function beginnt(o: Privat['daten'], ds: string): boolean {
  const a = String(o.datum || ''); if (!/^\d{4}-\d\d-\d\d$/.test(a) || ds < a || (Array.isArray(o.ohne) && o.ohne.includes(ds))) return false; if (ds === a) return true; if (!o.wdh || (o.wbis && ds > o.wbis)) return false;
  return o.wdh === 'm' ? ds.slice(8) === a.slice(8) : o.wdh === 'j' ? ds.slice(5) === a.slice(5) : Math.round((mi(ds, '12:00') - mi(a, '12:00')) / 1440) % (o.wdh === 'w2' ? 14 : 7) === 0;
}
function privates(L: Privat[], heute: string, uhr: string): Post[] {
  const jetzt = mi(heute, uhr), O: Post[] = [];
  for (const { id, daten: o } of L) for (const ds of [heute, plusT(heute, 1)]) {
    if (o.er === 'nein' || !beginnt(o, ds)) continue; const u = z5(o.von), er = o.er == null ? (u ? 60 : 360) : Number(o.er); if (!(er >= -720 && er <= 1440)) continue;
    const b = mi(ds, u || '00:00'), bis = u ? b + (er ? 0 : 10) : b + 1200; if (jetzt < b - er || jetzt >= bis) continue;
    const t = ds === heute ? 'Heute' : 'Morgen', e = o.dbis && o.dbis > String(o.datum) ? plusT(ds, Math.round((mi(o.dbis, '12:00') - mi(String(o.datum), '12:00')) / 1440)) : '';
    O.push({ was: 'pr|' + id + '|' + ds + '|' + u + '|' + er, titel: String(o.titel || 'Termin').slice(0, 80), text: t + (u ? ' um ' + u : '') + (e ? ', bis ' + tagL(e) : u && o.bis ? ', bis ' + z5(o.bis) : u ? '' : ', ganzer Tag') + (o.ort ? ', ' + String(o.ort).slice(0, 80) : ''), bis });
  }
  return O;
}
const geraete = (mail: string): Promise<Geraet[]> => chef('trainerpush?select=endpoint,email,p256dh,auth&email=eq.' + encodeURIComponent(mail));
const kurzG = (s: unknown) => String(s || '').slice(0, 60);
async function erinnern() {
  const [heute, lang] = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Zurich' }).split(' '), uhr = lang.slice(0, 5), jetzt = mi(heute, uhr);
  const d = await chef('rpc/erinnern_stand', 'POST', { p_ab: plusT(heute, -2) }); if (!d.personen.length) return { geschickt: 0, fehler: 0 };
  let S: Spiel[] = []; try { const r = await fetch(SEITE + 'spiele.json', { signal: AbortSignal.timeout(10000) }); if (r.ok) S = (await r.json()).spiele || []; } catch { /* ohne Spiele */ }
  if ((d.plan as Plan[]).some((r) => String(r.alt)[0] === 's')) try { // Testspiele: Gegner dazuholen
    const E = (await chef('eintraege?select=daten&art=eq.training&daten->>alt=like.s*&daten->>datum=gte.' + heute)) as { daten: Plan }[]; for (const r of d.plan as Plan[]) { const e = E.find((x) => x.daten.alt === r.alt && String(x.daten.team) === String(r.team)); if (e) { r.gegen = kurzG(e.daten.gegen); r.heim = !!e.daten.heim; } }
  } catch { /* ohne Gegner */ }
  let geschickt = 0, fehler = 0;
  for (const p of d.personen as Person[]) try {
    const F = faelliges(p, d.plan, d.da, S, heute, uhr);
    if (p.wahl.privat !== false) try { F.push(...privates(await chef('privattermin?select=id,daten&email=eq.' + encodeURIComponent(p.email) + '&limit=1000'), heute, uhr)); } catch (e) { console.error('Private Termine: ' + (e as Error).message); } // alles andere geht trotzdem raus
    if (!F.length) continue;
    const neu = new Set((await chef('rpc/erinnern_neu', 'POST', { p_email: p.email, p_was: F.map((f) => f.was) })) as string[]), G = neu.size ? await geraete(p.email) : [];
    for (const f of F) if (neu.has(f.was)) {
      const r = await an(G, { titel: f.titel, text: f.text, tag: f.was }, 'trainerpush', Math.max(300, Math.round((f.bis - jetzt) * 60))); geschickt += r.spieler; fehler += r.fehler;
      if (!r.spieler && r.fehler) await chef('erinnert?email=eq.' + encodeURIComponent(p.email) + '&was=eq.' + encodeURIComponent(f.was), 'DELETE'); // beim nächsten Mal nochmals versuchen
    }
  } catch (e) { fehler++; console.error((e as Error).message); }
  return { geschickt, fehler };
}
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: KOPF });
  try {
    if (req.method !== 'POST') return antwort({ fehler: 'Nicht erlaubt' }, 405);
    const wer = { apikey: req.headers.get('apikey') || '', Authorization: req.headers.get('Authorization') || '' }, frag = async (f: string, b = {}) => { try { return await rest('rpc/' + f, wer, 'POST', b); } catch (e) { if ([401, 403, 404].includes((e as { status?: number }).status || 0)) return null; throw e; } };
    const b = await req.json(), tun = String(b.tun || ''), kurz = (s: unknown, n: number) => String(s || '').slice(0, n);
    if (tun === 'erinnern') { // vom Speicher alle fünf Minuten, mit eigenem Schlüssel
      const k = req.headers.get('x-erinnern') || '', s = k && (await chef('erinnerungsruf?select=schluessel&id=eq.1'))[0]; if (!s || s.schluessel !== k) return antwort({ fehler: 'Kein Zugriff' }, 403);
      return antwort(await erinnern());
    }
    if (b.trainer && (tun === 'schluessel' || tun === 'probe')) { // für Trainer und Leitung selbst
      const m = await frag('trainer_ich'); if (!m) return antwort({ fehler: 'Kein Zugriff' }, 403); if (tun === 'schluessel') return antwort({ key: (await schluessel()).oeffentlich });
      return antwort(await an(await geraete(m), { titel: 'Es klappt', text: 'So erinnert dich die App an Trainings, Spiele, private Termine und offene Punkte.', tag: 'probe' }, 'trainerpush'));
    }
    if (tun === 'schluessel' || tun === 'probe') { // für den Spieler selbst
      const pid = Number((await frag('spieler_pid')) || 0); if (!pid) return antwort({ fehler: 'Kein Zugriff' }, 403);
      if (tun === 'schluessel') return antwort({ key: (await schluessel()).oeffentlich });
      return antwort(await schicken([pid], { titel: 'Es klappt', text: 'So meldet sich Handball Stäfa, wenn sich ein Training ändert.', tag: 'probe' }));
    }
    if (tun === 'melden') {
      const L = (Array.isArray(b.spieler) ? b.spieler : []).map(Number).filter(Number.isSafeInteger).slice(0, 300), titel = kurz(b.titel, 60), text = kurz(b.text, 180); if (!titel || !text) return antwort({ fehler: 'Text fehlt' }, 400);
      const E = await frag('push_erlaubt', { p_team: kurz(b.team, 40), p_spieler: L }); if (!Array.isArray(E)) return antwort({ fehler: 'Kein Zugriff' }, 403);
      return antwort(await schicken(E.map(Number), { titel, text, tag: kurz(b.tag, 80) }));
    }
    return antwort({ fehler: 'Unbekannt' }, 400);
  } catch (e) { return antwort({ fehler: (e as Error).message || 'Fehler' }, 500); }
});
```

Die Schlüssel für den Versand legt das Programm beim ersten Mal selbst an. Lösche die Tabelle `pushschluessel` nie, sonst müssen alle Spieler die Benachrichtigungen neu einschalten.

**Schritt 3, jeder Spieler auf seinem Handy:** auf der eigenen Seite unter «Training» bei «Benachrichtigungen» auf **Einschalten** tippen. Auf dem iPhone (ab iOS 16.4) muss die Seite vorher über **Teilen → Zum Home-Bildschirm** installiert und über das neue Symbol geöffnet werden.

## Teil 7: Mitteilungen auf der Spielerseite (einmal)

Damit sehen die Spieler auf ihrer Seite die Mitteilungen, die ein Trainer oder die Leitung für Spieler freigibt. Mitteilungen von früher bleiben für sie unsichtbar. Voraussetzung ist Teil 1. Im **SQL Editor** einfügen und auf **Run** klicken.

```sql
begin;
-- Mitteilungen für den angemeldeten Spieler: nur ausdrücklich für Spieler freigegebene, für alle Teams oder für ein Team, mit dem er regelmässig trainiert.
create or replace function public.spieler_infos() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare pid bigint := public.spieler_pid(); heim text; T text[];
begin
  if pid is null then return null; end if;
  select daten ->> 'team' into heim from eintraege where art = 'tspieler' and player_id = pid and daten ->> 'modus' = 'stamm' and coalesce(daten ->> 'team', '') <> '' order by geaendert_am desc limit 1;
  if heim is null then select team into heim from spielerzugang where player_id = pid; end if;
  select coalesce(array_agg(distinct x), '{}') into T from (select heim x union select daten ->> 'team' from eintraege where art = 'tspieler' and player_id = pid and daten ->> 'modus' in ('statt', 'zusatz') and coalesce(daten ->> 'datum', '') = '') y where coalesce(x, '') <> '';
  return (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'titel', m.daten ->> 'titel', 'text', m.daten ->> 'text', 'am', m.erstellt_am, 'von', m.erstellt_von) order by m.erstellt_am desc), '[]'::jsonb)
    from (select id, daten, erstellt_am, erstellt_von from eintraege
      where art = 'mitteilung' and daten -> 'spieler' = 'true'::jsonb and erstellt_am > now() - interval '120 days'
        and case when jsonb_typeof(daten -> 'teams') = 'array' then jsonb_array_length(daten -> 'teams') = 0 or exists (select 1 from jsonb_array_elements_text(daten -> 'teams') w where w = any (T)) else false end
      order by erstellt_am desc limit 30) m);
end $$;
revoke execute on function public.spieler_infos() from public, anon;
grant execute on function public.spieler_infos() to authenticated;
commit;
notify pgrst, 'reload schema';
```

## Teil 8: Erinnerungen für Trainer und Leitung (einmal)

Damit erinnert die App Trainer und Leitung auf dem Handy: vor Trainings und Spielen, bei geänderten Zeiten und Orten und wenn etwas offen ist. Der Speicher schaut alle fünf Minuten nach, was fällig ist. Voraussetzung sind Teil 1, Teil 6 und die Trainer-Zugänge.

**Schritt 1:** Im **SQL Editor** einfügen und auf **Run** klicken.

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
begin;
-- Geräte von Trainern und Leitung, ihre Auswahl und was schon geschickt wurde
create table if not exists public.trainerpush (
  endpoint text primary key check (length(endpoint) < 1000 and endpoint ~ '^https://([a-z0-9-]+\.)+(googleapis\.com|google\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)/'),
  email    text not null references public.zugang (email) on delete cascade,
  p256dh   text not null check (length(p256dh) between 80 and 100),
  auth     text not null check (length(auth) between 20 and 30),
  am       timestamptz not null default now()
);
create index if not exists trainerpush_email on public.trainerpush (email);
create table if not exists public.erinnerung (
  email    text primary key references public.zugang (email) on delete cascade,
  wahl     jsonb not null default '{}' check (jsonb_typeof(wahl) = 'object' and length(wahl::text) < 4000),
  faellig  date[] not null default '{}' check (cardinality(faellig) <= 400)
);
create table if not exists public.erinnert (email text not null, was text not null, am timestamptz not null default now(), primary key (email, was));
create table if not exists public.erinnerungsruf (id int primary key default 1 check (id = 1), schluessel text not null);
insert into public.erinnerungsruf values (1, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) on conflict do nothing;
alter table public.trainerpush    enable row level security;
alter table public.erinnerung     enable row level security;
alter table public.erinnert       enable row level security;
alter table public.erinnerungsruf enable row level security;
revoke all on public.trainerpush, public.erinnerung, public.erinnert, public.erinnerungsruf from anon, authenticated;
grant all on public.trainerpush, public.erinnerung, public.erinnert, public.erinnerungsruf to service_role;

-- Für die angemeldete Person: nur Leitung und Trainer, jeder nur für sich
create or replace function public.trainer_ich() returns text language sql stable security definer set search_path = public as $$
  select z.email from zugang z where z.email = public.ich() and public.ist_person() and not public.ist_sicherung()
$$;
create or replace function public.trainer_push_stand() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('key', (select oeffentlich from pushschluessel where id = 1), 'wahl', (select e.wahl from erinnerung e where e.email = m), 'geraete', (select count(*) from trainerpush t where t.email = m))
  from public.trainer_ich() m where m is not null
$$;
create or replace function public.trainer_push_an(p_endpoint text, p_p256dh text, p_auth text) returns void language plpgsql security definer set search_path = public as $$
declare m text := public.trainer_ich();
begin
  if m is null then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  insert into trainerpush (endpoint, email, p256dh, auth) values (p_endpoint, m, p_p256dh, p_auth)
    on conflict (endpoint) do update set email = excluded.email, p256dh = excluded.p256dh, auth = excluded.auth, am = now();
  delete from trainerpush where email = m and endpoint not in (select endpoint from trainerpush where email = m order by am desc limit 5);
end $$;
create or replace function public.trainer_push_aus(p_endpoint text) returns void language sql security definer set search_path = public as $$
  delete from trainerpush where endpoint = p_endpoint and email = public.trainer_ich()
$$;
create or replace function public.trainer_push_wahl(p_wahl jsonb, p_faellig date[]) returns void language plpgsql security definer set search_path = public as $$
declare m text := public.trainer_ich();
begin
  if m is null then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  insert into erinnerung values (m, p_wahl, coalesce(p_faellig, '{}')) on conflict (email) do update set wahl = excluded.wahl, faellig = excluded.faellig;
end $$;

-- Nur für das kleine Programm: wer bekommt für welche Teams etwas, und was steht im Plan. Ein Trainer bekommt nie etwas zu fremden Teams.
create or replace function public.erinnern_stand(p_ab text) returns jsonb language sql stable security definer set search_path = public as $$
  with p as (
    select z.email, e.wahl, e.faellig, case
      when jsonb_typeof(e.wahl -> 'teams') = 'array' then array(select t from jsonb_array_elements_text(e.wahl -> 'teams') t where z.rolle = 'leitung' or t = any (z.teams))
      when z.rolle = 'trainer' then z.teams else '{}' end as teams
    from erinnerung e join zugang z on z.email = e.email
    where exists (select 1 from trainerpush t where t.email = z.email)
      and exists (select 1 from personen q where lower(q.email) = z.email and q.aktiv and lower(coalesce(q.rolle, '')) <> 'sicherung'))
  select jsonb_build_object(
    'personen', (select coalesce(jsonb_agg(jsonb_build_object('email', email, 'wahl', wahl, 'faellig', to_jsonb(faellig), 'teams', to_jsonb(teams))), '[]'::jsonb) from p),
    'plan', (select coalesce(jsonb_agg((select jsonb_object_agg(k, v) from jsonb_each(a.daten) x(k, v) where k in ('team', 'tag', 'datum', 'von', 'bis', 'ort', 'alt', 'normal', 'plus', 'trotz', 'ferien', 'ab', 'fbis', 'spiel')) || jsonb_build_object('fertig', a.daten ? 'stand') order by a.geaendert_am), '[]'::jsonb) from eintraege a
      where a.art = 'training' and (coalesce(a.daten ->> 'datum', '') = '' or a.daten ->> 'datum' >= p_ab) and exists (select 1 from p where a.daten ->> 'team' = any (p.teams))),
    'da', (select coalesce(jsonb_agg(jsonb_build_object('team', a.daten ->> 'team', 'datum', a.daten ->> 'datum', 'von', a.daten ->> 'von', 'aus', a.daten ->> 'aus' = 'true')), '[]'::jsonb) from eintraege a
      where a.art = 'trainingda' and a.daten ->> 'datum' >= p_ab and exists (select 1 from p where a.daten ->> 'team' = any (p.teams))))
$$;
-- Merkt sich, was geschickt wird, damit nichts doppelt kommt. Zurück kommt nur, was neu ist.
create or replace function public.erinnern_neu(p_email text, p_was text[]) returns setof text language sql security definer set search_path = public as $$
  insert into erinnert (email, was) select distinct p_email, w from unnest(p_was) w on conflict do nothing returning was
$$;
-- Alle fünf Minuten: kleines Programm wecken, aber nur wenn jemand Erinnerungen eingeschaltet hat
create or replace function public.erinnern_ruf() returns void language plpgsql security definer set search_path = public as $$
begin
  delete from erinnert where am < now() - interval '60 days';
  if not exists (select 1 from trainerpush) then return; end if;
  perform net.http_post(url := 'https://ahzfozmayhhhprpqmvrt.supabase.co/functions/v1/spieler-melden',
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', 'sb_publishable_V8W57fh6lR9DrIuWWObkrw_zQ0qq-Jv', 'x-erinnern', (select schluessel from erinnerungsruf where id = 1)),
    body := '{"tun": "erinnern"}'::jsonb, timeout_milliseconds := 30000);
end $$;
revoke execute on function public.trainer_ich(), public.trainer_push_stand(), public.trainer_push_an(text, text, text), public.trainer_push_aus(text), public.trainer_push_wahl(jsonb, date[]),
  public.erinnern_stand(text), public.erinnern_neu(text, text[]), public.erinnern_ruf() from public, anon, authenticated;
grant execute on function public.trainer_ich(), public.trainer_push_stand(), public.trainer_push_an(text, text, text), public.trainer_push_aus(text), public.trainer_push_wahl(jsonb, date[]) to authenticated;
grant execute on function public.erinnern_stand(text), public.erinnern_neu(text, text[]) to service_role;
commit;
select cron.schedule('trainer-erinnern', '*/5 * * * *', 'select public.erinnern_ruf()');
notify pgrst, 'reload schema';
```

**Schritt 2:** Das kleine Programm erneuern. Klicke links auf **Edge Functions**, dann auf **spieler-melden** und oben auf **Code**. Lösche den ganzen Code, füge den Code aus Teil 6, Schritt 2 ein und klicke auf **Deploy updates**.

**Schritt 3:** Öffne die App auf dem Handy, tippe auf **Mehr** und bei «Erinnerungen aufs Handy» auf **Auf diesem Gerät einschalten**. Die Leitung wählt danach ihre Teams. Auf dem iPhone geht es nur mit der App auf dem Home-Bildschirm.

Ganz abschalten: `select cron.unschedule('trainer-erinnern');`

## Teil 9: Gewichte im Krafttraining (einmal)

Damit tragen die Spieler auf ihrer Seite ein, was sie im Krafttraining geschafft haben. Jeder Spieler sieht und ändert nur seine eigenen Werte, Trainer sehen die ihrer Spieler, die Leitung alle. Voraussetzung sind Teil 1 und Teil 4. Im **SQL Editor** einfügen und auf **Run** klicken. Wenn du später das SQL aus `ANLEITUNG-TRAINER.md` neu ausführst, führe danach auch diesen Block wieder aus.

```sql
begin;
-- Was die Spieler im Krafttraining geschafft haben: ein Eintrag pro Spieler und Tag. Trainer lesen es bei ihren Spielern, die Leitung bei allen.
drop policy if exists "kraftwert lesen" on public.eintraege;
create policy "kraftwert lesen" on public.eintraege for select to authenticated using (art = 'kraftwert' and public.mein_spieler(player_id));

-- Für den angemeldeten Spieler: die eigenen Werte der letzten zwei Jahre
create or replace function public.spieler_kraftwerte() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare pid bigint := public.spieler_pid();
begin
  if pid is null then return null; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('datum', daten ->> 'datum', 'w', daten -> 'w') order by daten ->> 'datum'), '[]'::jsonb)
    from eintraege where art = 'kraftwert' and player_id = pid and daten ->> 'datum' > (current_date - 730)::text);
end $$;

-- Eine Übung an einem Tag speichern. Ohne Sätze wird sie gelöscht. Jede Angabe wird geprüft, gespeichert wird nur beim eigenen Spieler.
create or replace function public.spieler_kraft_ein(p_datum date, p_uebung text, p_einheit text, p_saetze jsonb) returns void language plpgsql security definer set search_path = public as $$
declare pid bigint := public.spieler_pid(); nam text := left(btrim(coalesce(p_uebung, '')), 80); s jsonb; neu jsonb := '[]'::jsonb; g numeric; w numeric; alt eintraege; liste jsonb;
begin
  if pid is null then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  if nam = '' or p_datum is null or p_datum > current_date + 1 or p_datum < current_date - 60 or coalesce(jsonb_typeof(p_saetze), '') <> 'array' then raise exception 'Diese Angabe geht nicht.' using errcode = '22023'; end if;
  if coalesce(p_einheit, '') not in ('Wdh.', 'Sek.', 'Min.') or jsonb_array_length(p_saetze) > 12 then raise exception 'Diese Angabe geht nicht.' using errcode = '22023'; end if;
  for s in select value from jsonb_array_elements(p_saetze) loop
    g := case when jsonb_typeof(s -> 'g') = 'number' then round((s ->> 'g')::numeric, 2) end;
    w := case when jsonb_typeof(s -> 'w') = 'number' then round((s ->> 'w')::numeric, 1) end;
    if (g is null and w is null) or g < 0 or g > 500 or w < 0 or w > 999 then raise exception 'Diese Zahl geht nicht.' using errcode = '22023'; end if;
    neu := neu || jsonb_build_array(jsonb_build_object('g', g, 'w', w));
  end loop;
  perform pg_advisory_xact_lock(7301, hashint8(pid));
  select * into alt from eintraege where art = 'kraftwert' and player_id = pid and daten ->> 'datum' = p_datum::text order by erstellt_am limit 1;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into liste from jsonb_array_elements(coalesce(alt.daten -> 'w', '[]'::jsonb)) x where lower(x ->> 'u') <> lower(nam);
  if jsonb_array_length(neu) > 0 then liste := liste || jsonb_build_array(jsonb_build_object('u', nam, 'e', p_einheit, 's', neu)); end if;
  if jsonb_array_length(liste) > 40 then raise exception 'Zu viele Übungen an einem Tag.' using errcode = '22023'; end if;
  if alt.id is null then
    if jsonb_array_length(liste) > 0 then insert into eintraege (id, art, player_id, daten) values (gen_random_uuid(), 'kraftwert', pid, jsonb_build_object('datum', p_datum::text, 'w', liste)); end if;
  elsif jsonb_array_length(liste) = 0 then delete from eintraege where id = alt.id;
  else update eintraege set daten = jsonb_build_object('datum', p_datum::text, 'w', liste) where id = alt.id; end if;
end $$;
revoke execute on function public.spieler_kraftwerte(), public.spieler_kraft_ein(date, text, text, jsonb) from public, anon;
grant execute on function public.spieler_kraftwerte(), public.spieler_kraft_ein(date, text, text, jsonb) to authenticated;
commit;
notify pgrst, 'reload schema';
```

## Teil 10: Private Termine im Kalender (einmal)

Damit können Trainer und Leitung in «Mein Kalender» private Termine eintragen. Jede Person sieht nur ihre eigenen, auch die Leitung sieht in der App keine fremden. Wer Supabase verwaltet, könnte sie dort technisch lesen. In der täglichen Sicherung sind sie nicht enthalten. Wird ein Zugang entfernt, werden auch die privaten Termine dieser Person gelöscht. Öffne in Supabase den **SQL Editor**, füge den Block ein und klicke auf **Run**.

```sql
begin;
-- Private Termine im Kalender: jede Person liest und ändert nur ihre eigenen, auch die Leitung sieht keine fremden.
create table if not exists public.privattermin (
  id    uuid primary key,
  email text not null default public.ich() references public.zugang (email) on delete cascade,
  daten jsonb not null check (jsonb_typeof(daten) = 'object' and length(daten::text) < 6000),
  am    timestamptz not null default now()
);
create index if not exists privattermin_email on public.privattermin (email);
alter table public.privattermin enable row level security;
revoke all on public.privattermin from anon, authenticated;
grant select, delete on public.privattermin to authenticated;
grant insert (id, daten), update (id, daten) on public.privattermin to authenticated;
grant select on public.privattermin to service_role; -- für die Erinnerungen aufs Handy
drop policy if exists "nur eigene Termine" on public.privattermin;
create policy "nur eigene Termine" on public.privattermin for all to authenticated
  using (email = public.ich() and public.ist_person() and not public.ist_sicherung())
  with check (email = public.ich() and public.ist_person() and not public.ist_sicherung());
commit;
notify pgrst, 'reload schema';
```

Erinnerungen an private Termine schickt dasselbe kleine Programm wie in Teil 8. Dafür braucht `spieler-melden` den Code aus Teil 6 in der Fassung ab 02.01.2027. In der Nachricht stehen Titel, Zeit und Ort, nie die Notiz.

## Platz für Videos

Supabase bietet gratis 1 GB Speicher und 5 GB Abruf pro Monat, für alles zusammen. Lösche alte Videos und alte Spielanalysen, wenn der Platz knapp wird. Die Videos sind nicht in der Sicherung.
