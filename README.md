# Factory Floor Traffic & Bay Interlock System

Full-stack assessment implementation based on `Factory_Traffic_Bay_Interlock_Assessment.docx.pdf` (CSI Smart Tech Backend Developer Intern Assessment V3).

**Stack:** React + Vite + TypeScript, Node.js + Express + TypeScript, PostgreSQL (`pg`, handwritten SQL). Prisma is not used.

> **Safety warning:** This is an educational controller simulator. It is not certified for industrial use and must never be connected to real PLCs, barriers, vehicles, or safety-critical equipment.

## 1. Architecture & Concurrency Strategy

* **Transport:** REST endpoints under `/api`; JSON validation uses Zod.
* **Domain Engine:** `backend/src/engine.ts` contains telemetry processing, scoring, state transitions, controller acknowledgement handling, and timeout recovery. It is framework-agnostic and does not depend on Express request/response objects.
* **Persistence:** PostgreSQL stores junction state, transition state, vehicles, telemetry events, controller commands, and audit records. Active transition states are persisted as JSONB so a restart can resume them.
* **Controller Adapter:** `controller_commands` simulates the PLC command/ACK boundary. Desired state changes when an intent is accepted; actual state changes only after explicit controller `ACK`.
* **Concurrency:** Every telemetry write, transition request, and controller ACK locks the corresponding junction row using `SELECT ... FOR UPDATE` inside a database transaction. This serializes concurrent writes per junction while allowing independent junctions to progress in parallel. `telemetry_events.event_id` acts as a primary key for idempotency, and per-vehicle sequence numbers reject stale or out-of-order events.
* **Audit:** Operational history is append-only from application routes; no API exposes update or delete operations for audit rows.

## 2. Scheduling & State Machine

Vehicle priority weights: `EMERGENCY = 100`, `TRUCK = 30`, `FORKLIFT = 20`, `EMPLOYEE_VEHICLE = 10`.

Each waiting vehicle contributes points to its approach direction based on the deterministic scoring formula:

$$
\text{Score} = 4 + \text{Priority} + (0.5 \times \text{wait\_minutes}) + \text{Starvation Bonus}
$$

*(where* $\text{Starvation Bonus} = 15$ *if* $\text{wait\_minutes} \ge 2$*, otherwise* $0$*)*.

The direction with the highest cumulative score wins; fixed direction order (`NORTH`, `SOUTH`, `EAST`, `WEST`) breaks ties deterministically.

The controller transition protocol is staged and timer-driven without blocking HTTP handlers:

1. If a conflicting direction is currently green, issue `YELLOW` for the currently green pair.
2. After the `YELLOW` command is ACKed, persist a 5-second non-blocking deadline (`nextAt`).
3. When due, issue `ALL_RED`. After ACK, persist a 2-second non-blocking deadline.
4. When due, issue `GREEN` for the selected direction and its opposite; only `ACK` updates `actual_signals`.
5. If all signals were already `RED`, the transition starts directly at `ALL_RED` and waits 2 seconds before issuing `GREEN`.

Client inputs are strictly restricted to intents (`MANUAL_GREEN_REQUEST`, `RETURN_TO_AUTOMATIC`, emergency preemption) and telemetry events—direct signal-state writes are forbidden. A higher-priority intent supersedes older pending commands. Emergency vehicle arrival telemetry immediately supersedes pending commands and triggers safe preemption. Emergency mode overrides manual mode. Manual mode remains active until the operator explicitly requests `RETURN_TO_AUTOMATIC`.

Controller `NACK`, `OFFLINE`, or `ACK` timeout transitions the system into `DEGRADED` mode and requests an all-red `desired_signals` state. Timeout duration is configured by `CONTROLLER_ACK_TIMEOUT_MS` (default `15000` ms).

## 3. Crash Recovery Protocol

The current mode, desired/actual signals, active transition stage/deadline, vehicle queues, controller commands, and audit logs are persisted in PostgreSQL. On server restart, the background scheduler (`scheduleTick`) scans persisted transition deadlines and resumes due stages cleanly. Pending controller commands remain in `PENDING` state and can be acknowledged after restart; if not acknowledged within `CONTROLLER_ACK_TIMEOUT_MS`, the timeout worker marks them `TIMEOUT` and transitions the junction into `DEGRADED` mode with all-red desired signals.

In a production deployment, crash recovery would be further hardened by querying physical PLC register states on boot to reconcile state before resuming, implementing a transactional outbox pattern for command delivery, and relying on hardware-level fail-safe interlock relays.

## 4. Assumptions / Questions / Requirement Issues

* **Paired Approaches:** A junction has four approaches where opposite directions form a simultaneous green pair (`NORTH+SOUTH` or `EAST+WEST`). Conflicting pairs can never be green simultaneously.
* **Interactive Controller Simulation:** The dashboard's controller simulation requires manual operator `ACK` clicks to advance each phase (`YELLOW` $\rightarrow$ `ALL_RED` $\rightarrow$ `GREEN`), making the hardware/software boundary and state transitions clearly observable during evaluation.
* **Emergency Trigger & Exit:** Emergency preemption is triggered either by an `EMERGENCY` vehicle arrival telemetry event or the operator's emergency control. Once emergency preemption completes, the operator explicitly returns the junction to `AUTOMATIC` mode.
* **Manual Override Duration:** Since no auto-expiration window was specified in the requirements, manual override remains active indefinitely until released via `RETURN_TO_AUTOMATIC`.
* **Command Arbitration:** Conflicting operator intents follow a last-accepted-intent-wins policy, with `EMERGENCY` taking strict precedence over `MANUAL`. Superseded pending commands are marked `SUPERSEDED` so delayed ACKs cannot corrupt newer transitions.
* **Hardware Offline Limitation:** If a physical controller goes `OFFLINE`, the backend sets `desired_signals` to all-red, though physical fail-safe behavior in a real plant must be enforced by independent hardware relays.
* **Out of Scope:** MQTT broker integration, physical PLC drivers, RBAC authentication, and multi-node distributed locking are excluded in favor of a rock-solid single-node PostgreSQL transactional core.

## 5. Implementation Status & Next Steps

### Implemented

* Dynamic junction creation (`POST /api/junctions`) and multi-junction switching without hardcoded junction IDs.
* Idempotent vehicle arrival/clearance telemetry ingestion with Zod schema validation, duplicate `event_id` handling, out-of-order `sequence_no` rejection, and non-negative queue enforcement.
* Per-junction transactional row locking (`SELECT ... FOR UPDATE`) to prevent race conditions.
* Deterministic queue, priority, wait-time, and starvation-protected phase scoring.
* Non-blocking persisted `YELLOW (5s) → ALL_RED (2s) → GREEN` clearance workflow.
* Emergency preemption (via telemetry and operator control) and manual override arbitration.
* Separate `desired_signals` vs. `actual_signals` tracking with `ACK`, `NACK`, `OFFLINE`, `TIMEOUT`, and `SUPERSEDED` command lifecycles.
* Crash-resilient state persistence and restart-resumable transition timers.
* Responsive Operator Console with live polling, visual intersection view, controller simulation controls, 5-event Concurrent Stress Test, and filterable immutable audit history.
* Complete API documentation (`docs/API.md`) and Postman collection (`docs/postman_collection.json`).

### Recommended Next Steps for Production

* Implement operator authentication and role-based access control (RBAC) for manual overrides and emergency triggers.
* Introduce a message broker (MQTT/Kafka) with a transactional outbox for high-throughput telemetry ingestion.
* Add automated integration and concurrency test suites (Jest/Vitest + Testcontainers).
* Integrate with hardware-in-the-loop (HIL) PLC simulators and add Prometheus/OpenTelemetry metrics.

## 6. AI / Tool Usage

AI assistants (ChatGPT / Gemini) were used during development to help generate initial boilerplate code, draft the SQL schema, and structure the API documentation and README. All core state-machine transitions, concurrency locking logic, and edge cases were reviewed, tested, and verified locally.

## Setup & Local Verification

### Prerequisites

* Node.js 20+
* npm
* PostgreSQL 14+ (Local PostgreSQL or a cloud PostgreSQL provider such as Neon)

### 1) Database Setup

Provide a PostgreSQL database (either create one locally using `CREATE DATABASE factory_traffic;` or copy your hosted connection string from Neon) and configure it in `backend/.env` in the next step.

### 2) Start Backend

```bash
cd backend

```

Edit `backend/.env` and set your PostgreSQL connection string:

```env
NODE_ENV=development
PORT=4000
HOST=0.0.0.0
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/factory_traffic?sslmode=require
CORS_ORIGIN=http://localhost:5173
CONTROLLER_ACK_TIMEOUT_MS=15000
```

Initialize the database tables and start the backend server:

```bash
npm install
npm run db:init
npm run dev
```

Health check: `http://localhost:4000/api/health`

### 3) Start Frontend (New Terminal)

```bash
cd frontend

```

Ensure `frontend/.env` points to the running backend API URL:

```env
VITE_API_URL=http://localhost:4000/api
```

Install dependencies and start the Vite development server:

```bash
npm install
npm run dev
```

Open `http://localhost:5173`.

### Useful Commands

* **Backend:** `npm run dev`, `npm run typecheck`, `npm run build`, `npm start`, `npm run db:init`
* **Frontend:** `npm run dev`, `npm run build`

## Project Structure

```text
backend/
  sql/schema.sql
  src/config.ts
  src/db.ts
  src/engine.ts
  src/init-db.js
  src/routes.ts
  src/server.ts
frontend/
  src/App.tsx
  src/api.ts
  src/main.tsx
  src/style.css
docs/
  API.md
  postman_collection.json
```

See `docs/API.md` for endpoint specifications and `docs/postman_collection.json` for ready-to-import API requests.