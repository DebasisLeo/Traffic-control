
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS junctions (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, location TEXT,
 mode TEXT NOT NULL DEFAULT 'AUTOMATIC',
 controller_status TEXT NOT NULL DEFAULT 'ONLINE',
 actual_signals JSONB NOT NULL DEFAULT '{"NORTH":"RED","SOUTH":"RED","EAST":"RED","WEST":"RED"}',
 desired_signals JSONB NOT NULL DEFAULT '{"NORTH":"RED","SOUTH":"RED","EAST":"RED","WEST":"RED"}',
 transition JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


CREATE TABLE IF NOT EXISTS vehicles (
 id TEXT NOT NULL, junction_id TEXT NOT NULL REFERENCES junctions(id) ON DELETE CASCADE,
 vehicle_type TEXT NOT NULL, direction TEXT NOT NULL, sequence_no INTEGER NOT NULL,
 arrived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(junction_id,id)
);


CREATE TABLE IF NOT EXISTS telemetry_events (
 event_id TEXT PRIMARY KEY, junction_id TEXT NOT NULL REFERENCES junctions(id) ON DELETE CASCADE,
 vehicle_id TEXT NOT NULL, vehicle_type TEXT NOT NULL, event_type TEXT NOT NULL,
 direction TEXT NOT NULL, sequence_no INTEGER NOT NULL, event_timestamp TIMESTAMPTZ NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


CREATE TABLE IF NOT EXISTS controller_commands (
 id TEXT PRIMARY KEY, junction_id TEXT NOT NULL REFERENCES junctions(id) ON DELETE CASCADE,
 direction TEXT, signals JSONB NOT NULL, stage TEXT NOT NULL DEFAULT 'GREEN', status TEXT NOT NULL DEFAULT 'PENDING',
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), acknowledged_at TIMESTAMPTZ
);


CREATE TABLE IF NOT EXISTS audit_logs (
 id BIGSERIAL PRIMARY KEY, junction_id TEXT NOT NULL REFERENCES junctions(id) ON DELETE CASCADE,
 event_type TEXT NOT NULL, message TEXT NOT NULL, direction TEXT, mode TEXT NOT NULL,
 metadata JSONB NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


CREATE INDEX IF NOT EXISTS idx_vehicles_junction ON vehicles(junction_id);
CREATE INDEX IF NOT EXISTS idx_audit_junction_created ON audit_logs(junction_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_commands_pending ON controller_commands(junction_id,status);

ALTER TABLE controller_commands ADD COLUMN IF NOT EXISTS stage TEXT NOT NULL DEFAULT 'GREEN';
CREATE INDEX IF NOT EXISTS idx_telemetry_junction_created ON telemetry_events(junction_id,created_at DESC);
