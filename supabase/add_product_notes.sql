alter table public.cf_menu_products add column if not exists note text check (note is null or char_length(note) <= 250);
