create or replace function private.addis_sun_event_local(p_day date, p_sunrise boolean)
returns timestamp without time zone
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_n double precision := extract(doy from p_day)::double precision;
  v_lng_hour double precision := 38.7469 / 15.0;
  v_t double precision;
  v_m double precision;
  v_l double precision;
  v_ra double precision;
  v_sin_dec double precision;
  v_cos_dec double precision;
  v_cos_h double precision;
  v_h double precision;
  v_t_local double precision;
  v_ut double precision;
  v_local double precision;
begin
  v_t := v_n + ((case when p_sunrise then 6.0 else 18.0 end - v_lng_hour) / 24.0);
  v_m := (0.9856 * v_t) - 3.289;
  v_l := v_m + (1.916 * sin(radians(v_m))) + (0.020 * sin(radians(2.0 * v_m))) + 282.634;
  v_l := v_l - floor(v_l / 360.0) * 360.0;

  v_ra := degrees(atan(0.91764 * tan(radians(v_l))));
  v_ra := v_ra - floor(v_ra / 360.0) * 360.0;
  v_ra := (v_ra + (floor(v_l / 90.0) * 90.0 - floor(v_ra / 90.0) * 90.0)) / 15.0;

  v_sin_dec := 0.39782 * sin(radians(v_l));
  v_cos_dec := cos(asin(v_sin_dec));
  v_cos_h := (cos(radians(90.833)) - v_sin_dec * sin(radians(8.9806))) /
             (v_cos_dec * cos(radians(8.9806)));
  if v_cos_h < -1.0 or v_cos_h > 1.0 then
    return null;
  end if;

  if p_sunrise then
    v_h := (360.0 - degrees(acos(v_cos_h))) / 15.0;
  else
    v_h := degrees(acos(v_cos_h)) / 15.0;
  end if;

  v_t_local := v_h + v_ra - (0.06571 * v_t) - 6.622;
  v_ut := v_t_local - v_lng_hour;
  v_ut := v_ut - floor(v_ut / 24.0) * 24.0;
  v_local := v_ut + 3.0;
  v_local := v_local - floor(v_local / 24.0) * 24.0;

  return p_day::timestamp + make_interval(secs => v_local * 3600.0);
end;
$$;

create or replace function private.ensure_addis_booking_slots(p_days integer default 60)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date;
  v_sunrise timestamp without time zone;
  v_sunset timestamp without time zone;
  v_start_local timestamp without time zone;
  v_start timestamptz;
  v_end timestamptz;
  v_inserted integer := 0;
  v_rows integer;
begin
  if p_days < 1 or p_days > 60 then
    raise exception 'p_days must be between 1 and 60' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('derya-capital-addis-booking-slots'));

  for v_day in
    select ((now() at time zone 'Africa/Addis_Ababa')::date + g)::date
    from generate_series(1, p_days) as g
  loop
    if extract(isodow from v_day) between 1 and 6 then
      v_sunrise := private.addis_sun_event_local(v_day, true);
      v_sunset := private.addis_sun_event_local(v_day, false);
      if v_sunrise is not null and v_sunset is not null then
        v_start_local := date_trunc('hour', v_sunrise)
          + ceil(extract(epoch from (v_sunrise - date_trunc('hour', v_sunrise))) / 900.0) * interval '15 minutes';

        while v_start_local + interval '60 minutes' <= v_sunset loop
          v_start := v_start_local at time zone 'Africa/Addis_Ababa';
          v_end := (v_start_local + interval '60 minutes') at time zone 'Africa/Addis_Ababa';

          if v_start > now() and not exists (
            select 1
            from public.booking_slots s
            where s.starts_at < v_end
              and s.ends_at > v_start
              and (
                s.active
                or exists (
                  select 1 from public.bookings b
                  where b.slot_id = s.id and b.status <> 'rejected'
                )
              )
          ) then
            insert into public.booking_slots(service, starts_at, ends_at, capacity, active)
            values (null, v_start, v_end, 1, true);
            get diagnostics v_rows = row_count;
            v_inserted := v_inserted + v_rows;
          end if;

          v_start_local := v_start_local + interval '60 minutes';
        end loop;
      end if;
    end if;
  end loop;

  return v_inserted;
end;
$$;

revoke all on function private.addis_sun_event_local(date, boolean) from public, anon, authenticated;
revoke all on function private.ensure_addis_booking_slots(integer) from public, anon, authenticated;

do $$
begin
  -- Supabase provides pg_cron; plain PostgreSQL CI images may not package it.
  -- Keep the migration portable while enabling the daily job wherever pg_cron is available.
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    execute 'create extension if not exists pg_cron with schema pg_catalog';
    execute $schedule$
      select cron.unschedule(jobid)
      from cron.job
      where jobname = 'derya-capital-booking-slots-daily'
    $schedule$;
    execute $schedule$
      select cron.schedule(
        'derya-capital-booking-slots-daily',
        '15 0 * * *',
        'select private.ensure_addis_booking_slots(60);'
      )
    $schedule$;
  else
    raise notice 'pg_cron is not installed; daily booking-slot refresh was not scheduled in this environment';
  end if;
end;
$$;

select private.ensure_addis_booking_slots(60);
