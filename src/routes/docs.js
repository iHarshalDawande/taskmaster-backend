import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const openApiPath = path.resolve(__dirname, '../../openapi.json');

function renderDocsHtml(spec) {
  const rows = [];
  for (const [routePath, methods] of Object.entries(spec.paths || {})) {
    for (const [method, info] of Object.entries(methods)) {
      rows.push(
        `<tr>
          <td><span class="badge ${method.toUpperCase()}">${method.toUpperCase()}</span></td>
          <td><code>${routePath}</code></td>
          <td>${info.summary || ''}</td>
          <td>${(info.tags || []).join(', ')}</td>
        </tr>`
      );
    }
  }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>TaskMaster API Docs</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f6f5f2; color: #18181b; margin: 0; padding: 32px; }
    .wrap { max-width: 980px; margin: 0 auto; background: #fff; border: 1px solid #dfddd4; border-radius: 10px; padding: 28px; }
    h1 { margin: 0 0 8px; font-size: 26px; }
    p { color: #52525b; margin: 0 0 20px; }
    a { color: #0f766e; font-weight: 600; text-decoration: none; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #eceae2; }
    th { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: #52525b; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 700; font-family: monospace; }
    .GET { background: #e0f2fe; color: #0369a1; }
    .POST { background: #dcfce7; color: #15803d; }
    .PATCH { background: #fef3c7; color: #b45309; }
    .DELETE { background: #fee2e2; color: #b91c1c; }
    code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 13px; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>${spec.info?.title || 'TaskMaster API'} <small style="color:#52525b;font-weight:400">v${spec.info?.version || '1.0.0'}</small></h1>
    <p>${spec.info?.description || ''} &middot; <a href="/api/openapi.json">Download OpenAPI 3.1 JSON</a></p>
    <table>
      <thead><tr><th>Method</th><th>Path</th><th>Summary</th><th>Tag</th></tr></thead>
      <tbody>${rows.join('\n')}</tbody>
    </table>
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
