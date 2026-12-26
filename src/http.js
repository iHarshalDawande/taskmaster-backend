import { AppError, badRequest, payloadTooLarge } from './errors.js';

/**
 * Convert a route pattern like `/api/teams/:teamId/members/:userId` to a RegExp.
 * @param {string} pattern
 */
function compilePattern(pattern) {
  const keys = [];
  const escaped = pattern
    .replace(/\/+$/, '')
    .replace(/([.+*?^${}()|[\]\\])/g, '\\$1')
    .replace(/:([A-Za-z0-9_]+)/g, (_, key) => {
      keys.push(key);
      return '([^/]+)';
    });
  return {
    keys,
    regex: new RegExp(`^${escaped || '/'}$`),
  };
}

/**
 * Read and parse JSON request body safely with size limit.
 * @param {import('node:http').IncomingMessage} req
 * @param {number} maxBytes
 */
export function parseJsonBody(req, maxBytes = 1_048_576) {
  return new Promise((resolve, reject) => {
    const contentType = String(req.headers['content-type'] || '');
    const method = (req.method || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'DELETE') {
      return resolve({});
    }
    let received = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      received += chunk.length;
      if (received > maxBytes) {
        req.destroy();
        reject(payloadTooLarge());
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', (err) => reject(err));
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      if (contentType && !contentType.includes('application/json') && !raw.startsWith('{')) {
        return reject(badRequest('Expected application/json request body'));
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(badRequest('Invalid JSON payload'));
      }
    });
  });
}

/**
 * Send JSON response with standard security headers.
 * @param {import('node:http').ServerResponse} res
 * @param {number} statusCode
 * @param {unknown} payload
 * @param {string} corsOrigin
 */
export function sendJson(res, statusCode, payload, corsOrigin = '*') {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Access-Control-Allow-Origin': corsOrigin,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  });
  res.end(body);
}

/**
 * Lightweight zero-dependency Express-style HTTP router.
 */
export class Router {
  constructor() {
    /** @type {Array<{method: string, keys: string[], regex: RegExp, handlers: Function[]}>} */
    this.routes = [];
  }

  /**
   * @param {string} method
   * @param {string} pattern
   * @param {...Function} handlers
   */
  add(method, pattern, ...handlers) {
    const { keys, regex } = compilePattern(pattern);
    this.routes.push({ method: method.toUpperCase(), keys, regex, handlers });
  }

  get(pattern, ...handlers) {
    this.add('GET', pattern, ...handlers);
  }
  post(pattern, ...handlers) {
    this.add('POST', pattern, ...handlers);
  }
  patch(pattern, ...handlers) {
    this.add('PATCH', pattern, ...handlers);
  }
  put(pattern, ...handlers) {
    this.add('PUT', pattern, ...handlers);
  }
  delete(pattern, ...handlers) {
    this.add('DELETE', pattern, ...handlers);
  }

  /**
   * @param {string} method
   * @param {string} pathname
   */
  match(method, pathname) {
    const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
    const upper = method.toUpperCase();
    for (const route of this.routes) {
      if (route.method !== upper) continue;
      const m = normalizedPath.match(route.regex);
      if (!m) continue;
      /** @type {Record<string, string>} */
      const params = {};
      route.keys.forEach((key, idx) => {
        params[key] = decodeURIComponent(m[idx + 1]);
      });
      return { handlers: route.handlers, params };
    }
    return null;
  }
}

/**
 * Convert an error into a consistent JSON API error response.
 * @param {import('node:http').ServerResponse} res
 * @param {unknown} err
 * @param {string} corsOrigin
 */
export function handleError(res, err, corsOrigin = '*') {
  if (err instanceof AppError) {
    sendJson(
      res,
      err.statusCode,
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
      },
      corsOrigin
    );
    return;
  }
  console.error('[taskmaster-api] Unhandled error:', err);
  sendJson(
    res,
    500,
    {
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred',
      },
    },
    corsOrigin
  );
}
