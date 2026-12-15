// Everything you are likely to want to change lives here.
const network = (id, name, url, extra) => ({ id, name, url, protocol: 'text.ircv3.net', ...extra });

export const config = {
  // The first network is the one newcomers land on. Only a network marked
  // `swiftirc` gets the NickServ and ChanServ buttons.
  networks: [
    network('swiftirc', 'SwiftIRC', 'wss://fiery.swiftirc.net:4443', { swiftirc: true }),
    network('libera', 'Libera.Chat', 'wss://web.libera.chat/webirc/websocket/'),
    network('unreal', 'Unreal', 'wss://irc.unrealircd.org'),
    network('ergo', 'Ergo', 'wss://irc.ergo.chat/webirc'),
    network('ergo-test', 'Ergo Test', 'wss://testnet.ergo.chat/webirc'),
    network('hybridirc', 'HybridIRC', 'wss://nexus.hybridirc.com:7002'),
    network('wrnet', 'WRNet', 'wss://irc.wrestlingnewssource.com:8000'),
    network('pirateirc', 'PirateIRC', 'wss://webchat.pirateirc.net/webirc'),
    network('fleenode', 'fleenode.chat', 'wss://irc.fleenode.chat:8000'),
    network('digitalirc', 'DigitalIRC', 'wss://irc-websocket.digitalirc.org:8443'),
    network('libertacasa', 'LibertaCasa', 'wss://liberta.casa/webirc'),
  ],
  defaultNetwork: 'swiftirc',
  defaultChannel: '#swiftirc',
  helpChannel: '#help',
  classicClient: 'https://client.swiftirc.net/', // linked from the welcome screen; '' hides it
  // Offered on the welcome screen. Pick ones that guests are able to join.
  // People join in this order, and the first channel they join is the one that opens.
  suggestedChannels: ['#swiftirc', '#discord', '#bullshit', '#help', '#rshelp', '#programming', '#minecraft', '#games', '#cooking'],
  maxMessages: 1000,      // kept in memory for each channel
  historyPage: 50,        // messages asked for at a time
  servicesTimeout: 10000, // ms to wait for NickServ or ChanServ
};
