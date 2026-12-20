-- Content-free account audit is deliberately inaccessible to client roles.
create policy account_audit_explicit_deny
  on public.account_audit as restrictive for all to anon, authenticated
  using (false) with check (false);
create index account_audit_actor_id_idx on public.account_audit(actor_id);
create index account_audit_target_id_idx on public.account_audit(target_id);
