// Where you type: commands, completion, replies and drafts.
import { el, iconButton, scheduled } from './dom.js';
import { confirmDialog } from './dialog.js';
import { COMMANDS, parseInput, splitText } from '../commands.js';
import { MAX_LINE } from '../session.js';
import { stripFormat } from '../format.js';

const MANY = 5; // a paste longer than this asks first

export function typingText(nicks) {
  if (!nicks.length) return '';
  if (nicks.length > 3) return 'Several people are typing…';
  const names = nicks.length === 1 ? nicks[0] : `${nicks.slice(0, -1).join(', ')} and ${nicks.at(-1)}`;
  return `${names} ${nicks.length === 1 ? 'is' : 'are'} typing…`;
}

export function mount(root, app) {
  const { store } = app;
  const kept = new Map(); // "network key" -> {draft, replyTo, sent[], at}
  let place = null;       // the buffer being written to, with its network
  let completion = null;  // {value, start, matches, index} while Tab is cycling
  let choice = 0;

  const suggestions = el('ul', { class: 'suggestions', role: 'listbox', id: 'suggestions', 'aria-label': 'Commands', hidden: true });
  const replying = el('div', { class: 'replying', hidden: true });
  const box = el('textarea', { rows: 1, 'aria-label': 'Message', 'aria-autocomplete': 'list', 'aria-controls': 'suggestions', enterkeyhint: 'send' });
  const typing = el('p', { class: 'typing', 'aria-live': 'polite' });
  const joinBar = el('div', { class: 'join-bar', hidden: true });
  const writing = el('div', { class: 'writing' }, suggestions, replying, box);
  root.replaceChildren(writing, joinBar, typing);

  const state = () => {
    const id = `${place.networkId} ${place.key}`;
    if (!kept.has(id)) kept.set(id, { draft: '', replyTo: null, sent: [], at: 0 });
    return kept.get(id);
  };
  function resize() { box.style.height = 'auto'; box.style.height = `${box.scrollHeight + 2}px`; }
  function setValue(text) { box.value = text; resize(); suggest(); }

  // ---- suggestions and completion ----

  function matches() {
    const m = /^\/(\S*)( ?)/.exec(box.value);
    if (!m || box.value.startsWith('//') || box.value.includes('\n')) return [];
    const typed = m[1].toLowerCase();
    return COMMANDS.filter(c => (m[2] ? c.name === typed : c.name.startsWith(typed)));
  }
  function suggest() {
    const found = matches();
    choice = Math.min(choice, Math.max(0, found.length - 1));
    suggestions.hidden = !found.length;
    suggestions.replaceChildren(...found.map((c, i) => el('li', {
      role: 'option', id: `suggestion-${i}`, 'aria-selected': String(i === choice),
      onpointerdown: event => { event.preventDefault(); choose(c); },
    }, el('code', {}, `/${c.name}`, c.args ? el('span', {}, ` ${c.args}`) : null), el('span', {}, c.help))));
    suggestions.children[choice]?.scrollIntoView({ block: 'nearest' });
    if (found.length) box.setAttribute('aria-activedescendant', `suggestion-${choice}`); else box.removeAttribute('aria-activedescendant');
  }
  function choose(command) { setValue(`/${command.name} `); box.focus(); }

  /** Returns false when there is nothing to complete, so Tab can move on. */
  function complete() {
    if (!suggestions.hidden && !box.value.includes(' ')) { choose(matches()[choice]); return true; }
    if (completion?.value === box.value) completion.index = (completion.index + 1) % completion.matches.length;
    else {
      const end = box.selectionStart;
      const start = end - /\S*$/.exec(box.value.slice(0, end))[0].length;
      const word = box.value.slice(start, end).toLowerCase();
      if (!word) return false;
      const { buffers } = store.networks.get(place.networkId);
      const names = word.startsWith('#') ? [...buffers.values()].filter(b => b.type === 'channel').map(b => b.name)
        : place.type === 'dm' ? [place.name] : app.session.members(place.key).map(m => m.nick).sort((a, b) => a.localeCompare(b));
      const found = names.filter(n => n.toLowerCase().startsWith(word));
      if (!found.length) return false;
      completion = { start, rest: box.value.slice(end), matches: found, index: 0 };
    }
    const { start, rest, matches: names, index } = completion;
    const name = names[index];
    const insert = name + (start === 0 && !name.startsWith('#') ? ': ' : ' ');
    const value = box.value.slice(0, start) + insert + rest;
    setValue(value);
    box.setSelectionRange(start + insert.length, start + insert.length);
    completion.value = value;
    return true;
  }

  // ---- sending ----

  function submit() {
    const text = box.value;
    if (!text.trim()) return;
    const kept = state();
    const actions = parseInput(text, { target: place.type === 'log' ? null : place.name, isChannel: place.type === 'channel' });
    // Whatever can't be sent stays in the box to be fixed or tried again.
    if (store.networks.get(place.networkId).status !== 'online') return app.note('You’re not connected, so that wasn’t sent.');
    const problem = actions.find(a => a.type === 'error');
    if (problem) return app.note(problem.text);
    const go = () => {
      app.perform(actions, { replyTo: kept.replyTo?.msgid });
      if (!actions.some(a => a.secret)) kept.sent.push(text.trim());
      Object.assign(kept, { draft: '', replyTo: null, at: kept.sent.length });
      setValue('');
      showReply();
      app.emit('sent');
    };
    const messages = actions.filter(a => a.type === 'say').reduce((n, a) => n + splitText(a.text, MAX_LINE).length, 0);
    if (messages <= MANY) return go();
    confirmDialog({ title: `Send ${messages} messages?`, text: 'They’ll go out one after another, which can take a while and annoy the channel.', label: 'Send all', kind: 'primary', run: go });
  }

  function recall(step) {
    const kept = state();
    if (!kept.sent.length || (box.value && box.value !== kept.sent[kept.at])) return false;
    const at = kept.at + step;
    if (at < 0) return true;
    kept.at = Math.min(at, kept.sent.length);
    setValue(kept.sent[kept.at] ?? '');
    return true;
  }

  function showReply() {
    const { replyTo } = state();
    replying.hidden = !replyTo;
    replying.replaceChildren(...(replyTo ? [
      el('span', {}, 'Replying to ', el('strong', {}, replyTo.nick), ' ', el('span', { class: 'excerpt' }, stripFormat(replyTo.text))),
      iconButton('close', 'Cancel reply', { onclick() { state().replyTo = null; showReply(); box.focus(); } })] : []));
  }

  box.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    const listed = !suggestions.hidden && suggestions.children.length > 1;
    const handled = {
      Enter: () => !event.shiftKey && (submit(), true),
      Tab: () => !event.shiftKey && complete(),
      Escape: () => {
        if (!suggestions.hidden) { suggestions.hidden = true; return true; }
        if (state().replyTo) { state().replyTo = null; showReply(); return true; }
        return false;
      },
      ArrowUp: () => (listed ? (choice = (choice || suggestions.children.length) - 1, suggest(), true) : recall(-1)),
      ArrowDown: () => (listed ? (choice = (choice + 1) % suggestions.children.length, suggest(), true) : recall(1)),
    }[event.key]?.();
    if (handled) { event.preventDefault(); event.stopPropagation(); }
  });
  box.addEventListener('input', () => {
    choice = 0;
    state().draft = box.value;
    resize();
    suggest();
    if (place.type !== 'log') app.session?.typing(place.key, box.value && !box.value.startsWith('/') ? 'active' : 'done');
  });
  app.on('reply', message => { if (place) { state().replyTo = message; showReply(); box.focus(); } });

  // Someone else may be next to use this page.
  app.on('forget', networkId => {
    for (const id of kept.keys()) if (id.startsWith(`${networkId} `)) kept.delete(id);
    if (place?.networkId === networkId) { place = null; box.value = ''; }
  });

  // ---- following the open channel ----

  function update() {
    const buffer = app.buffer;
    const { networkId } = store.active;
    root.hidden = !buffer;
    if (!buffer) { place = null; return; }
    if (place?.buffer !== buffer) {
      if (place) app.sessions.get(place.networkId)?.typing(place.key, 'done');
      // A join finishing moves people out of the log. Take what they are typing
      // along, or the rest of it would go to the channel on its own.
      const carried = place?.type === 'log' && place.networkId === networkId && !app.chosen ? box.value : '';
      const caret = [box.selectionStart, box.selectionEnd];
      if (carried) state().draft = '';
      app.chosen = false;
      place = { networkId, buffer, get key() { return buffer.key; }, get name() { return buffer.name; }, type: buffer.type };
      completion = null;
      if (carried) state().draft = carried;
      setValue(state().draft);
      if (carried) box.setSelectionRange(...caret);
      showReply();
      box.placeholder = buffer.type === 'log' ? 'Type a command, like /join #channel' : `Message ${buffer.name}`;
    }
    const online = store.networks.get(networkId).status === 'online';
    const outside = buffer.type === 'channel' && !buffer.joined && online;
    writing.hidden = outside;
    joinBar.hidden = !outside;
    if (outside && !joinBar.childElementCount) {
      joinBar.replaceChildren(el('span', {}, 'You’re not in this channel.'),
        el('button', { type: 'button', class: 'button primary small', onclick: () => app.session.join(app.buffer.name) }, 'Join'));
    } else if (!outside) joinBar.replaceChildren();
    typing.textContent = typingText(buffer.typing);
  }
  update();
  return store.on(scheduled(update));
}
