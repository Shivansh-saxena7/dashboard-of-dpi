-- Rollback: first set recycle_candidates_mode = 'off' (next sweep reads as before), then, if wanted, remove both.
update public.lead_engine_settings set recycle_candidates_mode = 'off' where id = 1;
drop function if exists public.recycle_sweep_candidates(timestamptz, uuid[], int, int, int);
alter table public.lead_engine_settings drop column if exists recycle_candidates_mode;
