-- PEP Brands PO Approval Tool — initial schema
-- Money is stored as BIGINT paise (1 rupee = 100 paise). Never floats.
-- Dates are stored as DATE (ISO YYYY-MM-DD).

create extension if not exists pgcrypto;

do $$ begin
  create type po_status as enum ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED');
exception when duplicate_object then null; end $$;

-- 1. Profiles: one row per auth user, holds username + roles.
--    Only the service role (server) writes here; users cannot change their own roles.
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text not null unique,
  full_name   text not null,
  is_creator  boolean not null default false,
  is_approver boolean not null default false,
  created_at  timestamptz not null default now()
);

-- 2. Purchase orders (header + footer).
create table if not exists public.purchase_orders (
  id                   uuid primary key default gen_random_uuid(),
  po_number            text,                         -- normalised: trimmed + upper-case
  po_date              date,
  vendor_name          text,
  document_total_paise bigint,                       -- total printed on the PDF
  status               po_status not null default 'DRAFT',
  extraction_method    text not null
                       check (extraction_method in ('text_layer', 'manual', 'ocr')),
  extraction_note      text,
  pdf_path             text not null,                -- object key in private storage bucket
  pdf_filename         text,
  created_by           uuid not null references public.profiles (id),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  submitted_at         timestamptz,
  decided_at           timestamptz,
  decided_by           uuid references public.profiles (id),
  -- Duplicate protection lives in the database itself (any creator, any status).
  constraint purchase_orders_po_number_key unique (po_number),
  constraint po_number_normalised check (po_number is null or (po_number = upper(btrim(po_number)) and po_number <> ''))
);
create index if not exists purchase_orders_created_by_idx on public.purchase_orders (created_by);
create index if not exists purchase_orders_status_idx on public.purchase_orders (status);

-- 3. Line items. Values may be incomplete while a PO is a draft; checks run on submit.
create table if not exists public.po_line_items (
  id               uuid primary key default gen_random_uuid(),
  po_id            uuid not null references public.purchase_orders (id) on delete cascade,
  line_no          integer not null,
  sku              text,
  description      text,
  quantity         integer,
  unit_price_paise bigint,
  line_total_paise bigint,
  unique (po_id, line_no)
);

-- 4. Action history (audit). Append-only.
create table if not exists public.po_actions (
  id          bigserial primary key,
  po_id       uuid not null references public.purchase_orders (id) on delete restrict,
  actor_id    uuid not null references public.profiles (id),
  action      text not null check (action in ('CREATE', 'SUBMIT', 'RESUBMIT', 'APPROVE', 'REJECT')),
  from_status po_status,
  to_status   po_status not null,
  remark      text,
  created_at  timestamptz not null default now()   -- server time, never client time
);
create index if not exists po_actions_po_idx on public.po_actions (po_id, id);

create or replace function public.forbid_audit_change() returns trigger
language plpgsql as $$
begin
  raise exception 'po_actions is append-only';
end $$;

drop trigger if exists po_actions_no_update on public.po_actions;
create trigger po_actions_no_update before update or delete on public.po_actions
  for each row execute function public.forbid_audit_change();
drop trigger if exists po_actions_no_truncate on public.po_actions;
create trigger po_actions_no_truncate before truncate on public.po_actions
  for each statement execute function public.forbid_audit_change();

-- ---------------------------------------------------------------------------
-- Row Level Security: defence in depth.
-- The browser holds the public anon key, so RLS guarantees that even a direct
-- call to Supabase with that key cannot read other people's POs or write anything.
-- All writes go through our server (service role) after explicit permission checks.
-- ---------------------------------------------------------------------------
alter table public.profiles        enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.po_line_items   enable row level security;
alter table public.po_actions      enable row level security;

create or replace function public.is_approver(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_approver from public.profiles where id = uid), false)
$$;

create or replace function public.can_view_po(p_created_by uuid, p_status po_status) returns boolean
language sql stable security definer set search_path = public as $$
  select p_created_by = auth.uid() or (p_status <> 'DRAFT' and public.is_approver(auth.uid()))
$$;

drop policy if exists profiles_self_read on public.profiles;
create policy profiles_self_read on public.profiles for select to authenticated
  using (id = auth.uid());

drop policy if exists po_read on public.purchase_orders;
create policy po_read on public.purchase_orders for select to authenticated
  using (public.can_view_po(created_by, status));

drop policy if exists items_read on public.po_line_items;
create policy items_read on public.po_line_items for select to authenticated
  using (exists (select 1 from public.purchase_orders p
                 where p.id = po_id and public.can_view_po(p.created_by, p.status)));

drop policy if exists actions_read on public.po_actions;
create policy actions_read on public.po_actions for select to authenticated
  using (exists (select 1 from public.purchase_orders p
                 where p.id = po_id and public.can_view_po(p.created_by, p.status)));
-- No INSERT/UPDATE/DELETE policies => denied for anon and authenticated roles.

-- ---------------------------------------------------------------------------
-- Server-side functions (called only by our backend with the service role).
-- Each runs in a single transaction, so header, lines and audit stay consistent.
-- ---------------------------------------------------------------------------

-- Create a draft PO with its line items and a CREATE audit entry.
create or replace function public.create_po(
  p_actor uuid, p_header jsonb, p_items jsonb,
  p_pdf_path text, p_pdf_filename text, p_method text, p_note text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not exists (select 1 from profiles where id = p_actor and is_creator) then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;

  insert into purchase_orders (po_number, po_date, vendor_name, document_total_paise,
                               extraction_method, extraction_note, pdf_path, pdf_filename, created_by)
  values (nullif(upper(btrim(p_header->>'po_number')), ''),
          nullif(p_header->>'po_date', '')::date,
          nullif(btrim(p_header->>'vendor_name'), ''),
          nullif(p_header->>'document_total_paise', '')::bigint,
          p_method, p_note, p_pdf_path, p_pdf_filename, p_actor)
  returning id into v_id;

  insert into po_line_items (po_id, line_no, sku, description, quantity, unit_price_paise, line_total_paise)
  select v_id, (row_number() over ())::int,
         nullif(btrim(i->>'sku'), ''), nullif(btrim(i->>'description'), ''),
         nullif(i->>'quantity', '')::int,
         nullif(i->>'unit_price_paise', '')::bigint,
         nullif(i->>'line_total_paise', '')::bigint
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as i;

  insert into po_actions (po_id, actor_id, action, from_status, to_status, remark)
  values (v_id, p_actor, 'CREATE', null, 'DRAFT', 'Uploaded ' || coalesce(p_pdf_filename, 'PDF'));
  return v_id;
end $$;

-- Save edits to a DRAFT or REJECTED PO (owner only). Replaces all line items.
create or replace function public.save_po(p_po_id uuid, p_actor uuid, p_header jsonb, p_items jsonb)
returns void
language plpgsql security definer set search_path = public as $$
declare v_po purchase_orders;
begin
  select * into v_po from purchase_orders where id = p_po_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if v_po.created_by <> p_actor then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if v_po.status not in ('DRAFT', 'REJECTED') then raise exception 'LOCKED' using errcode = 'P0001'; end if;

  update purchase_orders set
    po_number            = nullif(upper(btrim(p_header->>'po_number')), ''),
    po_date              = nullif(p_header->>'po_date', '')::date,
    vendor_name          = nullif(btrim(p_header->>'vendor_name'), ''),
    document_total_paise = nullif(p_header->>'document_total_paise', '')::bigint,
    updated_at           = now()
  where id = p_po_id;

  delete from po_line_items where po_id = p_po_id;
  insert into po_line_items (po_id, line_no, sku, description, quantity, unit_price_paise, line_total_paise)
  select p_po_id, (row_number() over ())::int,
         nullif(btrim(i->>'sku'), ''), nullif(btrim(i->>'description'), ''),
         nullif(i->>'quantity', '')::int,
         nullif(i->>'unit_price_paise', '')::bigint,
         nullif(i->>'line_total_paise', '')::bigint
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as i;
end $$;

-- The state machine. Locks the row (SELECT ... FOR UPDATE) so two simultaneous
-- approvals are serialised: the second one sees APPROVED and fails with INVALID_TRANSITION.
create or replace function public.transition_po(p_po_id uuid, p_actor uuid, p_action text, p_remark text)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_po purchase_orders;
  v_action text := p_action;
  v_to po_status;
  v_remark text := nullif(btrim(coalesce(p_remark, '')), '');
begin
  select * into v_po from purchase_orders where id = p_po_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;

  if p_action = 'SUBMIT' then
    if v_po.created_by <> p_actor then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
    if v_po.status = 'DRAFT' then v_action := 'SUBMIT';
    elsif v_po.status = 'REJECTED' then v_action := 'RESUBMIT';
    else raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
    v_to := 'SUBMITTED';
  elsif p_action in ('APPROVE', 'REJECT') then
    if not public.is_approver(p_actor) then raise exception 'FORBIDDEN' using errcode = 'P0001'; end if;
    if v_po.created_by = p_actor then raise exception 'SELF_APPROVAL' using errcode = 'P0001'; end if;
    if v_po.status <> 'SUBMITTED' then raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
    if p_action = 'REJECT' and v_remark is null then raise exception 'REASON_REQUIRED' using errcode = 'P0001'; end if;
    v_to := case when p_action = 'APPROVE' then 'APPROVED'::po_status else 'REJECTED'::po_status end;
  else
    raise exception 'BAD_ACTION' using errcode = 'P0001';
  end if;

  update purchase_orders set
    status       = v_to,
    updated_at   = now(),
    submitted_at = case when v_to = 'SUBMITTED' then now() else submitted_at end,
    decided_at   = case when v_to in ('APPROVED', 'REJECTED') then now() else null end,
    decided_by   = case when v_to in ('APPROVED', 'REJECTED') then p_actor else null end
  where id = p_po_id and status = v_po.status;   -- conditional update: belt and braces

  insert into po_actions (po_id, actor_id, action, from_status, to_status, remark)
  values (p_po_id, p_actor, v_action, v_po.status, v_to, v_remark);

  return json_build_object('id', p_po_id, 'status', v_to, 'action', v_action);
end $$;

-- These functions take an actor id, so they must never be callable from the browser.
revoke all on function public.create_po(uuid, jsonb, jsonb, text, text, text, text) from public, anon, authenticated;
revoke all on function public.save_po(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.transition_po(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.create_po(uuid, jsonb, jsonb, text, text, text, text) to service_role;
grant execute on function public.save_po(uuid, uuid, jsonb, jsonb) to service_role;
grant execute on function public.transition_po(uuid, uuid, text, text) to service_role;

-- Health check helper.
create or replace function public.health_ping() returns int language sql stable as $$ select 1 $$;

-- Private storage bucket for original PDFs (5 MB, PDF only). No storage policies =>
-- only the service role can read/write; users get short-lived signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('po-pdfs', 'po-pdfs', false, 5242880, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = array['application/pdf'];
