/* EasyWallbox Smart Charging -- user-placeable on-demand paginated history.
 * The card NEVER subscribes to full session arrays, and never writes to EV.
 * The integration registers the JS resource; the user chooses the dashboard.
 */
class EasyWallboxSessionHistoryCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode: "open"});
    this._config = null;
    this._ha = null;
    this._offset = 0;
    this._size = 20;
    this._result = null;
    this._pending = false;
    this._error = "";
    this._connection = null;
    this._subscription = null;
    this._queued = false;
    this._generation = 0;
    this._ready = () => this._fetch();
  }

  connectedCallback() { this._connect(); }

  disconnectedCallback() {
    this._sensorReady = false;
    this._historySensor = null;
    this._generation++;
    this._connection?.removeEventListener("ready", this._ready);
    this._subscription?.then(unsub => unsub()).catch(() => {});
    this._subscription = null;
    this._connection = null;
    this._queued = false;
  }

  _connect() {
    const conn = this._ha?.connection;
    if (!this.isConnected || !conn || !this._config || conn === this._connection) return;
    if (this._connection) this.disconnectedCallback();
    this._connection = conn;
    conn.addEventListener("ready", this._ready);
    if (!this._ha.user?.is_admin) {
      this._watchHistorySensor();
      this._fetch();
      return;
    }
    // Subscribe before the first read so an archive change cannot be missed.
    const subscription = conn.subscribeEvents(event => {
      if (this._connection !== conn) return;
      if (this._config.entry_id && this._config.entry_id !== event.data.entry_id) return;
      this._fetch();
    }, "easywallbox_smart_history_changed");
    this._subscription = subscription;
    subscription.catch(() => {}).then(() => {
      if (this._subscription === subscription) this._fetch();
    });
  }

  setConfig(config) {
    if (!config || (config.page_size !== undefined &&
        (!Number.isInteger(Number(config.page_size)) ||
         Number(config.page_size) < 1 || Number(config.page_size) > 100))) {
      throw new Error("page_size deve essere un intero tra 1 e 100");
    }
    this._config = config;
    this._size = Number(config.page_size || 20);
    this._offset = 0;
    this._generation++;
    this._result = null;
    this._render();
    if (this._connection) this._fetch();
    else this._connect();
  }

  _watchHistorySensor() {
    // Family accounts cannot subscribe to arbitrary HA bus events.
    const states = this._ha.states || {};
    const previous = this._historySensor;
    const sensor = states[previous?.entity_id] || Object.values(states).find(s =>
      s.attributes && "totale_osservate" in s.attributes &&
      "ultima_sessione" in s.attributes &&
      (!this._config.entry_id ||
       this._ha.entities?.[s.entity_id]?.config_entry_id === this._config.entry_id));
    this._historySensor = sensor;
    if (sensor && previous !== sensor && this._sensorReady) this._fetch();
    this._sensorReady = true;
  }

  set hass(hass) {
    this._ha = hass;
    if (this._connection && this._connection === hass.connection && !hass.user?.is_admin)
      this._watchHistorySensor();
    this._connect();
  }

  getCardSize() { return 4; }

  async _fetch() {
    if (!this.isConnected || !this._config || !this._ha) return;
    if (this._pending) {
      this._queued = true;
      return;
    }
    const generation = this._generation;
    this._pending = true;

    this._render();
    try {
      const request = {type: "easywallbox_smart/sessions",
                       offset: this._offset, limit: this._size};
      if (this._config.entry_id) request.entry_id = this._config.entry_id;
      const result = await this._ha.callWS(request);
      if (generation !== this._generation) return;
      if (this._offset && this._offset >= result.count) {
        this._offset = 0;
        this._queued = true;
        return;
      }
      this._result = result;
      this._error = "";
    } catch (err) {
      if (generation !== this._generation) return;
      this._error = String(err && err.message || err);
    } finally {
      this._pending = false;
      if (this._queued) {
        this._queued = false;
        this._fetch();
      } else if (generation === this._generation) {
        this._render();
      }
    }
  }

  _move(next) {
    this._offset = next;
    this._fetch();
  }

  _render() {
    if (!this._config) return;
    const title = this._config.title || "Storico ricariche";
    const root = this.shadowRoot;
    root.innerHTML = `
      <style>
        ha-card { display: block; }
        .body { padding: 12px 16px 16px; }
        .heading { font-size: 18px; font-weight: 500; padding: 16px 16px 0; }
        .scroll { overflow-x: auto; }
        table { border-collapse: collapse; width: 100%; min-width: 300px; font-size: 14px; }
        th,td { padding: 8px 4px; border-bottom: 1px solid var(--divider-color); text-align: right; }
        th:first-child,td:first-child { text-align: left; }
        th { font-weight: 500; color: var(--secondary-text-color); }
        .footer { display: flex; align-items: center; gap: 8px; margin-top: 12px; justify-content: flex-end; }
        button { font: inherit; color: var(--primary-text-color); background: var(--card-background-color);
          border: 1px solid var(--divider-color); border-radius: 6px; padding: 6px 9px; cursor: pointer; }
        button:disabled { opacity: .45; cursor: default; }
        .message { color: var(--secondary-text-color); padding: 12px 0; }
      </style>
      <ha-card>
        <div class="heading"></div>
        <div class="body">
          <div class="message" id="message"></div>
          <div class="scroll"><table>
            <thead><tr><th>Fine ricarica</th><th>Automobile</th><th>Energia</th><th>Durata</th></tr></thead>
            <tbody id="rows"></tbody>
          </table></div>
          <div class="footer">
            <span id="paging"></span>
            <button id="prev">Precedenti</button>
            <button id="next">Successive</button>
            <button id="refresh">Aggiorna</button>
          </div>
        </div>
      </ha-card>`;
    root.querySelector(".heading").textContent = title;
    const msg = root.querySelector("#message");
    const data = this._result;
    msg.textContent = this._error ||
      (this._pending ? "Caricamento…" :
       data ? "Sessioni conservate: " + data.count +
              " · totali osservate: " + data.total_observed : "");
    const rows = root.querySelector("#rows");
    const durationLabel = (minutes) => {
      if (minutes == null || !Number.isFinite(Number(minutes))) return "—";
      const whole = Math.max(0, Math.round(Number(minutes)));
      return `${Math.floor(whole / 60)} h ${String(whole % 60).padStart(2, "0")} min`;
    };
    if (data && Array.isArray(data.sessions)) {
      for (const s of data.sessions) {
        const tr = document.createElement("tr");
        let stamp = "—";
        try {
          if (s.completed_at || s.detected_reset_at)
            stamp = new Intl.DateTimeFormat("it-IT", {
              dateStyle: "short", timeStyle: "short"
            }).format(new Date(s.completed_at || s.detected_reset_at));
        } catch (_) { /* invalid timestamp displayed as dash */ }
        for (const value of [stamp, s.vehicle || "Non identificata",
                             s.energy_kwh == null ? "—" : `${s.energy_kwh} kWh`,
                             durationLabel(s.duration_min)]) {
          const cell = document.createElement("td");
          cell.textContent = String(value ?? "—");
          tr.appendChild(cell);
        }
        rows.appendChild(tr);
      }
      if (!data.sessions.length && !this._error && !this._pending) {
        const status = data.archive_status || {};
        if (status.active) {
          msg.textContent = status.awaiting_firmware_reset ?
            "Distacco rilevato: in attesa della chiusura dei contatori ESPHome." :
            "Sessione attiva: sarà archiviata alla chiusura dei contatori ESPHome.";
        } else if (status.last_outcome ===
                   "discarded_insufficient_observed_counters") {
          msg.textContent = "Ultimo distacco rilevato, ma energia o minuti " +
            "non validi/sufficienti: nessuna riga salvata. Verifica le entità " +
            "Session Energy e Session Duration nelle Opzioni.";
        } else {
          msg.textContent = "Nessuna sessione archiviata.";
        }
      }
    }
    const paging = root.querySelector("#paging");
    paging.textContent = data && data.count ?
      `${this._offset+1}–${Math.min(this._offset+this._size,data.count)} / ${data.count}` : "";
    const prev = root.querySelector("#prev");
    const next = root.querySelector("#next");
    prev.disabled = this._pending || this._offset === 0;
    next.disabled = this._pending || !data || !data.has_more;
    prev.onclick = () => this._move(Math.max(0,this._offset-this._size));
    next.onclick = () => this._move(this._offset+this._size);
    root.querySelector("#refresh").onclick = () => this._fetch();
  }
}
if (!customElements.get("easywallbox-session-history-card")) {
  customElements.define("easywallbox-session-history-card", EasyWallboxSessionHistoryCard);
}
window.customCards = window.customCards || [];
if (!window.customCards.some(x => x.type === "easywallbox-session-history-card")) {
  window.customCards.push({type: "easywallbox-session-history-card",
    name: "EasyWallbox - Storico ricariche",
    description: "Storico paginato caricato su richiesta, senza attributi giganti."});
}
