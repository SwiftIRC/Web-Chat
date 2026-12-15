# Modern Web Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn a copy of Web-IRC into a Discord-style web client that gets a newcomer chatting on SwiftIRC in seconds.

**Architecture:** Web-IRC's engine is kept and repaired. A session layer turns its events into store changes, and small UI modules draw the store. Dependencies run one way: engine -> session -> store -> ui.

**Tech Stack:** Plain ES modules, CSS, static files. Node 22 `node --test`. Headless Firefox for UI tests. No packages.

**Spec:** `docs/superpowers/specs/2026-12-14-modern-web-chat-design.md`

## Global Constraints

- Work on branch `modern-web-chat` in Web-Chat. Never modify `../Web-IRC`. Do not push.
- No runtime or dev packages, no build step. `package.json` holds only `"private"`, `"type": "module"` and a `test` script.
- Network text reaches the page only through text nodes or `textContent`; never `innerHTML`.
- The engine never touches the page. UI calls session and services functions, never the socket.
- Passwords never appear in the store, console, debug events, URLs or error text.
- Test credentials are in `~/.config/swiftirc-webchat-test.json`. Never print or commit them.
- No Discord name, logo, icons or artwork.
- Limits: 1000 messages per channel, 50 per history request, 10 s services timeout.
- Nick and channel keys compare in lower case (`CASEMAPPING=ascii`).

## Review Focus

1. Pasting several lines or a very long message: every line arrives, split on UTF-8 boundaries. (Task 3)
2. Status messages (`@#chan`) and events for channels already left: no crash. (Task 1)
3. `PART #a :#b is better`: leaves `#a`, not `#b`. (Task 1)
4. Reconnect with history: no duplicates, no false unread badges. (Tasks 5, 6)
5. Storage blocked, full or corrupt: the app still starts with defaults. (Task 4)

## Files

    index.html  config.js  package.json  favicon.ico  LICENSE  README.md
    css/tokens.css  css/layout.css  css/components.css
    js/ircclient.js  format.js  commands.js  links.js  settings.js  store.js
    js/session.js  services.js  app.js
    js/ui/dom.js  welcome.js  rail.js  sidebar.js  messages.js  composer.js
    js/ui/members.js  tools.js  dialog.js  settings.js
    test/*.test.js  test/fake-socket.js  test/browser.js  test/ui/*.test.js

---

### Task 1: Copy Web-IRC and repair the engine

**Files:** copy every tracked file of `../Web-IRC`; create `package.json`, `test/fake-socket.js`, `test/engine.test.js`; move `ircclient.js` to `js/ircclient.js`.

**Interfaces:**
- Produces: `export class IRCClient` (constructor `(cid, nick, server)`, `WSConnect(nick, url, protocol)`, `WSSend(line)`, `WSClose()`, `ParseLine(line)`, `addListener(event, receiver, fn)`, state `Me`, `IAL`, `ICL`, `Prefix`, `NickMode`, `ServerARGS`, `IrcV3Cap`, `SaslNick`, `SaslPass`).
- New engine events, each with `cid` first: `sasl (cid, ok, numeric, text)`, `nickinuse (cid, nick, text)`, `account (cid, nick, account)`, `line (cid, command, params[], tags, nick)` fired before state changes, `batchend (cid, {type, params, count})`.
- The tags object gains `history: true` while a `chathistory` batch is replayed.
- `FakeSocket` in `test/fake-socket.js`: drop-in for `WebSocket` with `sent[]`, `open()`, `receive(line)`, `drop(code)` and static `instances[]`.

- [ ] **Step 1:** Copy with `git -C ../Web-IRC archive HEAD | tar x`. Confirm with `diff` that nothing but `docs/` and `.git` differs. Commit: `Import Web-IRC unchanged`.
- [ ] **Step 2:** Move the engine, export the class, add `package.json` and `FakeSocket`.
- [ ] **Step 3:** Write failing tests. `boot()` returns a client whose socket is an opened `FakeSocket`; close it after each test so its ping timer stops.

```js
test('escaped tag values', () => assert.equal(tagsOf('@k=a\\sb\\:c\\\\ :n!u@h PRIVMSG me :x').k, 'a b;c\\'));
test('valueless tag', () => assert.equal(tagsOf('@solo :n!u@h PRIVMSG me :x').solo, ''));
test('requests new caps', () => { /* LS offering all */ for (const c of ['echo-message','account-tag','draft/chathistory']) assert.ok(requested.includes(c)); });
test('does not request unoffered caps', () => assert.deepEqual(requestedFor('batch'), ['batch']));
test('904 reports failure', () => assert.deepEqual(saslEvent(':s 904 me :SASL authentication failed').slice(1,3), [false, '904']));
test('903 reports success', () => assert.equal(saslEvent(':s 903 me :ok')[1], true));
test('433 reports nick', () => assert.equal(event('nickinuse', ':s 433 * Ryan :in use')[1], 'Ryan'));
test('part reason starting with #', () => { /* in #a and #b */ c.ParseLine(':me!u@h PART #a :#b is better'); assert.ok(!c.ICL['#a']); assert.ok(c.ICL['#b']); });
test('status message and unknown channel do not throw', () => { c.ParseLine(':n!u@h PRIVMSG @#a :x'); c.ParseLine(':n!u@h PRIVMSG #gone :x'); c.ParseLine(':n!u@h PART #gone'); c.ParseLine(':n!u@h KICK #gone z :x'); });
test('debug output hides secrets', () => { /* Debug on; AUTHENTICATE, NickServ REGISTER/IDENTIFY/SET PASSWORD/CONFIRM/RECOVER */ assert.ok(!debugText.includes('hunter2')); });
test('history lines are marked', () => assert.equal(replayed.tags.history, true));
```

- [ ] **Step 4:** Run `node --test`. Expected: FAIL on each.
- [ ] **Step 5:** Make them pass inside `js/ircclient.js`, keeping its style. SASL 902, 904, 905 and 906 count as failure, reported once per attempt; on failure do not send `CAP END`, the session closes the connection. Treat `900` as an `account` event for `Me`, and `901` as logout. Also emit `account` for `ACCOUNT` lines.
- [ ] **Step 6:** Run `node --test`. Expected: PASS. Commit: `Turn the IRC engine into a tested module`.

### Task 2: Formatting and links

**Files:** Create `js/format.js`, `test/format.test.js`.

**Interfaces:**
- Produces: `parseFormat(text) -> Segment[]`, `Segment = {text, bold, italic, underline, strike, mono, reverse, fg, bg, href, channel}` (unset fields omitted; `fg`/`bg` are CSS hex strings); `stripFormat(text) -> string`; `isImageUrl(url) -> boolean`.

- [ ] **Step 1:** Failing tests:

```js
assert.deepEqual(parseFormat('\x02hi\x02 x'), [{text:'hi',bold:true},{text:' x'}]);
assert.equal(parseFormat('\x0304,01red')[0].fg, '#FF0000');
assert.equal(stripFormat('\x0304Welcome\x0f 1'), 'Welcome 1');
assert.equal(parseFormat('see https://a.io/x_(y).')[1].href, 'https://a.io/x_(y)');
assert.equal(parseFormat('javascript:alert(1)')[0].href, undefined);
assert.equal(parseFormat('<img src=x onerror=1>')[0].text, '<img src=x onerror=1>');
assert.equal(parseFormat('join #help now')[1].channel, '#help');
assert.equal(isImageUrl('https://a.io/b.PNG?w=1'), true);
```

- [ ] **Step 2:** Run, expect FAIL. **Step 3:** Implement; take the 99-colour palette from the imported `index.html` `_Config.palette`; link only `http:` and `https:`; support `\x02 \x03 \x04 \x0f \x11 \x16 \x1d \x1e \x1f`. **Step 4:** Run, expect PASS. **Step 5:** Commit: `Add safe message formatting`.

### Task 3: Commands and message splitting

**Files:** Create `js/commands.js`, `test/commands.test.js`.

**Interfaces:**
- Produces: `parseInput(text, {target, isChannel}) -> Action[]`, where Action is `{type:'say'|'action', target, text}`, `{type:'raw', line, secret}`, `{type:'open', target}` or `{type:'error', text}`; `splitText(text, maxBytes) -> string[]`; `COMMANDS: {name, args, help}[]`; `isSecret(line) -> boolean`.

- [ ] **Step 1:** Failing tests, with `ctx = {target:'#a', isChannel:true}`:

```js
const raw = t => parseInput(t, ctx)[0].line;
assert.deepEqual(parseInput('one\r\n\r\ntwo', ctx).map(a => a.text), ['one','two']);
assert.equal(parseInput('//shrug', ctx)[0].text, '/shrug');
assert.equal(raw('/kick bob too loud'), 'KICK #a bob :too loud');
assert.equal(raw('/ban bob'), 'MODE #a +b bob!*@*');
assert.equal(raw('/op bob'), 'MODE #a +o bob');
assert.equal(raw('/topic new one'), 'TOPIC #a :new one');
assert.equal(raw('/part'), 'PART #a');
assert.equal(raw('/ns id pw'), 'PRIVMSG NickServ :id pw');
assert.equal(parseInput('/ns id pw', ctx)[0].secret, true);
assert.equal(raw('/lusers'), 'lusers');
assert.equal(parseInput('/msg', ctx)[0].type, 'error');
assert.equal(splitText('é'.repeat(300), 400).join(''), 'é'.repeat(300));
assert.ok(splitText('é'.repeat(300), 400).every(s => Buffer.byteLength(s) <= 400));
assert.ok(!splitText('👩‍🚀'.repeat(50), 60).join('').includes('�'));
```

- [ ] **Step 2:** Run, expect FAIL. **Step 3:** Implement every command the spec lists. Prefer splitting at spaces, then whole graphemes (`Intl.Segmenter`). Secret when services text starts with `register`, `identify`, `id`, `confirm`, `recover`, `group` or `set password`, via `/ns`, `/msg nickserv`, `/raw` alike. A command in a multi-line paste runs only if it is the first line; later lines are text. **Step 4:** Run, expect PASS. **Step 5:** Commit: `Add composer commands`.

### Task 4: Config, links and saved settings

**Files:** Create `config.js`, `js/links.js`, `js/settings.js`, `test/links.test.js`, `test/settings.test.js`.

**Interfaces:**
- Produces: `config = {networks: {id, name, url, protocol, swiftirc?}[], defaultNetwork:'swiftirc', defaultChannel:'#swiftirc', helpChannel:'#help', maxMessages:1000, historyPage:50, servicesTimeout:10000}`; `parseLink(search, config) -> {networkId, url, nick, channels[]}` (empty values when absent); `createSettings(storage) -> {get(), update(patch), signOut(networkId)}`.
- Settings: `{lastName, networks:[{id, name, url, protocol, account, password, channels[]}], notifications:false, staySignedIn:false}`, stored under `Web-Chat.settings`. `password` is kept only for the SwiftIRC entry and only while `staySignedIn` is true.

- [ ] **Step 1:** Failing tests:

```js
const live = '?perform=/server+-j+%23bullshit,%23discord,%23swiftirc+wss://irc.swiftirc.net:4443';
assert.deepEqual(parseLink(live, config).channels, ['#bullshit','#discord','#swiftirc']);
assert.equal(parseLink(live, config).networkId, 'swiftirc');
assert.equal(parseLink('?perform=/server+-i+Ryan+wss://fiery.swiftirc.net:4443', config).nick, 'Ryan');
assert.deepEqual(parseLink('?join=%23a,%23b', config).channels, ['#a','#b']);
for (const bad of ['?perform=/raw+OPER+x','?perform=/server+-j+%23a+wss://evil.io','?perform=/server+-j+%23a+wss://swiftirc.net.evil.io','?perform=/server+-j+%23a+ws://irc.swiftirc.net'])
  assert.deepEqual(parseLink(bad, config).channels, []);
assert.deepEqual(parseLink('?join=%23a%0D%0AQUIT', config).channels, []);
// settings: corrupt JSON, throwing getItem, throwing setItem -> defaults, no throw
// settings: password absent from the stored JSON when staySignedIn is false, for other networks, and after signOut
```

- [ ] **Step 2:** Run, expect FAIL. **Step 3:** Implement; network list from the imported `index.html`. **Step 4:** Run, expect PASS. **Step 5:** Commit: `Add config, links and settings`.

### Task 5: Store

**Files:** Create `js/store.js`, `test/store.test.js`.

**Interfaces:**
- Produces: `createStore({maxMessages})` with `networks: Map<id, Network>`, `active: {networkId, bufferKey}`, `focused: boolean`, `on(fn) -> off` (called as `fn({what, networkId, bufferKey})`), `addNetwork(id, name)`, `removeNetwork(id)`, `patchNetwork(id, patch)`, `openBuffer(id, name, type)`, `patchBuffer(id, key, patch)`, `closeBuffer(id, key)`, `renameDm(id, from, to)`, `addMessage(id, key, message)`, `setActive(id, key)`, `setFocused(bool)`, `totals() -> {unread, mentions}`.
- `Network = {id, name, status:'offline'|'connecting'|'online'|'reconnecting', me, account, buffers: Map}`.
- `Buffer = {key, name, type:'log'|'channel'|'dm', messages[], unread, mentions, joined, topic, modes, atStart, loadingOlder, typing: string[]}`.
- `Message = {id, msgid, time, kind:'message'|'action'|'notice'|'event'|'info'|'error', event, nick, account, text, self, mention, replyTo, history}`; `time` is ms.

- [ ] **Step 1:** Failing tests, one each: same `msgid` twice keeps one; out-of-order times end sorted; equal times keep arrival order; message 1001 drops the oldest; a live message in an inactive buffer adds unread; `history`, `self` and `event` messages never do; the active buffer adds none while focused and does while unfocused; `setActive` clears both counts; a live DM counts as a mention; key lookup ignores case; loading older messages into a full buffer keeps the older ones and drops the newest.
- [ ] **Step 2:** Run, expect FAIL. **Step 3:** Implement. **Step 4:** Run, expect PASS. **Step 5:** Commit: `Add the store`.

### Task 6: Session

**Files:** Create `js/session.js`, `test/session.test.js`.

**Interfaces:**
- Consumes: Tasks 1, 3, 5.
- Produces: `createSession({network, store, config, timers, random})` with `connect({name, password, channels, joinNothing}) -> Promise<{ok:true} | {ok:false, reason:'bad-password'|'name-in-use'|'bad-name'|'unreachable'|'banned', text}>`, `login(name, password)` (same result), `disconnect()`, `join(chan)`, `part(key)`, `send(key, text, {replyTo})`, `loadOlder(key)`, `members(key) -> {nick, prefix, rank, away, account}[]`, `myRank(key) -> number`, `typing(key, 'active'|'paused'|'done')`, `whois(nick) -> Promise<object>`, `list() -> Promise<{name, users, topic}[]>`, `raw(line)`, `on(event, fn) -> off`.
- Ranks: owner 5, admin 4, op 3, half-op 2, voice 1, none 0.
- Events: `notice (nick, text)`, where a listener returning `true` claims the notice and keeps it out of the log; `registration (accountOrNull)`; `name-owned (text, deadlineSeconds|null)`.

- [ ] **Step 1:** Failing tests with `FakeSocket` and fake timers, one each:
  - Guest: the first lines sent are `CAP LS 302`, `NICK`, `USER`; `#swiftirc` is joined after 376 or 422.
  - Login sends `AUTHENTICATE PLAIN`; 904 resolves `bad-password`, closes the socket, joins nothing and does not retry.
  - A password given but SASL not offered also fails, without continuing as a guest.
  - 433 as a guest resolves `name-in-use`; logged in, it connects as `name_` plus two digits and fires `name-owned`.
  - This captured NickServ notice fires `name-owned` with a deadline of 60, and the later forced `NICK` updates `me`:
    `This nickname is registered and has protection enabled. If it belongs to you, type` /
    `/msg NickServ IDENTIFY WebChatTest488 password to identify to your account.` /
    `Your nickname will be changed in 1 minute if you do not identify.`
  - 432 resolves `bad-name`; 465 resolves `banned` and stops retrying.
  - After a drop: status `reconnecting`; attempts at 1, 2, 4, 8, 16, then 30 s; open channels rejoined, parted ones not.
  - `disconnect()` during a pending retry cancels it.
  - Own join sends `CHATHISTORY LATEST #a * 50`; `loadOlder` sends `CHATHISTORY BEFORE #a msgid=<oldest> 50`, falling back to `timestamp=`; fewer than 50 returned sets `atStart`; without the capability nothing is sent and `atStart` is true.
  - Reconnect history repeating known messages adds none and leaves unread at 0.
  - With `echo-message` a sent message appears once; without it, still once.
  - Replies send `@+draft/reply=<msgid>`; incoming reply tags set `replyTo`.
  - Typing sends at most one `active` per 3 s; incoming typing expires after 6 s or on a message.
  - A CTCP `VERSION` gets a reply; other CTCPs never appear as chat.
  - Being kicked sets `joined:false` and keeps the messages. Error numerics 403, 404, 471, 473, 474, 475, 477, 482 add an `error` message in the channel concerned.
  - Secret lines never reach the store, including an echoed NickServ message.
- [ ] **Step 2:** Run, expect FAIL. **Step 3:** Implement. Mentions match the nick as a whole word, ignoring case. Lines over 400 bytes go through `splitText`. Nick changes rename an open DM. **Step 4:** Run, expect PASS. **Step 5:** Commit: `Add the session layer`.

### Task 7: Services

**Files:** Create `js/services.js`, `test/services.test.js`.

**Interfaces:**
- Consumes: the session's `raw` and `notice`.
- Produces: `createServices(session, {timeout, timers})`, each returning `Promise<{ok, code, text, data}>`: `registerName(password, email)`, `confirmName(code)`, `requestReset(name, email)`, `finishReset(name, code, newPassword)`, `recoverName(name)`, `registerChannel(chan, description)`, `accessList(chan)`, `accessAdd(chan, name, role)`, `accessRemove(chan, name)`; `checkPassword(password, nick) -> string|null`.
- `code` is `'ok'`, a named failure, `'unknown'` (text shown as received) or `'timeout'`. Requests to one service run one at a time.

- [ ] **Step 1:** Failing tests. Real replies, captured 2026-12-14, for `registerName`:

```
Nickname WebChatTest488 registered.
All new accounts must be confirmed. To confirm your account, type
/msg NickServ CONFIRM REGISTER AbCdEf123456789.
Your account will expire, if not confirmed, in 1 day.
```

  Expect `{ok:true, data:{code:'AbCdEf123456789'}}` (the final full stop is not part of the code). Without the code line, `data.code` is `null`. Also test: formatted text (`\x02`) still matches; "already registered", "Please wait 30 seconds", "must have been using this nick for at least", "Incorrect email address", "You must be a channel operator", "You must confirm your account" and "is already registered!" each give a named failure; unrecognized text gives `unknown` with the text unchanged; silence gives `timeout`; a notice from a user merely named like a service but not `NickServ` or `ChanServ` is ignored; `accessAdd('#a','bob','operator')` sends `ACCESS #a ADD bob AUTOOP` (also `AUTOHALFOP`, `AUTOVOICE`); `accessList` parses entries and an empty list; `checkPassword` rejects under 10 characters, spaces and the nick itself.
- [ ] **Step 2:** Run, expect FAIL. **Step 3:** Implement, taking wording from the Anope files named in the spec. Replies span several notices: finish 500 ms after the last one. **Step 4:** Run, expect PASS. **Step 5:** Commit: `Add NickServ and ChanServ requests`.

### Task 8: App shell and welcome

**Files:** Replace `index.html`; create `css/*`, `js/app.js`, `js/ui/dom.js`, `dialog.js`, `welcome.js`, `rail.js`, `sidebar.js`, `test/browser.js`, `test/ui/shell.test.js`. Delete `Qtv5.js`, `DragDropTouch.js`, `WebIRC-dialogs.js`, `WebIRC-subwindows.js`, `customaliases.js`, `style.css`, `images/`.

**Interfaces:**
- Produces: `el(tag, props, ...children)` in `dom.js` (strings become text nodes); `openDialog({title, body, actions}) -> {close}`; each UI file exports `mount(root, app) -> unmount`; `app = {config, settings, store, sessions: Map, services: Map, connect(networkId, opts), setActive(id, key)}`.
- `test/browser.js`: `openPage(query) -> {eval(fn, ...args), type(selector, text), click(selector), press(key), resize(w, h), screenshot(path), socket, close()}`. It serves the repo on localhost, starts `firefox --headless` with a throwaway profile, and drives it over WebDriver BiDi using Node's `WebSocket`. Only under test, it swaps the page's `WebSocket` for `FakeSocket` by preload script.

- [ ] **Step 1:** Failing UI tests: the page shows the welcome form; entering a name and submitting reaches `#swiftirc`; the live website link prefills its three channels and opens no socket before the click; a wrong password returns to the form with "That password didn't work" and the password field cleared; `staySignedIn` connects on load; unread and mention badges appear; a channel named `<b>x` renders as text.
- [ ] **Step 2:** Run `node --test test/ui/`, expect FAIL.
- [ ] **Step 3:** Build the layout in the spec with CSS grid, all colours as variables in `tokens.css`. Invoke `frontend-design:frontend-design` for the visual direction. Text contrast at least 4.5:1.
- [ ] **Step 4:** Run, expect PASS. Review a 1280x800 screenshot by eye. Commit: `Replace the window UI with the new shell`.

### Task 9: Messages and composer

**Files:** Create `js/ui/messages.js`, `js/ui/composer.js`, `test/ui/messages.test.js`.

**Interfaces:** Consumes `parseFormat`, `parseInput`, `COMMANDS`, the store and session. Produces `mount` for each, plus `groupMessages(messages) -> Group[]`, exported for a Node test.

- [ ] **Step 1:** Failing tests: messages by one author within 7 minutes group together; a run of joins, parts and quits becomes one expandable line; a day change adds a divider; `<script>` text shows literally; links have `rel="noopener noreferrer"` and open in a new tab; an image loads only after its button is clicked; scrolling to the top calls `loadOlder` once and keeps the reading position; new messages do not move someone who has scrolled up, who sees a "New messages" button; Enter sends, Shift+Enter adds a line, Enter during text composition (IME) does not send; `/` suggests commands; Tab completes nicks and channels; a channel not joined shows "Join" instead of the composer; `atStart` shows "This is as far back as it goes"; `/ns id pw` leaves no trace in the page or input history.
- [ ] **Step 2:** Run, expect FAIL. **Step 3:** Implement; add rows rather than redrawing the list. **Step 4:** Run, expect PASS. **Step 5:** Commit: `Add messages and composer`.

### Task 10: Members and moderation

**Files:** Create `js/ui/members.js`, `test/ui/members.test.js`.

**Interfaces:** Consumes `session.members`, `myRank`, `whois`, `raw`. Produces `mount` and `allowedActions(myRank, theirRank) -> string[]` from `message, whois, kick, ban, op, deop, voice, devoice`.

- [ ] **Step 1:** Failing tests: groups in rank order with counts; away people dimmed; rank 0 and 1 get only `message, whois`; a half-op can kick, ban and voice members but cannot act on ops; an op can act on ranks up to 3; kick and ban ask first and send the exact `KICK` and `MODE +b` lines; ops see edit topic and the ban list with unban; a 482 refusal is shown; 500 members render in under 200 ms.
- [ ] **Step 2:** Run, expect FAIL. **Step 3:** Implement. **Step 4:** Run, expect PASS. **Step 5:** Commit: `Add members and moderation`.

### Task 11: SwiftIRC tools

**Files:** Create `js/ui/tools.js`, `test/ui/tools.test.js`; modify `welcome.js`, `sidebar.js`.

**Interfaces:** Consumes Task 7's services and the session events `registration` and `name-owned`.

- [ ] **Step 1:** Failing tests: a guest sees "Keep the name Ryan? Register"; after registering, a "Confirm my name" button sends `CONFIRM REGISTER` with the code, or a code box appears if there was none; the banner reads "Confirm within 1 day to keep this name" until confirmed; a logged-in op in a channel without `+r` sees Register channel with the 30-day note, while a guest op sees "Register your name first"; `+r` hides it; Who has access lists, adds and removes by role; the forgot-password steps connect with `joinNothing`, run in order and then enter the chat; `name-owned` shows log in, or pick another name; "Take my name back" sends `RECOVER`, then `NICK` only if needed; none of these appear on other networks; password fields clear on close and after success.
- [ ] **Step 2:** Run, expect FAIL. **Step 3:** Implement. **Step 4:** Run, expect PASS. **Step 5:** Commit: `Add SwiftIRC account and channel tools`.

### Task 12: Networks, channel browser, settings, small screens

**Files:** Create `js/ui/settings.js`, `test/ui/rest.test.js`; modify `rail.js`, `sidebar.js`, `app.js`, `css/*`.

- [ ] **Step 1:** Failing tests: `+` lists the configured networks and accepts only a `wss://` address (also `ws://` when the page is `http:`); another network's password never reaches storage; browse channels filters the `LIST` result and joins; turning notifications on asks permission then, not before, and a refusal turns the setting back off; mentions and DMs notify only while unfocused; the title reads `(3) #swiftirc`; signing out deletes the saved password and disconnects; at 390x844 the sidebar and members slide in, close on Escape, and nothing scrolls sideways; every control is reachable by Tab and has a name; reduced motion turns off transitions.
- [ ] **Step 2:** Run, expect FAIL. **Step 3:** Implement. **Step 4:** Run, expect PASS. **Step 5:** Commit: `Add networks, settings and small-screen layout`.

### Task 13: Live check and README

**Files:** Rewrite `README.md`; fix whatever the check finds, with a test for each fix.

- [ ] **Step 1:** Run all tests: `node --test`. Expected: PASS.
- [ ] **Step 2:** In Firefox against SwiftIRC with the test account: log in; fail a login; use a throwaway unregistered `##` channel to test history, reply, typing, topic, op and kick between two connections; reconnect after a dropped socket. Join `#swiftirc` only to confirm guests can enter; post nothing there or in `#help`.
- [ ] **Step 3:** Ask the owner before registering a test channel. If agreed, check Register channel and Who has access, then drop the channel.
- [ ] **Step 4:** Write the README: what it is, how to serve it (`python3 -m http.server`), `config.js`, link formats, tests, and the own-address advice from the spec. State what was checked live and that password reset was not.
- [ ] **Step 5:** Commit: `Document Web-Chat and record live checks`.
