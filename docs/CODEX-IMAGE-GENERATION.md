# Image generation in Codex chats

A Codex connection that is signed in with a **ChatGPT account** (OAuth or account credentials) can generate
and edit images. Ask for one in the chat, for example "draw a watercolor fox". Codex runs its built-in image
tool with the account's own plan: the images use the **Codex usage limits** of that ChatGPT account, and
OpenAI documents that a turn with image generation uses them roughly 3 to 5 times faster than a turn without.
Nothing is billed through Metis.

API-key Codex connections do not get the tool; it stays off there.

## What Metis does with the result

Codex writes finished images to `generated_images/` inside the connection's private Codex home and reports
only text. After each turn Metis:

- looks for **new** image files from this turn (PNG, JPEG, WebP, GIF), inside the folder named after the
  Codex thread when it exists, otherwise by time window,
- copies up to **8 images** per turn into the chat as attachments (they show in the response gallery),
  never following symbolic links and respecting the account's attachment size limit,
- keeps the originals in the Codex home so follow-up turns can still refer to them, and removes images older
  than **14 days** from that folder.

A cancelled run attaches nothing. A failed run still attaches what Codex already generated. A file that
cannot be attached is skipped; the turn does not fail.

## Where to look when something is missing

**Settings → Application logs** has one entry per turn, without file names or paths:
`Codex generated images attached to the chat` (counts for attached, skipped and truncated) and, on problems,
`Codex generated image could not be attached` with a short reason.

## Limits to know

- Whether OpenAI enables the image tool for a given ChatGPT account and plan is decided by OpenAI. If the
  model answers that it cannot create images, the account does not have it.
- Two chats that use the same Codex connection at the same moment share one Codex home. Codex normally keeps
  each thread's images in its own folder, which Metis then uses; without that folder the time window decides.
