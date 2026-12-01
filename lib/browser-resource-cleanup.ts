type BrowserResource = { close(): Promise<unknown> };

/** A dead CDP connection must not block every future idle-cleanup pass. */
export async function tryCloseBrowserResource(resource: BrowserResource, timeoutMs = 5_000): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(() => resource.close()).then(() => true, () => false),
      new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function closeBrowserResources(resources: Iterable<BrowserResource>, timeoutMs = 5_000): Promise<boolean> {
  const closed = await Promise.all(Array.from(resources, resource => tryCloseBrowserResource(resource, timeoutMs)));
  return closed.every(Boolean);
}
