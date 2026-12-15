// Everything on screen is drawn from here. Holds data and reports changes;
// knows nothing about IRC or the page.

const CHAT = new Set(['message', 'action', 'notice']);
const lower = name => name.toLowerCase();

export function createStore({ maxMessages }) {
  const listeners = new Set();
  const extra = new WeakMap(); // buffer -> {ids, limit}
  let nextId = 1;

  const emit = (what, networkId, bufferKey, detail) => {
    for (const fn of [...listeners]) fn({ what, networkId, bufferKey, ...detail });
  };
  const find = (networkId, name) => store.networks.get(networkId)?.buffers.get(lower(name ?? ''));

  function trim(buffer) {
    const { ids, limit } = extra.get(buffer);
    const surplus = buffer.messages.length - limit;
    if (surplus <= 0) return;
    for (const old of buffer.messages.splice(0, surplus)) ids.delete(old.msgid);
    buffer.atStart = false;
  }

  function clearCounts({ networkId, bufferKey }) {
    const buffer = find(networkId, bufferKey);
    if (!buffer || (!buffer.unread && !buffer.mentions)) return;
    buffer.unread = buffer.mentions = 0;
    emit('buffer', networkId, buffer.key);
  }

  function activate(networkId, bufferKey) {
    const left = find(store.active.networkId, store.active.bufferKey);
    if (left) { extra.get(left).limit = maxMessages; trim(left); }
    store.active = { networkId, bufferKey };
    emit('active', networkId, bufferKey);
    if (store.focused) clearCounts(store.active);
  }

  const store = {
    networks: new Map(),
    active: { networkId: null, bufferKey: null },
    focused: true,

    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    addNetwork(id, name) {
      if (!store.networks.has(id)) {
        store.networks.set(id, { id, name, status: 'offline', me: '', account: null, buffers: new Map() });
        emit('network', id);
      }
      return store.networks.get(id);
    },
    removeNetwork(id) {
      if (!store.networks.delete(id)) return;
      emit('network', id);
      if (store.active.networkId === id) {
        const next = store.networks.values().next().value;
        activate(next?.id ?? null, next?.buffers.keys().next().value ?? null);
      }
    },
    patchNetwork(id, patch) {
      const network = store.networks.get(id);
      if (network) { Object.assign(network, patch); emit('network', id); }
    },

    openBuffer(id, name, type) {
      const network = store.networks.get(id);
      const key = lower(name);
      if (!network.buffers.has(key)) {
        const buffer = {
          key, name, type, messages: [], unread: 0, mentions: 0, joined: false,
          topic: '', modes: '', atStart: false, loadingOlder: false, typing: [],
        };
        extra.set(buffer, { ids: new Set(), limit: maxMessages });
        network.buffers.set(key, buffer);
        emit('buffer', id, key);
      }
      return network.buffers.get(key);
    },
    patchBuffer(id, name, patch) {
      const buffer = find(id, name);
      if (buffer) { Object.assign(buffer, patch); emit('buffer', id, buffer.key); }
    },
    closeBuffer(id, name) {
      const buffer = find(id, name);
      if (!buffer) return;
      const { buffers } = store.networks.get(id);
      const keys = [...buffers.keys()], at = keys.indexOf(buffer.key);
      buffers.delete(buffer.key);
      emit('buffer', id, buffer.key);
      if (store.active.networkId === id && store.active.bufferKey === buffer.key) {
        activate(id, keys[at - 1] ?? keys[at + 1] ?? null);
      }
    },
    renameDm(id, from, to) {
      const buffer = find(id, from);
      if (buffer?.type !== 'dm') return;
      const { buffers } = store.networks.get(id);
      const key = lower(to);
      if (key !== buffer.key && buffers.has(key)) return;
      const wasActive = store.active.networkId === id && store.active.bufferKey === buffer.key;
      buffers.delete(buffer.key);
      Object.assign(buffer, { key, name: to });
      buffers.set(key, buffer);
      emit('buffer', id, key);
      if (wasActive) activate(id, key);
    },

    addMessage(id, name, message) {
      const buffer = find(id, name);
      if (!buffer) return null;
      const { ids } = extra.get(buffer);
      if (message.msgid && ids.has(message.msgid)) return null;
      if (message.msgid) ids.add(message.msgid);
      const added = { msgid: null, event: null, nick: '', account: null, text: '', self: false, mention: false, replyTo: null, history: false, ...message, id: nextId++ };
      let at = buffer.messages.length;
      while (at > 0 && buffer.messages[at - 1].time > added.time) at--;
      buffer.messages.splice(at, 0, added);
      if (added.history) extra.get(buffer).limit = Math.max(extra.get(buffer).limit, buffer.messages.length);
      trim(buffer);

      const seen = store.focused && store.active.networkId === id && store.active.bufferKey === buffer.key;
      if (CHAT.has(added.kind) && !added.history && !added.self && !seen) {
        buffer.unread++;
        if (added.mention || buffer.type === 'dm') buffer.mentions++;
      }
      emit('message', id, buffer.key, { message: added });
      return added;
    },

    setActive(id, name) {
      const buffer = find(id, name);
      if (buffer && (store.active.networkId !== id || store.active.bufferKey !== buffer.key)) activate(id, buffer.key);
    },
    setFocused(focused) {
      store.focused = focused;
      if (focused) clearCounts(store.active);
    },
    totals() {
      const total = { unread: 0, mentions: 0 };
      for (const network of store.networks.values()) {
        for (const buffer of network.buffers.values()) {
          total.unread += buffer.unread;
          total.mentions += buffer.mentions;
        }
      }
      return total;
    },
  };
  return store;
}
