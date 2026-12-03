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
  const input = terminal.onData(data => {
    if (socket.readyState === WebSocket.OPEN && data.length <= 2048)
      socket.send(new TextEncoder().encode(data));
  });
  let connected = false;
  socket.addEventListener("open", () => {
    connected = true;
    button.disabled = false;
    terminal.focus();
    status.textContent = "Use Claude Code’s prompt below. Return to Metis and select Check sign-in when it finishes.";
  });
  socket.addEventListener("message", event => {
    if (event.data instanceof ArrayBuffer) terminal.write(new Uint8Array(event.data));
  });
  socket.addEventListener("close", () => {
    button.disabled = true;
    input.dispose();
    terminal.options.disableStdin = true;
    status.textContent = connected
      ? "Session ended. Return to Metis and select Check sign-in."
      : "This session could not be opened. Start a new sign-in from Metis.";
  });
  button.addEventListener("click", () => socket.close());
  window.addEventListener("pagehide", () => socket.close(), { once: true });
})();
