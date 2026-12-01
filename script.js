(() => {
  "use strict";

  const TOTAL_SLOTS = 20;
  const HISTORY_KEY = "smart-parking-history-v1";
  const MAX_HISTORY = 50;
  const WIFI_CONFIG_KEY = "smart-parking-wifi-v1";
  const WIFI_POLL_MS = 2000;

  const state = {
    connected: false,
    connectionType: null, // 'serial' | 'wifi' | 'demo'
    demo: false,
    demoTimer: null,
    port: null,
    reader: null,
    writer: null,
    readBuffer: "",
    wifiTimer: null,
    wifiConfig: loadWifiConfig(),
    status: {
      entryCm: null,
      exitCm: null,
      occupied: 0,
      available: TOTAL_SLOTS,
      total: TOTAL_SLOTS,
      gate: "closed",
      auto: true,
      slots: Array(TOTAL_SLOTS).fill(false),
      wifiConnected: false,
      ip: "",
    },
  };

  const el = {
    connectionPill: document.getElementById("connectionPill"),
    connectionText: document.getElementById("connectionText"),
    connectBtn: document.getElementById("connectBtn"),
    demoBtn: document.getElementById("demoBtn"),
    availableValue: document.getElementById("availableValue"),
    availableMeta: document.getElementById("availableMeta"),
    occupiedValue: document.getElementById("occupiedValue"),
    gateValue: document.getElementById("gateValue"),
    gateMeta: document.getElementById("gateMeta"),
    lastEventValue: document.getElementById("lastEventValue"),
    lastEventTime: document.getElementById("lastEventTime"),
    modeBadge: document.getElementById("modeBadge"),
    gateBadge: document.getElementById("gateBadge"),
    slotsContainer: document.getElementById("slotsContainer"),
    entrySensor: document.getElementById("entrySensor"),
    exitSensor: document.getElementById("exitSensor"),
    gateArm: document.getElementById("gateArm"),
    gateStatusText: document.getElementById("gateStatusText"),
    carIcon: document.getElementById("carIcon"),
    openGateBtn: document.getElementById("openGateBtn"),
    closeGateBtn: document.getElementById("closeGateBtn"),
    autoBtn: document.getElementById("autoBtn"),
    resetBtn: document.getElementById("resetBtn"),
    clearHistoryBtn: document.getElementById("clearHistoryBtn"),
    historyBody: document.getElementById("historyBody"),
    wifiBadge: document.getElementById("wifiBadge"),
    wifiSsidInput: document.getElementById("wifiSsidInput"),
    wifiPassInput: document.getElementById("wifiPassInput"),
    espHostInput: document.getElementById("espHostInput"),
    saveWifiBtn: document.getElementById("saveWifiBtn"),
    connectWifiBtn: document.getElementById("connectWifiBtn"),
    disconnectWifiBtn: document.getElementById("disconnectWifiBtn"),
    copySketchConfigBtn: document.getElementById("copySketchConfigBtn"),
    wifiHint: document.getElementById("wifiHint"),
  };

  function loadWifiConfig() {
    try {
      const raw = localStorage.getItem(WIFI_CONFIG_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return {
        ssid: typeof parsed.ssid === "string" ? parsed.ssid : "",
        password: typeof parsed.password === "string" ? parsed.password : "",
        host: typeof parsed.host === "string" ? parsed.host : "",
      };
    } catch {
      return { ssid: "", password: "", host: "" };
    }
  }

  function saveWifiConfig() {
    localStorage.setItem(WIFI_CONFIG_KEY, JSON.stringify(state.wifiConfig));
  }

  function normalizeHost(host) {
    const raw = String(host || "").trim();
    if (!raw) return "";
    const withProto = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
    return withProto.replace(/\/+$/, "");
  }

  function nowTime() {
    return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  let history = loadHistory();

  function saveHistory() {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, MAX_HISTORY)));
  }

  function addHistory(event, details, available = state.status.available) {
    const item = { time: nowTime(), event, details, available };
    history.unshift(item);
    history = history.slice(0, MAX_HISTORY);
    saveHistory();
    renderHistory();
    el.lastEventValue.textContent = event;
    el.lastEventTime.textContent = item.time;
  }

  function eventClass(name) {
    const n = String(name).toLowerCase();
    if (n.includes("denied") || n.includes("full") || n.includes("error") || n.includes("failed")) return "danger";
    if (n.includes("manual") || n.includes("mode") || n.includes("reset") || n.includes("wifi")) return "warn";
    return "";
  }

  function renderHistory() {
    if (!history.length) {
      el.historyBody.innerHTML = '<tr class="empty-row"><td colspan="4">No events yet.</td></tr>';
      return;
    }
    el.historyBody.innerHTML = history.map(item => `
      <tr>
        <td>${escapeHtml(item.time)}</td>
        <td><span class="event-chip ${eventClass(item.event)}">${escapeHtml(item.event)}</span></td>
        <td>${escapeHtml(item.details)}</td>
        <td>${item.available}</td>
      </tr>
    `).join("");
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function renderSlots() {
    el.slotsContainer.innerHTML = state.status.slots.map((occupied, i) => `
      <div class="slot ${occupied ? "occupied" : "free"}">
        <div class="slot-name">SLOT ${String(i + 1).padStart(2, "0")}</div>
        <div class="slot-state">${occupied ? "Occupied" : "Available"}</div>
        <div class="slot-detail">${occupied ? "Vehicle detected in this slot" : "Ready for parking"}</div>
      </div>
    `).join("");
  }

  function setConnection(connected, label, type = null) {
    state.connected = connected;
    state.connectionType = connected ? type : (state.demo ? "demo" : null);
    const pillActive = connected || state.demo;
    el.connectionPill.classList.toggle("connected", pillActive);
    el.connectionText.textContent = label;
    el.connectBtn.textContent = state.connectionType === "serial" ? "Disconnect Serial" : "Connect Serial";
    el.connectWifiBtn.textContent = state.connectionType === "wifi" ? "Disconnect WiFi" : "Connect via WiFi";
    el.wifiBadge.textContent = state.connectionType === "wifi" ? "WIFI CONNECTED" : "WIFI READY";
    el.wifiBadge.classList.toggle("subtle", state.connectionType !== "wifi");
  }

  function render() {
    const s = state.status;
    el.availableValue.textContent = s.available;
    el.availableMeta.textContent = `of ${s.total} total`;
    el.occupiedValue.textContent = s.occupied;
    el.gateValue.textContent = String(s.gate).toUpperCase();
    el.gateMeta.textContent = s.auto ? "Automatic mode" : "Manual override";
    el.modeBadge.textContent = s.auto ? "AUTO" : "MANUAL";
    el.modeBadge.classList.toggle("alert", !s.auto);
    el.gateBadge.textContent = s.available === 0 ? "LOT FULL" : "SERVO READY";
    el.gateBadge.classList.toggle("alert", s.available === 0);

    el.entrySensor.textContent = s.entryCm == null ? "-- cm" : `${s.entryCm} cm`;
    el.exitSensor.textContent = s.exitCm == null ? "-- cm" : `${s.exitCm} cm`;

    const open = s.gate === "open";
    el.gateArm.classList.toggle("open", open);
    el.gateStatusText.textContent = open
      ? (s.auto ? "Gate is open. It will close automatically after the vehicle clears." : "Gate is manually open.")
      : (s.available === 0 ? "Gate is closed. Parking is full." : "Gate is closed. Entry allowed when slots are available.");

    renderSlots();
  }

  function normalizeStatus(data) {
    const slots = Array.isArray(data.slots) ? data.slots.slice(0, TOTAL_SLOTS) : state.status.slots;
    while (slots.length < TOTAL_SLOTS) slots.push(false);
    const available = typeof data.available === "number" ? data.available : slots.filter(s => !s).length;
    const occupied = typeof data.occupied === "number" ? data.occupied : (TOTAL_SLOTS - available);
    return {
      entryCm: Number.isFinite(data.entryCm) ? data.entryCm : state.status.entryCm,
      exitCm: Number.isFinite(data.exitCm) ? data.exitCm : state.status.exitCm,
      occupied,
      available,
      total: typeof data.total === "number" ? data.total : TOTAL_SLOTS,
      gate: data.gate === "open" ? "open" : "closed",
      auto: data.auto !== false,
      slots: slots.map(Boolean),
      wifiConnected: Boolean(data.wifiConnected),
      ip: typeof data.ip === "string" ? data.ip : state.status.ip,
    };
  }

  function handleStatus(data) {
    const prev = { ...state.status, slots: [...state.status.slots] };
    state.status = normalizeStatus(data);
    render();

    if (data.event) {
      const label = String(data.event).replace(/_/g, " ");
      const reason = data.reason ? String(data.reason).replace(/_/g, " ") : "ESP32 report";
      addHistory(label, reason, state.status.available);
    } else if (prev.available !== state.status.available) {
      addHistory("availability changed", `Available slots: ${state.status.available}`, state.status.available);
    }
  }

  async function sendCommand(cmd) {
    const payload = JSON.stringify({ cmd }) + "\n";
    if (state.connectionType === "serial" && state.writer) {
      await state.writer.write(payload);
      return;
    }
    if (state.connectionType === "wifi") {
      await sendWifiCommand(cmd);
      return;
    }
    if (state.demo) {
      handleDemoCommand(cmd);
      return;
    }
    addHistory("command not sent", "Connect ESP32 via WiFi/Serial or start demo mode.", state.status.available);
  }

  function handleDemoCommand(cmd) {
    const s = state.status;
    if (cmd === "open_gate") {
      s.auto = false;
      s.gate = "open";
      handleStatus({ ...s, event: "gate_opened", reason: "manual_demo" });
    } else if (cmd === "close_gate") {
      s.auto = false;
      s.gate = "closed";
      handleStatus({ ...s, event: "gate_closed", reason: "manual_demo" });
    } else if (cmd === "auto") {
      s.auto = true;
      handleStatus({ ...s, event: "mode_changed", reason: "auto_demo" });
    } else if (cmd === "status") {
      handleStatus({ ...s, event: "status_request", reason: "demo" });
    } else if (cmd === "reset") {
      state.status = { ...state.status, occupied: 0, available: TOTAL_SLOTS, gate: "closed", auto: true, slots: Array(TOTAL_SLOTS).fill(false), entryCm: 180, exitCm: 180 };
      handleStatus({ ...state.status, event: "system_reset", reason: "demo" });
    }
  }

  async function connectSerial() {
    if (state.connectionType === "wifi") await disconnectWifi(false);
    if (!("serial" in navigator)) {
      addHistory("serial unavailable", "Use Chrome or Edge for Web Serial, or connect via WiFi/demo.");
      alert("Web Serial is not available in this browser. Use Chrome/Edge, or use WiFi/Demo mode.");
      return;
    }
    if (state.connectionType === "serial") {
      await disconnectSerial();
      return;
    }

    try {
      state.port = await navigator.serial.requestPort();
      await state.port.open({ baudRate: 115200 });
      state.writer = state.port.writable.getWriter();
      setConnection(true, "Connected via Serial", "serial");
      addHistory("serial connected", "ESP32 serial port opened.", state.status.available);
      readSerialLoop();
      await sendCommand("status");
    } catch (err) {
      console.error(err);
      addHistory("serial error", err.message || "Failed to connect.", state.status.available);
      setConnection(false, "Disconnected");
    }
  }

  async function disconnectSerial(log = true) {
    try {
      if (state.reader) { await state.reader.cancel(); state.reader.releaseLock(); }
      if (state.writer) { state.writer.releaseLock(); }
      if (state.port) { await state.port.close(); }
    } catch (err) {
      console.warn("Disconnect error", err);
    }
    state.port = null;
    state.reader = null;
    state.writer = null;
    state.readBuffer = "";
    if (state.connectionType === "serial") setConnection(false, "Disconnected");
    if (log) addHistory("serial disconnected", "Serial port closed.", state.status.available);
  }

  async function readSerialLoop() {
    if (!state.port?.readable) return;
    const decoder = new TextDecoderStream();
    state.port.readable.pipeTo(decoder.writable).catch(() => {});
    state.reader = decoder.readable.getReader();
    try {
      while (true) {
        const { value, done } = await state.reader.read();
        if (done) break;
        state.readBuffer += value;
        let idx;
        while ((idx = state.readBuffer.indexOf("\n")) >= 0) {
          const line = state.readBuffer.slice(0, idx).trim();
          state.readBuffer = state.readBuffer.slice(idx + 1);
          if (!line) continue;
          try {
            const data = JSON.parse(line);
            if (data && (data.type === "status" || data.available !== undefined)) handleStatus(data);
          } catch {
            // ignore non-JSON serial lines
          }
        }
      }
    } catch (err) {
      console.warn("Serial read stopped", err);
    } finally {
      if (state.connectionType === "serial") {
        setConnection(false, "Disconnected");
      }
    }
  }

  async function fetchWifiStatus() {
    const host = normalizeHost(state.wifiConfig.host);
    if (!host) throw new Error("ESP32 host/IP is not set.");
    const res = await fetch(`${host}/api/status`, { method: "GET", cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data && (data.type === "status" || data.available !== undefined)) handleStatus(data);
    return data;
  }

  async function sendWifiCommand(cmd) {
    const host = normalizeHost(state.wifiConfig.host);
    if (!host) throw new Error("ESP32 host/IP is not set.");
    const res = await fetch(`${host}/api/command?cmd=${encodeURIComponent(cmd)}`, { method: "GET", cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data && (data.type === "status" || data.available !== undefined)) handleStatus(data);
  }

  async function connectWifi() {
    if (state.connectionType === "serial") await disconnectSerial(false);
    if (state.connectionType === "wifi") {
      await disconnectWifi(true);
      return;
    }
    state.wifiConfig.host = normalizeHost(el.espHostInput.value);
    state.wifiConfig.ssid = el.wifiSsidInput.value.trim();
    state.wifiConfig.password = el.wifiPassInput.value;
    saveWifiConfig();
    if (!state.wifiConfig.host) {
      addHistory("wifi error", "Set ESP32 IP/host in Settings first.", state.status.available);
      alert("Set the ESP32 IP/host in Settings, e.g. 192.168.1.50");
      return;
    }
    try {
      await fetchWifiStatus();
      setConnection(true, `Connected via WiFi (${state.wifiConfig.host})`, "wifi");
      addHistory("wifi connected", `ESP32 reachable at ${state.wifiConfig.host}`, state.status.available);
      clearInterval(state.wifiTimer);
      state.wifiTimer = setInterval(() => {
        fetchWifiStatus().catch(err => {
          console.warn("WiFi poll failed", err);
          setConnection(false, "WiFi disconnected");
          addHistory("wifi error", err.message || "Lost ESP32 connection.", state.status.available);
          clearInterval(state.wifiTimer);
          state.wifiTimer = null;
        });
      }, WIFI_POLL_MS);
    } catch (err) {
      console.error(err);
      setConnection(false, "Disconnected");
      addHistory("wifi error", err.message || "Failed to connect via WiFi.", state.status.available);
      alert("Failed to connect to ESP32 over WiFi. Check IP, same network, and firmware WiFi settings.");
    }
  }

  async function disconnectWifi(log = true) {
    clearInterval(state.wifiTimer);
    state.wifiTimer = null;
    if (state.connectionType === "wifi") setConnection(false, "Disconnected");
    if (log) addHistory("wifi disconnected", "WiFi polling stopped.", state.status.available);
  }

  function saveWifiSettings() {
    state.wifiConfig.ssid = el.wifiSsidInput.value.trim();
    state.wifiConfig.password = el.wifiPassInput.value;
    state.wifiConfig.host = normalizeHost(el.espHostInput.value);
    el.espHostInput.value = state.wifiConfig.host.replace(/^https?:\/\//i, "");
    saveWifiConfig();
    addHistory("wifi settings saved", "SSID/password/host saved in browser settings.", state.status.available);
    el.wifiHint.textContent = "Settings saved. Make sure the same SSID/password are set in Sketch.ino and uploaded to ESP32.";
  }

  async function copySketchConfig() {
    const ssid = el.wifiSsidInput.value.trim() || "YOUR_WIFI_SSID";
    const pass = el.wifiPassInput.value || "YOUR_WIFI_PASSWORD";
    const snippet = `const char* WIFI_SSID = "${ssid.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}";\nconst char* WIFI_PASSWORD = "${pass.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}";`;
    try {
      await navigator.clipboard.writeText(snippet);
      addHistory("sketch config copied", "WiFi config snippet copied. Paste into Sketch.ino.", state.status.available);
    } catch {
      prompt("Copy this into Sketch.ino:", snippet);
    }
  }

  function startDemo() {
    if (state.demo) {
      stopDemo();
      return;
    }
    state.demo = true;
    el.demoBtn.textContent = "Stop Demo";
    el.connectionPill.classList.toggle("connected", true);
    if (!state.connected) el.connectionText.textContent = "Demo mode";
    state.status = { ...state.status, entryCm: 180, exitCm: 180, available: TOTAL_SLOTS, occupied: 0, slots: Array(TOTAL_SLOTS).fill(false), gate: "closed", auto: true };
    render();
    addHistory("demo started", "Simulated ESP32 data.", state.status.available);

    const script = [
      () => simulateApproach("entry"),
      () => simulateEnter(),
      () => simulateApproach("exit-clear"),
      () => simulateApproach("entry"),
      () => simulateEnter(),
      () => simulateFull(),
      () => simulateApproach("exit"),
      () => simulateExit(),
      () => simulateIdle(),
    ];
    let step = 0;
    state.demoTimer = setInterval(() => {
      script[step % script.length]();
      step++;
    }, 2600);
  }

  function stopDemo() {
    state.demo = false;
    clearInterval(state.demoTimer);
    state.demoTimer = null;
    el.demoBtn.textContent = "Start Demo";
    if (!state.connected) {
      el.connectionPill.classList.remove("connected");
      el.connectionText.textContent = "Disconnected";
    } else {
      el.connectionText.textContent = state.connectionType === "serial" ? "Connected via Serial" : `Connected via WiFi (${state.wifiConfig.host})`;
    }
    addHistory("demo stopped", "Simulation ended.", state.status.available);
  }

  function simulateApproach(kind) {
    if (!state.demo) return;
    if (kind === "entry") {
      handleStatus({ ...state.status, entryCm: 8, exitCm: 180 });
      el.carIcon.classList.add("entering");
      setTimeout(() => el.carIcon.classList.remove("entering"), 900);
    } else if (kind === "exit") {
      handleStatus({ ...state.status, exitCm: 8, entryCm: 180 });
    } else if (kind === "exit-clear") {
      handleStatus({ ...state.status, exitCm: 180, entryCm: 180, gate: state.status.auto ? "closed" : state.status.gate });
    }
  }

  function simulateEnter() {
    if (!state.demo) return;
    const idx = state.status.slots.findIndex(s => !s);
    if (idx < 0) {
      handleStatus({ ...state.status, event: "entry_denied", reason: "parking_full", entryCm: 8 });
      return;
    }
    const slots = [...state.status.slots];
    slots[idx] = true;
    const available = slots.filter(s => !s).length;
    handleStatus({ ...state.status, slots, available, occupied: TOTAL_SLOTS - available, gate: "open", entryCm: 8, event: "vehicle_entered", reason: "entry_sensor" });
    setTimeout(() => { if (state.demo && state.status.auto) handleStatus({ ...state.status, gate: "closed", entryCm: 180, event: "gate_closed", reason: "timeout" }); }, 1400);
  }

  function simulateExit() {
    if (!state.demo) return;
    const idx = [...state.status.slots].reverse().findIndex(Boolean);
    if (idx < 0) return;
    const realIdx = state.status.slots.length - 1 - idx;
    const slots = [...state.status.slots];
    slots[realIdx] = false;
    const available = slots.filter(s => !s).length;
    handleStatus({ ...state.status, slots, available, occupied: TOTAL_SLOTS - available, gate: "open", exitCm: 8, event: "vehicle_exited", reason: "exit_sensor" });
    setTimeout(() => { if (state.demo && state.status.auto) handleStatus({ ...state.status, gate: "closed", exitCm: 180, event: "gate_closed", reason: "timeout" }); }, 1400);
  }

  function simulateFull() {
    if (!state.demo) return;
    if (state.status.available === 0) {
      handleStatus({ ...state.status, event: "entry_denied", reason: "parking_full", entryCm: 10 });
    }
  }

  function simulateIdle() {
    if (!state.demo) return;
    handleStatus({ ...state.status, entryCm: 180 + Math.floor(Math.random() * 20), exitCm: 180 + Math.floor(Math.random() * 20) });
  }

  function bindEvents() {
    el.connectBtn.addEventListener("click", connectSerial);
    el.connectWifiBtn.addEventListener("click", connectWifi);
    el.disconnectWifiBtn.addEventListener("click", () => disconnectWifi(true));
    el.saveWifiBtn.addEventListener("click", saveWifiSettings);
    el.copySketchConfigBtn.addEventListener("click", copySketchConfig);
    el.demoBtn.addEventListener("click", startDemo);
    el.openGateBtn.addEventListener("click", () => sendCommand("open_gate"));
    el.closeGateBtn.addEventListener("click", () => sendCommand("close_gate"));
    el.autoBtn.addEventListener("click", () => sendCommand("auto"));
    el.resetBtn.addEventListener("click", () => sendCommand("reset"));
    el.clearHistoryBtn.addEventListener("click", () => {
      history = [];
      saveHistory();
      renderHistory();
      addHistory("history cleared", "Local history was cleared.", state.status.available);
    });
    navigator.serial?.addEventListener?.("disconnect", (e) => {
      if (state.port && e.port === state.port) disconnectSerial();
    });
  }

  function init() {
    el.wifiSsidInput.value = state.wifiConfig.ssid;
    el.wifiPassInput.value = state.wifiConfig.password;
    el.espHostInput.value = state.wifiConfig.host.replace(/^https?:\/\//i, "");
    bindEvents();
    renderHistory();
    render();
    if (history.length) {
      el.lastEventValue.textContent = history[0].event;
      el.lastEventTime.textContent = history[0].time;
    }
    addHistory("system ready", "Dashboard initialized.", state.status.available);

    // Auto-connect to ESP32 over WiFi if a host is already saved
    if (state.wifiConfig.host) {
      connectWifi().catch(() => {});
    }
  }

  init();
})();
