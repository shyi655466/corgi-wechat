import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";

// A minimal RFC 6455 server endpoint, enough for the mini program's audio stream:
// masked client frames, text/binary messages, fragmentation, ping/pong and close.
const handshakeGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export function rejectUpgrade(socket, status, reason) {
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function acceptWebSocket(request, socket, head, { maxMessageBytes = 256 * 1024 } = {}) {
  const key = request.headers["sec-websocket-key"];
  if (request.headers.upgrade?.toLowerCase() !== "websocket" || typeof key !== "string" || !key) {
    rejectUpgrade(socket, 400, "Bad Request");
    return null;
  }
  const accept = createHash("sha1").update(key + handshakeGuid).digest("base64");
  socket.write([
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    "Sec-WebSocket-Accept: " + accept,
    "",
    ""
  ].join("\r\n"));
  socket.setTimeout(0);
  socket.setNoDelay(true);
  return new LiteSocket(socket, head, maxMessageBytes);
}

class LiteSocket extends EventEmitter {
  constructor(socket, head, maxMessageBytes) {
    super();
    this.socket = socket;
    this.max = maxMessageBytes;
    this.buffer = head?.length ? Buffer.from(head) : Buffer.alloc(0);
    this.fragments = null;
    this.closed = false;
    socket.on("data", data => {
      this.buffer = this.buffer.length ? Buffer.concat([this.buffer, data]) : data;
      this.parse();
    });
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      if (this.closed) return;
      this.closed = true;
      this.emit("close");
    });
    if (this.buffer.length) queueMicrotask(() => this.parse());
  }

  get open() {
    return !this.closed && !this.socket.destroyed && this.socket.writable;
  }

  parse() {
    while (!this.closed) {
      const bytes = this.buffer;
      if (bytes.length < 2) return;
      const fin = Boolean(bytes[0] & 0x80);
      const opcode = bytes[0] & 0x0f;
      if (!(bytes[1] & 0x80)) return this.close(1002);
      let length = bytes[1] & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (bytes.length < 4) return;
        length = bytes.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (bytes.length < 10) return;
        const big = bytes.readBigUInt64BE(2);
        if (big > BigInt(this.max)) return this.close(1009);
        length = Number(big);
        offset = 10;
      }
      if (length > this.max) return this.close(1009);
      if (bytes.length < offset + 4 + length) return;
      const mask = bytes.subarray(offset, offset + 4);
      offset += 4;
      const payload = Buffer.from(bytes.subarray(offset, offset + length));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buffer = offset + length < bytes.length ? bytes.subarray(offset + length) : Buffer.alloc(0);
      this.handle(fin, opcode, payload);
    }
  }

  handle(fin, opcode, payload) {
    if (opcode === 0x8) return this.close(1000);
    if (opcode === 0x9) return this.frame(0xa, payload);
    if (opcode === 0xa) return;
    if (opcode === 0x1 || opcode === 0x2) {
      if (this.fragments) return this.close(1002);
      this.fragments = { opcode, parts: [payload], size: payload.length };
    } else if (opcode === 0x0 && this.fragments) {
      this.fragments.parts.push(payload);
      this.fragments.size += payload.length;
      if (this.fragments.size > this.max) return this.close(1009);
    } else {
      return this.close(1002);
    }
    if (!fin) return;
    const { opcode: type, parts, size } = this.fragments;
    this.fragments = null;
    const data = parts.length === 1 ? parts[0] : Buffer.concat(parts, size);
    this.emit("message", type === 0x1 ? data.toString("utf8") : data, type === 0x2);
  }

  frame(opcode, payload) {
    if (!this.open) return;
    let header;
    if (payload.length < 126) {
      header = Buffer.from([0x80 | opcode, payload.length]);
    } else if (payload.length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(payload.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    this.socket.write(Buffer.concat([header, payload]));
  }

  send(data) {
    if (typeof data === "string") this.frame(0x1, Buffer.from(data, "utf8"));
    else this.frame(0x2, Buffer.from(data));
  }

  close(code = 1000) {
    if (this.closed) return;
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code);
    this.frame(0x8, payload);
    this.closed = true;
    this.socket.end();
    setTimeout(() => this.socket.destroy(), 1000).unref();
    this.emit("close");
  }
}
