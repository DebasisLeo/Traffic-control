
import { Router } from 'express';
import { z, ZodError } from 'zod';
import * as engine from './engine.js';

const direction = z.enum([
    'NORTH',
    'SOUTH',
    'EAST',
    'WEST'
]);

const telemetry = z.object({
    junction_id: z.string().min(1),
    event_id: z.string().min(1),
    vehicle_id: z.string().min(1),
    vehicle_type: z.enum([
        'EMERGENCY',
        'TRUCK',
        'FORKLIFT',
        'EMPLOYEE_VEHICLE'
    ]),
    event_type: z.enum([
        'VEHICLE_ARRIVED',
        'VEHICLE_CLEARED'
    ]),
    direction,
    sequence_no: z.number().int().positive(),
    timestamp: z.string().datetime()
});

export const router = Router();

router.get('/health', (_req, res) => {
    res.json({
        status: 'ok',
        service: 'factory-traffic-api'
    });
});

router.get('/junctions', async (_req, res, next) => {
    try {
        res.json(await engine.listJunctions());
    } catch (error) {
        next(error);
    }
});

router.post('/junctions', async (req, res, next) => {
    try {
        const body = z.object({
            name: z.string().min(2),
            location: z.string().optional()
        }).parse(req.body);

        res.status(201).json(await engine.createJunction(body));
    } catch (error) {
        next(error);
    }
});

router.get('/junctions/:id', async (req, res, next) => {
    try {
        res.json(await engine.getJunction(req.params.id));
    } catch (error) {
        next(error);
    }
});

router.get('/junctions/:id/history', async (req, res, next) => {
    try {
        res.json(await engine.history(req.params.id, req.query));
    } catch (error) {
        next(error);
    }
});

router.post('/telemetry/events', async (req, res, next) => {
    try {
        const result = await engine.ingestTelemetry(
            telemetry.parse(req.body)
        );

        res.status(result.duplicate ? 200 : 202).json({
            accepted: !result.duplicate,
            duplicate: result.duplicate
        });
    } catch (error) {
        next(error);
    }
});

router.post('/junctions/:id/commands', async (req, res, next) => {
    try {
        const body = z.discriminatedUnion('type', [
            z.object({
                type: z.literal('MANUAL_GREEN_REQUEST'),
                direction,
                operator: z.string().optional()
            }),
            z.object({
                type: z.literal('RETURN_TO_AUTOMATIC'),
                operator: z.string().optional()
            })
        ]).parse(req.body);

        res.json(await engine.command(req.params.id, body));
    } catch (error) {
        next(error);
    }
});

router.post('/junctions/:id/emergency', async (req, res, next) => {
    try {
        const body = z.object({
            direction
        }).parse(req.body);

        res.json(
            await engine.emergency(req.params.id, body.direction)
        );
    } catch (error) {
        next(error);
    }
});

router.get('/junctions/:id/controller/history', async (req, res, next) => {
    try {
        res.json(await engine.controllerHistory(req.params.id));
    } catch (error) {
        next(error);
    }
});

router.get('/junctions/:id/controller/commands', async (req, res, next) => {
    try {
        res.json(await engine.pendingControllerCommands(req.params.id));
    } catch (error) {
        next(error);
    }
});

router.post('/controller/ack', async (req, res, next) => {
    try {
        const body = z.object({
            junction_id: z.string(),
            command_id: z.string(),
            status: z.enum([
                'ACK',
                'NACK',
                'OFFLINE'
            ])
        }).parse(req.body);

        res.json(await engine.controllerAck(body));
    } catch (error) {
        next(error);
    }
});

export function errorHandler(
    err: any,
    _req: any,
    res: any,
    _next: any
) {
    const status = err instanceof ZodError
        ? 400
        : (err.status || err.statusCode || 500);

    res.status(status).json({
        error: err.message || 'Internal server error'
    });
}
