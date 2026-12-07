
import 'dotenv/config';
import express from 'express';
import cors from 'cors';

import { config } from './config.js';
import { pool } from './db.js';
import { router, errorHandler } from './routes.js';
import {
    seed,
    scheduleTick,
    markControllerTimeouts
} from './engine.js';

const app = express();

app.use(
    cors({
        origin: config.CORS_ORIGIN.split(',').map(s => s.trim())
    })
);

app.use(express.json({ limit: '1mb' }));

app.use('/api', router);
app.use(errorHandler);

await pool.query('SELECT 1');
await seed();

const scheduler = setInterval(() => {
    void scheduleTick();
    void markControllerTimeouts(config.CONTROLLER_ACK_TIMEOUT_MS);
}, 500);

const server = app.listen(
    config.PORT,
    config.HOST,
    () => {
        console.log(
            `Factory Traffic API listening on http://${config.HOST}:${config.PORT}`
        );
    }
);

async function shutdown() {
    clearInterval(scheduler);

    server.close();

    await pool.end();

    process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
