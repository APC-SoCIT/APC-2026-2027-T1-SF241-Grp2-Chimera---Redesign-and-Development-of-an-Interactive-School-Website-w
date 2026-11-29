-- Preserve historical snapshots; legacy runs have unknown actors and cannot be
-- published to the Teacher portal without a fresh, audited generation.
BEGIN;
ALTER TABLE sncs_scheduler.runs ADD COLUMN IF NOT EXISTS generated_by TEXT;
ALTER TABLE sncs_scheduler.runs ADD COLUMN IF NOT EXISTS published_by TEXT;
ALTER TABLE sncs_scheduler.runs ADD COLUMN IF NOT EXISTS school_term_id SMALLINT REFERENCES public.terms(id);
CREATE UNIQUE INDEX IF NOT EXISTS scheduler_one_published_school_term
    ON sncs_scheduler.runs(school_term_id) WHERE status='published' AND school_term_id IS NOT NULL;
create or replace function public.get_teacher_schedule()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
    teacher public.teachers%rowtype;
    run record;
begin
    if public.get_staff_portal_role() is distinct from 'teacher' then
        raise insufficient_privilege using message = 'Teacher access required';
    end if;

    select t.* into teacher
    from public.teachers t
    join public.users u on u.id = t.user_id
    where u.auth_user_id = auth.uid();

    if not found then
        return jsonb_build_object('linked', false, 'run', null, 'entries', '[]'::jsonb);
    end if;

    -- The active term's published run; otherwise the most recently published run.
    select * into run from (
        select 'legacy' as source, r.id::text as id, r.published_at, tm.school_year,
               tm.name as term_name, tm.is_active
        from public.schedule_runs r join public.terms tm on tm.id=r.term_id
        where r.status='published'
        union all
        select 'workspace', r.id, r.published::timestamptz, tm.school_year,
               tm.name, tm.is_active
        from sncs_scheduler.runs r join public.terms tm on tm.id=r.school_term_id
        where r.status='published' and r.generated_by is not null and r.published_by is not null
          and (r.snapshot::jsonb)->>'confirmed'='true'
          and coalesce((r.snapshot::jsonb)->>'demo','false')='false'
          and coalesce((r.snapshot::jsonb)->>'trial','false')='false'
    ) candidates order by is_active desc, published_at desc nulls last, id desc limit 1;

    if not found then
        return jsonb_build_object('linked', true, 'teacher_name', teacher.full_name, 'run', null, 'entries', '[]'::jsonb);
    end if;

    if run.source='workspace' then
        return jsonb_build_object(
            'linked', true, 'teacher_name', teacher.full_name,
            'run', jsonb_build_object('school_year', run.school_year, 'term', run.term_name,
                                     'published_at', run.published_at),
            'entries', coalesce((
                select jsonb_agg(jsonb_build_object(
                    'day_of_week', array_position(ARRAY['Mon','Tue','Wed','Thu','Fri','Sat'], e->>'day'),
                    'start_time', to_char(make_time((e->>'start')::int / 60, (e->>'start')::int % 60, 0), 'HH24:MI'),
                    'end_time', to_char(make_time((e->>'end')::int / 60, (e->>'end')::int % 60, 0), 'HH24:MI'),
                    'subject', e->>'subject', 'section', e->>'section',
                    'grade_level', (sc->>'grade')::int, 'strand', nullif(e->>'strand',''),
                    'room', e->>'room', 'is_fixed', coalesce((e->>'is_fixed')::boolean,false))
                    order by array_position(ARRAY['Mon','Tue','Wed','Thu','Fri','Sat'], e->>'day'), (e->>'start')::int)
                from sncs_scheduler.runs r
                cross join lateral jsonb_array_elements((r.result::jsonb)->'entries') e
                join lateral jsonb_array_elements((r.snapshot::jsonb)->'teachers') t
                    on t->>'id'=e->>'teacher' and t->>'public_teacher_id'=teacher.id::text
                join lateral jsonb_array_elements((r.snapshot::jsonb)->'sections') sc
                    on sc->>'id'=e->>'section'
                where r.id=run.id), '[]'::jsonb),
            'activities', coalesce((
                select jsonb_agg(jsonb_build_object(
                    'day_of_week', array_position(ARRAY['Mon','Tue','Wed','Thu','Fri','Sat'], a->>'day'),
                    'start_time', to_char(make_time((a->>'start')::int / 60, (a->>'start')::int % 60, 0), 'HH24:MI'),
                    'end_time', to_char(make_time((a->>'end')::int / 60, (a->>'end')::int % 60, 0), 'HH24:MI'),
                    'subject', (a->>'kind') || ' · Adviser supervision', 'section', a->>'section',
                    'grade_level', (sc->>'grade')::int, 'strand', null, 'room', sc->>'room', 'is_fixed', false)
                    order by array_position(ARRAY['Mon','Tue','Wed','Thu','Fri','Sat'], a->>'day'), (a->>'start')::int)
                from sncs_scheduler.runs r
                cross join lateral jsonb_array_elements(coalesce((r.result::jsonb)->'activities','[]'::jsonb)) a
                join lateral jsonb_array_elements((r.snapshot::jsonb)->'teachers') t
                    on t->>'id'=ANY(string_to_array(a->>'advisers',',')) and t->>'public_teacher_id'=teacher.id::text
                join lateral jsonb_array_elements((r.snapshot::jsonb)->'sections') sc on sc->>'id'=a->>'section'
                where r.id=run.id), '[]'::jsonb));
    end if;

    return jsonb_build_object(
        'linked', true,
        'teacher_name', teacher.full_name,
        'run', jsonb_build_object('school_year', run.school_year, 'term', run.term_name, 'published_at', run.published_at),
        'entries', coalesce((
            select jsonb_agg(jsonb_build_object(
                    'day_of_week', e.day_of_week,
                    'start_time', to_char(e.start_time, 'HH24:MI'),
                    'end_time', to_char(e.end_time, 'HH24:MI'),
                    'subject', s.name,
                    'section', sc.name,
                    'grade_level', sc.grade_level,
                    'strand', coalesce(l.strand_only, sc.strands),
                    'room', rm.name,
                    'is_fixed', e.is_fixed)
                order by e.day_of_week, e.start_time, s.name)
            from public.schedule_entries e
            join public.teacher_loads l on l.id = e.teacher_load_id
            join public.subjects s on s.id = l.subject_id
            join public.sections sc on sc.id = l.section_id
            left join public.rooms rm on rm.id = e.room_id
            where e.run_id = run.id::bigint and e.teacher_id = teacher.id), '[]'::jsonb));
end;
$$;

revoke all on function public.get_teacher_schedule() from public, anon, authenticated;
grant execute on function public.get_teacher_schedule() to authenticated;

COMMIT;
