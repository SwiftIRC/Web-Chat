// Everything you are likely to want to change lives here.
const network = (id, name, url, extra) => ({ id, name, url, protocol: 'text.ircv3.net', ...extra });

export const config = {
  // The first network is the one newcomers land on. Only a network marked
  // `swiftirc` gets the NickServ and ChanServ buttons.
  networks: [
    network('swiftirc', 'SwiftIRC', 'wss://fiery.swiftirc.net:4443', { swiftirc: true }),
    network('ergo', 'Ergo', 'wss://irc.ergo.chat/webirc'),
    network('ergo-test', 'Ergo Test', 'wss://testnet.ergo.chat/webirc'),
    network('synirc', 'synIRC', 'wss://irc.synirc.net:7000'),
    network('skychatz', 'SkyChatz', 'wss://galaxy.skychatz.org:8000'),
    network('hybridirc', 'HybridIRC', 'wss://nexus.hybridirc.com:7002'),
    network('pirateirc', 'PirateIRC', 'wss://webchat.pirateirc.net/webirc'),
    // Their shared address, irc-websocket.digitalirc.org, sometimes leads to a server with the wrong certificate.
    network('digitalirc', 'DigitalIRC', 'wss://teacup.digitalirc.org:8443'),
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
