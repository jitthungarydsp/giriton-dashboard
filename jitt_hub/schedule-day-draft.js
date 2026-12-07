let scheduleDraft = null;

function scheduleDraftSearchTerms(){
  return rekiText($('#schedule-draft-search').value).trim().split(/\s+/).filter(Boolean);
}

function scheduleDraftMatches(value,terms){
  const text=rekiText(value);
  return terms.every(term=>text.includes(term));
}

function renderScheduleDraftDifferences(terms){
  const {date,warehouse,differences,muszakproPartial,standbyAvailable}=scheduleDraft;
  const rows=differences.filter(row=>scheduleDraftMatches(`${row.name} ${row.courierId} ${row.time}${row.standby?' tartalékos':''}`,terms));
  const offered=new Set();
  $('#schedule-draft-difference-count').textContent=terms.length?`(${rows.length} / ${differences.length})`:`(${differences.length})`;
  $('#schedule-draft-difference-results').innerHTML=
    (muszakproPartial?'<p>A MűszakPro-foglalások egy része most nem ellenőrizhető.</p>':'')+
    (standbyAvailable===false?'<p>A MűszakPro-tartalékosok listája most nem tölthető be.</p>':'')+
    (rows.length?`<ul class="schedule-brief-differences">${rows.map(row=>
      renderScheduleDifference(row,date,warehouse,offered,row.available)
    ).join('')}</ul>`:`<p>${terms.length?'A keresésre nincs eltérés.':'Nincs rögzített eltérés.'}</p>`);
  renderScheduleBookingAttempts();
}

function draftInterval(slot) {
  const minutes = value => {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN;
    const [hour, minute] = value.split(':').map(Number);
    return hour * 60 + minute;
  };
  const day = Date.parse(slot.date) / 60000;
  const start = minutes(slot.start), end = minutes(slot.end);
  if (!Number.isFinite(day + start + end) || start === end) return null;
  return [day + start, day + end + (end < start ? 1440 : 0)];
}

function draftFreePlaces(slot, assignedCount) {
  return slot.accepts ? Math.max(0, slot.capacity - assignedCount) : 0;
}

function draftMoveProblem(draft, card, target, gap) {
  if (target === card.slot) return 'A futár már itt van.';
  if (target === 'bench') return '';
  if (!Number.isInteger(gap) || gap < 0 || gap > 1440) return 'Adj meg 0 és 1440 közötti egész percet.';
  const slot = draft.slots.get(target);
  if (!slot?.accepts) return 'Ez a műszak nem fogad áthelyezést.';
  const assigned = draft.cards.filter(other => other.slot === target);
  if (assigned.some(other => other.person === card.person)) return 'A futár már ebben a műszakban van.';
  if (!draftFreePlaces(slot, assigned.length)) return 'A műszak megtelt.';
  const range = draftInterval(slot);
  if (!range) return 'A műszak vége nem ismert.';
  const otherSlots = draft.cards.filter(other => other !== card && other.person === card.person && other.slot !== 'bench')
    .map(other => draft.slots.get(other.slot));
  otherSlots.push(...draft.fixed.filter(other => other.people.includes(card.person)));
  for (const other of otherSlots) {
    const otherRange = draftInterval(other);
    if (!otherRange) return 'A futár egy másik műszakjának ideje hiányos.';
    const rest = Math.max(range[0] - otherRange[1], otherRange[0] - range[1]);
    if (rest < 0) return 'A futár műszakjai átfednék egymást.';
    if (rest < gap) return `A két műszak közé csak ${rest} perc fér el a megadott ${gap} percből.`;
  }
  return '';
}

function draftStatus(message) {
  $('#schedule-draft-status').textContent = message;
}

function renderScheduleDraft() {
  const {slots, cards, muszakpro, muszakproPartial} = scheduleDraft;
  const dialog = $('#schedule-day-draft');
  const bySlot = new Map([...slots.keys(), 'bench'].map(id => [id, []]));
  for (const card of cards) bySlot.get(card.slot).push(card);
  const chips = list => list.map(card => `<button type="button" class="schedule-draft-person" draggable="true"
    data-draft-card="${card.id}" data-draft-search="${esc(`${card.name} ${card.person.replace(/^id:/,'')}${card.slot==='bench'?' '+slots.get(card.original).start:''}`)}"
    aria-pressed="false">${esc(card.name)}${card.slot === 'bench'
      ? ` <small>${esc(slots.get(card.original).start)}</small>` : ''}</button>`).join('');
  const bench = bySlot.get('bench');
  for (const zone of dialog.querySelectorAll('.schedule-draft-bench')) {
    zone.innerHTML = `<button type="button" class="schedule-draft-target" data-draft-target="bench">Kispad · ${bench.length}</button>
      <div class="schedule-draft-people">${chips(bench)}</div>`;
  }
  const hubStarts = new Map();
  for (const slot of slots.values()) hubStarts.set(slot.start,(hubStarts.get(slot.start)||0)+1);
  const overlayByStart = new Map(muszakpro.map(item=>[item.start,item.people]));
  const overlayChips = people => people.map(person => `<span class="schedule-draft-overlay-person" data-draft-search="${esc(`${person.name} ${person.courierId||''}`)}">${esc(person.name)}${person.boxOnly?' · BOX':''}</span>`).join('');
  const separate = muszakpro.filter(item=>hubStarts.get(item.start)!==1);
  $('#schedule-draft-slots').innerHTML = [...slots.values()].map(slot => {
    const people = bySlot.get(slot.id);
    const free = draftFreePlaces(slot, people.length);
    return `<section class="schedule-draft-slot" data-draft-zone="${esc(slot.id)}" data-free-places="${free}" data-draft-start="${esc(slot.start)}">
      <button type="button" class="schedule-draft-target" data-draft-target="${esc(slot.id)}">
        <strong>${esc(slot.start || '—')}${slot.end ? '–'+esc(slot.end) : ''}</strong>
        <span>${esc(slot.name)}</span><small>${people.length}${slot.capacity ? ' / '+slot.capacity : ''} futár</small>
        ${free ? `<b class="schedule-draft-free-label">${free} szabad hely</b>`
          : `<small class="schedule-draft-slot-state">${slot.accepts && slot.capacity > 0 ? 'Betelt' : 'Nem foglalható'}</small>`}
      </button>
      <div class="schedule-draft-people">${chips(people)}</div>
      ${hubStarts.get(slot.start)===1 && overlayByStart.has(slot.start) ? `<div class="schedule-draft-overlay" data-draft-overlay>
        <small>MűszakPro</small><div class="schedule-draft-people">${overlayChips(overlayByStart.get(slot.start))}</div>
      </div>` : ''}
    </section>`;
  }).join('') + '<p id="schedule-draft-empty-slots" hidden></p>' +
    (separate.length || muszakproPartial || !muszakpro.length ? `<section class="schedule-draft-overlay schedule-draft-overlay-separate" data-draft-overlay>
      ${muszakproPartial ? '<p>A MűszakPro-foglalások egy része most nem ellenőrizhető.</p>' : ''}
      ${!muszakpro.length&&!muszakproPartial ? '<p>Nincs MűszakPro-foglalás erre a napra.</p>' : ''}
      ${separate.length ? `<h3>Hub-műszakhelyhez nem párosított MűszakPro-kezdések</h3>${separate.map(item=>
        `<div class="schedule-draft-people" data-draft-unpaired="${esc(item.start)}"><strong>${esc(item.start)}</strong>${overlayChips(item.people)}</div>`).join('')}` : ''}
    </section>` : '');
  dialog.querySelector('[data-draft-park]').disabled = bench.length === cards.length;
  dialog.querySelector('[data-draft-reset]').disabled = !cards.some(card => card.slot !== card.original);
  filterScheduleDraft();
  highlightScheduleDraft();
}

function toggleScheduleDraftOverlay() {
  $('#schedule-draft-board').classList.toggle('show-muszakpro',$('#schedule-draft-muszakpro').checked);
  if(scheduleDraft?.slots)filterScheduleDraft();
}

function filterScheduleDraft() {
  const slots = $('#schedule-draft-slots');
  const freeOnly = $('#schedule-draft-free-only').checked;
  const showOverlay = $('#schedule-draft-muszakpro').checked;
  const terms = scheduleDraftSearchTerms();
  const hasMatch=(element,start)=>scheduleDraftMatches(start,terms)||[...element.querySelectorAll('[data-draft-search]')]
    .some(chip=>(showOverlay||!chip.closest('[data-draft-overlay]'))&&scheduleDraftMatches(`${start} ${chip.dataset.draftSearch}`,terms));
  const all = slots.querySelectorAll('[data-free-places]');
  let free = 0, visible = 0, other = false;
  for (const slot of all) {
    const hasFree = Number(slot.dataset.freePlaces) > 0;
    if (hasFree) free++;
    slot.hidden = freeOnly&&!hasFree||terms.length>0&&!scheduleDraft.selected&&!hasMatch(slot,slot.dataset.draftStart);
    if(!slot.hidden)visible++;
  }
  for(const item of slots.querySelectorAll('[data-draft-unpaired]')){
    item.hidden=terms.length>0&&!hasMatch(item,item.dataset.draftUnpaired);
    if(showOverlay&&!item.hidden)other=true;
  }
  for(const chip of $('#schedule-draft-board').querySelectorAll('.schedule-draft-bench [data-draft-search]'))
    chip.hidden=Boolean(!scheduleDraft.selected&&!scheduleDraftMatches(chip.dataset.draftSearch,terms));
  $('#schedule-draft-free-count').textContent = `(${free})`;
  const empty = $('#schedule-draft-empty-slots');
  empty.hidden=visible>0||other;
  empty.textContent=terms.length?'Nincs megjeleníthető műszak a kereséshez.':freeOnly?'A tervezetben nincs szabad műszak.':'Erre a napra nincs műszak.';
}

function highlightScheduleDraft() {
  const editor = $('#schedule-day-draft'), gap = $('#schedule-draft-gap').valueAsNumber;
  const card = scheduleDraft?.selected;
  for (const chip of editor.querySelectorAll('[data-draft-card]')) {
    chip.setAttribute('aria-pressed', String(chip.dataset.draftCard === card?.id));
  }
  for (const zone of editor.querySelectorAll('[data-draft-zone]')) {
    const target = zone.querySelector('[data-draft-target]');
    if (!target) continue;
    const problem = card ? draftMoveProblem(scheduleDraft, card, zone.dataset.draftZone, gap) : '';
    zone.dataset.draftValid = card ? (problem ? 'no' : 'yes') : '';
    target.title = problem;
    if (problem) target.setAttribute('aria-disabled', 'true');
    else target.removeAttribute('aria-disabled');
  }
}

function selectDraftCard(card) {
  scheduleDraft.selected = card;
  filterScheduleDraft();
  highlightScheduleDraft();
  if (!card) {
    draftStatus('');
    return;
  }
  const slots = $('#schedule-draft-slots').querySelectorAll('[data-draft-valid="yes"]').length;
  draftStatus(`${card.name} · ${slots ? slots+' elérhető műszak zölddel jelölve.' : 'Nincs megfelelő célműszak.'}`);
}

function moveScheduleDraft(target) {
  const card = scheduleDraft?.selected;
  if (!card) return;
  const problem = draftMoveProblem(scheduleDraft, card, target, $('#schedule-draft-gap').valueAsNumber);
  if (problem) {
    draftStatus(problem);
    return;
  }
  card.slot = target;
  scheduleDraft.selected = null;
  renderScheduleDraft();
  $('#schedule-day-draft').querySelector(`[data-draft-card="${card.id}"]`)?.focus({preventScroll:true});
  const place = target === 'bench' ? 'Kispad' : scheduleDraft.slots.get(target).start;
  draftStatus(`${card.name} → ${place}`);
}

async function openScheduleDraft(button) {
  const date = button.dataset.draftDate, warehouse = button.dataset.draftWarehouse;
  const dialog = $('#schedule-day-draft'), board = $('#schedule-draft-board');
  scheduleDraft?.controller.abort();
  const state = {controller:new AbortController(),date,warehouse};
  scheduleDraft = state;
  board.hidden = true;
  dialog.querySelector('[data-draft-park]').disabled = true;
  dialog.querySelector('[data-draft-reset]').disabled = true;
  $('#schedule-draft-gap').value = '0';
  const freeOnly = $('#schedule-draft-free-only');
  const overlay = $('#schedule-draft-muszakpro'), source = $('#schedule-draft-source');
  const search = $('#schedule-draft-search'), differences = $('#schedule-draft-differences');
  search.disabled = true;
  search.value = '';
  differences.hidden = true;
  differences.open = true;
  freeOnly.disabled = true;
  freeOnly.checked = false;
  overlay.disabled = true;
  overlay.checked = false;
  toggleScheduleDraftOverlay();
  source.hidden = true;
  $('#schedule-draft-free-count').textContent = '';
  $('#schedule-draft-title').textContent = `${scheduleDayLabel.format(scheduleDate(date))} · ${warehouse} szerkesztése`;
  draftStatus('A napi beosztás betöltése…');
  dialog.showModal();
  try {
    const data = await api('/api/schedule-day-draft?' + new URLSearchParams({date,warehouse}),
      {signal:state.controller.signal});
    if (scheduleDraft !== state || !dialog.open) return;
    state.slots = new Map(data.slots.map(slot => [slot.id,slot]));
    state.fixed = data.fixed;
    state.muszakpro = data.muszakpro || [];
    state.muszakproPartial = data.muszakproPartial;
    state.standbyAvailable = data.standbyAvailable;
    state.differences = data.differences || [];
    state.cards = data.slots.flatMap(slot => slot.people.map(person => ({
      person:person.id,name:person.name,original:slot.id,slot:slot.id,
    })));
    state.cards.forEach((card,index) => { card.id = String(index); });
    renderScheduleDraft();
    renderScheduleDraftDifferences([]);
    differences.hidden = false;
    search.disabled = false;
    freeOnly.disabled = false;
    overlay.disabled = false;
    source.textContent = data.hubSource==='live'?'Beosztás · Élő Hub':
      'Beosztás · Mentett Hub-pillanatkép. Az élő Hub most nem érhető el.';
    source.hidden = false;
    board.hidden = false;
    draftStatus('');
  } catch (error) {
    if (scheduleDraft === state && dialog.open) draftStatus(error.message);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const dialog = $('#schedule-day-draft'), board = $('#schedule-draft-board');
  const openDraftFromButton = event => {
    const button = event.target.closest('[data-draft-date]');
    if (button && !button.disabled && !dialog.open) openScheduleDraft(button);
  };
  $('#schedule-month-brief').addEventListener('click', openDraftFromButton);
  $('#schedule-day-edit').addEventListener('click', openDraftFromButton);
  dialog.querySelector('[data-draft-close]').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    scheduleDraft?.controller.abort();
    scheduleDraft = null;
    board.hidden = true;
  });
  $('#schedule-draft-gap').addEventListener('input', highlightScheduleDraft);
  $('#schedule-draft-free-only').addEventListener('change', filterScheduleDraft);
  $('#schedule-draft-muszakpro').addEventListener('change', toggleScheduleDraftOverlay);
  $('#schedule-draft-search').addEventListener('input',()=>{
    if(!scheduleDraft?.slots)return;
    renderScheduleDraftDifferences(scheduleDraftSearchTerms());
    filterScheduleDraft();
  });
  dialog.querySelector('[data-draft-park]').onclick = () => {
    for (const card of scheduleDraft.cards) card.slot = 'bench';
    scheduleDraft.selected = null;
    renderScheduleDraft();
    draftStatus('Minden futárkártya a kispadra került.');
  };
  dialog.querySelector('[data-draft-reset]').onclick = () => {
    for (const card of scheduleDraft.cards) card.slot = card.original;
    scheduleDraft.selected = null;
    renderScheduleDraft();
    draftStatus('Az eredeti napi beosztás látható.');
  };
  board.addEventListener('click', event => {
    const chip = event.target.closest('[data-draft-card]');
    const target = event.target.closest('[data-draft-target]');
    if (chip) {
      const card = scheduleDraft.cards[Number(chip.dataset.draftCard)];
      selectDraftCard(card === scheduleDraft.selected ? null : card);
    } else if (target) moveScheduleDraft(target.dataset.draftTarget);
  });
  board.addEventListener('dragstart', event => {
    const chip = event.target.closest('[data-draft-card]');
    if (!chip || !event.dataTransfer) return;
    event.dataTransfer.setData('text/plain', chip.dataset.draftCard);
    event.dataTransfer.effectAllowed = 'move';
    selectDraftCard(scheduleDraft.cards[Number(chip.dataset.draftCard)]);
    scheduleDraft.dragging = true;
  });
  board.addEventListener('dragover', event => {
    const zone = event.target.closest('[data-draft-zone]');
    if (!scheduleDraft?.dragging || !zone) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = zone.dataset.draftValid === 'yes' ? 'move' : 'none';
  });
  board.addEventListener('drop', event => {
    const zone = event.target.closest('[data-draft-zone]');
    if (!scheduleDraft?.dragging || !zone) return;
    event.preventDefault();
    scheduleDraft.dragging = false;
    moveScheduleDraft(zone.dataset.draftZone);
  });
  board.addEventListener('dragend', () => {
    if (!scheduleDraft?.dragging) return;
    scheduleDraft.dragging = false;
    selectDraftCard(null);
  });
});
