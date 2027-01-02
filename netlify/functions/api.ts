import serverless from 'serverless-http';
import { createApiApp } from '../../server/app.ts';

const app = createApiApp();

const serverlessHandler = serverless(app, {
  binary: [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/octet-stream',
    'image/png',
  ],
});

export const handler = async (event: any, context: any) => {
  // Normalize Netlify redirect path so Express routes always receive /api/*
  if (event && typeof event.path === 'string') {
    if (event.path.startsWith('/.netlify/functions/api')) {
      const rest = event.path.slice('/.netlify/functions/api'.length);
      event.path = rest.startsWith('/api') ? rest : `/api${rest.startsWith('/') ? rest : `/${rest}`}`;
    } else if (!event.path.startsWith('/api')) {
      event.path = `/api${event.path.startsWith('/') ? event.path : `/${event.path}`}`;
    }
  }
  return serverlessHandler(event, context);
};
