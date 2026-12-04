const quotes = {
  morning: ['Choose a workout. Your calendar is not a decorative object.', 'Good morning. Time to make a plan you might actually follow.'],
  due: ['Get your ass moving. We have discussed this.', 'Put your shoes on. This is not a committee decision.'],
  late: ['Your excuses are getting more exercise than you are.', 'Are your legs waiting for a software update?', 'You had one job. Unfortunately, it involved standing up.'],
  veryLate: ['I lick my own ass. How am I the responsible one here?', 'Your ambitious plans and questionable execution are a spectacular shitshow.', 'At this point your couch should be paying you a salary.'],
  done: ['Well, shit. You actually did it.', 'Workout complete. Devastating news for your excuses.', 'Fine. I am reluctantly impressed.'],
  rest: ['Enjoy your legally sanctioned laziness.', 'Rest day. Finally, a schedule I can personally endorse.'],
  paused: ['The cat is off duty. Take care of yourself.'],
  snooze: ['Sure. Because you have been so incredibly busy.', 'Oh, we are negotiating with a cat now?', 'Pressing snooze is your most consistent form of exercise.'],
  snoozed: ['The prosecution has granted a brief recess.'],
  goal: ['Goal met. I had a whole speech prepared about your excuses.', 'Well, shit. You actually hit your goal. This is inconvenient for my brand.'],
  onPace: ['The week is still in play. I will withhold judgment. Briefly.'],
  missed: ['A workout window came and went. The next one is still on the calendar.'],
  lastWindow: ['The scheduled windows are all closed. I will be reviewing your calendar with great interest.'],
};
const softer = {shitshow:'circus', shit:'wow', ass:'butt'};

export function lines(mood, preferences, seed) {
  const options = quotes[mood];
  const line = options[Math.abs(seed) % options.length];
  return preferences.profanity ? line : line.replace(/\b(shitshow|shit|ass)\b/gi, word => softer[word.toLowerCase()]);
}

export function cat(happy) {
  const eyes = happy
    ? '<path d="M62 86q12 -13 24 0 M124 86q12 -13 24 0" fill="none" stroke="#2a2030" stroke-width="5" stroke-linecap="round"/>'
    : '<path d="M59 77l30 8 M121 85l30 -8" fill="none" stroke="#2a2030" stroke-width="5" stroke-linecap="round"/><ellipse cx="75" cy="89" rx="5" ry="8" fill="#2a2030"/><ellipse cx="135" cy="89" rx="5" ry="8" fill="#2a2030"/>';
  return `<svg class="cat" viewBox="0 0 210 160" role="img" aria-label="Mr. Meow-scles"><ellipse cx="105" cy="139" rx="83" ry="10" fill="#322074"/><path d="M48 79 L35 13 Q38 4 51 14 L78 40 M132 40 L164 13 Q176 4 176 18 L162 82" fill="#f59a43" stroke="#2a2030" stroke-width="5" stroke-linejoin="round"/><path d="M46 25 L53 58 L70 43 M145 43 L165 25 L157 59" fill="#ffb3a9"/><ellipse cx="105" cy="92" rx="72" ry="55" fill="#f9a64b" stroke="#2a2030" stroke-width="5"/><path d="M91 38l5 17m10-18v18m11-17l-4 17" stroke="#b96025" stroke-width="6" stroke-linecap="round"/><ellipse cx="105" cy="117" rx="36" ry="20" fill="#ffe5bd"/>${eyes}<path d="M98 105q7 -6 14 0l-7 7z" fill="#693941"/><path d="M105 111v5q-8 8-15 2 M105 116q8 8 15 2" fill="none" stroke="#2a2030" stroke-width="2.5" stroke-linecap="round"/><path d="M45 105l-21 -5m23 13l-22 4m140 -12l21 -5m-23 13l22 4" stroke="#2a2030" stroke-width="2.5" stroke-linecap="round"/></svg>`;
}
