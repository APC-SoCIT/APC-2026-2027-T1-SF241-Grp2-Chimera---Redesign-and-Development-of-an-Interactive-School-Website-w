import unittest
from copy import deepcopy
from domain import solve, validate, verify
from workbook import demo_data


def room_data():
    d = demo_data()
    d.update(rooms_enabled=True, rooms=[{'id': 'Room A', 'kind': 'Classroom'},
                                      {'id': 'Room B', 'kind': 'Classroom'},
                                      {'id': 'Computer Lab', 'kind': 'Computer'}], fixed_meetings=[])
    for section, room in zip(d['sections'], ['Room A', 'Room B']):
        section['room'] = room
    return d


class RoomTests(unittest.TestCase):
    def test_assigns_rooms_and_independently_rejects_tampered_room(self):
        d = room_data()
        result = solve(d)
        self.assertTrue(result.get('verified'), result)
        self.assertEqual([], verify(d, result['entries']))
        entries = deepcopy(result['entries'])
        entries[0]['room'] = 'Missing room'
        self.assertTrue(any('ineligible room' in e for e in verify(d, entries)))

    def test_fixed_lab_meeting_is_retained_and_cannot_be_moved(self):
        d = room_data()
        load = d['loads'][0]
        next(s for s in d['subjects'] if s['id'] == load['subject'])['room_kind'] = 'Computer'
        original = solve(d)
        self.assertTrue(original.get('verified'), original)
        lesson = next(e for e in original['entries'] if e['load'] == load['id'])
        d['fixed_meetings'] = [dict(id='Fixed lab', load=lesson['load'], section=lesson['section'],
                                   day=lesson['day'], start=f'{lesson["start"]//60:02}:{lesson["start"]%60:02}',
                                   end=f'{lesson["end"]//60:02}:{lesson["end"]%60:02}', room='Computer Lab')]
        result = solve(d)
        self.assertTrue(result.get('verified'), result)
        fixed = next(e for e in result['entries'] if e['is_fixed'])
        self.assertEqual(lesson['start'], fixed['start'])
        self.assertEqual('Computer Lab', fixed['room'])
        changed = deepcopy(result['entries'])
        next(e for e in changed if e['is_fixed'])['is_fixed'] = False
        self.assertTrue(any('fixed-meeting status' in e for e in verify(d, changed)))

    def test_missing_laboratory_blocks_generation_without_dropping_lessons(self):
        d = room_data()
        d['subjects'][0]['room_kind'] = 'Laboratory'
        result = solve(d)
        self.assertEqual('INVALID_INPUT', result['status'])
        self.assertEqual([], result['entries'])
        self.assertIn('ROOM_CAPACITY', [e['code'] for e in result['report']['errors']])

    def test_insufficient_shared_room_returns_no_partial_schedule(self):
        d = room_data()
        for s in d['sections']:
            s['room'] = 'Room A'
        result = solve(d)
        self.assertEqual('INFEASIBLE', result['status'])
        self.assertEqual([], result['entries'])

    def test_independent_verifier_rejects_shared_room_overlap(self):
        d = room_data()
        result = solve(d)
        self.assertTrue(result.get('verified'), result)
        for s in d['sections']:
            s['room'] = 'Room A'
        for entry in result['entries']:
            entry['room'] = 'Room A'
        self.assertTrue(any('Room double booking' in e for e in verify(d, result['entries'])))

    def test_invalid_fixed_time_and_duplicate_room_are_reported(self):
        d = room_data()
        d['rooms'].append(dict(d['rooms'][0]))
        d['fixed_meetings'] = [dict(id='Bad', load=d['loads'][0]['id'], start='bad', end='08:00')]
        codes = [e['code'] for e in validate(d)[0]['errors']]
        self.assertIn('ROOM_DUPLICATE', codes)
        self.assertIn('FIXED_MEETING', codes)
