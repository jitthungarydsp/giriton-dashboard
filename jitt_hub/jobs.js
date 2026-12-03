const jobView = {
  epoch: 0, rows: [], group: '', nextRead: 0, timer: null, reading: false, connected: false, readOnly: false,
  active: new Map(), messages: new Map(), starting: new Set(), confirmation: null,
};
const jobStates = {
  queued: 'Várakozik', requested: 'Várakozik', pending: 'Várakozik', waiting: 'Jóváhagyásra vár',
  in_progress: 'Fut', success: 'Sikeres', failure: 'Sikertelen', cancelled: 'Megszakítva',
  skipped: 'Kihagyva', timed_out: 'Időtúllépés', action_required: 'Beavatkozás szükséges',
  neutral: 'Befejeződött', stale: 'Lejárt', startup_failure: 'Indítási hiba',
};
const jobsBoard = () => $('#jobs-board');
const jobIsActive = run => run && run.status !== 'completed';
const jobDate = value => value ? c360Date(value) : '—';

function jobBadge(run, row) {
  if (!run && (row.error || jobView.readOnly)) {
    return `<img class="jobs-fallback-badge" src="${esc(row.url)}/badge.svg?branch=main" alt="Legutóbbi GitHub-futás állapota" referrerpolicy="no-referrer">`;
  }
  const key = run?.conclusion || run?.status || '';
  return `<span class="jobs-status" data-status="${esc(key)}">${esc(run ? jobStates[key] || 'Befejeződött' : 'Nincs futás')}</span>`;
}

function jobField(field) {
  const input = field.options ?
    `<select name="${esc(field.name)}" required>${field.options.map(option =>
      `<option value="${esc(option)}">${esc(field.optionLabels?.[option] ?? option)}</option>`).join('')}</select>` :
    `<input name="${esc(field.name)}" type="${esc(field.type)}" ${field.pattern ? `pattern="${esc(field.pattern)}" inputmode="numeric"` : ''} required>`;
  return `<label><span>${esc(field.label)}</span>${input}</label>`;
}

function renderJobs() {
  const groups = [...new Set(jobView.rows.map(job => job.group))];
  $('#jobs-groups').innerHTML = ['', ...groups].map(group =>
    `<button type="button" class="c360-button" data-job-group="${esc(group)}" aria-pressed="${group === jobView.group}">${esc(group || 'Összes')}</button>`).join('');
  const open = new Set([...jobsBoard().querySelectorAll('details[open]')].map(card => card.dataset.jobCard));
  $('#jobs-list').innerHTML = groups.map(group => `<section class="jobs-group" data-jobs-section="${esc(group)}" ${jobView.group && jobView.group !== group ? 'hidden' : ''}>
    <h2>${esc(group)}</h2>
    <div class="jobs-grid">${jobView.rows.filter(job => job.group === group).map(job => `
      <details class="panel jobs-card" data-job-card="${esc(job.id)}" ${open.has(job.id) ? 'open' : ''}>
        <summary>
          <span class="jobs-title"><strong>${esc(job.label)}</strong><small>(${esc(job.workflowName || job.id)})</small></span>
          <span data-job-badge></span>
        </summary>
        <div class="jobs-card-body">
          <p>${esc(job.description)}</p>
          <dl data-job-times></dl>
          <div class="jobs-actions"><a href="${esc(job.url)}" class="c360-button" target="_blank" rel="noopener">GitHub futáslista ↗</a></div>
          ${job.unavailable ? `<p>${esc(job.unavailable)}</p>` : `<form data-job-start="${esc(job.id)}">
            ${job.fields.length ? `<div class="jobs-fields">${job.fields.map(jobField).join('')}</div>` : ''}
            <button type="submit" class="c360-button jobs-start">Indítás</button>
          </form>`}
          <p data-job-message role="status"></p>
        </div>
      </details>`).join('')}</div>
  </section>`).join('');
  updateJobCards();
}

function updateJobCards() {
  for (const card of jobsBoard().querySelectorAll('[data-job-card]')) {
    const id = card.dataset.jobCard;
    const row = jobView.rows.find(job => job.id === id);
    if (!row) continue;
    const tracked = jobView.active.get(id);
    const run = tracked?.run || row.latest;
    const badge = card.querySelector('[data-job-badge]');
    const markup = jobBadge(run, row);
    if (badge.innerHTML !== markup) badge.innerHTML = markup;
    card.querySelector('[data-job-times]').innerHTML = `
      <div><dt>Legutóbbi indítás</dt><dd>${esc(jobDate(run?.startedAt))}</dd></div>
      <div><dt>${jobView.readOnly ? 'Legutóbbi látható sikeres futás' : 'Legutóbbi sikeres befejezés'}</dt><dd>${esc(jobDate(row.lastSuccess?.updatedAt))}</dd></div>
      ${run?.url ? `<div><dt>Futás</dt><dd><a target="_blank" rel="noopener" href="${esc(run.url)}">#${esc(run.id)} ↗</a></dd></div>` : ''}`;
    const button = card.querySelector('.jobs-start');
    if (button) button.disabled = !jobView.connected || row.error || jobIsActive(run) || jobView.starting.has(id) || Date.now() < (tracked?.unknownUntil || 0);
    const message = card.querySelector('[data-job-message]');
    const value = jobView.messages.get(id) || '';
    if (message.textContent !== value) message.textContent = value;
  }
}

function scheduleJobsPoll() {
  clearTimeout(jobView.timer);
  if ($('#app').hidden || jobsBoard().hidden) return;
  jobView.timer = setTimeout(pollJobs, 12000);
}

async function pollJobs() {
  if ($('#app').hidden || jobsBoard().hidden) return;
  const epoch = jobView.epoch;
  await Promise.all([...jobView.active].filter(([, tracked]) => jobIsActive(tracked.run)).map(async ([id, tracked]) => {
    try {
      const { run } = await api('/api/jobs?' + new URLSearchParams({ job: id, run: tracked.run.id }));
      if (epoch !== jobView.epoch || jobView.active.get(id) !== tracked || !run) return;
      tracked.run = run;
      if (!jobIsActive(run)) {
        const row = jobView.rows.find(job => job.id === id);
        if (row && (!row.latest || row.latest.id === run.id || Date.parse(row.latest.startedAt) <= Date.parse(run.startedAt))) row.latest = run;
        if (row && run.conclusion === 'success') row.lastSuccess = run;
        jobView.active.delete(id);
        jobView.messages.set(id, 'A futás eredménye: ' + (jobStates[run.conclusion] || 'Befejeződött') + '.');
      } else {
        jobView.messages.set(id, (jobStates[run.status] || 'Várakozik') + ' a GitHub Actionsben.');
      }
    } catch (error) {
      if (epoch === jobView.epoch) jobView.messages.set(id, error.message);
    }
  }));
  if (epoch !== jobView.epoch) return;
  updateJobCards();
  if (Date.now() >= jobView.nextRead) await openJobs();
  else scheduleJobsPoll();
}

async function openJobs() {
  if (jobView.reading) return;
  const epoch = jobView.epoch;
  jobView.reading = true;
  $('#jobs-refresh').disabled = true;
  if (!jobView.rows.length) $('#jobs-feedback').textContent = 'Jobok betöltése…';
  try {
    const data = await api('/api/jobs');
    if (epoch !== jobView.epoch) return;
    const initial = !jobView.rows.length;
    jobView.rows = data.jobs;
    jobView.connected = data.connected;
    jobView.readOnly = data.readOnly;
    const count = jobView.rows.filter(job => job.error).length;
    const connection = data.connectionError || (!data.connected ? 'Az indításhoz be kell állítani a GitHub-tokent a Cloudflare-ben.' : '');
    const coverage = data.readOnly ? 'A GitHub legutóbbi 100 nyilvános futása látható.' :
      count ? `Ennyi job állapota nem olvasható: ${count}. A futáslista megnyitható a GitHubon.` : '';
    $('#jobs-feedback').textContent = [connection, coverage].filter(Boolean).join(' ');
    if (initial) renderJobs();
    else updateJobCards();
  } catch (error) {
    if (epoch === jobView.epoch) $('#jobs-feedback').textContent = error.message;
  } finally {
    if (epoch === jobView.epoch) {
      jobView.reading = false;
      jobView.nextRead = Date.now() + 60000;
      $('#jobs-refresh').disabled = false;
      scheduleJobsPoll();
    }
  }
}

function clearJobs() {
  jobView.epoch++;
  clearTimeout(jobView.timer);
  jobView.rows = [];
  jobView.group = '';
  jobView.reading = false;
  jobView.connected = false;
  jobView.readOnly = false;
  jobView.active.clear();
  jobView.messages.clear();
  jobView.starting.clear();
  jobView.confirmation = null;
  $('#jobs-list').replaceChildren();
  $('#jobs-groups').replaceChildren();
  $('#jobs-confirm').close();
}

async function startConfirmedJob() {
  const selected = jobView.confirmation;
  if (!selected || jobView.starting.has(selected.id)) return;
  jobView.confirmation = null;
  $('#jobs-confirm').close();
  const epoch = jobView.epoch;
  jobView.starting.add(selected.id);
  jobView.messages.set(selected.id, 'Indítás kérése…');
  updateJobCards();
  try {
    const { run } = await api('/api/jobs', { method: 'POST', body: JSON.stringify({ job: selected.id, inputs: selected.inputs }) });
    if (epoch !== jobView.epoch) return;
    jobView.active.set(selected.id, run ? { run } : { unknownUntil: Date.now() + 60000 });
    jobView.messages.set(selected.id, run ? 'Indítás elfogadva. A job várakozik.' :
      'Indítás elfogadva. A GitHub futáslistájában jelenik meg az állapota.');
  } catch (error) {
    if (epoch === jobView.epoch) jobView.messages.set(selected.id, error.message);
  } finally {
    if (epoch === jobView.epoch) {
      jobView.starting.delete(selected.id);
      updateJobCards();
      scheduleJobsPoll();
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  $('#jobs-refresh').addEventListener('click', openJobs);
  $('#jobs-confirm-start').addEventListener('click', startConfirmedJob);
  jobsBoard().addEventListener('click', event => {
    const button = event.target.closest('[data-job-group]');
    if (!button) return;
    jobView.group = button.dataset.jobGroup;
    for (const tab of jobsBoard().querySelectorAll('[data-job-group]')) {
      tab.setAttribute('aria-pressed', String(tab === button));
    }
    for (const section of jobsBoard().querySelectorAll('[data-jobs-section]')) {
      section.hidden = Boolean(jobView.group && section.dataset.jobsSection !== jobView.group);
    }
  });
  jobsBoard().addEventListener('submit', event => {
    const id = event.target.dataset.jobStart;
    if (!id) return;
    event.preventDefault();
    const job = jobView.rows.find(row => row.id === id);
    if (!job || event.target.querySelector('button').disabled) return;
    jobView.confirmation = { id, inputs: Object.fromEntries(new FormData(event.target)) };
    $('#jobs-confirm-title').textContent = job.label;
    $('#jobs-confirm-text').textContent = job.effect || 'Adatfrissítés';
    const fields = job.fields.map(field => {
      const value = jobView.confirmation.inputs[field.name];
      return field.optionLabels?.[value] ?? value;
    });
    $('#jobs-confirm-fields').textContent = fields.join(' · ');
    $('#jobs-confirm-fields').hidden = !fields.length;
    $('#jobs-confirm').showModal();
  });
});
