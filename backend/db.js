import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';

export function createDatabase(env = process.env) {
  if (!env.DB_PASSWORD) return null;
  const address = env.DB_SOCKET ? { socketPath: env.DB_SOCKET } : {
    host: env.DB_HOST || '127.0.0.1',
    port: Number(env.DB_PORT || 3306),
    ...(env.DB_TLS_CA_FILE ? { ssl: {
      ca: readFileSync(env.DB_TLS_CA_FILE),
      minVersion: 'TLSv1.2',
      verifyIdentity: env.DB_TLS_VERIFY_IDENTITY === '1',
    } } : {}),
  };
  return mysql.createPool({
    ...address,
    database: env.DB_NAME || 'stockmarket',
    user: env.DB_USER || 'stock_app',
    password: env.DB_PASSWORD,
    dateStrings: true,
    connectionLimit: 4,
    queueLimit: 20,
    connectTimeout: 5000,
  });
}
