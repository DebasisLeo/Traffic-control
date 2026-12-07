
import pg, { QueryResultRow } from 'pg';

import { config } from './config.js';

const { Pool } = pg;

export const pool = new Pool({
    connectionString: config.DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 30000
});

pool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error', err);
});

export async function query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params: any[] = []
) {
    return pool.query<T>(sql, params);
}
