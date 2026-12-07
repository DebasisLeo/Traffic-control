import { randomUUID } from 'node:crypto';
import { pool, query } from './db.js';

const dirs = ['NORTH', 'SOUTH', 'EAST', 'WEST'] as const;
type Direction = typeof dirs[number];
type Signals = Record<Direction, 'RED' | 'YELLOW' | 'GREEN'>;

const red = (): Signals => ({ NORTH: 'RED', SOUTH: 'RED', EAST: 'RED', WEST: 'RED' });
const priority: Record<string, number> = {
    EMERGENCY: 100,
    TRUCK: 30,
    FORKLIFT: 20,
    EMPLOYEE_VEHICLE: 10
};
const opposite = (d: Direction): Direction =>
    ({ NORTH: 'SOUTH', SOUTH: 'NORTH', EAST: 'WEST', WEST: 'EAST' }[d] as Direction);
const safeError = (message: string, status = 400) => Object.assign(new Error(message), { status });

function shape(r: any) {
    return {
        ...r,
        actualSignals: r.actual_signals,
        desiredSignals: r.desired_signals,
        controllerStatus: r.controller_status,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        transition: r.transition,
        vehicles: (r.vehicles || []).map((v: any) => ({
            ...v,
            vehicleType: v.vehicle_type,
            sequenceNo: v.sequence_no,
            arrivedAt: v.arrived_at
        }))
    };
}

async function audit(
    c: any,
    id: string,
    eventType: string,
    message: string,
    direction: string | null,
    mode: string,
    metadata: any = {}
) {
    await c.query(
        'INSERT INTO audit_logs(junction_id,event_type,message,direction,mode,metadata) VALUES($1,$2,$3,$4,$5,$6)',
        [id, eventType, message, direction, mode, metadata]
    );
}

async function createCommand(
    c: any,
    id: string,
    direction: string | null,
    signals: Signals,
    stage: string
) {
    const cid = randomUUID();
    await c.query(
        'INSERT INTO controller_commands(id,junction_id,direction,signals,stage) VALUES($1,$2,$3,$4,$5)',
        [cid, id, direction, signals, stage]
    );
    return cid;
}

export async function seed() {
    const r = await query('SELECT count(*)::int AS n FROM junctions');
    if (r.rows[0].n === 0) {
        await createJunction({ name: 'Junction A', location: 'Factory Floor' });
    }
}

export async function createJunction(input: any) {
    const id = 'junction-' + randomUUID().slice(0, 8);
    const c = await pool.connect();
    try {
        await c.query('BEGIN');
        const r = await c.query(
            'INSERT INTO junctions(id,name,location) VALUES($1,$2,$3) RETURNING *',
            [id, input.name, input.location || null]
        );
        await audit(c, id, 'JUNCTION_CREATED', `Created ${input.name}`, null, 'AUTOMATIC');
        await c.query('COMMIT');
        return shape(r.rows[0]);
    } catch (e) {
        await c.query('ROLLBACK');
        throw e;
    } finally {
        c.release();
    }
}

export async function listJunctions() {
    const r = await query('SELECT * FROM junctions ORDER BY created_at');
    return r.rows.map(shape);
}

export async function getJunction(id: string) {
    const r = await query('SELECT * FROM junctions WHERE id=$1', [id]);
    if (!r.rowCount) throw safeError('Junction not found', 404);
    const v = await query('SELECT * FROM vehicles WHERE junction_id=$1 ORDER BY arrived_at', [id]);
    return shape({ ...r.rows[0], vehicles: v.rows });
}

export async function history(id: string, q: any = {}) {
    const limit = Math.min(Math.max(Number(q.limit) || 100, 1), 500);
    const args: any[] = [id];
    let where = 'junction_id=$1';
    if (q.eventType) {
        args.push(String(q.eventType));
        where += ` AND event_type=$${args.length}`;
    }
    if (q.direction) {
        args.push(String(q.direction));
        where += ` AND direction=$${args.length}`;
    }
    if (q.mode) {
        args.push(String(q.mode));
        where += ` AND mode=$${args.length}`;
    }
    const r = await query(
        `SELECT id,event_type AS "eventType",message,direction,mode,metadata,created_at AS "createdAt" FROM audit_logs WHERE ${where} ORDER BY created_at DESC LIMIT $${args.push(limit)}`,
        args
    );
    return r.rows;
}

export async function ingestTelemetry(x: any) {
    const c = await pool.connect();
    try {
        await c.query('BEGIN');
        const j = await c.query('SELECT * FROM junctions WHERE id=$1 FOR UPDATE', [x.junction_id]);
        if (!j.rowCount) throw safeError('Junction not found', 404);

        const dup = await c.query('SELECT 1 FROM telemetry_events WHERE event_id=$1', [x.event_id]);
        if (dup.rowCount) {
            await c.query('COMMIT');
            return { duplicate: true };
        }

        const old = await c.query(
            'SELECT MAX(sequence_no)::int AS sequence_no FROM telemetry_events WHERE junction_id=$1 AND vehicle_id=$2',
            [x.junction_id, x.vehicle_id]
        );
        if (old.rows[0].sequence_no !== null && x.sequence_no <= old.rows[0].sequence_no) {
            throw safeError('Out-of-order sequence number', 409);
        }

        await c.query(
            'INSERT INTO telemetry_events(event_id,junction_id,vehicle_id,vehicle_type,event_type,direction,sequence_no,event_timestamp) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
            [
                x.event_id,
                x.junction_id,
                x.vehicle_id,
                x.vehicle_type,
                x.event_type,
                x.direction,
                x.sequence_no,
                x.timestamp
            ]
        );

        if (x.event_type === 'VEHICLE_ARRIVED') {
            await c.query(
                `INSERT INTO vehicles(junction_id,id,vehicle_type,direction,sequence_no,arrived_at) VALUES($1,$2,$3,$4,$5,$6)
         ON CONFLICT(junction_id,id) DO UPDATE SET vehicle_type=EXCLUDED.vehicle_type,direction=EXCLUDED.direction,sequence_no=EXCLUDED.sequence_no,arrived_at=EXCLUDED.arrived_at`,
                [x.junction_id, x.vehicle_id, x.vehicle_type, x.direction, x.sequence_no, x.timestamp]
            );
        } else {
            const del = await c.query('DELETE FROM vehicles WHERE junction_id=$1 AND id=$2', [
                x.junction_id,
                x.vehicle_id
            ]);
            if (!del.rowCount) throw safeError('Cannot clear a vehicle that is not queued', 409);
        }

        await audit(
            c,
            x.junction_id,
            x.event_type,
            `${x.vehicle_type} ${x.event_type === 'VEHICLE_ARRIVED' ? 'arrived' : 'cleared'}: ${x.vehicle_id}`,
            x.direction,
            j.rows[0].mode,
            { vehicleId: x.vehicle_id, eventId: x.event_id, sequenceNo: x.sequence_no }
        );

        if (x.event_type === 'VEHICLE_ARRIVED' && x.vehicle_type === 'EMERGENCY') {
            await c.query(
                "UPDATE controller_commands SET status='SUPERSEDED',acknowledged_at=NOW() WHERE junction_id=$1 AND status='PENDING'",
                [x.junction_id]
            );
            const actual = j.rows[0].actual_signals as Signals;
            const green = dirs.find(d => actual[d] === 'GREEN');
            const stage = green ? 'YELLOW' : 'ALL_RED';
            const sig = green ? phaseSignals('YELLOW', green) : red();
            const transition = {
                targetDirection: x.direction,
                stage,
                nextAt: null,
                requestedAt: new Date().toISOString(),
                reason: 'Emergency vehicle telemetry'
            };
            await c.query(
                "UPDATE junctions SET mode='EMERGENCY',desired_signals=$2,transition=$3,updated_at=NOW() WHERE id=$1",
                [x.junction_id, sig, JSON.stringify(transition)]
            );
            await createCommand(c, x.junction_id, green || x.direction, sig, stage);
            await audit(
                c,
                x.junction_id,
                'EMERGENCY_PREEMPTION',
                'Emergency telemetry triggered preemption',
                x.direction,
                'EMERGENCY',
                { vehicleId: x.vehicle_id }
            );
        }

        await c.query('COMMIT');
        return { duplicate: false };
    } catch (e) {
        await c.query('ROLLBACK');
        throw e;
    } finally {
        c.release();
    }
}

function phaseSignals(stage: string, target: Direction): Signals {
    const s = red();
    if (stage === 'YELLOW') {
        s[target] = 'YELLOW';
        s[opposite(target)] = 'YELLOW';
    }
    if (stage === 'GREEN') {
        s[target] = 'GREEN';
        s[opposite(target)] = 'GREEN';
    }
    return s;
}

async function beginTransition(
    id: string,
    target: Direction,
    mode: 'MANUAL' | 'EMERGENCY' | 'AUTOMATIC',
    reason: string
) {
    const c = await pool.connect();
    try {
        await c.query('BEGIN');
        const r = await c.query('SELECT * FROM junctions WHERE id=$1 FOR UPDATE', [id]);
        if (!r.rowCount) throw safeError('Junction not found', 404);
        const j = r.rows[0];

        if (mode === 'AUTOMATIC' && j.transition) {
            await c.query(
                "UPDATE junctions SET mode='AUTOMATIC', updated_at=NOW() WHERE id=$1",
                [id]
            );
            await audit(
                c,
                id,
                'AUTOMATIC_MODE_ENABLED',
                'Automatic mode enabled; current transition will complete',
                target,
                'AUTOMATIC'
            );
            await c.query('COMMIT');
            return getJunction(id);
        }

        const actual = j.actual_signals as Signals;
        const currentGreen = dirs.find(d => actual[d] === 'GREEN');
        await c.query(
            "UPDATE controller_commands SET status='SUPERSEDED',acknowledged_at=NOW() WHERE junction_id=$1 AND status='PENDING'",
            [id]
        );

        const stage = currentGreen ? 'YELLOW' : 'ALL_RED';
        const signals = stage === 'YELLOW' ? phaseSignals('YELLOW', currentGreen!) : red();
        const transition = {
            targetDirection: target,
            stage,
            nextAt: null,
            requestedAt: new Date().toISOString(),
            reason
        };

        await c.query(
            'UPDATE junctions SET desired_signals=$2,mode=$3,transition=$4,updated_at=NOW() WHERE id=$1',
            [id, signals, mode, JSON.stringify(transition)]
        );
        await createCommand(c, id, currentGreen || target, signals, stage);
        await audit(c, id, `${mode}_TRANSITION_REQUESTED`, reason, target, mode, {
            stage,
            targetDirection: target
        });

        await c.query('COMMIT');
        return getJunction(id);
    } catch (e) {
        await c.query('ROLLBACK');
        throw e;
    } finally {
        c.release();
    }
}

export async function command(id: string, b: any) {
    if (b.type === 'RETURN_TO_AUTOMATIC') {
        const chosen = await chooseDirection(id);
        if (!chosen) {
            const c = await pool.connect();
            try {
                await c.query('BEGIN');
                const result = await c.query(
                    'SELECT * FROM junctions WHERE id=$1 FOR UPDATE',
                    [id]
                );
                if (!result.rowCount) {
                    throw safeError('Junction not found', 404);
                }
                await c.query(
                    "UPDATE junctions SET mode='AUTOMATIC', updated_at=NOW() WHERE id=$1",
                    [id]
                );
                await audit(
                    c,
                    id,
                    'AUTOMATIC_MODE_ENABLED',
                    'Returned to automatic mode with no queued vehicles',
                    null,
                    'AUTOMATIC'
                );
                await c.query('COMMIT');
                return getJunction(id);
            } catch (e) {
                await c.query('ROLLBACK');
                throw e;
            } finally {
                c.release();
            }
        }
        return beginTransition(id, chosen, 'AUTOMATIC', 'Returned to automatic scheduling');
    }
    if (!dirs.includes(b.direction)) throw safeError('Invalid direction');
    return beginTransition(
        id,
        b.direction,
        'MANUAL',
        `Manual green requested for ${b.direction} by ${b.operator || 'operator'}`
    );
}

export async function emergency(id: string, direction: string) {
    if (!dirs.includes(direction as Direction)) throw safeError('Invalid direction');
    return beginTransition(
        id,
        direction as Direction,
        'EMERGENCY',
        `Emergency preemption requested for ${direction}`
    );
}

async function chooseDirection(id: string): Promise<Direction | null> {
    const r = await query('SELECT direction,vehicle_type,arrived_at FROM vehicles WHERE junction_id=$1', [id]);
    if (!r.rowCount) return null;
    const now = Date.now();
    const scores = new Map<Direction, number>();
    for (const v of r.rows) {
        const d = v.direction as Direction;
        const wait = Math.max(0, (now - new Date(v.arrived_at).getTime()) / 60000);
        const score = 4 + (priority[v.vehicle_type] || 0) + wait * 0.5 + (wait >= 2 ? 15 : 0);
        scores.set(d, (scores.get(d) || 0) + score);
    }
    return [...scores.entries()].sort((a, b) => b[1] - a[1] || dirs.indexOf(a[0]) - dirs.indexOf(b[0]))[0][0];
}

export async function scheduleTick() {
    const automatic = await query(
        "SELECT id,actual_signals FROM junctions j WHERE mode='AUTOMATIC' AND transition IS NULL AND NOT EXISTS(SELECT 1 FROM controller_commands cc WHERE cc.junction_id=j.id AND cc.status='PENDING')"
    );
    for (const j of automatic.rows) {
        const d = await chooseDirection(j.id);
        if (d && (j.actual_signals as Signals)[d] !== 'GREEN') {
            await beginTransition(j.id, d, 'AUTOMATIC', `Automatic scheduler selected ${d}`);
        }
    }

    const due = await query(
        `SELECT id,transition FROM junctions WHERE transition IS NOT NULL AND transition->>'nextAt' IS NOT NULL AND (transition->>'nextAt')::timestamptz<=NOW()`
    );
    for (const row of due.rows) {
        const c = await pool.connect();
        try {
            await c.query('BEGIN');
            const j = await c.query('SELECT * FROM junctions WHERE id=$1 FOR UPDATE', [row.id]);
            if (!j.rowCount) continue;
            const t = j.rows[0].transition;
            if (!t || !t.nextAt || new Date(t.nextAt) > new Date()) {
                await c.query('ROLLBACK');
                continue;
            }
            const stage = t.stage === 'YELLOW' ? 'ALL_RED' : 'GREEN';
            const signals = stage === 'GREEN' ? phaseSignals('GREEN', t.targetDirection) : red();
            const next = { ...t, stage, nextAt: null };
            await c.query('UPDATE junctions SET desired_signals=$2,transition=$3,updated_at=NOW() WHERE id=$1', [
                row.id,
                signals,
                JSON.stringify(next)
            ]);
            await createCommand(c, row.id, t.targetDirection, signals, stage);
            await audit(
                c,
                row.id,
                `TRANSITION_${stage}_REQUESTED`,
                `Clearance timer completed; ${stage} command issued`,
                t.targetDirection,
                j.rows[0].mode,
                { stage }
            );
            await c.query('COMMIT');
        } catch {
            await c.query('ROLLBACK');
        } finally {
            c.release();
        }
    }
}

export async function pendingControllerCommands(id: string) {
    const r = await query(
        `SELECT id,direction,signals,stage,status,created_at AS "createdAt" FROM controller_commands WHERE junction_id=$1 AND status='PENDING' ORDER BY created_at`,
        [id]
    );
    return r.rows;
}

export async function controllerHistory(id: string) {
    const r = await query(
        `SELECT id,direction,stage,status,created_at AS "createdAt",acknowledged_at AS "acknowledgedAt" FROM controller_commands WHERE junction_id=$1 ORDER BY created_at DESC LIMIT 30`,
        [id]
    );
    return r.rows;
}

export async function controllerAck(x: any) {
    const c = await pool.connect();
    try {
        await c.query('BEGIN');
        const r = await c.query(
            'SELECT * FROM controller_commands WHERE id=$1 AND junction_id=$2 FOR UPDATE',
            [x.command_id, x.junction_id]
        );
        if (!r.rowCount) throw safeError('Controller command not found', 404);
        const cmd = r.rows[0];
        if (cmd.status !== 'PENDING') throw safeError('Command already acknowledged', 409);

        await c.query('UPDATE controller_commands SET status=$2,acknowledged_at=NOW() WHERE id=$1', [
            x.command_id,
            x.status
        ]);
        const jr = await c.query('SELECT * FROM junctions WHERE id=$1 FOR UPDATE', [x.junction_id]);
        const j = jr.rows[0];
        let transition = j.transition;

        if (x.status === 'ACK') {
            const signals = cmd.signals as Signals;
            const green = dirs.filter(d => signals[d] === 'GREEN');
            if (
                (green.includes('NORTH') && green.includes('EAST')) ||
                (green.includes('NORTH') && green.includes('WEST')) ||
                (green.includes('SOUTH') && green.includes('EAST')) ||
                (green.includes('SOUTH') && green.includes('WEST'))
            ) {
                throw safeError('Safety invariant violation: conflicting greens', 409);
            }

            await c.query(
                "UPDATE junctions SET actual_signals=$2,controller_status='ONLINE',updated_at=NOW() WHERE id=$1",
                [x.junction_id, signals]
            );

            if (transition) {
                if (cmd.stage === 'YELLOW') {
                    transition = { ...transition, stage: 'YELLOW', nextAt: new Date(Date.now() + 5000).toISOString() };
                } else if (cmd.stage === 'ALL_RED') {
                    transition = { ...transition, stage: 'ALL_RED', nextAt: new Date(Date.now() + 2000).toISOString() };
                } else if (cmd.stage === 'GREEN') {
                    transition = null;
                }
                await c.query('UPDATE junctions SET transition=$2 WHERE id=$1', [
                    x.junction_id,
                    transition ? JSON.stringify(transition) : null
                ]);
            }
        } else {
            await c.query(
                "UPDATE junctions SET controller_status='DEGRADED',mode='DEGRADED',updated_at=NOW() WHERE id=$1",
                [x.junction_id]
            );
            await c.query('UPDATE junctions SET desired_signals=$2,transition=NULL WHERE id=$1', [
                x.junction_id,
                JSON.stringify(red())
            ]);
        }

        await audit(
            c,
            x.junction_id,
            `CONTROLLER_${x.status}`,
            `Controller ${x.status} for ${cmd.stage} command ${x.command_id}`,
            cmd.direction,
            j.mode,
            { commandId: x.command_id, stage: cmd.stage }
        );

        await c.query('COMMIT');
        return getJunction(x.junction_id);
    } catch (e) {
        await c.query('ROLLBACK');
        throw e;
    } finally {
        c.release();
    }
}

export async function markControllerTimeouts(timeoutMs: number) {
    const r = await query(
        `UPDATE controller_commands SET status='TIMEOUT',acknowledged_at=NOW() WHERE status='PENDING' AND created_at < NOW()-($1::text||' milliseconds')::interval RETURNING junction_id,id`,
        [timeoutMs]
    );
    for (const x of r.rows) {
        await query(
            "UPDATE junctions SET controller_status='DEGRADED',mode='DEGRADED',desired_signals=$2,transition=NULL,updated_at=NOW() WHERE id=$1",
            [x.junction_id, JSON.stringify(red())]
        );
        await query(
            "INSERT INTO audit_logs(junction_id,event_type,message,mode,metadata) VALUES($1,'CONTROLLER_TIMEOUT','Controller ACK timed out; entered fail-safe red state','DEGRADED',$2)",
            [x.junction_id, { commandId: x.id }]
        );
    }
}