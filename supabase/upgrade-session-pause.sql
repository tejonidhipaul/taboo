-- Apply AFTER upgrade-reading.sql, including for fresh installations.
alter table public.game_sessions add column if not exists paused boolean not null default false;
alter table public.game_sessions add column if not exists resume_timer_running boolean not null default false;
alter table public.game_sessions add column if not exists pause_revision integer not null default 0;

-- Preserve the existing implementations, but make them callable only by the wrappers below.
do $$
begin
  if to_regprocedure('public.admin_patch_game_session_base(uuid,text,jsonb)') is null then
    alter function public.admin_patch_game_session(uuid,text,jsonb) rename to admin_patch_game_session_base;
  end if;
  if to_regprocedure('public.admin_advance_game_session_base(uuid,text,integer,jsonb,text,text,text)') is null then
    alter function public.admin_advance_game_session(uuid,text,integer,jsonb,text,text,text) rename to admin_advance_game_session_base;
  end if;
  if to_regprocedure('public.get_unpaused_session_state(uuid)') is null then
    alter function public.get_public_session_state(uuid) rename to get_unpaused_session_state;
  end if;
end;
$$;
revoke all on function public.admin_patch_game_session_base(uuid,text,jsonb) from public, anon, authenticated;
revoke all on function public.admin_advance_game_session_base(uuid,text,integer,jsonb,text,text,text) from public, anon, authenticated;
revoke all on function public.get_unpaused_session_state(uuid) from public, anon, authenticated;

create or replace function public.guard_session_pause()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.paused and new.paused then
    if new.pending_mentee_action is distinct from old.pending_mentee_action
      and new.pending_mentee_action is not null then
      raise exception 'The session is paused. Wait for your mentor to resume.';
    end if;
    if (new.score_correct, new.score_skip, new.score_taboo)
      is distinct from (old.score_correct, old.score_skip, old.score_taboo)
      and not (
        old.pending_mentee_action is not null and new.pending_mentee_action is null
        and new.card_index = old.card_index + 1
        and new.score_correct = old.score_correct + case when old.pending_mentee_action = 'correct' then 1 else 0 end
        and new.score_taboo = old.score_taboo + case when old.pending_mentee_action = 'taboo' then 1 else 0 end
        and new.score_skip = old.score_skip
      ) then
      raise exception 'Resume the session before scoring.';
    end if;
    if new.timer_running then
      if new.card_index = old.card_index + 1 then new.timer_running := false;
      else raise exception 'Resume the session before starting the timer.';
      end if;
    end if;
    if new.reading_state->'cue' is distinct from old.reading_state->'cue'
      and coalesce(new.reading_state->'cue', 'null'::jsonb) <> 'null'::jsonb then
      raise exception 'Resume the session before sending coaching cues.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists guard_session_pause on public.game_sessions;
create trigger guard_session_pause before update on public.game_sessions
for each row execute function public.guard_session_pause();

create or replace function public.admin_patch_game_session(p_session_id uuid, p_admin_token text, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.game_sessions;
begin
  if auth.uid() is null then raise exception 'Mentor sign-in required'; end if;
  select * into s from public.game_sessions where id = p_session_id and mentor_id = auth.uid()
    and admin_token_hash = encode(extensions.digest(p_admin_token, 'sha256'), 'hex') for update;
  if not found then raise exception 'Session not found or access denied'; end if;
  if (p_patch ? '_pause_revision' or p_patch ? 'timer_remaining' or p_patch ? 'timer_running')
    and (p_patch->>'_pause_revision')::integer is distinct from s.pause_revision then
    raise exception 'The pause state changed. Refresh and try again.';
  end if;
  if p_patch ? '_card_index' and (p_patch->>'_card_index')::integer is distinct from s.card_index then
    raise exception 'The card changed. Refresh and try again.';
  end if;
  perform public.admin_patch_game_session_base(p_session_id, p_admin_token, p_patch);
  if p_patch->>'status' = 'ended' then
    update public.game_sessions set paused = false, resume_timer_running = false,
      pause_revision = pause_revision + case when paused then 1 else 0 end where id = s.id;
  end if;
  select * into s from public.game_sessions where id = p_session_id;
  return to_jsonb(s) - 'admin_token_hash';
end;
$$;

create or replace function public.admin_advance_game_session(
  p_session_id uuid, p_admin_token text, p_card_index integer,
  p_next_card jsonb, p_outcome text, p_mode text, p_difficulty text
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.game_sessions;
begin
  if auth.uid() is null then raise exception 'Mentor sign-in required'; end if;
  select * into s from public.game_sessions where id = p_session_id and mentor_id = auth.uid()
    and admin_token_hash = encode(extensions.digest(p_admin_token, 'sha256'), 'hex') for update;
  if not found then raise exception 'Session not found or access denied'; end if;
  if p_next_card ? '_pause_revision' and (p_next_card->>'_pause_revision')::integer is distinct from s.pause_revision then
    raise exception 'The pause state changed. Refresh and try again.';
  end if;
  if s.paused and p_outcome is not null then raise exception 'Resume the session before scoring.'; end if;
  return public.admin_advance_game_session_base(p_session_id, p_admin_token, p_card_index,
    p_next_card - '_pause_revision', p_outcome, p_mode, p_difficulty);
end;
$$;

create or replace function public.admin_set_session_paused(
  p_session_id uuid, p_admin_token text, p_expected_pause_revision integer, p_paused boolean
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.game_sessions;
begin
  if auth.uid() is null then raise exception 'Mentor sign-in required'; end if;
  if p_paused is null then raise exception 'Choose Pause or Resume'; end if;
  select * into s from public.game_sessions where id = p_session_id and mentor_id = auth.uid()
    and admin_token_hash = encode(extensions.digest(p_admin_token, 'sha256'), 'hex') for update;
  if not found then raise exception 'Session not found or access denied'; end if;
  if s.status <> 'active' then raise exception 'The session has ended'; end if;
  if s.pause_revision is distinct from p_expected_pause_revision then
    raise exception 'The pause state changed. Refresh and try again.';
  end if;
  if s.paused = p_paused then return to_jsonb(s) - 'admin_token_hash'; end if;
  if not p_paused and (
    (s.activity = 'reading' and nullif(s.reading_state->>'id', '') is null)
    or (s.activity = 'taboo' and (s.phase <> 'active' or nullif(s.current_card->>'target', '') is null))
  ) then raise exception 'Select a passage or prepare a Taboo card before resuming.'; end if;
  update public.game_sessions set
    paused = p_paused, pause_revision = pause_revision + 1, reading_revision = reading_revision + 1,
    resume_timer_running = case when p_paused then timer_running else false end,
    timer_running = not p_paused and resume_timer_running and activity = 'taboo'
      and timer_seconds > 0 and timer_remaining > 0,
    current_card = case when not p_paused and activity = 'taboo'
      then current_card || '{"card_visible":true}'::jsonb else current_card end,
    reading_state = case when not p_paused and activity = 'reading'
      then reading_state || '{"visible":true,"cue":null}'::jsonb
      else reading_state || '{"cue":null}'::jsonb end
    where id = s.id returning * into s;
  return to_jsonb(s) - 'admin_token_hash';
end;
$$;

create or replace function public.get_public_session_state(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.game_sessions;
begin
  select * into s from public.game_sessions where id = p_session_id for share;
  if not found then return null; end if;
  if s.paused and s.status = 'active' then
    return jsonb_build_object('id', s.id, 'engineer_name', s.engineer_name,
      'status', s.status, 'phase', s.phase, 'paused', true,
      'pause_revision', s.pause_revision, 'updated_at', s.updated_at);
  end if;
  return public.get_unpaused_session_state(p_session_id)
    || jsonb_build_object('paused', false, 'pause_revision', s.pause_revision);
end;
$$;

revoke all on function public.admin_patch_game_session(uuid,text,jsonb) from public, anon;
revoke all on function public.admin_advance_game_session(uuid,text,integer,jsonb,text,text,text) from public, anon;
revoke all on function public.admin_set_session_paused(uuid,text,integer,boolean) from public, anon;
revoke all on function public.get_public_session_state(uuid) from public;
grant execute on function public.admin_patch_game_session(uuid,text,jsonb) to authenticated;
grant execute on function public.admin_advance_game_session(uuid,text,integer,jsonb,text,text,text) to authenticated;
grant execute on function public.admin_set_session_paused(uuid,text,integer,boolean) to authenticated;
grant execute on function public.get_public_session_state(uuid) to anon, authenticated;
notify pgrst, 'reload schema';
