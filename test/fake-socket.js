// Drop-in replacement for WebSocket. Used by the Node tests and, under test
// only, inside the browser page.
export class FakeSocket extends EventTarget {
  static instances = [];
  constructor(url, protocol) {
    super();
    this.url = url;
    this.protocol = protocol;
    this.readyState = 0;
    this.sent = [];
    this.onsend = null;
    FakeSocket.instances.push(this);
  }
  send(line) {
    if (this.readyState !== 1) throw new Error('FakeSocket is not open');
    this.sent.push(line);
    this.onsend?.(line);
  }
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }
  receive(...lines) {
    for (const line of lines) {
      const event = new Event('message');
      event.data = line;
      this.dispatchEvent(event);
    }
  }
  close(code = 1000) { this.drop(code); }
  drop(code = 1006) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    const event = new Event('close');
    event.code = code;
    event.reason = '';
    this.dispatchEvent(event);
  }
}
