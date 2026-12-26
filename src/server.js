import { createApp } from './app.js';

const { server, config, hub, aiProvider } = createApp();

server.listen(config.port, () => {
  console.log(
    `[taskmaster-api] Listening on http://localhost:${config.port} (store=${config.dataStore}, ai=${aiProvider.name})`
  );
  console.log(`[taskmaster-api] API Docs: http://localhost:${config.port}/api/docs`);
  console.log(`[taskmaster-api] WebSocket: ws://localhost:${config.port}/ws?token=<accessToken>`);
});

const shutdown = () => {
  hub.closeAll();
  server.close(() => {
    process.exit(0);
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
