const assert = require("node:assert/strict");
const test = require("node:test");
const tick = () => new Promise(resolve => setImmediate(resolve));
global.window = {};
global.HTMLElement = class { attachShadow() {} };
let Card;
global.customElements = {get() {}, define(name, klass) { Card = klass; }};
require("../custom_components/easywallbox_smart/frontend/session-history-card.js");

test("archive signals refresh one page, coalesce during reads and unsubscribe", async () => {
  let signal, ready, finish, calls = 0, closed = 0;
  const connection = {
    addEventListener(type, cb) { assert.equal(type, "ready"); ready = cb; },
    removeEventListener(type, cb) { assert.equal(cb, ready); ready = null; },
    async subscribeEvents(cb, type) {
      assert.equal(type, "easywallbox_smart_history_changed");
      signal = id => cb({data: {entry_id: id}});
      return () => { closed++; };
    },
  };
  const ha = {user: {is_admin: true}, connection, async callWS(req) {
    assert.equal(req.type, "easywallbox_smart/sessions");
    assert.equal(req.entry_id, "a");
    calls++;
    if (calls === 2) await new Promise(resolve => {finish = resolve;});
    return {count: calls, sessions: []};
  }};
  const card = new Card();
  card._render = () => {};
  card.isConnected = true;
  card.setConfig({entry_id: "a"});
  card.hass = ha;
  await tick();
  card.hass = ha;
  signal("b");
  assert.equal(calls, 1);
  signal("a");
  signal("a");
  signal("a");
  assert.equal(calls, 2);
  finish();
  await tick();
  assert.equal(card._result.count, 3);
  ready();
  await tick();
  assert.equal(calls, 4);
  card.isConnected = false;
  card.disconnectedCallback();
  await tick();
  assert.equal(closed, 1);
  assert.equal(ready, null);
  card.isConnected = true;
  card.connectedCallback();
  await tick();
  assert.equal(calls, 5);
});

test("family accounts listen to the history sensor without privileged events", async () => {
  const card = new Card();
  let calls = 0;
  card._render = () => {};
  card.isConnected = true;
  card.setConfig({});
  const entry = {entity_id:"sensor.history", attributes:{ultima_sessione:null, totale_osservate:0}};
  const ha = {user:{is_admin:false}, connection:{addEventListener() {}},
    states:{"sensor.history":entry}, async callWS(){calls++;return {count:0};}};
  card.hass = ha;
  await tick();
  card.hass = ha;
  assert.equal(calls,1);
  ha.states["sensor.history"] = {...entry,state:"1"};
  card.hass = ha;
  await tick();
  assert.equal(calls,2);
});
