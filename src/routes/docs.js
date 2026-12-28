import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const openApiPath = path.resolve(__dirname, '../../openapi.json');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderDocsHtml(spec) {
  const title = escapeHtml(spec.info?.title || 'TaskMaster API');
  const version = escapeHtml(spec.info?.version || '1.0.0');
  const description = escapeHtml(spec.info?.description || '');
  const openApiVersion = escapeHtml(spec.openapi || '3.1.0');

  const rows = [];
  let endpointCount = 0;
  let protectedCount = 0;

  for (const [routePath, methods] of Object.entries(spec.paths || {})) {
    for (const [method, info] of Object.entries(methods)) {
      const upperMethod = method.toUpperCase();
      const safeMethod = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(upperMethod)
        ? upperMethod
        : 'GET';
      const requiresAuth = Array.isArray(info.security) && info.security.length > 0;
      endpointCount += 1;
      if (requiresAuth) protectedCount += 1;

      const tags = (info.tags || []).map((t) => escapeHtml(t)).join(', ');
      rows.push(
        `<tr>
          <td class="col-method"><span class="badge badge-${safeMethod}">${safeMethod}</span></td>
          <td class="col-path"><code>${escapeHtml(routePath)}</code></td>
          <td class="col-auth"><span class="auth ${requiresAuth ? 'auth-bearer' : 'auth-public'}">${requiresAuth ? 'Bearer' : 'Public'}</span></td>
          <td class="col-summary">${escapeHtml(info.summary || '')}</td>
          <td class="col-tag">${tags}</td>
        </tr>`
      );
    }
  }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${title} &mdash; Reference</title>
  <style>
    :root {
      --bg: #f5f4f0;
      --surface: #ffffff;
      --surface-subtle: #faf9f6;
      --border: #dfddd4;
      --border-row: #eceae2;
      --ink: #18181b;
      --muted: #52525b;
      --accent: #0f766e;
      --accent-hover: #0d5e58;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }

    *, *::before, *::after { box-sizing: border-box; }

    ::selection {
      background: #ccfbf1;
      color: #134e4a;
    }

    html {
      background: var(--bg);
      color: var(--ink);
      font-family: var(--sans);
      line-height: 1.5;
      -webkit-text-size-adjust: 100%;
    }

    body {
      margin: 0;
      padding: 32px 20px 48px;
      background: var(--bg);
      color: var(--ink);
    }

    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }

    .skip-link {
      position: absolute;
      left: 16px;
      top: -48px;
      background: var(--ink);
      color: #ffffff;
      padding: 8px 14px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 600;
      text-decoration: none;
      z-index: 100;
    }

    .skip-link:focus {
      top: 12px;
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }

    a:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
      border-radius: 3px;
    }

    .wrap {
      max-width: 1040px;
      margin: 0 auto;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow: hidden;
    }

    .doc-header {
      padding: 28px 32px 24px;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      justify-content: space-between;
      gap: 20px;
    }

    .header-copy {
      max-width: 66ch;
    }

    h1 {
      margin: 0;
      font-size: clamp(1.5rem, 2.5vw, 1.875rem);
      font-weight: 700;
      letter-spacing: -0.025em;
      line-height: 1.2;
      color: var(--ink);
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 10px;
    }

    .version {
      font-family: var(--mono);
      font-size: 0.875rem;
      font-weight: 500;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
      letter-spacing: 0;
    }

    .lead {
      margin: 10px 0 0;
      color: var(--muted);
      font-size: 0.9375rem;
      line-height: 1.55;
      max-width: 68ch;
    }

    .header-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
    }

    .spec-link {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 14px;
      border: 1px solid var(--accent);
      border-radius: 6px;
      background: var(--surface);
      color: var(--accent);
      font-size: 0.8125rem;
      font-weight: 600;
      text-decoration: none;
      white-space: nowrap;
      transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
    }

    .spec-link:hover {
      background: var(--accent);
      color: #ffffff;
    }

    .meta-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 20px;
      padding: 12px 32px;
      background: var(--surface-subtle);
      border-bottom: 1px solid var(--border);
      font-size: 0.8125rem;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }

    .meta-strip strong {
      color: var(--ink);
      font-weight: 600;
      font-family: var(--mono);
    }

    .table-scroll {
      width: 100%;
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;
    }

    table {
      width: 100%;
      min-width: 640px;
      border-collapse: collapse;
      font-size: 0.875rem;
    }

    thead th {
      text-align: left;
      padding: 11px 16px;
      border-bottom: 1px solid var(--border);
      font-size: 0.6875rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
      background: var(--surface);
      white-space: nowrap;
    }

    thead th:first-child,
    tbody td:first-child {
      padding-left: 32px;
    }

    thead th:last-child,
    tbody td:last-child {
      padding-right: 32px;
    }

    tbody td {
      padding: 12px 16px;
      border-bottom: 1px solid var(--border-row);
      vertical-align: middle;
    }

    tbody tr:last-child td {
      border-bottom: 0;
    }

    tbody tr {
      transition: background-color 120ms ease;
    }

    tbody tr:hover {
      background: var(--surface-subtle);
    }

    .col-method { width: 88px; white-space: nowrap; }
    .col-auth { width: 86px; white-space: nowrap; }
    .col-tag { width: 120px; color: var(--muted); font-size: 0.8125rem; white-space: nowrap; }

    .badge {
      display: inline-block;
      min-width: 58px;
      text-align: center;
      padding: 3px 8px;
      border-radius: 4px;
      font-size: 0.6875rem;
      font-weight: 700;
      font-family: var(--mono);
      letter-spacing: 0.03em;
    }

    .badge-GET { background: #e0f2fe; color: #075985; }
    .badge-POST { background: #dcfce7; color: #166534; }
    .badge-PATCH { background: #fef3c7; color: #92400e; }
    .badge-PUT { background: #e0e7ff; color: #3730a3; }
    .badge-DELETE { background: #fee2e2; color: #991b1b; }

    .auth {
      display: inline-block;
      font-family: var(--mono);
      font-size: 0.75rem;
      font-weight: 500;
    }

    .auth-bearer { color: #0f766e; }
    .auth-public { color: var(--muted); }

    code {
      font-family: var(--mono);
      font-size: 0.8125rem;
      color: var(--ink);
      white-space: nowrap;
    }

    .doc-footer {
      padding: 14px 32px;
      border-top: 1px solid var(--border);
      background: var(--surface-subtle);
      color: var(--muted);
      font-size: 0.75rem;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 8px;
    }

    .doc-footer a {
      color: var(--accent);
      font-weight: 600;
      text-decoration: underline;
      text-underline-offset: 3px;
    }

    .doc-footer a:hover {
      color: var(--accent-hover);
    }

    @media (max-width: 640px) {
      body { padding: 16px 12px 32px; }
      .doc-header { padding: 20px 18px; }
      .meta-strip { padding: 10px 18px; gap: 14px; }
      thead th:first-child,
      tbody td:first-child { padding-left: 18px; }
      thead th:last-child,
      tbody td:last-child { padding-right: 18px; }
      .doc-footer { padding: 12px 18px; }
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        transition-duration: 0.01ms !important;
        animation-duration: 0.01ms !important;
      }
    }

    @media print {
      body { background: #ffffff; padding: 0; }
      .wrap { border: 0; border-radius: 0; }
      .skip-link, .header-actions { display: none; }
      .table-scroll { overflow: visible; }
      table { min-width: 0; }
      tbody tr:hover { background: transparent; }
    }
  </style>
</head>
<body>
  <a class="skip-link" href="#main-content">Skip to endpoint reference</a>
  <div class="wrap">
    <header class="doc-header">
      <div class="header-copy">
        <h1>${title}<span class="version">v${version}</span></h1>
        <p class="lead">${description}</p>
      </div>
      <div class="header-actions">
        <a class="spec-link" href="/api/openapi.json">OpenAPI ${openApiVersion} JSON</a>
      </div>
    </header>

    <div class="meta-strip" role="region" aria-label="API summary metrics">
      <span><strong>${endpointCount}</strong> endpoints</span>
      <span><strong>${protectedCount}</strong> Bearer-protected</span>
      <span><strong>${endpointCount - protectedCount}</strong> public</span>
      <span>WebSocket: <strong>/ws?token=JWT</strong></span>
    </div>

    <main id="main-content">
      <div class="table-scroll" role="region" aria-label="Endpoint reference table" tabindex="0">
        <table>
          <caption class="sr-only">${title} REST API endpoints</caption>
          <thead>
            <tr>
              <th scope="col">Method</th>
              <th scope="col">Path</th>
              <th scope="col">Auth</th>
              <th scope="col">Summary</th>
              <th scope="col">Tag</th>
            </tr>
          </thead>
          <tbody>
            ${rows.join('\n            ')}
          </tbody>
        </table>
      </div>
    </main>

    <footer class="doc-footer">
      <span>TaskMaster API Reference &middot; OpenAPI ${openApiVersion}</span>
      <span>Raw schema: <a href="/api/openapi.json">/api/openapi.json</a> &middot; Health: <a href="/api/health">/api/health</a></span>
    </footer>
  </div>
</body>
</html>`;
}

export function registerDocsRoutes(router, { config }) {
  const loadSpec = () => JSON.parse(fs.readFileSync(openApiPath, 'utf8'));

  router.get('/api/openapi.json', async (ctx) => {
    ctx.send(200, loadSpec());
  });

  router.get('/api/docs', async (ctx) => {
    const html = renderDocsHtml(loadSpec());
    ctx.res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': Buffer.byteLength(html),
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': config.corsOrigin,
    });
    ctx.res.end(html);
  });
}
