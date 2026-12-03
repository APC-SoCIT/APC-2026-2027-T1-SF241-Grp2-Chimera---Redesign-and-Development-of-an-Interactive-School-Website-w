<!--
  Author: Gian Mandac
  Created Date: 20261117
  PB-07 / US-07 View Class Schedule: the signed-in Teacher's own published timetable.
  Read-only. Drafts and other teachers' classes are never returned by the database.
-->
<script setup lang="ts">
import { computed, onMounted, ref, useId } from "vue";
import CmsIcon from "@/components/cms/CmsIcon.vue";
import {
  formatTime, getTeacherSchedule, groupByDay, ScheduleError, weekdays, weeklyMinutes, type TeacherSchedule,
} from "@/lib/schedule/teacher-schedule";

const schedule = ref<TeacherSchedule>();
const emit = defineEmits<{ loaded: [schedule: TeacherSchedule] }>();
const loading = ref(true);
const accessDenied = ref(false);
const loadError = ref("");
const dayFilter = ref<number | "week">("week");
const viewId = useId();

const published = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeZone: "Asia/Manila" });
const todayNumber = (() => {
  const name = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "Asia/Manila" }).format(new Date());
  return weekdays.indexOf(name as (typeof weekdays)[number]) + 1; // 0 on Sunday
})();

const duties = computed(() => new Set(schedule.value?.activities));
const week = computed(() => groupByDay([
  ...(schedule.value?.entries ?? []),
  ...(schedule.value?.activities ?? []),
].sort((a, b) => a.start_time.localeCompare(b.start_time))));
const days = computed(() => dayFilter.value === "week"
  ? week.value
  : week.value.filter((group) => group.day === dayFilter.value));
const totalHours = computed(() => Math.round((weeklyMinutes(schedule.value?.entries ?? []) / 60) * 10) / 10);

async function load() {
  loading.value = true;
  loadError.value = "";
  accessDenied.value = false;
  try {
    schedule.value = await getTeacherSchedule();
    emit("loaded", schedule.value);
  } catch (error) {
    schedule.value = undefined;
    if (error instanceof ScheduleError && error.kind === "access") accessDenied.value = true;
    else loadError.value = error instanceof ScheduleError ? error.message : "The schedule could not be loaded. Try again.";
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section class="schedule-panel" aria-labelledby="teacher-schedule-heading">
    <header class="schedule-heading">
      <h2 id="teacher-schedule-heading">My class schedule</h2>
      <p v-if="schedule?.run" class="muted">
        {{ schedule.run.school_year }} · {{ schedule.run.term }}
        <template v-if="schedule.run.published_at"> · Published {{ published.format(new Date(schedule.run.published_at)) }}</template>
      </p>
    </header>

    <p v-if="loading" class="state">Loading your schedule…</p>
    <p v-else-if="accessDenied" class="state error" role="alert">Access denied. Only an active Teacher account can view this schedule.</p>
    <div v-else-if="loadError" class="state" role="alert">
      <p>{{ loadError }}</p>
      <button type="button" class="button button-secondary" @click="load">Try again</button>
    </div>
    <div v-else-if="schedule && !schedule.linked" class="state" role="status">
      <p><strong>Your account is not linked to a teacher record yet.</strong></p>
      <p class="muted">Ask the Academic Coordinator or Admin to link your login to your teacher code.</p>
    </div>
    <div v-else-if="schedule && (!schedule.run || (!schedule.entries.length && !schedule.activities?.length))" class="state" role="status">
      <p><strong>No active classes found.</strong></p>
      <p class="muted">Your classes appear here once the Academic Coordinator publishes the schedule.</p>
    </div>

    <template v-else-if="schedule">
      <ul class="schedule-summary" aria-label="Weekly totals">
        <li><CmsIcon name="event" :size="17" /><span><strong>{{ schedule.entries.length }}</strong> {{ schedule.entries.length === 1 ? 'class' : 'classes' }} a week</span></li>
        <li><CmsIcon name="clock" :size="17" /><span><strong>{{ totalHours }}</strong> teaching {{ totalHours === 1 ? 'hour' : 'hours' }}</span></li>
        <li v-if="schedule.activities?.length"><CmsIcon name="users" :size="17" /><span><strong>{{ schedule.activities.length }}</strong> adviser {{ schedule.activities.length === 1 ? 'duty' : 'duties' }}</span></li>
      </ul>

      <fieldset class="view-picker">
        <legend>Schedule view</legend>
        <div class="view-options">
          <label class="view-option">
            <input v-model="dayFilter" type="radio" :name="viewId" value="week" />
            <span>Whole week</span>
          </label>
          <label v-for="group in week" :key="group.day" class="view-option">
            <input v-model="dayFilter" type="radio" :name="viewId" :value="group.day" :aria-label="group.name" />
            <span>{{ group.name.slice(0, 3) }}</span>
          </label>
        </div>
      </fieldset>

      <div class="schedule-days" :class="{ agenda: dayFilter !== 'week' }" :style="{ '--day-count': week.length }">
        <section
          v-for="group in days"
          :key="group.day"
          class="day"
          :class="{ today: group.day === todayNumber }"
          :aria-labelledby="`${viewId}-day-${group.day}`"
        >
          <header class="day-heading">
            <h3 :id="`${viewId}-day-${group.day}`">{{ group.name }}</h3>
            <span v-if="group.day === todayNumber" class="today-badge">Today</span>
          </header>
          <p v-if="!group.entries.length" class="no-entries">Nothing scheduled</p>
          <ul v-else class="day-entries" role="list">
            <li v-for="(entry, index) in group.entries" :key="index" class="schedule-entry" :class="{ duty: duties.has(entry) }">
              <p class="entry-time">
                <time :datetime="entry.start_time">{{ formatTime(entry.start_time) }}</time> –
                <time :datetime="entry.end_time">{{ formatTime(entry.end_time) }}</time>
              </p>
              <div class="entry-detail">
                <p class="entry-title">{{ duties.has(entry) ? entry.subject.replace(/ · Adviser supervision$/, '') : entry.subject }}</p>
                <p class="entry-section">{{ entry.section }}<template v-if="entry.strand"> · {{ entry.strand }}</template></p>
              </div>
              <p class="entry-room">{{ entry.room ?? "Room to be assigned" }}</p>
              <span class="entry-type">{{ duties.has(entry) ? 'Adviser duty' : entry.is_fixed ? 'Fixed lab class' : 'Class' }}</span>
            </li>
          </ul>
        </section>
      </div>
      <p class="muted note">This schedule is view-only. Contact the Academic Coordinator about changes.</p>
    </template>
  </section>
</template>

<style scoped>
.schedule-panel {
  container: teacher-schedule / inline-size;
  display: grid;
  gap: 1rem;
  margin-top: 2rem;
}
.schedule-heading h2 {
  margin: 0 0 .4rem;
  font-size: clamp(1.85rem, 4vw, 2.55rem);
  letter-spacing: -.04em;
}
.schedule-heading .muted { font-size: .925rem; overflow-wrap: anywhere; }
.muted { margin: 0; color: var(--muted); }
.state { display: grid; gap: .5rem; justify-items: center; margin: 0; padding: 1.5rem; border: 1px dashed var(--line); border-radius: .75rem; text-align: center; }
.state p { margin: 0; }
.error { color: var(--red-700); font-weight: 700; }
.schedule-summary {
  display: flex;
  flex-wrap: wrap;
  gap: .45rem .65rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.schedule-summary li {
  display: flex;
  align-items: center;
  gap: .45rem;
  padding: .4rem .75rem;
  border: 1px solid var(--line);
  border-radius: .5rem;
  background: var(--white);
  color: var(--muted);
  font-size: .875rem;
}
.schedule-summary strong, .schedule-summary svg { color: var(--red-800); }
.view-picker { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
.view-picker legend { margin-bottom: .35rem; padding: 0; font-size: .875rem; font-weight: 700; }
.view-options { display: flex; flex-wrap: wrap; gap: .35rem; }
.view-option { position: relative; cursor: pointer; }
.view-option input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  clip-path: inset(50%);
}
.view-option span {
  display: grid;
  place-items: center;
  min-width: 2.75rem;
  min-height: 2.75rem;
  padding: .4rem .75rem;
  border: 1px solid var(--line);
  border-radius: .5rem;
  background: var(--white);
  color: var(--red-900);
  font-size: .875rem;
  font-weight: 700;
}
.view-option:hover span { background: var(--cream-100); }
.view-option input:checked + span { border-color: var(--red-800); background: var(--red-800); color: white; }
.view-option input:focus-visible + span { outline: 2px solid var(--red-800); outline-offset: 2px; }
.schedule-days {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
  gap: .75rem;
}
.schedule-days.agenda { grid-template-columns: minmax(0, 1fr); }
.day {
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: .75rem;
  background: var(--white);
}
.day.today { border-color: var(--gold-500); }
.day-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: .4rem;
  min-block-size: 3rem;
  padding: .75rem;
  border-bottom: 1px solid var(--line);
  border-radius: .7rem .7rem 0 0;
  background: #faf7f4;
}
.day.today .day-heading { background: var(--cream-100); }
.day-heading h3 { margin: 0; color: var(--red-900); font-size: 1rem; }
.today-badge, .entry-type {
  width: fit-content;
  padding: .12rem .45rem;
  border-radius: .25rem;
  font-size: .8125rem;
  font-weight: 700;
  line-height: 1.35;
}
.today-badge { background: var(--gold-300); color: var(--red-950); }
.day-entries { display: grid; gap: .45rem; margin: 0; padding: .55rem; list-style: none; }
.schedule-entry {
  display: grid;
  gap: .1rem;
  min-width: 0;
  padding: .45rem .65rem;
  border-inline-start: 3px solid var(--red-700);
  border-radius: .35rem;
  background: #fdf1ee;
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.schedule-entry.duty { border-color: #3e7361; background: #eef6f1; }
.schedule-entry p { margin: 0; line-height: inherit; }
.entry-time { font-size: .875rem; font-weight: 700; font-variant-numeric: tabular-nums; }
.entry-time time { white-space: nowrap; }
.entry-title { font-size: 1rem; font-weight: 750; }
.entry-section, .entry-room, .no-entries { color: var(--muted); font-size: .875rem; }
.entry-type { margin-top: .15rem; background: #f7dfd9; color: var(--red-900); }
.duty .entry-type { background: #dbece2; color: #234e40; }
.no-entries { margin: 0; padding: 1rem .75rem; }
.note { font-size: .875rem; }

@container teacher-schedule (max-width: 29rem) {
  .view-option { flex: 1 0 2.75rem; }
  .view-option:first-child { flex-basis: 100%; }
  .view-option span { padding-inline: .25rem; }
}

@container teacher-schedule (min-width: 39rem) {
  .agenda .day-heading { padding-inline: 1rem; }
  .agenda .schedule-entry {
    grid-template-columns: minmax(8rem, 10rem) minmax(9rem, 2fr) minmax(6rem, 1fr) minmax(6.5rem, auto);
    align-items: center;
    gap: .75rem;
    padding: .65rem .75rem;
  }
  .agenda .entry-type { margin: 0; justify-self: end; }
}

@container teacher-schedule (min-width: 60rem) {
  .schedule-days:not(.agenda) { grid-template-columns: repeat(var(--day-count), minmax(0, 1fr)); }
}
</style>
