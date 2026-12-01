// Work-item detail dialog: status changes and mission reassignment.
import { $, message } from '../core/dom.js';
import { request } from '../core/api.js';
import { handleFailure } from '../core/feedback.js';
import { state } from '../core/state.js';
import { workTypes } from '../core/labels.js';
import { assignee, formatDate, renderProject, sortItems, withClosedFlag } from './work-board.js';

const detail = $('detail');

function fillDetail(item) {
  const config = workTypes[item.kind];
  const statuses = [...(state.project[config.statuses] || [])].sort((first, second) => (first.order || 0) - (second.order || 0));
  $('detail-reference').textContent = `${config.label} #${item.ref}`;
  $('detail-title').textContent = item.subject;
  $('detail-meta').textContent = [item.status_extra_info?.name, assignee(item), item.due_date && formatDate(item.due_date)].filter(Boolean).join(' · ');
  $('detail-description').textContent = item.description?.trim() || 'No description.';
  $('status-form').hidden = !statuses.length || !state.project.my_permissions?.includes(config.edit);
  $('status').replaceChildren(...statuses.map((status) => new Option(status.name, status.id)));
  $('status').value = item.status;
  const assignment = $('mission-assignee');
  $('assign-mission').hidden = item.kind !== 'userstories' || !state.project.can_assign_missions;
  const members = (state.project.members || []).filter((member) => member.is_active || member.id === item.assigned_to);
  assignment.replaceChildren(new Option('Unassigned', ''), ...members.map((member) => new Option(member.full_name_display, member.id)));
  assignment.value = item.assigned_to || '';
  $('save-status').disabled = true;
}

export async function openDetail(item) {
  state.detailLoad?.abort();
  const load = new AbortController();
  state.detailLoad = load;
  state.selected = null;
  $('detail-reference').textContent = `${workTypes[item.kind].label} #${item.ref}`;
  $('detail-title').textContent = item.subject;
  $('detail-meta').textContent = '';
  $('detail-description').textContent = 'Loading details…';
  $('status-form').hidden = true;
  message($('detail-error'), '');
  if (!detail.open) detail.showModal();
  try {
    const { data } = await request(`/api/${item.kind}/${item.id}?project=${state.project.id}`, { signal: load.signal });
    if (load.signal.aborted) return;
    state.selected = { ...data, kind: item.kind };
    fillDetail(state.selected);
  } catch (error) {
    if (!load.signal.aborted) {
      $('detail-description').textContent = '';
      handleFailure(error, 'detail-error');
    }
  }
}

// The PATCH body for the dialog's changes, or null when nothing changed.
function detailUpdate() {
  const item = state.selected;
  if (!item) return null;
  const status = Number($('status').value);
  if (!status) return null;
  const body = { status, version: item.version };
  const chosen = Number($('mission-assignee').value) || null;
  if (!$('assign-mission').hidden && (item.assigned_to || null) !== chosen) body.assigned_to = chosen;
  return status !== item.status || Object.hasOwn(body, 'assigned_to') ? body : null;
}

function updateDetailButton() {
  $('save-status').disabled = state.saving || !detailUpdate();
}

async function saveDetail(event) {
  event.preventDefault();
  const item = state.selected;
  const body = detailUpdate();
  if (!body || state.saving) return;
  const projectId = state.project.id;
  state.load?.abort();
  state.saving = true;
  for (const id of ['status', 'mission-assignee', 'save-status', 'close-detail']) $(id).disabled = true;
  message($('detail-error'), '');
  try {
    const { data } = await request(`/api/${item.kind}/${item.id}?project=${projectId}`, { method: 'PATCH', body });
    const updated = withClosedFlag(data, item.kind);
    state.items = sortItems(state.items.map((entry) => entry.id === item.id && entry.kind === item.kind ? updated : entry));
    detail.close();
    renderProject();
    $('announcement').textContent = `Saved changes to #${updated.ref}.`;
    $('work-title').setAttribute('tabindex', '-1');
    $('work-title').focus();
  } catch (error) {
    if (error.versionConflict || [409, 412].includes(error.status)) {
      await openDetail(item);
      if (state.selected) message($('detail-error'), 'This item changed in Taiga. Review the latest details and try again.');
    } else {
      handleFailure(error, 'detail-error');
    }
  } finally {
    state.saving = false;
    for (const id of ['status', 'mission-assignee', 'close-detail']) $(id).disabled = false;
    updateDetailButton();
  }
}

export function initItemDetail() {
  $('status').addEventListener('change', updateDetailButton);
  $('mission-assignee').addEventListener('change', updateDetailButton);
  $('status-form').addEventListener('submit', saveDetail);
  detail.addEventListener('cancel', (event) => { if (state.saving) event.preventDefault(); });
  detail.addEventListener('close', () => {
    state.detailLoad?.abort();
    state.selected = null;
  });
  $('close-detail').addEventListener('click', () => detail.close());
}
