// My profile: theme and avatar settings, and the mission activity calendar
// (also used by Team activity).
import { $ } from '../core/dom.js';
import { applyTheme, storedTheme } from '../core/theme.js';
import { personHandle } from '../core/labels.js';

const presets = [
  ['initials', 'Initials'],
  ['software', 'Software', '/avatars/software.png'],
  ['avionics', 'Avionics', '/avatars/avionics.png'],
  ['takshaon', 'Takshaon', '/avatars/takshaon.png'],
];
const defaultPreferences = { theme: 'system', avatar: 'initials' };
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'short' });
const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });
const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const dateKey = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
  .map((part) => String(part).padStart(2, '0')).join('-');

function displayName(user) {
  return user.full_name || user.full_name_display || user.username;
}

function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase();
}

function showAvatar(element, key, name) {
  const [id, , logo] = presets.find(([id]) => id === key) || presets[0];
  element.dataset.avatar = id;
  if (logo) {
    const image = document.createElement('img');
    image.src = logo;
    image.alt = '';
    element.replaceChildren(image);
  } else {
    element.textContent = initials(name);
  }
}

export function createProfile({ node, request, message, handleFailure }) {
  let user;
  let preferences = defaultPreferences;
  let preferenceLoad;
  let activityLoad;
  let activityMode;
  let projectId;
  let events = [];
  let selectedDay;
  let itemLimit = 15;

  function renderPreferences() {
    if (!user) return;
    applyTheme(preferences.theme);
    const name = displayName(user);
    for (const id of ['avatar', 'profile-avatar']) {
      showAvatar($(id), preferences.avatar, name);
    }
    $('theme-choice').value = preferences.theme;
    for (const radio of $('avatar-choices').querySelectorAll('input')) {
      radio.checked = radio.value === preferences.avatar;
    }
  }

  function setUser(nextUser) {
    preferenceLoad?.abort();
    stopActivity();
    user = nextUser;
    // Until the saved settings load, keep the theme this browser last used.
    preferences = { ...defaultPreferences, theme: storedTheme() };
    renderPreferences();
    if (!user) return;
    $('profile-name').textContent = displayName(user);
    $('profile-handle').textContent = personHandle(user);
    $('avatar-choices').replaceChildren(...presets.map(([key, label]) => {
      const option = node('label', 'avatar-option');
      const radio = node('input', 'sr-only');
      Object.assign(radio, { type: 'radio', name: 'avatar', value: key });
      const sample = node('span', 'avatar');
      showAvatar(sample, key, displayName(user));
      sample.setAttribute('aria-hidden', 'true');
      option.append(radio, sample, node('span', '', label));
      return option;
    }));
    renderPreferences();
    const load = new AbortController();
    preferenceLoad = load;
    $('settings-save').disabled = true;
    message($('settings-message'), '');
    request('/api/profile/preferences', { signal: load.signal }).then(({ data }) => {
      if (load.signal.aborted) return;
      preferences = data.saved === false ? { ...data, theme: storedTheme() } : data;
      renderPreferences();
    }).catch((error) => {
      if (!load.signal.aborted) handleFailure(error, 'settings-message');
    }).finally(() => {
      if (preferenceLoad === load) $('settings-save').disabled = false;
    });
  }

  $('profile-settings-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const current = user;
    const body = Object.fromEntries(new FormData(form));
    const controls = Array.from(form.elements);
    controls.forEach((control) => { control.disabled = true; });
    message($('settings-message'), '');
    try {
      const { data } = await request('/api/profile/preferences', { method: 'PUT', body });
      if (user !== current) return;
      preferences = data;
      renderPreferences();
      message($('settings-message'), 'Settings saved.');
    } catch (error) {
      if (user === current) handleFailure(error, 'settings-message');
    } finally {
      if (user === current) controls.forEach((control) => { control.disabled = false; });
    }
  });

  function visibleEvents() {
    const person = activityMode === 'profile' ? user.id : Number($('activity-member').value);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - 364);
    return events.filter((event) => (!person || event.actor === person) && Date.parse(event.date) >= start.getTime())
      .sort((first, second) => Date.parse(second.date) - Date.parse(first.date));
  }

  function renderList(filtered) {
    const subset = selectedDay ? filtered.filter((event) => dateKey(new Date(event.date)) === selectedDay) : filtered;
    $('activity-list-heading').textContent = selectedDay ? dayFormat.format(new Date(selectedDay + 'T12:00:00')) : 'Recent status changes';
    $('clear-activity-day').hidden = !selectedDay;
    $('more-activity').hidden = subset.length <= itemLimit;
    $('activity-list').replaceChildren(...subset.slice(0, itemLimit).map((event) => {
      const item = node('li', 'activity-event');
      const icon = node('span', 'avatar', initials(event.name));
      icon.setAttribute('aria-hidden', 'true');
      const copy = node('div', 'activity-event-copy');
      copy.append(node('strong', '', '#' + event.ref + ' ' + event.title),
        node('p', 'muted', event.name + ' moved this mission from ' + event.from + ' to ' + event.to + '.'));
      const date = new Date(event.date);
      const timestamp = node('time', 'muted', dayFormat.format(date) + ' · ' + timeFormat.format(date));
      timestamp.dateTime = event.date;
      item.append(icon, copy, timestamp);
      return item;
    }));
    message($('activity-empty'), subset.length ? '' : 'No mission status changes in this view.');
  }

  function renderActivity() {
    const filtered = visibleEvents();
    $('activity-total').textContent = filtered.length + (filtered.length === 1 ? ' status change' : ' status changes') + ' in the past year';
    const counts = new Map();
    for (const event of filtered) {
      const key = dateKey(new Date(event.date));
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const end = new Date();
    const start = new Date(end);
    start.setDate(end.getDate() - 364);
    const date = new Date(start);
    date.setDate(date.getDate() - (date.getDay() + 6) % 7);
    const calendar = $('activity-calendar');
    const axes = node('div', 'calendar-axis');
    for (const name of ['', 'Mon', '', 'Wed', '', 'Fri', '', '']) axes.append(node('span', '', name));
    const weeks = [axes];
    let lastMonth = '';
    while (date <= end) {
      const week = node('div', 'calendar-week');
      const heading = node('span', 'calendar-month');
      week.append(heading);
      for (let day = 0; day < 7; day++) {
        if (date >= start && date <= end) {
          const month = monthFormat.format(date);
          if (lastMonth !== month) {
            if (date.getDate() <= 7) heading.textContent ||= month;
            lastMonth = month;
          }
          const key = dateKey(date);
          const count = counts.get(key) || 0;
          const square = node(count ? 'button' : 'span', 'activity-day');
          square.dataset.level = String(Math.min(4, count));
          square.title = dayFormat.format(date) + ' · ' + count + (count === 1 ? ' change' : ' changes');
          if (count) {
            square.type = 'button';
            square.dataset.date = key;
            square.setAttribute('aria-label', square.title);
            square.setAttribute('aria-pressed', String(key === selectedDay));
          } else square.setAttribute('aria-hidden', 'true');
          week.append(square);
        } else {
          week.append(node('span', 'activity-day placeholder'));
        }
        date.setDate(date.getDate() + 1);
      }
      weeks.push(week);
    }
    calendar.replaceChildren(...weeks);
    calendar.parentElement.scrollLeft = calendar.parentElement.scrollWidth;
    renderList(filtered);
  }

  async function loadActivity(id) {
    activityLoad?.abort();
    const load = new AbortController();
    activityLoad = load;
    selectedDay = undefined;
    itemLimit = 15;
    $('activity-content').hidden = true;
    $('activity-total').textContent = '';
    $('activity-member').disabled = true;
    message($('activity-message'), id ? 'Loading mission activity…' : 'Join a project to see mission activity.');
    if (!id) return;
    try {
      const { data } = await request('/api/projects/' + id + '/activity', { signal: load.signal });
      if (load.signal.aborted) return;
      events = data.events;
      $('activity-member').replaceChildren(new Option('Everyone', ''), ...data.members.map((member) => new Option(member.name, member.id)));
      $('activity-member').disabled = false;
      message($('activity-message'), '');
      $('activity-content').hidden = false;
      renderActivity();
    } catch (error) {
      if (!load.signal.aborted) handleFailure(error, 'activity-message');
    }
  }

  function openActivity(mode, projects, project) {
    activityMode = mode;
    $('activity-panel').hidden = false;
    $('activity-heading').textContent = mode === 'profile' ? 'My mission activity' : 'Mission status changes';
    $(mode === 'profile' ? 'profile-activity-slot' : 'team-activity-slot').append($('activity-panel'));
    $('activity-project-label').hidden = mode !== 'profile';
    $('activity-member-label').hidden = mode !== 'team';
    $('activity-project').replaceChildren(...projects.map((entry) => new Option(entry.name, entry.id)));
    if (project) $('activity-project').value = String(project.id);
    projectId = mode === 'team' ? project.id : Number($('activity-project').value);
    return loadActivity(projectId);
  }

  function stopActivity() {
    activityLoad?.abort();
    $('activity-panel').hidden = true;
    events = [];
  }

  $('activity-project').addEventListener('change', (event) => {
    projectId = Number(event.target.value);
    loadActivity(projectId);
  });
  $('activity-member').addEventListener('change', () => {
    selectedDay = undefined;
    itemLimit = 15;
    renderActivity();
  });
  $('activity-calendar').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-date]');
    if (!button) return;
    const previous = selectedDay;
    selectedDay = previous === button.dataset.date ? undefined : button.dataset.date;
    itemLimit = 15;
    for (const day of $('activity-calendar').querySelectorAll('button')) {
      day.setAttribute('aria-pressed', String(day.dataset.date === selectedDay));
    }
    renderList(visibleEvents());
  });
  $('clear-activity-day').addEventListener('click', () => {
    const previous = selectedDay;
    selectedDay = undefined;
    itemLimit = 15;
    renderActivity();
    $('activity-calendar').querySelector('button[data-date="' + previous + '"]')?.focus();
  });
  $('more-activity').addEventListener('click', () => {
    itemLimit += 15;
    renderList(visibleEvents());
  });

  return { setUser, openActivity, stopActivity };
}
