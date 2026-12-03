-- Booking contact preferences: separate the client's preferred reply channel from the owner's alert inbox.
alter table public.bookings
  add column if not exists contact_method text not null default 'email',
  add column if not exists phone text,
  add column if not exists telegram_username text;

update public.bookings
set phone = coalesce(phone, whatsapp),
    contact_method = case when whatsapp is not null then 'whatsapp' else 'email' end
where phone is null or contact_method is null;

alter table public.bookings drop constraint if exists bookings_check;
alter table public.bookings drop constraint if exists bookings_contact_method_check;
alter table public.bookings drop constraint if exists bookings_phone_format_check;
alter table public.bookings drop constraint if exists bookings_telegram_username_check;
alter table public.bookings drop constraint if exists bookings_contact_details_check;
alter table public.bookings
  add constraint bookings_contact_method_check
  check (contact_method in ('email','telegram','whatsapp'));
alter table public.bookings
  add constraint bookings_phone_format_check
  check (phone is null or phone ~ '^\+[1-9][0-9]{7,14}$');
alter table public.bookings
  add constraint bookings_telegram_username_check
  check (telegram_username is null or telegram_username ~ '^[A-Za-z0-9_]{5,32}$');
alter table public.bookings
  add constraint bookings_contact_details_check
  check (
    (contact_method = 'email' and email is not null) or
    (contact_method = 'telegram' and telegram_username is not null) or
    (contact_method = 'whatsapp' and phone is not null)
  );

create or replace function public.create_booking_v1(p jsonb,p_ip_hash text default null,p_client_key text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_name text:=btrim(coalesce(p->>'name',''));
 v_business text:=nullif(btrim(coalesce(p->>'business','')),'');
 v_email text:=nullif(lower(btrim(coalesce(p->>'email',''))),'');
 v_phone text:=nullif(regexp_replace(coalesce(p->>'phone',p->>'whatsapp',''),'[\s().-]','','g'),'');
 v_telegram text:=nullif(regexp_replace(btrim(coalesce(p->>'telegram_username','')),'^@',''),'');
 v_method text:=coalesce(nullif(btrim(p->>'contact_method'),''),case when nullif(p->>'whatsapp','') is not null and v_email is null then 'whatsapp' else 'email' end);
 v_wa text;
 v_channel text:=coalesce(nullif(btrim(p->>'delivery_channel'),''),'telegram');
 v_service text:=btrim(coalesce(p->>'service',''));
 v_budget text:=nullif(btrim(coalesce(p->>'budget','')),'');
 v_desc text:=btrim(coalesce(p->>'description',''));
 v_slot_id uuid:=nullif(p->>'slot_id','')::uuid;
 v_slot public.booking_slots; v_used int; v_hash text; v_id uuid; v_ref text; v_existing public.bookings; i int:=0;
begin
 if length(v_name) not between 1 and 100 then return jsonb_build_object('ok',false,'field','name','error','invalid'); end if;
 if v_business is not null and length(v_business)>120 then return jsonb_build_object('ok',false,'field','business','error','invalid'); end if;
 if v_email is not null and (length(v_email)>254 or v_email !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$') then return jsonb_build_object('ok',false,'field','email','error','invalid'); end if;
 if v_method not in ('email','telegram','whatsapp') then return jsonb_build_object('ok',false,'field','contact_method','error','invalid'); end if;
 if v_method='email' and v_email is null then return jsonb_build_object('ok',false,'field','email','error','contact_required'); end if;
 if v_method='telegram' and (v_telegram is null or v_telegram !~ '^[A-Za-z0-9_]{5,32}$') then return jsonb_build_object('ok',false,'field','telegram_username','error','invalid'); end if;
 if v_method='whatsapp' and (v_phone is null or v_phone !~ '^\+[1-9][0-9]{7,14}$') then
   return jsonb_build_object('ok',false,'field',case when p->>'contact_method' is null then 'whatsapp' else 'phone' end,'error','invalid');
 end if;
 v_wa:=case when v_method='whatsapp' or p->>'contact_method' is null then v_phone else null end;
 if v_channel not in ('telegram','whatsapp') then return jsonb_build_object('ok',false,'field','delivery_channel','error','invalid'); end if;
 if v_service not in ('website','ai-assistant','automation','software','other') then return jsonb_build_object('ok',false,'field','service','error','invalid'); end if;
 if v_budget is not null and v_budget not in ('under-500','500-1500','1500-5000','5000-plus','unsure') then return jsonb_build_object('ok',false,'field','budget','error','invalid'); end if;
 if length(v_desc) not between 10 and 2000 then return jsonb_build_object('ok',false,'field','description','error','invalid'); end if;
 if exists(select 1 from generate_series(1,31) n where n not in (9,10,13) and strpos(v_name||coalesce(v_business,'')||coalesce(v_email,'')||coalesce(v_phone,'')||coalesce(v_telegram,'')||v_desc,chr(n))>0) then
   return jsonb_build_object('ok',false,'field','description','error','invalid');
 end if;
 if p_client_key is not null and p_client_key !~ '^[A-Za-z0-9_-]{8,64}$' then return jsonb_build_object('ok',false,'field','client_key','error','invalid'); end if;
 v_hash:=encode(sha256(convert_to(v_method||'|'||coalesce(v_email,'')||'|'||coalesce(v_phone,'')||'|'||coalesce(v_telegram,'')||'|'||v_service||'|'||regexp_replace(lower(v_desc),'\s+',' ','g'),'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(v_hash,0));
 select * into v_existing from public.bookings
 where (p_client_key is not null and client_key=p_client_key)
    or (dedupe_hash=v_hash and created_at>now()-interval '24 hours')
 order by created_at limit 1;
 if found then return jsonb_build_object('ok',true,'duplicate',true,'id',v_existing.id,'reference',v_existing.reference); end if;
 if v_slot_id is not null then
  select * into v_slot from public.booking_slots where id=v_slot_id and active for update;
  if not found or v_slot.starts_at<=now() or (v_slot.service is not null and v_slot.service<>v_service) then return jsonb_build_object('ok',false,'field','slot_id','error','slot_unavailable'); end if;
  select count(*) into v_used from public.bookings where slot_id=v_slot_id and status<>'rejected';
  if v_used>=v_slot.capacity then return jsonb_build_object('ok',false,'field','slot_id','error','slot_unavailable'); end if;
 end if;
 loop
  v_ref:='DB-'||upper(substr(md5(random()::text||clock_timestamp()::text||i::text),1,8));
  begin
   insert into public.bookings(reference,name,business,email,whatsapp,phone,telegram_username,contact_method,delivery_channel,service,budget,description,dedupe_hash,client_key,ip_hash,slot_id,requested_at)
   values(v_ref,v_name,v_business,v_email,v_wa,v_phone,v_telegram,v_method,v_channel,v_service,v_budget,v_desc,v_hash,p_client_key,p_ip_hash,v_slot_id,v_slot.starts_at)
   returning id into v_id;
   exit;
  exception when unique_violation then i:=i+1; if i>5 then raise; end if;
  end;
 end loop;
 insert into public.notification_deliveries(booking_id,channel) values(v_id,v_channel);
 return jsonb_build_object('ok',true,'duplicate',false,'id',v_id,'reference',v_ref);
end $$;

comment on column public.bookings.contact_method is 'Client-selected channel for owner replies; separate from delivery_channel (owner alert destination).';
comment on column public.bookings.delivery_channel is 'Server-selected private inbox for booking alerts.';
