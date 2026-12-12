"""Hard class continuity per student cohort; Teacher free periods are allowed."""
from collections import defaultdict


def break_windows(model, section, day):
    """Only explicitly supplied breaks/activities may separate class meetings."""
    group = model['section_map'][section]['group']
    windows = [(b['start'], b['end']) for b in model.get('breaks', [])
               if b['group'] == group and b['day'] == day]
    windows.extend((a['start'], a['end']) for a in model.get('activities', [])
                   if a['section'] == section and a['day'] == day)
    return sorted(windows)


def uncovered(start, end, windows):
    """Return actual uncovered intervals, allowing touching/overlapping breaks."""
    gaps = []
    cursor = start
    for a, b in windows:
        if b <= cursor or a >= end:
            continue
        if a > cursor:
            gaps.append((cursor, min(a, end)))
        cursor = max(cursor, b)
        if cursor >= end:
            break
    if cursor < end:
        gaps.append((cursor, end))
    return gaps


def constrain_classes(cp, model, section_day):
    """One occupied block per section/strand/day, ignoring declared break time.

    1*0* preserves the configured first class period and permits an earlier
    finish, but never an empty period followed by another lesson. A day with
    no lessons is left empty. An uncovered clock-time gap inserts
    another zero, so a hole cannot be hidden by omitting a bell-period row.
    """
    transitions = [(1, 1, 1), (1, 0, 2), (2, 0, 2)]
    daily_minutes = defaultdict(dict)
    for (section, cohort, day), choices in section_day.items():
        group = model['section_map'][section]['group']
        slots = sorted((s for s in model['slots'] if s['group'] == group and s['day'] == day),
                       key=lambda s: (s['start'], s['end']))
        sequence = []
        previous = None
        windows = break_windows(model, section, day)
        for index, slot in enumerate(slots):
            if previous and uncovered(previous['end'], slot['start'], windows):
                sequence.append(cp.new_constant(0))
            occupied = cp.new_bool_var(f'class_occupied_{section}_{cohort}_{day}_{index}')
            cp.add(occupied == sum(v for s, v in choices
                                  if s['start'] == slot['start'] and s['end'] == slot['end']))
            sequence.append(occupied)
            previous = slot
        if sequence:
            cp.add_automaton(sequence, 1, [1, 2], transitions)
        capacity = sum(s['end']-s['start'] for s in slots)
        total = cp.new_int_var(0, capacity, f'class_minutes_{section}_{cohort}_{day}')
        cp.add(total == sum((s['end']-s['start'])*v for s, v in choices))
        daily_minutes[section, cohort][day] = total
    ranges = []
    for (section, cohort), totals in daily_minutes.items():
        group = model['section_map'][section]['group']
        days = sorted({s['day'] for s in model['slots'] if s['group'] == group})
        values = [totals.get(day, 0) for day in days]
        bound = max(sum(s['end']-s['start'] for s in model['slots'] if s['group'] == group and s['day'] == day) for day in days)
        low = cp.new_int_var(0, bound, f'shortest_day_{section}_{cohort}')
        high = cp.new_int_var(0, bound, f'longest_day_{section}_{cohort}')
        difference = cp.new_int_var(0, bound, f'day_difference_{section}_{cohort}')
        cp.add_min_equality(low, values)
        cp.add_max_equality(high, values)
        cp.add(difference == high-low)
        ranges.append(difference)
    return ranges


def verify_classes(model, entries, cohort_ids):
    """Independent interval scan; does not trust the solver's occupancy flags."""
    groups = defaultdict(list)
    for entry in entries:
        for cohort in cohort_ids(entry, model['section_map'], model['subject_map']):
            groups[entry['section'], cohort, entry['day']].append(entry)
    errors = []
    for (section, cohort, day), values in sorted(groups.items()):
        ordered = sorted(values, key=lambda e: (e['start'], e['end']))
        end = ordered[0]['end']
        windows = break_windows(model, section, day)
        group = model['section_map'][section]['group']
        day_slots = [s for s in model['slots'] if s['group'] == group and s['day'] == day]
        if not day_slots:
            continue  # The main verifier reports meetings outside configured days.
        day_start = min(s['start'] for s in day_slots)
        for a, b in uncovered(day_start, ordered[0]['start'], windows):
            errors.append(f'Class gap: {section} ({cohort}) on {day}, '
                          f'{a//60:02}:{a%60:02}–{b//60:02}:{b%60:02}. '
                          'The first lesson must use the configured first class period; an earlier finish is allowed.')
        for entry in ordered[1:]:
            for a, b in uncovered(end, entry['start'], windows):
                errors.append(f'Class gap: {section} ({cohort}) on {day}, '
                              f'{a//60:02}:{a%60:02}–{b//60:02}:{b%60:02}. '
                              'Place lessons consecutively, with only scheduled breaks between them; an earlier finish is allowed.')
            end = max(end, entry['end'])
    return errors
