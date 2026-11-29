import { emptyData, type Dataset } from './input.js';

export function coordinatorDemoData(): Dataset {
  const data: Dataset = {
    ...emptyData(), school_year: '2026-2027', period: 'DEMO · School-day rules', demo: true,
    teachers: ['A', 'B'].map((label, index) => ({
      id: `T0${index + 1}`, name: `Demo Teacher ${label}`, limit: 1500, elementary: false,
      extra_minutes: 0, availability_confirmed: true, approved_overload: 0, overload_reason: '',
    })),
    sections: [
      { id: 'G7 Demo A', grade: 7, strands: '', advisers: 'T01' },
      { id: 'G9 Demo B', grade: 9, strands: '', advisers: 'T02' },
    ],
    subjects: ['Demo Mathematics', 'Demo English'].map(id => ({ id, grade: 'Any', kind: 'Core', strand: '' })),
    unavailable: [{ teacher: 'T01', days: 'Mon', start: '07:00', end: '08:00', reason: 'Demo fixed duty' }],
    source_notes: ['Fictional demonstration only: these are not the school’s approved bell times or lunch policy. Includes automatic section allocation and adviser supervision.'],
    day_plans: [
      ['7-8', '10:30', '10:50', '14:00', '14:10'], ['9-10', '10:50', '11:10', '14:10', '14:20'],
    ].map(([group, recess_start, recess_end, dismissal_start, dismissal_end]) => ({
      group, days: 'Mon-Fri', arrival: '06:30', morning_end: '07:00', recess_start, recess_end,
      lunch: 'no', lunch_start: '', lunch_end: '', dismissal_start, dismissal_end,
    })),
  };
  const daytime = [
    { group: '7-8', times: [['07:00', '08:00'], ['08:00', '09:00'], ['09:20', '10:20']] },
    { group: '9-10', times: [['07:00', '08:00'], ['08:20', '09:20'], ['09:20', '10:20']] },
  ];
  for (const { group, times } of daytime) {
    times.forEach(([start, end], index) => data.bells.push({ group, days: 'Mon-Thu', label: `Period ${index + 1}`, kind: 'Class', start, end }));
    data.bells.push({ group, days: 'Fri', label: 'Period 1', kind: 'Class', start: '07:00', end: '07:45' });
    data.bells.push({ group, days: 'Fri', label: 'Period 2', kind: 'Class', start: '08:00', end: '08:45' });
  }
  for (const section of data.sections) {
    data.subjects.forEach((subject, index) => {
      const requirement = { id: `REQ-${data.requirements.length + 1}`, section: section.id, subject: subject.id, strand: '', n60: 2, n45: 1 };
      data.requirements.push(requirement);
      data.loads.push({ ...requirement, id: `LOAD-${data.loads.length + 1}`, teacher: `T0${index + 1}`, section: '', allocation: 'auto' });
    });
  }
  return data;
}
