-- RLS authorizes rows, but does not make their identity columns immutable.
-- Prevent a receiver from retargeting an invitation before the privileged
-- accept trigger runs, and verify that senders actually own the shared task.
begin;

create or replace function public.guard_collab_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    -- Leave absent task IDs to the foreign key (23503), which the client
    -- uses to prompt an upload before retrying the invitation.
    if exists (select 1 from public.tasks where id = new.task_id) and not exists (
      select 1 from public.tasks
      where id = new.task_id and owner_id = new.from_uid and not is_deleted
    ) then
      raise exception 'Only the owner of an active task may invite collaborators'
        using errcode = '42501';
    end if;
  elsif (to_jsonb(new) - 'status') is distinct from (to_jsonb(old) - 'status') then
    raise exception 'Invitation identity cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_collab_request on public.collab_requests;
create trigger guard_collab_request
  before insert or update on public.collab_requests
  for each row execute function public.guard_collab_request();

create or replace function public.guard_friendship_identity()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (to_jsonb(new) - 'status') is distinct from (to_jsonb(old) - 'status') then
    raise exception 'Friendship identity cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_friendship_identity on public.friendships;
create trigger guard_friendship_identity
  before update on public.friendships
  for each row execute function public.guard_friendship_identity();

-- Acceptance must roll back when membership cannot be created. Otherwise the
-- UI reports success but the receiver never receives access to the task.
create or replace function public.handle_collab_accept()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'accepted' and old.status = 'pending' then
    insert into public.task_collaborators (task_id, user_id)
    values (new.task_id, new.to_uid)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

commit;
