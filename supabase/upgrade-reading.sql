-- Run AFTER upgrade-mentee-controls.sql, including for fresh installations.
-- Adds reading without replacing session rows or changing Taboo scores.
alter table public.game_sessions add column if not exists activity text not null default 'taboo'
  check (activity in ('taboo', 'reading'));
alter table public.game_sessions add column if not exists reading_state jsonb not null default '{}'::jsonb;
alter table public.game_sessions add column if not exists reading_revision integer not null default 0;

-- Also protects the existing Taboo RPCs from delayed submissions/timer writes.
create or replace function public.guard_reading_session()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.activity = 'reading' and (
    new.timer_running or new.timer_remaining is distinct from old.timer_remaining
    or new.current_card is distinct from old.current_card
    or new.card_index is distinct from old.card_index
    or new.pending_mentee_action is distinct from old.pending_mentee_action
    or new.score_correct is distinct from old.score_correct
    or new.score_skip is distinct from old.score_skip
    or new.score_taboo is distinct from old.score_taboo
  ) then
    raise exception 'Taboo controls are paused during reading. Refresh and try again.';
  end if;
  return new;
end;
$$;
drop trigger if exists guard_reading_session on public.game_sessions;
create trigger guard_reading_session before update on public.game_sessions
for each row execute function public.guard_reading_session();

create or replace function public.admin_reading_action(
  p_session_id uuid, p_admin_token text, p_expected_revision integer,
  p_action text, p_payload jsonb
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s public.game_sessions;
  r jsonb;
  sentences jsonb;
  idx integer;
begin
  if auth.uid() is null then raise exception 'Mentor sign-in required'; end if;
  select * into s from public.game_sessions
    where id = p_session_id and mentor_id = auth.uid()
    and admin_token_hash = encode(extensions.digest(p_admin_token, 'sha256'), 'hex')
    for update;
  if not found then raise exception 'Session not found or access denied'; end if;
  if s.reading_revision is distinct from p_expected_revision then
    raise exception 'The activity changed. Refresh and try again.';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'Invalid reading update'; end if;
  if s.status = 'ended' and p_action <> 'feedback' then raise exception 'The session has ended'; end if;
  r := s.reading_state;
  if p_action = 'switch' then
    if p_payload->>'activity' is null or p_payload->>'activity' not in ('taboo', 'reading') then
      raise exception 'Invalid activity';
    end if;
    if s.pending_mentee_action is not null then
      raise exception 'A Taboo result is being processed. Wait for the next card, then switch activities.';
    end if;
    r := r || jsonb_build_object('visible', false, 'highlight', null, 'cue', null);
    update public.game_sessions set activity = p_payload->>'activity', timer_running = false,
      reading_state = r, reading_revision = reading_revision + 1
      where id = s.id returning * into s;
  elsif p_action = 'feedback' then
    if nullif(r->>'id', '') is null then raise exception 'Select a passage first'; end if;
    if exists (
      select 1 from jsonb_each(p_payload) e
      where e.key not in ('clarity', 'pronunciation', 'pacing', 'notes')
      or jsonb_typeof(e.value) <> 'string'
      or (e.key <> 'notes' and e.value #>> '{}' not in ('', 'needs-practice', 'developing', 'clear'))
      or (e.key = 'notes' and length(e.value #>> '{}') > 5000)
    ) then raise exception 'Invalid reading feedback'; end if;
    update public.game_sessions set review = coalesce(review, '{}'::jsonb) ||
      jsonb_build_object('reading', coalesce(review->'reading', '{}'::jsonb) ||
        jsonb_build_object(r->>'id', p_payload || jsonb_build_object('title', r->>'title'))),
      reading_revision = reading_revision + 1
      where id = s.id returning * into s;
  else
    if s.activity <> 'reading' then raise exception 'Switch to Reading first'; end if;
    if p_action = 'select' then
      sentences := p_payload->'sentences';
      if jsonb_typeof(p_payload->'title') is distinct from 'string'
        or length(trim(p_payload->>'title')) not between 1 and 160
        or jsonb_typeof(p_payload->'text') is distinct from 'string'
        or length(trim(p_payload->>'text')) not between 1 and 20000
        or jsonb_typeof(sentences) is distinct from 'array' then
        raise exception 'Enter a title (1-160 characters) and passage (1-20000 characters).';
      end if;
      if jsonb_array_length(sentences) not between 1 and 2000
        or exists (select 1 from jsonb_array_elements(sentences) e where jsonb_typeof(e) <> 'string')
        or (select string_agg(value, '' order by ord) from jsonb_array_elements_text(sentences) with ordinality a(value, ord))
          is distinct from p_payload->>'text' then
        raise exception 'Invalid passage sentences';
      end if;
      r := jsonb_build_object('id', gen_random_uuid()::text, 'source_id', p_payload->>'source_id',
        'title', p_payload->>'title', 'text', p_payload->>'text', 'sentences', sentences,
        'visible', false, 'highlight', null, 'cue', null);
    elsif p_action = 'visibility' then
      if jsonb_typeof(p_payload->'visible') is distinct from 'boolean' or r->>'id' is null then
        raise exception 'Select a passage before showing it';
      end if;
      r := r || jsonb_build_object('visible', p_payload->'visible', 'cue', null);
    elsif p_action = 'highlight' then
      if r->>'id' is null then raise exception 'Select a passage first'; end if;
      if p_payload->'index' <> 'null'::jsonb then
        if jsonb_typeof(p_payload->'index') is distinct from 'number'
          or (p_payload->>'index') !~ '^[0-9]+$' then raise exception 'Invalid sentence'; end if;
        idx := (p_payload->>'index')::integer;
        if idx >= jsonb_array_length(r->'sentences') then raise exception 'Invalid sentence'; end if;
      elsif not (p_payload ? 'index') then raise exception 'Invalid sentence';
      end if;
      r := r || jsonb_build_object('highlight', idx);
    elsif p_action = 'cue' then
      if not coalesce((r->>'visible')::boolean, false) or
        p_payload->>'cue' is null or p_payload->>'cue' not in ('Slow down', 'Pause at punctuation', 'Good pace') then
        raise exception 'Show a passage and select a valid coaching cue';
      end if;
      r := r || jsonb_build_object('cue', jsonb_build_object('id', gen_random_uuid()::text,
        'text', p_payload->>'cue', 'sent_at', clock_timestamp()));
    else raise exception 'Invalid reading action';
    end if;
    update public.game_sessions set reading_state = r, reading_revision = reading_revision + 1
      where id = s.id returning * into s;
  end if;
  return to_jsonb(s) - 'admin_token_hash';
end;
$$;

create or replace function public.admin_set_taboo_visibility(
  p_session_id uuid, p_admin_token text, p_card_index integer, p_visible boolean
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s public.game_sessions;
begin
  if auth.uid() is null then raise exception 'Mentor sign-in required'; end if;
  if p_visible is null then raise exception 'Choose whether to show or hide the card'; end if;
  update public.game_sessions
    set current_card = jsonb_set(current_card, '{card_visible}', to_jsonb(p_visible))
    where id = p_session_id and mentor_id = auth.uid()
      and admin_token_hash = encode(extensions.digest(p_admin_token, 'sha256'), 'hex')
      and activity = 'taboo' and status = 'active' and phase = 'active'
      and card_index = p_card_index and nullif(current_card->>'target', '') is not null
    returning * into s;
  if not found then raise exception 'The card changed, is not active, or access was denied. Refresh and try again.'; end if;
  return to_jsonb(s) - 'admin_token_hash';
end;
$$;

create or replace function public.submit_mentee_action(
  p_session_id uuid, p_card_index integer, p_action text
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_action is null or p_action not in ('correct', 'taboo') then raise exception 'Invalid mentee action'; end if;
  update public.game_sessions set pending_mentee_action = p_action
    where id = p_session_id and status = 'active' and phase = 'active'
      and card_index = p_card_index and pending_mentee_action is null
      and coalesce((current_card->>'card_visible')::boolean, true);
  if not found then
    raise exception 'The card changed, is hidden, or an action is already pending. Refresh and try again.';
  end if;
end;
$$;

create or replace function public.get_public_session_state(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.game_sessions;
  card jsonb := '{}'::jsonb;
  reading jsonb := '{}'::jsonb;
begin
  select * into s from public.game_sessions where id = p_session_id;
  if not found then return null; end if;
  if s.status = 'active' and s.activity = 'reading' and coalesce((s.reading_state->>'visible')::boolean, false) then
    reading := jsonb_build_object('id', s.reading_state->'id', 'title', s.reading_state->'title',
      'sentences', s.reading_state->'sentences', 'highlight', s.reading_state->'highlight',
      'cue', case when (s.reading_state->'cue'->>'sent_at')::timestamptz > clock_timestamp() - interval '6 seconds'
        then s.reading_state->'cue' else 'null'::jsonb end);
  elsif s.status = 'active' and s.activity = 'taboo' and s.phase = 'active' then
    card := jsonb_build_object('card_visible', coalesce((s.current_card->>'card_visible')::boolean, true),
      'timer_visible', coalesce((s.current_card->>'timer_visible')::boolean, false));
    if coalesce((s.current_card->>'card_visible')::boolean, true) then
      card := card || jsonb_build_object('target', s.current_card->'target', 'forbidden', s.current_card->'forbidden',
      'category', s.current_card->'category',
      'clue', case when coalesce((s.current_card->>'clue_shown')::boolean, false)
        then coalesce(nullif(s.current_card->'hint', 'null'::jsonb), s.current_card->'explanation') else 'null'::jsonb end);
    end if;
  end if;
  return jsonb_build_object('id', s.id, 'engineer_name', s.engineer_name, 'mode', s.mode,
    'activity', s.activity, 'reading', reading, 'reading_revision', s.reading_revision,
    'timer_seconds', s.timer_seconds, 'timer_remaining', s.timer_remaining, 'timer_running', s.timer_running,
    'phase', s.phase, 'status', s.status, 'current_card', card, 'card_index', s.card_index,
    'score_correct', s.score_correct, 'pending_mentee_action', s.pending_mentee_action, 'updated_at', s.updated_at);
end;
$$;
revoke all on function public.admin_reading_action(uuid, text, integer, text, jsonb) from public, anon;
grant execute on function public.admin_reading_action(uuid, text, integer, text, jsonb) to authenticated;
revoke all on function public.admin_set_taboo_visibility(uuid, text, integer, boolean) from public, anon;
grant execute on function public.admin_set_taboo_visibility(uuid, text, integer, boolean) to authenticated;
revoke all on function public.get_public_session_state(uuid) from public;
grant execute on function public.get_public_session_state(uuid) to anon, authenticated;
notify pgrst, 'reload schema';
