'use strict';
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { createApiRouter } = require('./api/router');

function createApp({ telegram = null } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'script-src': ["'self'", 'https://telegram.org'],
        'img-src': ["'self'", 'data:', 'https://t.me', 'https://*.telegram.org'],
        'connect-src': ["'self'"],
        // Les Mini Apps sont affichées dans un iframe par les clients Telegram Web
        'frame-ancestors': ["'self'", 'https://web.telegram.org', 'https://*.telegram.org'],
      },
    },
    frameguard: false,
    crossOriginEmbedderPolicy: false,
  }));
  app.use('/api', createApiRouter({ telegram }));
  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h', index: 'index.html' }));
  return app;
}

module.exports = { createApp };
