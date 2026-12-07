# REST API Reference
Base URL: `http://localhost:4000/api`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Health check |
| GET | `/junctions` | List junctions |
| POST | `/junctions` | Create junction: `{ "name":"Junction B", "location":"Factory Floor" }` |
| GET | `/junctions/:id` | Junction, signals, mode and queued vehicles |
| GET | `/junctions/:id/history?limit=100&eventType=VEHICLE_ARRIVED&direction=NORTH&mode=AUTOMATIC` | Filterable audit history |
| GET | `/junctions/:id/controller/commands` | Pending controller commands |
| GET | `/junctions/:id/controller/history` | Recent ACK/NACK/OFFLINE/TIMEOUT/SUPERSEDED outcomes |
| POST | `/telemetry/events` | Idempotent vehicle telemetry |
| POST | `/junctions/:id/commands` | Manual/automatic intent |
| POST | `/junctions/:id/emergency` | Operator emergency intent |
| POST | `/controller/ack` | Simulated controller response |

## Telemetry example
```json
{
  "junction_id":"junction-id",
  "event_id":"unique-event-id",
  "vehicle_id":"truck-01",
  "vehicle_type":"TRUCK",
  "event_type":"VEHICLE_ARRIVED",
  "direction":"NORTH",
  "sequence_no":1,
  "timestamp":"2026-12-06T12:00:00.000Z"
}
```
`vehicle_type`: `EMERGENCY`, `TRUCK`, `FORKLIFT`, `EMPLOYEE_VEHICLE`. `event_type`: `VEHICLE_ARRIVED`, `VEHICLE_CLEARED`. Reuse of an event ID is accepted as duplicate without double-processing. Lower/equal sequence numbers for an existing vehicle are rejected. Clearing an unknown vehicle returns 409.

## Operator intents
Manual green:
```json
{ "type":"MANUAL_GREEN_REQUEST", "direction":"EAST", "operator":"operator-1" }
```
Return to automatic:
```json
{ "type":"RETURN_TO_AUTOMATIC", "operator":"operator-1" }
```
Emergency:
```json
{ "direction":"EAST" }
```
No endpoint accepts raw signal states.

## Controller ACK
```json
{ "junction_id":"junction-id", "command_id":"pending-command-id", "status":"ACK" }
```
`status` is `ACK`, `NACK`, or `OFFLINE`. ACK applies the requested stage to actual signals. NACK/OFFLINE enters DEGRADED. ACK each stage command in order; YELLOW ACK starts the 5-second clearance timer and ALL_RED ACK starts the 2-second timer.
