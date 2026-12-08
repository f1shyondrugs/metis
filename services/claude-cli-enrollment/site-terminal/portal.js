(() => {
  const status = document.querySelector("#status");
  const button = document.querySelector("#finish");
  const token = location.hash.slice(1);
  history.replaceState(null, "", "/");
  if (!/^[a-f0-9]{64}$/.test(token)) {
    status.textContent = "This link is missing or expired. Open a new sign-in from Metis.";
    return;
  }
  if (typeof globalThis.Terminal !== "function") {
    status.textContent = "The private terminal could not load. Return to Metis to retry.";
    return;
  }
  const terminal = new globalThis.Terminal({ cols: 80, rows: 25, scrollback: 250,
    allowProposedApi: false, theme: { background: "#111111" } });
  // This is a private transport for the CLI, not a credential form. Prevent
  // terminal output from setting the client clipboard or opening external URLs.
  terminal.parser.registerOscHandler(52, () => true);
  terminal.parser.registerOscHandler(8, () => true);
  terminal.open(document.querySelector("#screen"));
  const endpoint = new URL("/display", location.href);
  endpoint.protocol = "wss:";
  const socket = new WebSocket(endpoint.href, ["binary", "metis-ticket." + token]);
  socket.binaryType = "arraybuffer";
  const get = id => document.getElementById(id);
  const address = get("address"), copy = get("copy"), code = get("code"), submit = get("submit");
  const screen = get("screen"), toggle = get("toggle");
  let ended = false;
  const live = () => !ended && socket.readyState === WebSocket.OPEN;
  const send = data => socket.send(new TextEncoder().encode(data));

  function oauthLink(value) {
    if (typeof value !== "string" || value.length > 4096 ||
        !/^https:\/\/[!-~]+$/.test(value) || /[<>"'\\]/.test(value) || /%(?![\da-f]{2})/i.test(value)) return false;
    try {
      const u = new URL(value);
      // Current CLI also prints an opaque request as the entire query.
      const short = /^\/oauth\/authorize\/?$/.test(u.pathname) && /^\?[A-Za-z0-9._~%+-]{16,512}$/.test(u.search);
      const standard = /\/authorize\/?$/.test(u.pathname) && u.searchParams.get("response_type") === "code" &&
        !!u.searchParams.get("client_id") && !!u.searchParams.get("state");
      return !u.username && !u.password && !value.includes("#") && !value.slice(8).split(/[/?#]/, 1)[0].includes("@") && (short || standard);
    } catch { return false; }
  }
  function renderedLink(b) {
    const cursor = b.baseY + b.cursorY;
    let latest = "", logical = "", skip = false;
    for (let i = b.baseY; i < cursor; i++) {
      const row = b.getLine(i), next = b.getLine(i+1);
      if (!row || !next) break;
      if (i === b.baseY && row.isWrapped) skip = true;
      if (!skip) logical += row.translateToString(!next.isWrapped);
      if (logical.length > 8192) skip = true;
      if (next.isWrapped) continue;
      if (!skip) {
        for (const match of logical.matchAll(/(?:^|\s)(https:\/\/\S+)/g)) {
          if (oauthLink(match[1])) latest = match[1];
        }
      }
      logical = ""; skip = false;
    }
    return latest;
  }
  function refresh() {
    if (!live()) return;
    address.value = renderedLink(terminal.buffer.active);
    copy.disabled = !address.value;
  }
  copy.onclick = async event => {
    if (!event.isTrusted || !live() || !address.value) return;
    address.focus(); address.select();
    let copied = false;
    const selected=address.value;
    try { await navigator.clipboard.writeText(selected); copied=true; } catch { /* Leave selected for manual copy. */ }
    if (!live() || selected!==address.value) return;
    status.textContent = copied ? "Link copied." : "Address selected. Use your browser’s Copy command.";
  };
  get("entry").onsubmit = event => {
    event.preventDefault();
    const value = code.value;
    if (!event.isTrusted || !live() || !/^[\x21-\x7e]{1,1024}$/.test(value)) return;
    code.value = "";
    send(value + "\r");
    status.textContent = "Code sent to the private CLI.";
  };
  toggle.onclick = () => {
    screen.hidden = !screen.hidden;
    toggle.setAttribute("aria-expanded", String(!screen.hidden));
    toggle.textContent = screen.hidden ? "Show terminal" : "Hide terminal";
    if (!screen.hidden) terminal.focus();
  };
  // xterm also emits onData for protocol replies, without user interaction.
  let gesture;
  for (const name of ["keydown", "keypress", "input", "compositionend", "paste"]) {
    screen.addEventListener(name, event => {
      if (!event.isTrusted) return;
      gesture = event;
      setTimeout(() => { if (gesture === event) gesture = undefined; }, 0);
    }, true);
  }
  const input = terminal.onData(data => {
    if (gesture && gesture.eventPhase !== Event.NONE && !screen.hidden && live() && data.length <= 2048)
      socket.send(new TextEncoder().encode(data));
  });
  let connected = false;
  socket.addEventListener("open", () => {
    if (ended) return;
    connected = true;
    button.disabled = false;
    code.disabled = submit.disabled = false;
    status.textContent = "Connected. If the CLI needs another choice, use the terminal below.";
  });
  socket.addEventListener("message", event => {
    if (live() && event.data instanceof ArrayBuffer) terminal.write(new Uint8Array(event.data), refresh);
  });
  function end() {
    if (ended) return;
    ended = true;
    button.disabled = true;
    input.dispose();
    code.value = address.value = "";
    code.disabled = submit.disabled = copy.disabled = true;
    terminal.dispose();
    screen.replaceChildren();
    screen.hidden = toggle.disabled = true;
    toggle.setAttribute("aria-expanded", "false");
    toggle.textContent = "Show terminal";
    status.textContent = connected
      ? "Session ended. Return to Metis and select Check sign-in."
      : "This session could not be opened. Start a new sign-in from Metis.";
  }
  socket.addEventListener("close", end);
  const close = () => { end(); socket.close(); };
  button.addEventListener("click", close);
  window.addEventListener("pagehide", close, { once: true });
})();