# Web-Chat

A modern web client for [SwiftIRC](https://swiftirc.net/). Pick a name and you're chatting, with
no IRC knowledge needed. It grew out of [Web-IRC](https://github.com/SwiftIRC/Web-IRC) and still
uses its IRC engine.

- Channels, private messages, members, replies, typing indicators and message history.
- Buttons for registering a name, logging in, resetting a password, registering and running a channel,
  and joining its voice and video room.
- Every IRC command still works: type `/` to see the common ones. Anything else is sent to the server as typed.
- Other IRC networks, on a computer or a phone.

## Running it

There is nothing to build or install. With Node 22 or newer:

    npm run serve

Then open http://localhost:8080. Use `PORT=3000 npm run serve` for another port. Any other web server
works too.

To publish it, copy these to your server: `index.html`, `config.js`, `favicon.ico`, `css/`,
`images/` and `js/`.

**Give it an address of its own.** People who choose "Stay signed in" have their password saved in
their browser, unencrypted, where any other page on the same address could read it. Don't put it
on a shared address such as `swiftirc.github.io`.

A page served over `https://` can only connect to `wss://` servers. Browsers enforce this.

If your web server sends a `Content-Security-Policy` header, its `connect-src` must allow every network
in `config.js`, or browsers will block them. `connect-src 'self' wss:` allows them all, and any address
people type in themselves.

## Changing it

`config.js` holds the networks, the channel newcomers land in, the channels suggested to them, the help channel and a few limits.
Only a network marked `swiftirc: true` gets the NickServ and ChanServ buttons.

    js/ircclient.js   the IRC engine; knows nothing about the page
    js/session.js     one connection: turns engine events into store changes
    js/store.js       everything that is on screen
    js/services.js    asks NickServ and ChanServ, and reads their answers
    js/commands.js    what you type becomes actions
    js/format.js      IRC colours and links, as data
    js/ui/            draws the store; one file per area

Text from the network is only ever added to the page as text, never as HTML. Please keep it that way.

## Links

| Link | What it does |
|---|---|
| `?join=%23help,%23minecraft` | Fills in the channels to join |
| `?perform=/server+-j+%23help+wss://irc.swiftirc.net:4443` | The same, in Web-IRC's format |

Web-IRC links may also suggest a name with `-i`. Nothing else in a link is used, and only listed networks
and `wss://` addresses under `swiftirc.net` are accepted. Opening a link never connects or joins by itself.

## Tests

    npm test

Needs Node 22 or newer, and Firefox for the interface tests. There are no packages to install: the
tests drive Firefox directly, against the pretend server in `test/fake-server.js`.

## License

MIT. See [LICENSE](LICENSE).
