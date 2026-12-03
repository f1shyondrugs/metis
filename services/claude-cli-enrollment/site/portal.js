const status = document.querySelector("#status");
const close = document.querySelector("#finish");
const token = location.hash.slice(1);
history.replaceState(null, "", "/");
if (!/^[a-f0-9]{64}$/.test(token)) {
  status.textContent = "This link is missing or expired. Open a new sign-in from Metis.";
} else {
  try {
    const { default: RFB } = await import("/assets/core/rfb.js");
    const endpoint = new URL("/display", location.href);
    endpoint.protocol = "wss:";
    const display = new RFB(document.querySelector("#screen"), endpoint.href, {
      wsProtocols: ["binary", "metis-ticket." + token],
    });
    let connected = false;
    display.scaleViewport = true;
    display.addEventListener("connect", () => {
      connected = true;
      close.disabled = false;
      status.textContent = "Finish in the official Claude browser window, then return to Metis and select Check sign-in.";
    });
    display.addEventListener("disconnect", () => {
      close.disabled = true;
      status.textContent = connected
        ? "Session closed. Return to Metis and select Check sign-in."
        : "Could not open this sign-in session. Start a new one from Metis.";
    });
    close.addEventListener("click", () => display.disconnect());
  } catch {
    status.textContent = "The private display could not load. Return to Metis to retry.";
  }
}
