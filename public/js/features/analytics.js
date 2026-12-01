// Analytics page: mission totals, charts and Excel export.
import { $ } from '../core/dom.js';
const number = new Intl.NumberFormat();
const percent = new Intl.NumberFormat(undefined, { style: 'percent' });

export function createAnalytics({ node, request, message, handleFailure }) {
  const selector = $('analytics-project');
  const content = $('analytics-content');
  const refresh = $('analytics-refresh');
  const downloads = [$('export-xlsx'), $('export-xls')];
  let currentLoad;
  let ready = false;
  let exporting = false;

  function setDownloadState() {
    for (const button of downloads) button.disabled = !ready || exporting;
  }

  function query() {
    const params = new URLSearchParams();
    if (selector.value) params.set('project', selector.value);
    return params;
  }

  function bar(label, detail, value, max) {
    const row = node('li', 'analytics-bar');
    const caption = node('div', 'analytics-bar-caption');
    caption.append(node('span', '', label), node('span', 'muted', detail));
    const meter = node('progress');
    meter.max = Math.max(1, max);
    meter.value = value;
    meter.setAttribute('aria-hidden', 'true');
    row.append(caption, meter);
    return row;
  }

  function render(report) {
    for (const [key, value] of Object.entries(report.summary)) {
      $('analytics-' + key).textContent = number.format(value);
    }
    $('analytics-no-missions').hidden = Boolean(report.statuses.length);
    const statusMax = report.statuses[0]?.total ?? 1;
    $('analytics-status-chart').replaceChildren(...report.statuses.map(({ name, total }) =>
      bar(name, number.format(total), total, statusMax)));
    const teams = [...report.teams].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));
    $('analytics-team-chart').replaceChildren(...teams.map(({ name, open, overdue }) =>
      bar(name, number.format(open) + ' open · ' + number.format(overdue) + ' overdue', open, teams[0].open)));
    $('analytics-project-chart').replaceChildren(...report.progress.map(({ name, total, completed }) =>
      bar(name, number.format(completed) + ' of ' + number.format(total) + ' completed' +
        (total ? ' · ' + percent.format(completed / total) : ''), completed, total)));
  }

  async function load(signal) {
    currentLoad = signal;
    ready = false;
    exporting = false;
    setDownloadState();
    selector.disabled = true;
    refresh.disabled = true;
    content.hidden = true;
    message($('analytics-error'), '');
    message($('analytics-status'), 'Loading analytics…');
    try {
      const { data } = await request('/api/analytics?' + query(), { signal });
      if (signal.aborted) return;
      selector.replaceChildren(new Option('All accessible projects', ''), ...data.projects.map(({ name, id }) => new Option(name, id)));
      selector.value = data.selected?.id ?? '';
      render(data);
      $('analytics-scope').textContent = data.team
        ? `${data.team} team · missions assigned to your team` : 'All teams · mission status, progress, and team workload';
      $('analytics-team-title').textContent = data.team ? 'Open missions on your team' : 'Open missions by team';
      ready = Boolean(data.projects.length);
      content.hidden = !ready;
      message($('analytics-status'), ready ? '' : 'You have no assigned projects with mission access.');
    } catch (error) {
      if (!signal.aborted) {
        message($('analytics-status'), '');
        handleFailure(error, 'analytics-error');
      }
    } finally {
      if (!signal.aborted) {
        refresh.disabled = false;
        selector.disabled = selector.options.length < 2;
        setDownloadState();
      }
    }
  }

  function reset() {
    selector.replaceChildren(new Option('All accessible projects', ''));
    for (const id of ['analytics-status-chart', 'analytics-team-chart', 'analytics-project-chart']) {
      $(id).replaceChildren();
    }
    content.hidden = true;
  }

  async function download(format) {
    const signal = currentLoad;
    if (!ready || exporting || signal.aborted) return;
    exporting = true;
    setDownloadState();
    message($('analytics-error'), '');
    message($('analytics-status'), 'Preparing Excel download…');
    try {
      const params = query();
      params.set('format', format);
      const response = await fetch('/api/analytics/export?' + params, { signal });
      if (!response.ok) {
        const errorBody = await response.json();
        throw Object.assign(new Error(errorBody.message || 'Could not export analytics.'), { status: response.status });
      }
      const file = await response.blob();
      if (signal.aborted) return;
      const filename = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1];
      const link = node('a');
      link.href = URL.createObjectURL(file);
      link.download = filename || 'taigaya-analytics.' + format;
      link.click();
      const url = link.href;
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (error) {
      if (!signal.aborted) handleFailure(error, 'analytics-error');
    } finally {
      if (!signal.aborted) {
        exporting = false;
        message($('analytics-status'), '');
        setDownloadState();
      }
    }
  }

  $('export-xlsx').addEventListener('click', () => download('xlsx'));
  $('export-xls').addEventListener('click', () => download('xls'));
  return { reset, load };
}
