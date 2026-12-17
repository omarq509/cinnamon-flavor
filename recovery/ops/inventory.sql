-- Read-only operator snapshot. Keep output outside Git. Include default and independent branches.
select s.id as store_id, s.name as store_name, b.id as branch_id, b.name as branch_name,
       b.is_default, s.status, t.slot, t.release as template,
       case when s.cinnamon_settings_id is not null then 'pages' else 'shared-pilot' end as service,
       case when s.cinnamon_settings_id is not null then null
            when b.is_default then public.ml_menu_runtime(s.slug)->>'templateRelease'
            else public.ml_branch_runtime(s.slug,b.id,null::text)->>'templateRelease' end as runtime_template
from public.ml_stores s
left join ml_private.template_slots t on t.store_id=s.id
join ml_private.store_branches b on b.store_id=s.id and b.active
where s.slug not like 'branch-%'
order by s.id,b.is_default desc,b.id;
