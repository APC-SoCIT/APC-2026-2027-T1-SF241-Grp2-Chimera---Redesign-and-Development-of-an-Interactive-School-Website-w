"""Gap-free class days are a hard rule, independent of Teacher free periods."""
import json
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path

from app import Store
from domain import solve, validate, verify
from workbook import demo_data


def fixture():
    d = demo_data()
    d.update(demo=False, confirmed=True, period='Gap-free regression')
    d['sections'] = [dict(id='Section A', grade=7, strands='')]
    d['unavailable'] = []
    d['bells'] = [dict(group='7-8', days='Mon', kind='Class', label=f'P{i}', start=a, end=b)
                  for i, (a, b) in enumerate([('07:00', '08:00'), ('08:00', '09:00'), ('09:00', '10:00')], 1)]
    d['loads'], d['requirements'] = [], []
    for i, subject in enumerate(d['subjects'], 1):
        row = dict(id=f'L{i}', section='Section A', subject=subject['id'], strand='', n60=1, n45=0)
        d['requirements'].append(deepcopy(row))
        d['loads'].append(dict(row, teacher=f'T0{i}'))
    return d


def gap_entries(d):
    return [dict(load=l['id'], teacher=l['teacher'], subject=l['subject'], section=l['section'], strand='', day='Mon', start=t, end=t+60)
            for l, t in zip(d['loads'], [420, 540])]


class ContinuityTests(unittest.TestCase):
    def test_solver_packs_lessons_without_requiring_the_last_period(self):
        d = fixture()
        d['unavailable'] = [dict(teacher='T01', days='Mon', start='09:00', end='10:00', reason='No late teaching'),
                            dict(teacher='T02', days='Mon', start='09:00', end='10:00', reason='No late teaching')]
        result = solve(d, 3)
        self.assertTrue(result.get('verified'), result)
        self.assertEqual([420, 480], sorted(e['start'] for e in result['entries']))
        self.assertEqual(0, result['class_continuity']['internal_gaps'])
        self.assertEqual([], verify(d, result['entries']))

    def test_an_unavoidable_vacant_class_period_is_infeasible(self):
        d = fixture()
        d['unavailable'] = [dict(teacher='T01', days='Mon', start='08:00', end='09:00', reason='Busy'),
                            dict(teacher='T02', days='Mon', start='07:00', end='09:00', reason='Busy')]
        self.assertEqual([], validate(d)[0]['errors'])
        d['allow_class_gaps'] = True  # Unknown client fields cannot relax the hard rule.
        result = solve(d, 3)
        self.assertEqual('INFEASIBLE', result['status'])
        self.assertEqual([], result['entries'])
        self.assertIn('no-gap rule was not relaxed', result['message'])

    def test_moving_the_whole_day_later_does_not_hide_a_leading_hole(self):
        d = fixture()
        d['unavailable'] = [dict(teacher=t, days='Mon', start='07:00', end='08:00', reason='Busy') for t in ['T01','T02']]
        self.assertEqual('INFEASIBLE', solve(d, 3)['status'])

    def test_independent_verifier_identifies_exact_section_day_and_gap(self):
        errors = verify(fixture(), gap_entries(fixture()))
        self.assertTrue(any('Class gap: Section A' in e and 'Mon' in e and '08:00–09:00' in e for e in errors), errors)

    def test_a_gap_cannot_be_hidden_by_omitting_the_bell_row(self):
        d = fixture()
        d['bells'].pop(1)
        result = solve(d, 3)
        self.assertEqual('INFEASIBLE', result['status'])

    def test_a_meeting_on_an_unconfigured_day_is_rejected_without_crashing(self):
        d = fixture()
        entries = gap_entries(d)
        for entry in entries:
            entry['day'] = 'Sat'
        self.assertTrue(any('outside an available class period' in e for e in verify(d, entries)))

    def test_an_explicit_recess_can_separate_lessons(self):
        d = fixture()
        d['bells'] = [d['bells'][0], dict(group='7-8', days='Mon', kind='Recess', label='Recess', start='08:00', end='08:30'),
                      dict(group='7-8', days='Mon', kind='Class', label='P2', start='08:30', end='09:30')]
        result = solve(d, 3)
        self.assertTrue(result.get('verified'), result)
        self.assertEqual([], verify(d, result['entries']))

    def test_an_uncovered_ten_minutes_before_a_break_is_still_a_hole(self):
        d = fixture()
        d['bells'] = [d['bells'][0], dict(group='7-8', days='Mon', kind='Lunch', label='Lunch', start='08:10', end='08:50'),
                      dict(group='7-8', days='Mon', kind='Class', label='P2', start='08:50', end='09:50')]
        self.assertEqual('INFEASIBLE', solve(d, 3)['status'])

    def test_school_day_breaks_are_allowed_without_duplicate_bell_break_rows(self):
        d = fixture()
        d['sections'][0]['advisers'] = 'T01'
        d['bells'] = [d['bells'][0], dict(group='7-8', days='Mon', kind='Class', label='P2', start='08:30', end='09:30')]
        d['day_plans'] = [dict(group='7-8', days='Mon', arrival='06:30', morning_end='07:00', recess_start='08:00', recess_end='08:30',
                              lunch='no', lunch_start='', lunch_end='', dismissal_start='10:00', dismissal_end='10:10')]
        self.assertTrue(solve(d, 3).get('verified'))

    def test_teacher_holes_are_allowed_between_different_gap_free_sections(self):
        d = fixture()
        d['subjects'] = d['subjects'][:1]
        d['sections'].append(dict(id='Section B', grade=9, strands=''))
        d['bells'].append(dict(group='9-10', days='Mon', kind='Class', label='Section B start', start='09:00', end='10:00'))
        d['loads'][1].update(teacher='T01', subject=d['subjects'][0]['id'], section='Section B')
        d['requirements'][1].update(subject=d['subjects'][0]['id'], section='Section B')
        d['unavailable'] = [dict(teacher='T01', days='Mon', start='08:00', end='09:00', reason='Busy')]
        result = solve(d, 3)
        self.assertTrue(result.get('verified'), result)
        self.assertEqual([420, 540], sorted(e['start'] for e in result['entries']))

    def strand_fixture(self, common=False):
        d = fixture()
        d['sections'][0].update(grade=11, strands='STEM,ABM')
        for bell in d['bells']:
            bell['group'] = '11'
        d['teachers'].append(dict(d['teachers'][0], id='T03', name='Teacher C'))
        d['subjects'] = [dict(id='STEM A', grade=11, kind='Strand', strand='STEM'),
                         dict(id='STEM B', grade=11, kind='Strand', strand='STEM'),
                         dict(id='Other lesson', grade=11, kind='Core' if common else 'Strand', strand='' if common else 'ABM')]
        d['loads'], d['requirements'] = [], []
        for i, sub in enumerate(d['subjects'], 1):
            row = dict(id=f'L{i}', section='Section A', subject=sub['id'], strand=sub['strand'], n60=1, n45=0)
            d['requirements'].append(deepcopy(row))
            d['loads'].append(dict(row, teacher=f'T0{i}'))
        d['unavailable'] = [dict(teacher='T01', days='Mon', start='08:00', end='10:00', reason='Busy'),
                            dict(teacher='T02', days='Mon', start='07:00', end='09:00', reason='Busy')]
        return d

    def test_another_strands_lesson_cannot_hide_a_cohort_gap(self):
        d = self.strand_fixture()
        self.assertEqual([], validate(d)[0]['errors'])
        self.assertEqual('INFEASIBLE', solve(d, 3)['status'])

    def test_a_common_lesson_fills_the_time_for_both_strands(self):
        d = self.strand_fixture(common=True)
        for i in [4, 5]:
            d['teachers'].append(dict(d['teachers'][0], id=f'T0{i}', name=f'Teacher {i}'))
            sub = dict(id=f'ABM {i}', grade=11, kind='Strand', strand='ABM')
            d['subjects'].append(sub)
            row = dict(id=f'L{i}', section='Section A', subject=sub['id'], strand='ABM', n60=1, n45=0)
            d['requirements'].append(deepcopy(row))
            d['loads'].append(dict(row, teacher=f'T0{i}'))
        d['unavailable'] += [dict(teacher='T04', days='Mon', start='08:00', end='10:00', reason='Busy'),
                              dict(teacher='T05', days='Mon', start='07:00', end='09:00', reason='Busy')]
        result = solve(d, 3)
        self.assertTrue(result.get('verified'), result)
        self.assertEqual([420, 420, 480, 540, 540], sorted(e['start'] for e in result['entries']))

    def test_publish_rechecks_gaps_and_preserves_a_good_publication(self):
        d = fixture()
        with tempfile.TemporaryDirectory() as folder:
            store = Store(Path(folder) / 'test.sqlite')
            w = store.save(d, None)
            first = store.generate(w['id'], w['revision'], 3)
            store.publish(first['id'], 'QA reviewer')
            bad = store.generate(w['id'], w['revision'], 3)
            result = bad['result']
            result['entries'] = gap_entries(d)
            with store.connect() as db:
                db.execute('UPDATE runs SET result=? WHERE id=?', (json.dumps(result), bad['id']))
            self.assertTrue(store.run(bad['id'])['policy_errors'])
            with self.assertRaisesRegex(ValueError, 'Class gap'):
                store.publish(bad['id'], 'QA reviewer')
            self.assertEqual(first['id'], store.published(w['id'])['id'])

    def test_existing_publication_stays_visible_after_the_rule_changes(self):
        d = fixture()
        with tempfile.TemporaryDirectory() as folder:
            store = Store(Path(folder) / 'test.sqlite')
            w = store.save(d, None)
            run = store.generate(w['id'], w['revision'], 3)
            result = run['result']
            result['entries'] = gap_entries(d)
            del result['class_continuity']
            del result['class_day_balance']
            with store.connect() as db:
                db.execute("UPDATE runs SET status='published',result=? WHERE id=?", (json.dumps(result), run['id']))
            history = store.run(run['id'])
            self.assertEqual('published', history['status'])
            self.assertEqual([], history['policy_errors'])
            self.assertEqual(history, store.published(w['id']))


if __name__ == '__main__':
    unittest.main()
