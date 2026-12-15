# Web-Chat: a modern way into SwiftIRC

Status: draft for approval, updated after a builder review. Items marked **(call)** were decided by the author, not requested.

## Intent

Web-IRC (`../Web-IRC`) is a classic, mIRC-style web client. Copy it to Web-Chat and
modernize the copy so it feels familiar to someone who knows Discord, as a possible
gateway to SwiftIRC. Web-IRC itself is not changed.

## Goals

- Someone who has never used IRC picks a name and is chatting within a few seconds.
- A Discord-like layout.
- Buttons for common SwiftIRC tasks: register a name, log in (SASL), register and
  manage a channel.
- Regulars can still type commands and use other networks.

## Non-goals

- Emoji reactions: the server's `CLIENTTAGDENY` blocks them.
- File uploads, voice or video, push notifications while the page is closed.
- Server or services changes, or a backend of our own.
- Docks, floating windows, monitor panels, font and colour dialogs, the bundled games
  (`customaliases.js`), multiple themes.
- Moving saved Web-IRC settings across. **(call)**

## Anti-goals

- A dark mIRC: the same windows with new colours.
- A newcomer having to understand IRC, NickServ or ChanServ to get started.
- A password appearing in chat, the debug log, a URL, or an error message.

## Approaches

1. **Plain JavaScript, no build step (chosen).** ES modules served as static files.
   Deploys by copying files and stays editable by anyone who can edit Web-IRC. Cost: we
   write our own screen updates.
2. **Preact with a build.** Screen updates come free, with more room to grow. Cost: npm,
   a build before each deploy, dependencies to maintain.

Ruled out: restyling the existing UI, whose `Qtv5.js` windows work against this layout.

## Constraints

- Static files only, no runtime dependencies. Current Firefox, Chrome and Safari.
- An `https://` page can only open `wss://` connections.
- Checked live on 2026-12-14, `wss://fiery.swiftirc.net:4443`, protocol `text.ircv3.net`:
  - UnrealIRCd 6.2.1; `sasl=ANONYMOUS,EXTERNAL,PLAIN`; `server-time`, `batch`,
    `message-tags`, `echo-message`, `account-notify`, `draft/chathistory`.
  - `CHATHISTORY=50`, `MSGREFTYPES=msgid,timestamp`, `NICKLEN=30`, `CHANNELLEN=32`,
    `TOPICLEN=360`, `PREFIX=(qaohv)~&@%+`, `CASEMAPPING=ascii`.
  - Allowed client tags: typing, reply, channel-context.
  - No `draft/account-registration`, so sign-up goes through NickServ.
  - NickServ: `REGISTER password email`. It advises 10+ characters, forbids spaces, and
    rejects the nickname as password.
    `RESETPASS nickname email` emails a code; `CONFIRM RESETPASS nickname code` logs you in;
    then `SET PASSWORD new-password`. Codes last 1 day.
    `RECOVER nickname [password]` removes whoever holds the nick or releases a services hold.
    New names must be confirmed within 1 day or they expire: `CONFIRM REGISTER code`.
    Observed: registering logs you in at once (numeric 900), and the notice itself
    contained the code.
  - `#swiftirc` is `+nrtHP`: guests are not muted, the server keeps history, and the topic
    is locked. `#help` is `+nrtH`. Guests speaking there is to be confirmed by hand.
  - ChanServ: `REGISTER channel [description]` needs a logged-in channel operator.
    `ACCESS channel ADD mask level`, `DEL`, `LIST`. Channels unused for 30 days are dropped.
- Channel history exists only where the server keeps it for that channel.

## Layout

    ┌────┬────────────┬──────────────────────┬──────────┐
    │ S  │ SwiftIRC   │ # swiftirc   topic   │ OPS      │
    │ +  │ # swiftirc │ Ryan  8:14 PM        │  Ryan    │
    │    │ # help   2 │   hey, welcome       │ MEMBERS  │
    │    │ DMs        │                      │  guest42 │
    │    │ you     ⚙  │ [Message #swiftirc ] │          │
    └────┴────────────┴──────────────────────┴──────────┘

- **Network rail:** one icon per connection, plus `+` to add a network.
- **Sidebar:** the network's log, channels, then DMs, with unread and mention badges.
  A "browse channels" button uses `LIST`. Your name, login state and settings sit at the bottom.
- **Messages:** grouped by author, with initials avatars coloured by nick. Joins, parts
  and quits are collapsed into one quiet line **(call)**. Day dividers, IRC formatting,
  clickable links, replies, and a typing line above the composer.
- **Members:** grouped by highest rank: owners `~`, admins `&`, ops `@`, half-ops `%`,
  voiced `+`, members. Away people are dimmed. Clicking one opens a card with message,
  whois, and any moderation actions the user is entitled to.
- **Phone width:** messages fill the screen; sidebar and members slide in.
- Dark only **(call)**. Evokes Discord's structure without its name, logo, icons or
  artwork; uses SwiftIRC's own branding.
- Works by keyboard, with visible focus, labelled controls and reduced-motion support.

## Getting in

    ┌─ Welcome to SwiftIRC ──────┐
    │ Name     [ Ryan          ] │
    │ ☐ I have an account        │
    │   Password [ ••••••••    ] │
    │ ☐ Stay signed in           │
    │        [ Start chatting ]  │
    └────────────────────────────┘

- **Guest:** connects, joins the default channel, then sees a dismissible "Keep the name
  Ryan? Register" banner. Default channel: `#swiftirc`, set in `config.js` **(call)**.
- **Account:** logs in over SASL PLAIN. An optional account name lets someone use any name
  that isn't registered to another person; left empty, the chat name is the account. A wrong password
  returns to this form with a plain message; it never silently continues as a guest.
- **Name in use:** a guest is asked for another name. An account holder gets a temporary
  name, then a "Take my name back" button.
- **Name belongs to an account:** services rename the guest after a warning (observed: 1 minute). When
  NickServ's notice arrives, show "This name belongs to someone. Log in or pick another",
  with the time limit if the notice gives one. If ignored, chat carries on and the forced
  rename is shown as "You're now Guest123". Entry is never blocked.
- **Take my name back:** already logged in, so send `RECOVER name`, then `NICK name` if
  services have not changed it.
- **Logging in later:** reconnects with SASL and rejoins open channels **(call)**.
- **Stay signed in:** off by default. When ticked, name and password are kept in
  `localStorage`, unencrypted, and the form says to leave it off on shared computers.
  Otherwise the password lives only in memory. Signing out deletes it.
- **Coming back:** with "stay signed in", a visit connects automatically and rejoins the
  same channels. Otherwise the form is prefilled with the last name. Channels, added
  networks and settings are always remembered; messages and guest sessions are not. **(call)**
- **Other networks:** `+` asks for name, optional account password and address. Those
  passwords are never saved, only held in memory. **(call)**
- **Dropped connection:** retries with growing delays, rejoins, shows a "Reconnecting" bar.

### Choosing channels

The welcome form says "Joining #swiftirc" with a Change link. Opening it shows suggested
channels to switch on or off and a box for any others; `config.js` sets the suggestions
and the order people join in.
It starts open for links and returning visitors. Clearing it joins nothing.

### Links

- `?join=#a,#b` (encoded) prefills channels on the welcome form.
- Web-IRC's `?perform=/server -j #chan wss://...` links still work, but only `-i`
  and `-j` are read, and the address must match a built-in network or be a `wss://` host
  under `swiftirc.net`. Anything else is ignored, so a link cannot run commands as the
  visitor. **(call)** The link swiftirc.net uses today must work:
  `?perform=/server+-j+%23bullshit,%23discord,%23swiftirc+wss://irc.swiftirc.net:4443`.
- A link's channels are added to the form or, for someone staying signed in, offered as a
  "Join" prompt. A link never connects or joins by itself.

## SwiftIRC tools

Shown only on the SwiftIRC connection. Each is a form that sends the command and shows
the result inside the form.

| Tool | Shown to | Sends |
|---|---|---|
| Register name | guests | NickServ `REGISTER password email` |
| Confirm name | after registering | NickServ `CONFIRM REGISTER code` |
| Forgot password | welcome form and failed login | `RESETPASS`, `CONFIRM RESETPASS`, `SET PASSWORD` |
| Get help | everyone | joins `#help` |
| Voice and video | registered channels | ChanServ `VC #chan`; operators also `SET ENABLED ON/OFF` |
| Register channel | logged-in channel operators | ChanServ `REGISTER #chan description` |
| Who has access | logged-in users; ChanServ decides | ChanServ `ACCESS LIST/ADD/DEL` |

- **Confirm name:** if NickServ's reply contains the code, show one "Confirm my name"
  button that sends it; otherwise ask for the code from the email. Until confirmed, the
  banner reads "Confirm within 1 day to keep this name".
- **Forgot password** connects under a temporary guest name without joining channels, asks
  for name and email, then for the emailed code and a new password, then enters the chat.
- **Who has access** offers Operator, Half-operator and Voice, not numbers. `ADD` accepts
  privilege names, so these send `AUTOOP`, `AUTOHALFOP` and `AUTOVOICE`, which stay correct
  if a channel has customized its levels. Entries are registered names; existing entries at
  other levels are listed with their number. **(call)**
- Operators who are guests see "Register your name first" on Register channel.
- That form explains the 30-day rule.
- A channel is treated as registered when it has mode `+r`; the button is then hidden.
- **Reading replies:** services answer with prose notices. Known success and failure
  wording becomes a friendly message. The wording comes from the services' own source,
  `../anope/modules/commands/{ns_register,ns_resetpass,ns_recover,cs_register,cs_access}.cpp`
  and `../anope/include/language.h`. The live version may differ slightly, so match on
  distinctive phrases and confirm with the test account. Unrecognized wording is shown as received, never
  guessed at. No answer in 10 seconds says so and offers a retry.
- Notices answering a form go to the form; all others go to the network's log.

### Moderation (any network)

Shown by rank, using ordinary IRC commands: edit topic, kick, ban and unban, ban list,
give or remove operator and voice. Kick and ban ask for confirmation. The server has the
final say, and its refusals are shown.

## Commands

A composer line starting with `/` is a command; `//` sends a literal slash. Supported:
`join part msg query me notice nick topic kick ban unban op deop voice devoice invite
whois away list ns cs raw quit`. Anything else goes to the server as typed. Typing `/`
suggests commands, and Tab completes nicks and channels. `/ns` and `/cs` lines holding
passwords (`register`, `identify`, `id`) are never echoed or logged.

## Structure

First commit: the Web-IRC files copied verbatim, so later diffs show what changed. Then
the old UI is removed once replaced. The MIT LICENSE stays.

    index.html          page shell
    config.js           networks, default channel, limits
    css/                tokens, layout, components
    js/ircclient.js     the existing engine, plus the changes below
    js/store.js         networks, channels, messages, unread; emits changes
    js/session.js       engine events -> store; connect, reconnect, login, history
    js/commands.js      parses composer input
    js/services.js      NickServ/ChanServ requests and reply matching
    js/format.js        IRC formatting and links -> safe DOM nodes
    js/ui/*.js          one file per area, reading the store
    test/               `node --test`, no packages

Dependencies run one way: engine -> session -> store -> ui. The engine never touches the
page; UI acts by calling session functions. All network text enters the page as text
nodes, never `innerHTML`.

### Engine changes

- Become a module; request `echo-message`, `account-tag`, `draft/chathistory`.
- Report SASL success and failure. Today 904 just ends negotiation, so a failed login
  looks like a success.
- Report "nickname in use". Today, without an alternate nick, 433 is ignored and the
  connection stalls.
- Fix tag unescaping: the callback compares the whole two-character match to single
  characters, so escaped values become `undefined`.
- Accept message tags that have no value.
- Keep login and password data out of debug output.

### History

On joining, request the latest 50 messages with `CHATHISTORY LATEST`; scrolling to the top
requests older ones with `BEFORE`. Messages are de-duplicated by `msgid` and ordered by
server time. History never raises unread counts or notifications. Where none is kept, the
channel shows "This is as far back as it goes". Up to 1000 messages per channel stay in
memory. **(call)**

### Media

Image links show a thumbnail only after a click, since loading one reveals the visitor's
IP address to that site. **(call)** Other links stay links.

### Notifications

Mentions and DMs badge the tab title. Desktop notifications are opt-in from settings.

### Networks

`config.js` carries over Web-IRC's network list. SwiftIRC is the default; `+` offers the
others or a custom `wss://` address. Only SwiftIRC gets the tools above.

## Hosting

The result is a folder of static files that runs at any address. Going live, and whether it
replaces Web-IRC at `chat.swiftirc.net`, is a separate later decision. Give it an address of
its own: saved passwords are readable by any other page on the same origin, so it should not
go on a shared one such as `swiftirc.github.io`.

## Testing

- Automated with `node --test`: engine changes, command parsing, formatting (including
  hostile input), services reply matching, store behaviour, link parsing.
- By hand in Firefox against SwiftIRC: guest entry, reconnect, history, narrow layout.
- Login and channel tools are checked live with a temporary account whose credentials are in
  `~/.config/swiftirc-webchat-test.json`, outside the repo. Never commit or print them.
- Password reset needs a real mailbox, so it is tested only against scripted replies and
  reported as such.

## Left to the builder

Colours, spacing, type, icons, wording, retry timing, and the order of work.
