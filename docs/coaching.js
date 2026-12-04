const calendarDate = day => new Date(`${day}T12:00:00Z`);
export const minuteOfDay = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function clock(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const time = Object.fromEntries(parts.map(({type, value}) => [type, value]));
  return {day: `${time.year}-${time.month}-${time.day}`, minutes: Number(time.hour) * 60 + Number(time.minute)};
}

export function isRestDay(day, preferences, plan) {
  return preferences.rest_days.includes(calendarDate(day).getUTCDay()) || Boolean(plan?.is_rest);
}

export function workoutPlan(preferences, plan) {
  return {
    activity: plan?.activity ?? preferences.activities[0],
    plan_time: plan?.plan_time ?? preferences.plan_time,
    minutes: plan?.minutes ?? Math.max(30, preferences.minimum_minutes),
  };
}

export function qualifies(workout, preferences) {
  return preferences.activities.includes(workout.activity) && workout.minutes >= preferences.minimum_minutes;
}

export function summarizeWeek({now, preferences, workouts, plans, offset = 0}) {
  const monday = calendarDate(now.day);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) + offset * 7);
  const planned = new Map(plans.map(plan => [plan.day, plan]));
  const completed = new Set(workouts.filter(workout => qualifies(workout, preferences)).map(workout => workout.day));
  const days = Array.from({length: 7}, (_, i) => {
    const date = new Date(monday);
    date.setUTCDate(date.getUTCDate() + i);
    const day = date.toISOString().slice(0, 10);
    const row = planned.get(day);
    let status = 'pending';
    if (completed.has(day)) status = 'done';
    else if (isRestDay(day, preferences, row)) status = 'rest';
    else if (day < now.day) status = 'missed';
    else if (day === now.day) {
      const plan = workoutPlan(preferences, row);
      const snooze = row?.snooze_until ? clock(new Date(row.snooze_until), preferences.timezone) : null;
      const start = Math.max(minuteOfDay(plan.plan_time), snooze?.day === day ? snooze.minutes : 0);
      const end = Math.min(start + plan.minutes, minuteOfDay(preferences.bedtime));
      if (now.minutes >= end) status = 'missed';
    }
    return {day, row, status};
  });
  const count = days.filter(({status}) => status === 'done').length;
  const open = days.filter(({status}) => status === 'pending').length;
  const weekDates = new Set(days.map(({day}) => day));
  return {
    days, count, open,
    goalMet: count >= preferences.goal,
    missed: days.filter(({status}) => status === 'missed').length,
    needed: Math.max(0, preferences.goal - count),
    minutes: workouts.filter(workout => weekDates.has(workout.day)).reduce((sum, workout) => sum + workout.minutes, 0),
    snoozes: days.reduce((sum, {row}) => sum + (row?.snoozes ?? 0), 0),
    reschedules: days.reduce((sum, {row}) => sum + (row?.reschedules ?? 0), 0),
    alternatives: days.filter(({row, status}) => row?.is_alternative && status === 'done').length,
  };
}
