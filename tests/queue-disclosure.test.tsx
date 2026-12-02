import {test} from "node:test";
import assert from "node:assert/strict";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {QueuedMessagesDisclosure} from "../features/chat/queue/queued-messages-disclosure";
Object.assign(globalThis,{React});

test("the initial queue retains its messages behind an accessible disclosure", () => {
  const html=renderToStaticMarkup(<QueuedMessagesDisclosure count={2}><button type="button">Edit queued message</button></QueuedMessagesDisclosure>);
  assert.match(html,/Queue · 2 messages/);
  assert.match(html,/aria-expanded="true"/);
  const id=html.match(/aria-controls="([^"]+)"/)?.[1];
  assert.ok(id && html.includes('id="'+id+'"'));
  assert.match(html,/Edit queued message/);
});
