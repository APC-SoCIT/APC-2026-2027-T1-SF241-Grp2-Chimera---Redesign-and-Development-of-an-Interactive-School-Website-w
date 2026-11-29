"""Optional room and fixed-meeting constraints, shared by solve and verification."""
from collections import Counter


def prepare_rooms(data, model, issue, minute, overlap, meeting_teachers, cohort_ids):
    model['rooms_enabled'] = data.get('rooms_enabled', False)
    model['fixed_meetings'] = []
    model['room_choices'] = {}
    rooms = data.get('rooms', [])
    fixed = data.get('fixed_meetings', [])
    if not model['rooms_enabled']:
        if fixed:
            issue('ROOM_MODE', 'Enable room checks before adding fixed meetings.', 'fixed_meetings')
        return
    room_map = {}
    seen = set()
    for row in rooms:
        key = row.get('id')
        if not isinstance(key, str) or not key.strip() or key.startswith('=') or key != key.strip():
            issue('ROOM_ID', 'Enter a room name without leading or trailing spaces.', 'rooms', row, 'id')
            continue
        if key.casefold() in seen:
            issue('ROOM_DUPLICATE', 'Keep one record per room.', 'rooms', row, 'id')
        seen.add(key.casefold())
        if row.get('kind') not in ['Classroom', 'Computer', 'TLE', 'Laboratory']:
            issue('ROOM_KIND', 'Choose Classroom, Computer, TLE or Laboratory.', 'rooms', row, 'kind')
        room_map[key] = row
    if not room_map:
        issue('ROOM_EMPTY', 'Add the available rooms and laboratories.', 'rooms')
    for section in model['sections']:
        if section.get('room') not in room_map:
            issue('ROOM_REFERENCE', 'Choose this section’s home classroom.', 'sections', section, 'room')
    for subject in model['subjects']:
        kind = subject.get('room_kind') or 'Classroom'
        if kind not in ['Classroom', 'Computer', 'TLE', 'Laboratory']:
            issue('ROOM_KIND', 'Choose the room type required by this subject.', 'subjects', subject, 'room_kind')
        for room in str(subject.get('rooms') or '').split(','):
            if room.strip() and room.strip() not in room_map:
                issue('ROOM_REFERENCE', 'An allowed room does not exist.', 'subjects', subject, 'rooms')
    for load in model['loads']:
        subject = model['subject_map'][load['subject']]
        kind = subject.get('room_kind') or 'Classroom'
        allowed = [r.strip() for r in str(subject.get('rooms') or '').split(',') if r.strip()]
        for sec in load['_sections']:
            candidates = allowed or ([model['section_map'][sec].get('room')] if kind == 'Classroom'
                                     else list(room_map))
            eligible = [r for r in candidates if r in room_map and room_map[r]['kind'] == kind]
            model['room_choices'][load['id'], sec] = eligible
            if not eligible:
                issue('ROOM_CAPACITY', f'{load["subject"]} / {sec}: no eligible {kind} is available.', 'loads', load)
    loads = {r['id']: r for r in model['loads']}
    ids = set()
    counts = Counter()
    for row in fixed:
        try:
            key = row.get('id')
            if not isinstance(key, str) or not key.strip() or key in ids:
                raise ValueError('Enter a distinct fixed-meeting ID.')
            ids.add(key)
            load = loads.get(row.get('load'))
            if not load:
                raise ValueError('Choose an existing teaching load.')
            sec = row.get('section') or load.get('section')
            if sec not in load['_sections']:
                raise ValueError('Choose an eligible section for this fixed meeting.')
            start, end = minute(row.get('start')), minute(row.get('end'))
            duration = end - start
            if duration not in [45, 60] or not load['n60' if duration == 60 else 'n45']:
                raise ValueError('The duration must match this load’s required 45- or 60-minute meetings.')
            day, room = row.get('day'), row.get('room')
            if room not in model['room_choices'][load['id'], sec]:
                raise ValueError('Choose a room eligible for this subject.')
            if not any(all(s[k] == v for k, v in [('day', day), ('start', start), ('end', end)])
                       for i in model['choices'][load['id'], sec, duration] for s in [model['slots'][i]]):
                raise ValueError('The fixed meeting must match an available class period and teacher availability.')
            entry = dict(load=load['id'], section=sec, teacher=load['teacher'], subject=load['subject'],
                         strand=load.get('strand', ''), day=day, start=start, end=end, room=room)
            counts[load['id'], duration] += 1
            if counts[load['id'], duration] > load['n60' if duration == 60 else 'n45']:
                raise ValueError('Fixed meetings exceed the required weekly meeting count.')
            for other in model['fixed_meetings']:
                if overlap(entry, other) and (entry['room'] == other['room'] or
                    meeting_teachers(entry, model) & meeting_teachers(other, model) or
                    entry['section'] == other['section'] and set(cohort_ids(entry, model['section_map'], model['subject_map'])) &
                    set(cohort_ids(other, model['section_map'], model['subject_map']))):
                    raise ValueError('Fixed meetings overlap for a teacher, section/strand or room.')
            model['fixed_meetings'].append(entry)
        except (ValueError, TypeError) as exc:
            issue('FIXED_MEETING', str(exc), 'fixed_meetings', row)


def is_fixed(model, load, section, slot, room):
    return any(f['load'] == load and f['section'] == section and f['room'] == room and
               all(f[k] == slot[k] for k in ['day', 'start', 'end']) for f in model['fixed_meetings'])


def verify_rooms(model, checked, overlap):
    if not model['rooms_enabled']:
        return []
    errors = []
    for e in checked:
        if e.get('room') not in model['room_choices'].get((e['load'], e['section']), []):
            errors.append(f'{e["load"]}: meeting uses an ineligible room.')
        if e.get('is_fixed') is not is_fixed(model, e['load'], e['section'], e, e.get('room')):
            errors.append(f'{e["load"]}: fixed-meeting status changed.')
    for i, a in enumerate(checked):
        for b in checked[i + 1:]:
            if a.get('room') == b.get('room') and overlap(a, b):
                errors.append(f'Room double booking: {a.get("room")}.')
    for f in model['fixed_meetings']:
        if sum(all(e.get(k) == f[k] for k in ['load', 'section', 'day', 'start', 'end', 'room']) for e in checked) != 1:
            errors.append(f'{f["load"]}: a fixed meeting was moved or removed.')
    return errors
