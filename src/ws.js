import crypto from 'node:crypto';
import { verifyJwt } from './security.js';

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95AB-C5AB0DC85B11';

/**
 * Encode a UTF-8 text payload into an unmasked RFC 6455 server WebSocket frame.
 * @param {string} text
 * @param {number} [opcode=0x1]
 * @returns {Buffer}
 */
export function encodeWsFrame(text, opcode = 0x1) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

/**
 * Decode a single RFC 6455 client frame from a buffer.
 * Returns null if more bytes are needed.
 * @param {Buffer} buffer
 */
export function decodeWsFrame(buffer) {
  if (buffer.length < 2) return null;
  const firstByte = buffer[0];
  const secondByte = buffer[1];
  const opcode = firstByte & 0x0f;
  const masked = (secondByte & 0x80) !== 0;
  let payloadLen = secondByte & 0x7f;
  let offset = 2;

  if (payloadLen === 126) {
    if (buffer.length < 4) return null;
    payloadLen = buffer.readUInt16BE(2);
    offset = 4;
  } else if (payloadLen === 127) {
    if (buffer.length < 10) return null;
    payloadLen = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }

  let maskKey = null;
  if (masked) {
    if (buffer.length < offset + 4) return null;
    maskKey = buffer.subarray(offset, offset + 4);
    offset += 4;
  }

  if (buffer.length < offset + payloadLen) return null;
  const rawPayload = Buffer.from(buffer.subarray(offset, offset + payloadLen));
  if (masked && maskKey) {
    for (let i = 0; i < rawPayload.length; i += 1) {
      rawPayload[i] ^= maskKey[i % 4];
    }
  }

  return {
    opcode,
    payload: rawPayload,
    bytesConsumed: offset + payloadLen,
  };
}

/**
 * Zero-dependency WebSocket broadcast hub supporting JWT auth and team-scoped notifications.
 */
export class NotificationHub {
  /**
   * @param {string} jwtSecret
   * @param {import('./repositories/memory-store.js').MemoryRepository} repo
   */
  constructor(jwtSecret, repo) {
    this.jwtSecret = jwtSecret;
    this.repo = repo;
    /** @type {Set<{socket: import('node:net').Socket, userId: string, teamIds: Set<string>}>} */
    this.clients = new Set();
  }

  /**
   * Attach RFC 6455 HTTP upgrade handler to a Node HTTP server.
   * Clients connect via `ws://host:port/ws?token=<accessToken>`.
   * @param {import('node:http').Server} server
   */
  attach(server) {
    server.on('upgrade', (req, socket) => {
      try {
        const url = new URL(req.url || '/', 'http://localhost');
        if (url.pathname !== '/ws') {
          socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
          socket.destroy();
          return;
        }

        const key = req.headers['sec-websocket-key'];
        if (!key || typeof key !== 'string') {
          socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
          socket.destroy();
          return;
        }

        const authHeader = String(req.headers.authorization || '');
        const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const token = url.searchParams.get('token') || bearerToken;
        if (!token) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }

        const claims = verifyJwt(token, this.jwtSecret);
        if (claims.type !== 'access' || !claims.sub) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }

        const accept = crypto
          .createHash('sha1')
          .update(key + WS_MAGIC_GUID)
          .digest('base64');

        socket.write(
          [
            'HTTP/1.1 101 Switching Protocols',
            'Upgrade: websocket',
            'Connection: Upgrade',
            `Sec-WebSocket-Accept: ${accept}`,
            '\r\n',
          ].join('\r\n')
        );

        const initialTeams = this.repo.listTeamsForUser(claims.sub).map((t) => t.id);
        const client = {
          socket,
          userId: claims.sub,
          teamIds: new Set(initialTeams),
        };
        this.clients.add(client);

        socket.write(
          encodeWsFrame(
            JSON.stringify({
              event: 'connection.ready',
              data: { userId: claims.sub, subscribedTeams: initialTeams },
              timestamp: new Date().toISOString(),
            })
          )
        );

        let rxBuffer = Buffer.alloc(0);
        socket.on('data', (chunk) => {
          rxBuffer = Buffer.concat([rxBuffer, chunk]);
          while (true) {
            const frame = decodeWsFrame(rxBuffer);
            if (!frame) break;
            rxBuffer = rxBuffer.subarray(frame.bytesConsumed);

            if (frame.opcode === 0x8) {
              // Close frame
              socket.end(encodeWsFrame('', 0x8));
              return;
            }
            if (frame.opcode === 0x9) {
              // Ping -> Pong
              socket.write(encodeWsFrame(frame.payload.toString('utf8'), 0xa));
              continue;
            }
            if (frame.opcode === 0x1) {
              this.#handleClientMessage(client, frame.payload.toString('utf8'));
            }
          }
        });

        const cleanup = () => this.clients.delete(client);
        socket.on('close', cleanup);
        socket.on('error', cleanup);
      } catch {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
      }
    });
  }

  /**
   * Allow clients to subscribe to a team channel if they are a member.
   * @param {{socket: import('node:net').Socket, userId: string, teamIds: Set<string>}} client
   * @param {string} raw
   */
  #handleClientMessage(client, raw) {
    try {
      const msg = JSON.parse(raw);
      if (msg.action === 'subscribe' && typeof msg.teamId === 'string') {
        const membership = this.repo.getTeamMember(msg.teamId, client.userId);
        if (membership) {
          client.teamIds.add(msg.teamId);
          client.socket.write(
            encodeWsFrame(
              JSON.stringify({
                event: 'team.subscribed',
                data: { teamId: msg.teamId },
                timestamp: new Date().toISOString(),
              })
            )
          );
        }
      }
      if (msg.action === 'ping') {
        client.socket.write(
          encodeWsFrame(
            JSON.stringify({ event: 'pong', timestamp: new Date().toISOString() })
          )
        );
      }
    } catch {
      // Ignore malformed client messages
    }
  }

  /**
   * Broadcast a domain event to every connected member of a team.
   * Checks live membership so newly added members receive broadcasts without reconnecting.
   * @param {string} teamId
   * @param {string} event
   * @param {Record<string, unknown>} data
   */
  broadcastToTeam(teamId, event, data) {
    const message = encodeWsFrame(
      JSON.stringify({
        event,
        teamId,
        data,
        timestamp: new Date().toISOString(),
      })
    );
    for (const client of this.clients) {
      if (client.socket.destroyed) {
        this.clients.delete(client);
        continue;
      }
      const isMember =
        client.teamIds.has(teamId) || Boolean(this.repo.getTeamMember(teamId, client.userId));
      if (isMember) {
        client.teamIds.add(teamId);
        try {
          client.socket.write(message);
        } catch {
          this.clients.delete(client);
        }
      }
    }
  }

  /**
   * Gracefully close all active WebSocket connections.
   */
  closeAll() {
    for (const client of this.clients) {
      try {
        client.socket.destroy();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}
