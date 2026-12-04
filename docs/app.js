import { projectUrl, publishableKey, pushPublicKey } from './config.js';
import { lines, cat } from './mascot.js?v=2';
import { clock, isRestDay, minuteOfDay, qualifies, summarizeWeek, workoutPlan } from './coaching.js';

const db = window.supabase.createClient(projectUrl, publishableKey, {
  auth: {detectSessionInUrl: false, storageKey: 'purr-pressure-session'},
});
const screen = document.querySelector('#screen');
const nav = document.querySelector('#nav');
const toast = document.querySelector('#toast');
const activities = ['Walking', 'Cycling', 'Strength training'];
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const tabs = ['Home', 'Activity', 'Weekly Roast', 'Settings'];
const fragment = new URLSearchParams(location.hash.slice(1));
let invite = fragment.get('invite');
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
let user, prefs, workouts = [], plans = [];
let currentTab = 'Home';
let toastTimer, snoozeTimer, installPrompt;
let busy = false;

const worker = 'serviceWorker' in navigator
  ? navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).catch(() => null)
  : Promise.resolve(null);

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  if (currentTab === 'Settings' && prefs) render();
});

function html(value) {
  return String(value).replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
}

function notify(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 5500);
}

function check(result) {
  if (result.error) throw result.error;
  return result.data;
}

const localNow = () => clock(new Date(), prefs.timezone);
const timeLabel = time => time.slice(0, 5);
const planRow = day => plans.find(plan => plan.day === day);
const rest = day => isRestDay(day, prefs, planRow(day));
const done = day => workouts.some(workout => workout.day === day && qualifies(workout, prefs));
const todayPlan = day => workoutPlan(prefs, planRow(day));
const snoozeTarget = () => new Date(Math.ceil(Date.now() / 60000 + 30) * 60000);

function week(now, offset = 0) {
  return summarizeWeek({now, preferences: prefs, workouts, plans, offset});
}

function canSnooze(now, target) {
  const then = clock(target, prefs.timezone);
  return then.day === now.day && then.minutes >= minuteOfDay(prefs.wake_time) && then.minutes < minuteOfDay(prefs.bedtime);
}

function displayWeek(weekData, today) {
  return `<div class="days">${weekData.days.map(({day, status}, i) => {
    const display = weekData.goalMet && status === 'pending' ? 'optional' : status;
    const label = weekdays[(i + 1) % 7];
    const hints = {done: 'Workout complete', rest: 'Rest day', missed: 'Workout missed', pending: 'Workout pending', optional: 'Optional workout'};
    const symbol = {done: '✓', rest: '–', missed: '×'}[display] ?? Number(day.slice(-2));
    return `<div class="day ${display} ${day === today ? 'today' : ''}" aria-label="${label} ${Number(day.slice(-2))}, ${hints[display]}">${label}<b>${symbol}</b></div>`;
  }).join('')}</div>`;
}

function mood(now, plan, stats, snoozed) {
  if (stats.goalMet) return 'goal';
  if (done(now.day)) return 'done';
  if (rest(now.day)) return 'rest';
  if (prefs.paused) return 'paused';
  if (snoozed) return 'snoozed';
  const minutesLate = now.minutes - minuteOfDay(plan.plan_time);
  if (minutesLate < 0) return 'morning';
  if (minutesLate < prefs.reminder_interval) return 'due';
  return minutesLate >= prefs.reminder_interval * 3 && prefs.intensity >= 6 ? 'veryLate' : 'late';
}

function choice(options, selected) {
  return options.map(option => `<option${option === selected ? ' selected' : ''}>${option}</option>`).join('');
}

function home(now, plan, stats) {
  const row = planRow(now.day);
  const resting = rest(now.day);
  const complete = done(now.day);
  const snooze = new Date(row?.snooze_until ?? 0);
  const snoozed = !stats.goalMet && !complete && !resting && !prefs.paused && snooze.getTime() > Date.now();
  const feeling = mood(now, plan, stats, snoozed);
  const status = complete ? 'Complete' : resting ? 'Rest day' : stats.goalMet ? 'Goal met' : prefs.paused ? 'Reminders paused' : snoozed ? 'Snoozed' : 'Pending';
  const message = lines(feeling, prefs, now.minutes + Number(now.day.slice(-2)));
  const name = prefs.display_name ? `Hey, ${html(prefs.display_name)}.` : 'Your trainer has thoughts.';
  const exercise = {Walking: 'walk', Cycling: 'ride', 'Strength training': 'strength session'}[plan.activity];
  const log = resting || complete ? `<button data-tab="Activity">${complete ? 'Log another workout' : 'Log an optional workout'}</button>` :
    `<button data-action="quick-log" data-day="${now.day}">Log ${plan.minutes}-min ${exercise}</button><button class="secondary" data-tab="Activity">Edit &amp; log</button>`;
  const snoozeLabel = snoozed ? new Intl.DateTimeFormat('en', {timeZone: prefs.timezone, hour: 'numeric', minute: '2-digit'}).format(snooze) : '';
  const canNudge = !complete && !resting && !stats.goalMet && !prefs.paused && !snoozed && canSnooze(now, snoozeTarget());
  const canShorten = !resting && !complete && plan.minutes > prefs.minimum_minutes;
  return `<section class="hero"><small>Mr. Meow-scles</small>${cat(['done','rest','paused','goal'].includes(feeling))}<small>${name}</small><p>${html(message)}</p></section>
    <section class="card"><div class="heading-row"><h2>Today's plan</h2><span class="pill">${status}</span></div>
    ${resting ? '<p>Take the day to recover. Any workout you log still counts if it qualifies.</p>' : `<p><b>${html(plan.activity)}</b> · ${timeLabel(plan.plan_time)} · ${plan.minutes} min</p>`}
    <div class="row">${log}</div>
    ${snoozed ? `<p class="muted">Next nudge at <b><time datetime="${snooze.toISOString()}">${html(snoozeLabel)}</time></b></p>` : ''}
    <div class="plan-actions">
      ${canShorten ? `<button class="secondary" data-action="shorten">Switch to ${prefs.minimum_minutes} min</button>` : ''}
      ${canNudge ? '<button class="secondary" data-action="snooze">Snooze 30 min</button>' : ''}
      ${row?.is_rest ? '<button class="secondary" data-action="resume-today">Resume today’s plan</button>' : !resting && !complete ? '<button class="secondary" data-action="rest-today">Rest today</button>' : ''}
    </div>
    <details><summary>Change today's plan</summary><form data-form="plan">
    <label>Activity<select name="activity">${choice(activities, plan.activity)}</select></label>
    <div class="row"><label>Time<input name="time" type="time" value="${timeLabel(plan.plan_time)}" required></label>
    <label>Minutes<input name="minutes" type="number" min="${prefs.minimum_minutes}" max="600" value="${Math.max(plan.minutes, prefs.minimum_minutes)}" required></label></div>
    <div class="row"><button class="secondary">Save plan</button></div></form></details></section>
    <section class="card"><div class="heading-row"><h2>This week</h2><b>${stats.count}/${prefs.goal} days</b></div>${displayWeek(stats, now.day)}</section>`;
}

function activity(day, plan) {
  return `<section class="card"><h2>Log a workout</h2><form data-form="workout">
    <label>Activity<select name="activity">${choice(activities, plan.activity)}</select></label>
    <label>Duration (minutes)<input name="minutes" type="number" min="1" max="600" value="${plan.minutes}" required></label>
    <label>Date<input name="day" type="date" value="${day}" max="${day}" required></label>
    <label>Notes (optional)<textarea name="notes" rows="2" maxlength="300" placeholder="Evidence of actual effort"></textarea></label>
    <button class="wide">Log workout</button></form><p class="muted">One qualifying workout of at least ${prefs.minimum_minutes} minutes completes the day.</p></section>
    <section class="card"><h2>Evidence locker</h2>${workouts.length ? workouts.map(workout => `<article class="workout"><div><b>${html(workout.activity)} · ${workout.minutes} min</b><small>${html(workout.day)}${qualifies(workout, prefs) ? ' · Qualifies' : ''}</small>${workout.notes ? `<p>${html(workout.notes)}</p>` : ''}</div><button class="danger" data-action="delete" data-id="${workout.id}" aria-label="Delete ${html(workout.activity)} workout from ${html(workout.day)}">Delete</button></article>`).join('') : '<p>No workouts yet. The evidence locker is suspiciously empty.</p>'}</section>`;
}

function roast(now, stats) {
  const verdict = stats.goalMet ? 'goal' : !stats.missed ? 'onPace' : stats.open ? 'missed' : 'lastWindow';
  const last = week(now, -1);
  const remaining = `${stats.needed} workout ${stats.needed === 1 ? 'day' : 'days'} to go`;
  const open = `${stats.open} planned ${stats.open === 1 ? 'day still open' : 'days still open'}`;
  const next = stats.goalMet ? 'Goal met. Extra workouts are optional and goal reminders are off until Monday.' : `${remaining} · ${open}.`;
  return `<section class="hero"><small>The weekly roast</small>${cat(stats.goalMet)}<p>${html(lines(verdict, prefs, 0))}</p></section>
    <section class="card"><h2>This week so far</h2>${displayWeek(stats, now.day)}<div class="row metrics"><div><b>${stats.count}/${prefs.goal}</b><small>Workout days</small></div><div><b>${stats.minutes}</b><small>Active minutes</small></div><div><b>${stats.snoozes}</b><small>Snoozes</small></div></div>
    <p>${stats.reschedules} reschedules · ${stats.alternatives} completed alternatives</p><b>${stats.goalMet ? 'Goal met' : 'Next move'}</b><p>${next}</p></section>
    <section class="card"><h2>Last week</h2>${displayWeek(last, now.day)}<p>${last.count} workout days · ${last.minutes} minutes</p></section>`;
}

const selected = enabled => enabled ? ' checked' : '';
function settings() {
  return `<section class="card"><h2>Cat management</h2><form data-form="settings">
    <label>Display name <small>(optional)</small><input name="name" maxlength="40" value="${html(prefs.display_name)}" autocomplete="given-name"></label>
    <div class="row"><label>Weekly goal<input name="goal" type="number" min="1" max="7" value="${prefs.goal}" required></label><label>Minimum minutes<input name="minimum" type="number" min="1" max="180" value="${prefs.minimum_minutes}" required></label></div>
    <fieldset><legend>Qualifying activities</legend>${activities.map(a => `<label class="check"><input type="checkbox" name="activity" value="${a}"${selected(prefs.activities.includes(a))}> ${a}</label>`).join('')}</fieldset>
    <fieldset><legend>Rest days</legend>${weekdays.map((d, i) => `<label class="check"><input type="checkbox" name="rest" value="${i}"${selected(prefs.rest_days.includes(i))}> ${d}</label>`).join('')}</fieldset>
    <label>Time zone<input name="timezone" value="${html(prefs.timezone)}" required maxlength="70" list="zones" autocapitalize="off" spellcheck="false"></label>
    <datalist id="zones">${(Intl.supportedValuesOf?.('timeZone') ?? []).map(zone => `<option value="${html(zone)}">`).join('')}<option value="UTC"></datalist>
    <div class="row"><label>Wake time<input name="wake" type="time" value="${timeLabel(prefs.wake_time)}" required></label><label>Bedtime<input name="bed" type="time" value="${timeLabel(prefs.bedtime)}" required></label></div>
    <label>Default workout time<input name="start" type="time" value="${timeLabel(prefs.plan_time)}" required></label>
    <div class="row"><label>Reminder interval (min)<input name="interval" type="number" min="15" max="180" value="${prefs.reminder_interval}" required></label><label>Sarcasm (1–10)<input name="intensity" type="number" min="1" max="10" value="${prefs.intensity}" required></label></div>
    <label class="check"><input name="profanity" type="checkbox"${selected(prefs.profanity)}> Allow profanity</label>
    <label class="check"><input name="private" type="checkbox"${selected(prefs.private_notifications)}> Keep reminder text private on the lock screen</label>
    <label class="check"><input name="paused" type="checkbox"${selected(prefs.paused)}> Pause reminders (recovery or vacation)</label>
    <button class="wide">Save settings</button></form></section>
    <section class="card"><h2>Install on your phone</h2><p>On iPhone, open in Safari, choose Share, then Add to Home Screen. Open Purr Pressure from its icon before enabling reminders. Android users can install from their browser menu.</p>${installPrompt ? '<button data-action="install">Install Purr Pressure</button>' : ''}</section>
    <section class="card"><h2>Reminders</h2><p>Up to three randomized nudges around your planned workout. Snooze schedules a nudge in 30 minutes. Nudges stop on rest days, after a qualifying workout, or once you meet your weekly goal.</p><div class="row"><button data-action="enable">Enable on this device</button><button class="secondary" data-action="test">Send a test</button></div><button class="text-button" data-action="disable">Turn off on this device</button></section>
    <section class="card"><h2>Account</h2><p>Your workout history and preferences sync privately across devices.</p><button class="secondary" data-action="logout">Sign out</button></section>`;
}

function render() {
  if (!prefs) return;
  clearTimeout(snoozeTimer);
  const now = localNow();
  const plan = todayPlan(now.day);
  const stats = week(now);
  const views = {Home: () => home(now, plan, stats), Activity: () => activity(now.day, plan), 'Weekly Roast': () => roast(now, stats), Settings: settings};
  screen.innerHTML = views[currentTab]();
  nav.innerHTML = tabs.map(tab => `<button data-tab="${tab}"${currentTab === tab ? ' aria-current="page"' : ''}>${tab}</button>`).join('');
  nav.hidden = false;
  const untilSnoozeEnds = new Date(planRow(now.day)?.snooze_until ?? 0).getTime() - Date.now();
  if (currentTab === 'Home' && untilSnoozeEnds > 0) {
    snoozeTimer = setTimeout(refreshHome, untilSnoozeEnds + 50);
  }
}

function refreshHome() {
  if (currentTab === 'Home' && prefs && !busy && !screen.querySelector('details[open]')) render();
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshHome();
});

function authView(message = '', mode = invite ? 'invite' : 'login') {
  nav.hidden = true;
  const setup = mode !== 'login';
  const notice = message ? `<p class="notice" role="alert">${html(message)}</p>` : '';
  screen.innerHTML = `<section class="hero auth-hero"><small>Mr. Meow-scles</small>${cat(false)}<p>Appointment with a cat who takes attendance.</p></section>
    <section class="card auth-card"><h2>${setup ? 'Set your password' : 'Sign in'}</h2>${notice}
    <p>${setup ? 'Choose a password with at least 12 characters.' : 'Purr Pressure is invitation only.'}</p>
    <form data-form="${setup ? 'invite' : 'login'}">
    ${setup ? '' : '<label>Email<input name="email" type="email" autocomplete="username" required></label>'}
    <label>Password<input name="password" type="password" minlength="${setup ? '12' : '1'}" maxlength="72" autocomplete="${setup ? 'new-password' : 'current-password'}" required></label>
    ${setup ? '<label>Confirm password<input name="confirm" type="password" minlength="12" maxlength="72" autocomplete="new-password" required></label>' : ''}
    <button class="wide">${setup ? 'Accept invitation' : 'Sign in'}</button></form></section>`;
}

async function reload() {
  const [profile, history, schedule] = await Promise.all([
    db.from('purr_preferences').select('*').maybeSingle(),
    loadWorkouts(),
    db.from('purr_plans').select('*').order('day', {ascending: false}).limit(150),
  ]);
  prefs = check(profile);
  workouts = history;
  plans = check(schedule);
  if (prefs) return;
  const member = check(await db.from('purr_members').select('user_id').maybeSingle());
  if (!member) throw new Error('This account does not have a Purr Pressure invitation.');
  check(await db.from('purr_preferences').upsert({user_id: user.id, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York'}, {ignoreDuplicates: true}));
  prefs = check(await db.from('purr_preferences').select('*').single());
}

async function loadWorkouts() {
  const records = [];
  const batchSize = 500;
  let batch;
  do {
    batch = check(await db.from('purr_workouts').select('*').order('day', {ascending: false}).order('id')
      .range(records.length, records.length + batchSize - 1));
    records.push(...batch);
  } while (batch.length === batchSize);
  return records;
}

async function enter() {
  user = check(await db.auth.getUser()).user;
  if (!user) throw new Error('Sign in again to continue.');
  if (user.app_metadata?.provider === 'email' && !user.email_confirmed_at) throw new Error('This account still needs an invitation.');
  await reload();
  currentTab = 'Home';
  render();
}

async function accept(form) {
  const password = form.get('password');
  if (password !== form.get('confirm')) throw new Error('The passwords do not match.');
  if (new TextEncoder().encode(password).length > 72) throw new Error('Use a password of at most 72 bytes.');
  if (invite) {
    const result = await db.auth.verifyOtp({type: 'invite', token_hash: invite});
    if (result.error) throw new Error('This invitation has expired or was already used. Ask for a new invite or sign in.');
    invite = null;
  }
  check(await db.auth.updateUser({password}));
  await enter();
}

async function writePlan(values) {
  const day = localNow().day;
  check(await db.from('purr_plans').upsert({user_id: user.id, day, ...values}));
  await reload();
  render();
}

async function logWorkout({day, activity, minutes, notes = ''}) {
  const now = localNow();
  if (day > now.day) throw new Error('A future workout is still a plan.');
  const wasMet = week(now).goalMet;
  const result = await db.from('purr_workouts').insert({day, activity, minutes, notes});
  if (result.error?.code === '23505') throw new Error('That identical workout is already logged.');
  check(result);
  await reload();
  currentTab = 'Home';
  render();
  const newGoal = !wasMet && week(now).goalMet;
  notify(newGoal ? lines('goal', prefs, workouts.length) : done(day) ? lines('done', prefs, workouts.length) : 'Workout logged. The daily minimum still awaits.');
}

async function saveSettings(form) {
  const days = form.getAll('rest').map(Number);
  const qualifyingActivities = form.getAll('activity');
  const timezone = form.get('timezone').trim();
  try { new Intl.DateTimeFormat('en', {timeZone: timezone}); } catch { throw new Error('Choose a valid time zone, such as America/New_York.'); }
  if (!qualifyingActivities.length || days.length + Number(form.get('goal')) > 7) throw new Error('Choose a qualifying activity and enough non-rest days to meet your goal.');
  if (form.get('wake') > form.get('start') || form.get('start') >= form.get('bed')) throw new Error('The workout time must be between wake time and bedtime.');
  check(await db.from('purr_preferences').update({
    display_name: form.get('name').trim(), goal: Number(form.get('goal')), minimum_minutes: Number(form.get('minimum')),
    rest_days: days, activities: qualifyingActivities, timezone,
    wake_time: form.get('wake'), bedtime: form.get('bed'), plan_time: form.get('start'),
    reminder_interval: Number(form.get('interval')), intensity: Number(form.get('intensity')),
    profanity: form.has('profanity'), private_notifications: form.has('private'), paused: form.has('paused'),
  }).eq('user_id', user.id));
  await reload();
  render();
  notify('Preferences saved. I will judge accordingly.');
}

const submit = {
  login: async form => {
    const result = await db.auth.signInWithPassword({email: form.get('email').trim(), password: form.get('password')});
    if (result.error) throw new Error('Sign-in failed. Check your email and password and try again.');
    await enter();
  },
  invite: accept,
  settings: saveSettings,
  plan: async form => {
    const day = localNow().day;
    const previous = planRow(day);
    const time = form.get('time');
    if (time < timeLabel(prefs.wake_time) || time >= timeLabel(prefs.bedtime)) throw new Error('Pick a workout time within waking hours.');
    const moved = time !== timeLabel(todayPlan(day).plan_time);
    await writePlan({activity: form.get('activity'), plan_time: time, minutes: Number(form.get('minutes')), snooze_until: null, is_alternative: false, reschedules: (previous?.reschedules ?? 0) + Number(moved)});
    notify('A plan. Revolutionary.');
  },
  workout: form => logWorkout({day: form.get('day'), activity: form.get('activity'), minutes: Number(form.get('minutes')), notes: form.get('notes').trim()}),
};

async function push(action) {
  if (!('PushManager' in window) || !('Notification' in window)) throw new Error('On iPhone, install from Safari and open the Home Screen app to enable reminders.');
  if (action === 'enable' && await Notification.requestPermission() !== 'granted') throw new Error('Allow notifications in your browser or device settings first.');
  const registration = await worker;
  if (!registration) throw new Error('This browser could not start the reminder service.');
  let subscription = await registration.pushManager.getSubscription();
  if (action === 'enable') {
    subscription ??= await registration.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: pushPublicKey});
    const {endpoint, keys} = subscription.toJSON();
    check(await db.from('purr_push_devices').upsert({user_id: user.id, endpoint, p256dh: keys.p256dh, auth_key: keys.auth}));
    notify('Reminders enabled for this device.');
  } else if (action === 'test') {
    if (!subscription) throw new Error('Enable reminders on this device first.');
    check(await db.functions.invoke('purr-reminders', {body: {endpoint: subscription.endpoint}}));
    notify('Test reminder sent to this device.');
  } else if (subscription) {
    check(await db.from('purr_push_devices').delete().eq('user_id', user.id).eq('endpoint', subscription.endpoint));
    await subscription.unsubscribe();
    notify('Reminders turned off for this device.');
  } else {
    notify('Reminders are already off for this device.');
  }
}

function resetSessionView() {
  clearTimeout(snoozeTimer);
  user = prefs = null;
  workouts = [];
  plans = [];
  invite = null;
  authView();
}

const actions = {
  enable: () => push('enable'), test: () => push('test'), disable: () => push('disable'),
  install: async () => { await installPrompt?.prompt(); installPrompt = null; render(); },
  logout: async () => {
    const subscription = await (await worker)?.pushManager?.getSubscription();
    if (subscription) await push('disable');
    check(await db.auth.signOut({scope: 'local'}));
    resetSessionView();
  },
  'quick-log': async button => {
    const {day} = localNow();
    if (button.dataset.day !== day) {
      render();
      throw new Error('It’s a new day. Check today’s plan before logging.');
    }
    const {activity, minutes} = todayPlan(day);
    await logWorkout({day, activity, minutes});
  },
  snooze: async () => {
    const now = localNow();
    const {day} = now;
    const target = snoozeTarget();
    if (!canSnooze(now, target)) throw new Error('That nudge would fall outside your reminder hours.');
    if (rest(day) || done(day) || prefs.paused || week(now).goalMet) return;
    await writePlan({snoozes: (planRow(day)?.snoozes ?? 0) + 1, snooze_until: target.toISOString()});
    notify(lines('snooze', prefs, planRow(day).snoozes - 1));
  },
  shorten: async () => {
    const plan = todayPlan(localNow().day);
    await writePlan({...plan, minutes: prefs.minimum_minutes, is_alternative: true});
    notify('Fine. A smaller workout is still a workout.');
  },
  'rest-today': async () => {
    await writePlan({is_rest: true, snooze_until: null});
    notify('Rest day. The cat is officially off duty.');
  },
  'resume-today': async () => {
    await writePlan({is_rest: false});
    notify('Today is back on the calendar.');
  },
  delete: async button => {
    if (!confirm('Delete this workout from your private history?')) return;
    check(await db.from('purr_workouts').delete().eq('id', button.dataset.id));
    await reload();
    render();
    notify('Workout deleted.');
  },
};

async function run(button, callback, errorHandler = notify) {
  if (busy) return;
  busy = true;
  if (button) button.disabled = true;
  try { await callback(); } catch (error) {
    errorHandler(error instanceof Error ? error.message : 'The request failed. Check your connection and try again.');
  } finally {
    busy = false;
    if (button) button.disabled = false;
  }
}

document.addEventListener('submit', event => {
  const name = event.target.dataset.form;
  if (!submit[name]) return;
  event.preventDefault();
  const form = new FormData(event.target);
  run(event.submitter, () => submit[name](form));
});

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || busy) return;
  if (tabs.includes(button.dataset.tab)) {
    currentTab = button.dataset.tab;
    render();
    window.scrollTo(0, 0);
    (button.closest('nav') ? nav.querySelector('[aria-current]') : screen.querySelector('input, select'))?.focus({preventScroll: true});
  }
  if (actions[button.dataset.action]) run(button, () => actions[button.dataset.action](button));
});

db.auth.onAuthStateChange(event => {
  if (event === 'SIGNED_OUT' && user) queueMicrotask(resetSessionView);
});

if (invite && /^[A-Za-z0-9_-]{30,128}$/.test(invite)) authView();
else {
  invite = null;
  const {data} = await db.auth.getSession();
  if (data.session) await run(null, enter, message => authView(message));
  else authView(fragment.has('invite') ? 'The invitation link is incomplete.' : '');
}
