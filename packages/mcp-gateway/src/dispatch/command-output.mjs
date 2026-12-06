import { StringDecoder } from "node:string_decoder";

export function captureCommandOutput(maxBytes) {
  const marker = maxBytes >= 128 ? "\n...[truncated]...\n" : "";
  const tailLimit = Math.min(32 * 1024, Math.floor((maxBytes - 2 * marker.length) / 4));
  const headLimit = maxBytes - 2 * (tailLimit + marker.length);
  const channel = () => ({
    bytes: 0, head: Buffer.alloc(0), headBytes: 0, headOnTruncation: 0,
    tail: null, next: 0,
  });
  const streams = { stdout: channel(), stderr: channel() };
  let seen = 0;

  function append(name, text) {
    const bytes = Buffer.from(text);
    const stream = streams[name];
    const keep = Math.max(0, Math.min(bytes.length, maxBytes - seen));
    if (keep) {
      const size = stream.headBytes + keep;
      if (size > stream.head.length) {
        const head = Buffer.allocUnsafe(Math.min(maxBytes, Math.max(4096, size, stream.head.length * 2)));
        stream.head.copy(head, 0, 0, stream.headBytes);
        stream.head = head;
      }
      bytes.copy(stream.head, stream.headBytes, 0, keep);
      stream.headBytes = size;
      stream.headOnTruncation += Math.max(0, Math.min(keep, headLimit - seen));
    }
    // Reserve a small rolling tail for each stream so noisy stdout cannot starve stderr.
    if (tailLimit && bytes.length) {
      stream.tail ??= Buffer.allocUnsafe(tailLimit);
      const end = bytes.subarray(Math.max(0, bytes.length - tailLimit));
      const first = Math.min(end.length, tailLimit - stream.next);
      end.copy(stream.tail, stream.next, 0, first);
      end.copy(stream.tail, 0, first);
      stream.next = (stream.next + end.length) % tailLimit;
    }
    stream.bytes += bytes.length;
    seen += bytes.length;
  }

  function result() {
    const truncated = seen > maxBytes;
    const render = (stream) => {
      if (!truncated) return stream.head.toString("utf8", 0, stream.headBytes);
      const head = stream.head.subarray(0, stream.headOnTruncation);
      const afterHead = stream.bytes - head.length;
      const length = Math.min(afterHead, tailLimit);
      let tail = Buffer.alloc(0);
      if (length) {
        const start = (stream.next + tailLimit - length) % tailLimit;
        tail = start + length <= tailLimit
          ? stream.tail.subarray(start, start + length)
          : Buffer.concat([stream.tail.subarray(start), stream.tail.subarray(0, stream.next)], length);
      }
      if (length === afterHead) return Buffer.concat([head, tail]).toString("utf8");
      // Do not split UTF-8 characters at the marker where bytes have been omitted.
      let first = 0;
      while (first < tail.length && (tail[first] & 0xc0) === 0x80) first += 1;
      return new StringDecoder("utf8").write(head) + marker + tail.toString("utf8", first);
    };
    return { stdout: render(streams.stdout), stderr: render(streams.stderr), truncated };
  }

  return { append, result };
}
