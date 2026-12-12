/*
 * Modified by: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Modified Date: 20261114
 */
import { resolve } from 'node:path';
import express from 'express';
import { createBackendApp } from './backend.js';
import { authDepsFromEnv, checkAuthRuntime, createAuthApp } from './auth/index.js';

const app = express();
app.disable('x-powered-by');
// SC-95 /api/auth/* (staff sign-in) and /api/portal/* (staff data). Mounted here, not in backend.ts,
// to stay clear of SC-99/SC-100. The startup check logs loudly if argon2 cannot load.
void checkAuthRuntime();
app.use(createAuthApp(() => authDepsFromEnv(), { portal: true }));
app.use(createBackendApp());
if (process.env.NODE_ENV === 'production') {
  const dist = resolve('dist');
  app.use(express.static(dist));
  app.get('/{*path}', (req, res) => {
    if (req.path.startsWith('/api/')) { res.status(404).json({ message: 'Not found' }); return; }
    res.sendFile(resolve(dist, 'index.html'));
  });
}
app.listen(Number(process.env.PORT ?? 3001), process.env.HOST ?? '127.0.0.1', () => {
  console.info(`School backend ready on port ${process.env.PORT ?? 3001}`);
});
