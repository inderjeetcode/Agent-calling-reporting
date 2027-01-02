import serverless from 'serverless-http';
import { createApiApp } from '../../server/app.ts';

const app = createApiApp();

const serverlessHandler = serverless(app, {
  binary: [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'application/octet-stream',
    'image/png',
  ],
});

function normalizeApiPath(rawPath: string): string {
  const pathOnly = rawPath.split('?')[0] || '/';
  let normalized = pathOnly;

  if (normalized.startsWith('/.netlify/functions/api')) {
    normalized = normalized.slice('/.netlify/functions/api'.length) || '/';
  }

  if (normalized === '/api' || normalized.startsWith('/api/')) {
    return normalized;
  }

  return `/api${normalized.startsWith('/') ? normalized : `/${normalized}`}`;
}

export const handler = async (event: Record<string, unknown>, context: Record<string, unknown>) => {
  if (event && typeof event === 'object') {
    if (typeof event.path === 'string') {
      event.path = normalizeApiPath(event.path);
    }
    if (typeof event.rawPath === 'string') {
      event.rawPath = normalizeApiPath(event.rawPath);
    }
    if (typeof event.rawUrl === 'string') {
      try {
        const parsed = new URL(event.rawUrl);
        parsed.pathname = normalizeApiPath(parsed.pathname);
        event.rawUrl = parsed.toString();
      } catch {
        // leave rawUrl unchanged if unparseable
      }
    }
  }

  return serverlessHandler(event as never, context as never);
};
