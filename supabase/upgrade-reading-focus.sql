-- Apply AFTER upgrade-session-pause.sql, including for fresh installations.
do $$
begin
  if to_regprocedure('public.admin_reading_action_base(uuid,text,integer,text,jsonb)') is null then
    alter function public.admin_reading_action(uuid,text,integer,text,jsonb) rename to admin_reading_action_base;
  end if;
end;
$$;
revoke all on function public.admin_reading_action_base(uuid,text,integer,text,jsonb) from public, anon, authenticated;

create or replace function public.admin_reading_action(
  p_session_id uuid, p_admin_token text, p_expected_revision integer,
  p_action text, p_payload jsonb
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s public.game_sessions;
  idx integer;
  result jsonb;
begin
  if p_action is distinct from 'focus' then
    result := public.admin_reading_action_base(p_session_id, p_admin_token, p_expected_revision, p_action, p_payload);
    if p_action in ('switch', 'visibility', 'highlight') then
      update public.game_sessions set reading_state = reading_state - 'focus'
        where id = p_session_id and reading_state ? 'focus' returning * into s;
      if found then result := to_jsonb(s) - 'admin_token_hash'; end if;
    end if;
    return result;
  end if;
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
  if s.status <> 'active' then raise exception 'The session has ended'; end if;
  if s.paused then raise exception 'Resume the session before centering a sentence.'; end if;
  if s.activity <> 'reading' or not coalesce((s.reading_state->>'visible')::boolean, false) then
    raise exception 'Show a passage before centering a sentence.';
  end if;
  if jsonb_typeof(s.reading_state->'highlight') is distinct from 'number'
    or (s.reading_state->>'highlight') !~ '^[0-9]+$' then
    raise exception 'Highlight a sentence first.';
  end if;
  idx := (s.reading_state->>'highlight')::integer;
  if idx >= jsonb_array_length(s.reading_state->'sentences')
    or nullif(trim(s.reading_state->'sentences'->>idx), '') is null then
    raise exception 'Highlight a sentence first.';
  end if;
  update public.game_sessions set
    reading_state = reading_state || jsonb_build_object('focus', jsonb_build_object(
      'id', gen_random_uuid()::text, 'passage_id', reading_state->>'id',
      'index', idx, 'pause_revision', pause_revision, 'sent_at', clock_timestamp())),
    reading_revision = reading_revision + 1
    where id = s.id returning * into s;
  return to_jsonb(s) - 'admin_token_hash';
end;
$$;

create or replace function public.get_public_session_state(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.game_sessions;
  result jsonb;
  focus jsonb;
begin
  select * into s from public.game_sessions where id = p_session_id for share;
  if not found then return null; end if;
  if s.paused and s.status = 'active' then
    return jsonb_build_object('id', s.id, 'engineer_name', s.engineer_name,
      'status', s.status, 'phase', s.phase, 'paused', true,
      'pause_revision', s.pause_revision, 'updated_at', s.updated_at);
  end if;
  result := public.get_unpaused_session_state(p_session_id)
    || jsonb_build_object('paused', false, 'pause_revision', s.pause_revision);
  focus := s.reading_state->'focus';
  if result->'reading'->>'id' is not null
    and focus->>'passage_id' = result->'reading'->>'id'
    and focus->'index' = result->'reading'->'highlight'
    and focus->>'pause_revision' = s.pause_revision::text
    and (focus->>'sent_at')::timestamptz > clock_timestamp() - interval '10 seconds'
    and (focus->>'sent_at')::timestamptz <= clock_timestamp() then
    result := jsonb_set(result, '{reading,focus}', focus);
  end if;
  return result;
end;
$$;

revoke all on function public.admin_reading_action(uuid,text,integer,text,jsonb) from public, anon;
grant execute on function public.admin_reading_action(uuid,text,integer,text,jsonb) to authenticated;
revoke all on function public.get_public_session_state(uuid) from public;
grant execute on function public.get_public_session_state(uuid) to anon, authenticated;
notify pgrst, 'reload schema';
