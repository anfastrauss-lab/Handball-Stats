# Speicher für Training, Hallen-Scouting, Kaderplaner und Entwicklungsplan

> **Wichtig:** Wenn der Trainer-Zugang schon eingerichtet ist, führe nach diesem SQL auch das SQL aus `ANLEITUNG-TRAINER.md` noch einmal aus. Sonst gelten wieder die alten Regeln, und alle sehen alles.

Diese vier Teile speichern ihre Einträge gemeinsam in einer neuen Tabelle. Das richtest du **einmal** ein, es dauert etwa eine Minute.

1. Öffne https://supabase.com, melde dich an und wähle dein Projekt.
2. Klicke links auf **«SQL Editor»** und dann auf **«New query»**.
3. Kopiere den ganzen Text unten hinein und klicke auf **«Run»**.
4. Unten steht «Success. No rows returned». Lade danach die Website neu (Ctrl+F5).

```sql
-- Hilfsfunktionen (gibt es schon von den Merklisten, erneut ausführen schadet nicht)
create or replace function public.ich() returns text language sql stable as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''))
$$;
create or replace function public.ist_person() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from personen p where lower(p.email) = public.ich())
$$;
create or replace function public.ist_sicherung() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from personen p where lower(p.email) = public.ich() and lower(coalesce(p.rolle, '')) = 'sicherung')
$$;

create table if not exists public.eintraege (
  id             uuid        primary key,
  art            text        not null check (char_length(art) between 1 and 40),
  player_id      bigint,
  daten          jsonb       not null default '{}'::jsonb,
  erstellt_von   text        not null default '',
  erstellt_email text        not null default '',
  erstellt_am    timestamptz not null default now(),
  geaendert_von  text        not null default '',
  geaendert_am   timestamptz not null default now()
);
create index if not exists eintraege_art on public.eintraege (art, player_id);

-- Wer und wann trägt der Speicher selbst ein, das lässt sich nicht fälschen
create or replace function public.eintraege_stempel() returns trigger language plpgsql security definer set search_path = public as $$
declare wer text;
begin
  select p.name into wer from personen p where lower(p.email) = public.ich() limit 1;
  if tg_op = 'UPDATE' then
    new.erstellt_von := old.erstellt_von; new.erstellt_email := old.erstellt_email; new.erstellt_am := old.erstellt_am;
  else
    new.erstellt_von := coalesce(wer, ''); new.erstellt_email := public.ich(); new.erstellt_am := now();
  end if;
  new.geaendert_von := coalesce(wer, ''); new.geaendert_am := now();
  return new;
end $$;
drop trigger if exists eintraege_stempel on public.eintraege;
create trigger eintraege_stempel before insert or update on public.eintraege for each row execute function public.eintraege_stempel();

-- Zugriff: nur freigeschaltete Personen. Bewertungen aus der Halle ändert und löscht nur, wer sie gemacht hat.
alter table public.eintraege enable row level security;
revoke all on public.eintraege from anon;
grant select, insert, update, delete on public.eintraege to authenticated;
drop policy if exists "eintraege lesen" on public.eintraege;
drop policy if exists "eintraege anlegen" on public.eintraege;
drop policy if exists "eintraege aendern" on public.eintraege;
drop policy if exists "eintraege loeschen" on public.eintraege;
create policy "eintraege lesen"    on public.eintraege for select to authenticated using (public.ist_person());
create policy "eintraege anlegen"  on public.eintraege for insert to authenticated with check (public.ist_person() and not public.ist_sicherung());
create policy "eintraege aendern"  on public.eintraege for update to authenticated
  using (public.ist_person() and not public.ist_sicherung() and (art <> 'beobachtung' or erstellt_email = public.ich()))
  with check (public.ist_person() and not public.ist_sicherung());
create policy "eintraege loeschen" on public.eintraege for delete to authenticated
  using (public.ist_person() and not public.ist_sicherung() and (art <> 'beobachtung' or erstellt_email = public.ich()));

notify pgrst, 'reload schema';
```

## Gut zu wissen

- **Wer sieht was?** Alle Personen aus der Tabelle «personen» sehen alle Einträge, auch Gespräche und Ziele. Ohne Anmeldung sieht niemand etwas.
- **Ohne Netz:** Einträge bleiben auf dem Gerät und werden später übertragen. Lösche die Browserdaten nicht, solange noch Einträge warten.
- **Auf dem Handy installieren:** Website öffnen und im Menü des Browsers «Zum Startbildschirm hinzufügen» wählen. Einmal mit Internet öffnen und das Passwort eingeben, danach startet sie auch ohne Empfang.
- **Sicherung:** Die Sicherung am Sonntag nimmt die Einträge mit. Zurückspielen geht im Notfall von Hand.
- Der Text lässt sich gefahrlos ein zweites Mal ausführen.
