// Shared by the app (src/db/models/index.ts) and sequelize-cli (.sequelizerc).
import pg from 'pg';
import type { Options } from 'sequelize';
import config from './index.ts';

const { db } = config;

export type DbConfig = Options & { use_env_variable?: string };

// Sequelize splits FACELOIGC_DATABASE_URL into host/user/... and drops its query string, so a
// `sslmode=require` (Neon, Supabase...) would be ignored. Honor it here; DB_SSL=true still forces SSL.
function urlRequiresSsl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const mode = new URL(url).searchParams.get('sslmode');
    return mode !== null && mode !== 'disable' && mode !== 'allow' && mode !== 'prefer';
  } catch {
    return false;
  }
}

const useSsl = db.ssl || urlRequiresSsl(db.url);

// On Vercel an idle instance is frozen: the pool's idle timer doesn't run, the database closes the connection, and the
// first request after thawing would get it ("Connection terminated unexpectedly" -> 500). The clock does advance, so a
// connection unused for longer than the idle time is discarded when it is taken from the pool, and a new one is opened.
const POOL_IDLE_MS = 5000;
type PooledClient = pg.Client & { _invalid?: boolean; _ending?: boolean };
const lastUsedAt = new WeakMap<object, number>();

function trackUse(connection: unknown): void {
  const client = connection as PooledClient;
  const touch = () => lastUsedAt.set(client, Date.now());
  touch();
  client.on('drain', touch); // emitted each time its queries finish
}

// The first check is Sequelize's own one, which this option replaces.
function isUsable(connection: unknown): boolean {
  const client = connection as PooledClient;
  if (client._invalid || client._ending) return false;
  return Date.now() - (lastUsedAt.get(client) ?? 0) < POOL_IDLE_MS;
}

const base: DbConfig = {
  dialect: 'postgres',
  dialectModule: pg,
  ...(db.url
    ? { use_env_variable: 'FACELOIGC_DATABASE_URL' }
    : { host: db.host, port: db.port, database: db.database, username: db.username, password: db.password }),
  dialectOptions: useSsl ? { ssl: { require: true } } : {},
  logging: false,
  // Keep the pool small: on serverless every instance opens its own pool.
  pool: { max: db.poolMax, min: 0, acquire: 30000, idle: POOL_IDLE_MS, validate: isUsable },
  hooks: { afterConnect: trackUse },
  // Tables use Prisma naming ("Colegio"."colegioId"); models that use snake_case opt in with `underscored: true`.
  define: { freezeTableName: true, timestamps: true },
};

const configs: Record<string, DbConfig> = {
  development: { ...base, logging: console.log },
  test: base,
  production: base,
};

export default configs;
