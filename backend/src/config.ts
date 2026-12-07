
import { z } from 'zod';

const schema = z.object({
    NODE_ENV: z.string().default('development'),

    PORT: z.coerce.number().default(4000),

    HOST: z.string().default('0.0.0.0'),

    DATABASE_URL: z.string().min(1),

    CORS_ORIGIN: z.string().default('http://localhost:5173'),

    CONTROLLER_ACK_TIMEOUT_MS: z.coerce.number().default(15000)
});

export const config = schema.parse(process.env);
