import {
  useCallback,
  useEffect,
  useMemo,
  useState
} from 'react';

import {
  Activity,
  AlertTriangle,
  ArrowDownUp,
  Clock3,
  Factory,
  Plus,
  RefreshCw,
  ShieldCheck,
  Truck,
  Zap
} from 'lucide-react';

import { api } from './api';

const directions = ['NORTH', 'SOUTH', 'EAST', 'WEST'];

const vehicleTypes = [
  'EMERGENCY',
  'TRUCK',
  'FORKLIFT',
  'EMPLOYEE_VEHICLE'
];

const initialSignals = {
  NORTH: 'RED',
  SOUTH: 'RED',
  EAST: 'RED',
  WEST: 'RED'
};

const short = (s: string) =>
  s?.replaceAll('_', ' ') || '—';

function Signal({ state }: { state: string }) {
  return (
    <span className={`signal ${state?.toLowerCase() || 'red'}`}>
      <i />
    </span>
  );
}

function App() {
  const [junctions, setJunctions] = useState<any[]>([]);
  const [selected, setSelected] = useState('');

  const [junction, setJunction] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [pending, setPending] = useState<any[]>([]);
  const [controllerHistory, setControllerHistory] = useState<any[]>([]);

  const [filterType, setFilterType] = useState('');
  const [filterDirection, setFilterDirection] = useState('');
  const [filterMode, setFilterMode] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [vehicleType, setVehicleType] = useState('TRUCK');
  const [direction, setDirection] = useState('NORTH');
  const [vehicleId, setVehicleId] = useState('vehicle-01');

  const [newName, setNewName] = useState('Junction B');
  const [showCreate, setShowCreate] = useState(false);

  // ১. জংশন লিস্ট শুধুমাত্র পেজ লোডে এবং নতুন জংশন তৈরি হলে লোড হবে
  const fetchJunctionList = useCallback(async () => {
    try {
      const list = await api.junctions();
      setJunctions(list);
      setSelected(prev => prev || list[0]?.id || '');
    } catch (e: any) {
      console.error('Failed to load junctions:', e);
      setError(e.message || 'Backend unavailable');
    }
  }, []);

  useEffect(() => {
    fetchJunctionList();
  }, [fetchJunctionList]);

  // ২. শুধুমাত্র সিলেক্ট করা জংশনের লাইভ ডেটা ও হিস্ট্রি ফেচ হবে
  const load = useCallback(async () => {
    if (!selected) return;

    try {
      const [j, h, c, ch] = await Promise.all([
        api.junction(selected),
        api.history(selected, {
          eventType: filterType,
          direction: filterDirection,
          mode: filterMode
        }),
        api.pendingCommands(selected),
        api.controllerHistory(selected)
      ]);

      setJunction(j);
      setHistory(h);
      setPending(c);
      setControllerHistory(ch);
      setError('');
    } catch (e: any) {
      console.error('Dashboard load error:', e);
      setError(e.message || 'Backend unavailable');
    }
  }, [selected, filterType, filterDirection, filterMode]);

  useEffect(() => {
    if (!selected) return;

    let cancelled = false;

    const run = async () => {
      if (!cancelled) {
        await load();
      }
    };

    run();
    const timer = setInterval(run, 2000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [load, selected]);

  const activeVehicles = junction?.vehicles || [];

  const counts = useMemo(
    () =>
      Object.fromEntries(
        directions.map(d => [
          d,
          activeVehicles.filter((v: any) => v.direction === d).length
        ])
      ),
    [activeVehicles]
  );

  async function act(
    fn: () => Promise<any>,
    message: string
  ) {
    if (busy) return;

    setBusy(true);
    setError('');
    setNotice('');

    try {
      await fn();
      setNotice(message);
      await load();
    } catch (e: any) {
      console.error('Action error:', e);
      setError(e.message || 'Action failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleAutoMode() {
    if (!selected) {
      setError('Please select a junction first.');
      return;
    }

    if (busy) return;

    await act(
      async () =>
        api.command(selected, {
          type: 'RETURN_TO_AUTOMATIC'
        }),
      'Automatic mode requested'
    );
  }

  async function telemetry(
    type: 'VEHICLE_ARRIVED' | 'VEHICLE_CLEARED',
    vType = vehicleType,
    dir = direction,
    id = vehicleId
  ) {
    const existing = activeVehicles.find(
      (v: any) => v.id === id
    );

    await api.telemetry({
      junction_id: selected,
      event_id: crypto.randomUUID(),
      vehicle_id: id,
      vehicle_type: vType,
      event_type: type,
      direction: dir,
      sequence_no: (existing?.sequenceNo || 0) + 1,
      timestamp: new Date().toISOString()
    });
  }

  async function stress() {
    const events = [
      ['TRUCK', 'NORTH'],
      ['EMERGENCY', 'EAST'],
      ['FORKLIFT', 'SOUTH'],
      ['EMPLOYEE_VEHICLE', 'WEST'],
      ['TRUCK', 'EAST']
    ] as const;

    await Promise.all(
      events.map(([t, d], i) =>
        telemetry(
          'VEHICLE_ARRIVED',
          t,
          d,
          `stress-${Date.now()}-${i}`
        )
      )
    );

    setNotice('Concurrent stress events submitted.');
  }

  async function createJunction() {
    await act(async () => {
      const j = await api.create({
        name: newName,
        location: 'Factory Floor'
      });

      await fetchJunctionList();
      setSelected(j.id);
      setShowCreate(false);
    }, 'Junction created');
  }

  const signals = junction?.actualSignals || initialSignals;
  const desired = junction?.desiredSignals || initialSignals;

  return (
    <div className="app-shell">

      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">
            <Factory size={22} />
          </div>

          <div>
            <b>FLOOR<span>OPS</span></b>
            <small>INDUSTRIAL CONTROL</small>
          </div>
        </div>

        <div className="side-label">WORKSPACE</div>
        <div className="nav active">
          <Activity size={17} /> Operations Console
        </div>

        <div className="side-label">SYSTEM</div>

        <div className="system-status">
          <i /> API polling active
        </div>

        <div className="sidebar-foot">
          <ShieldCheck size={16} /> Safety interlock enabled
        </div>
      </aside>

      <main className="main">

        <header className="topbar">
          <div>
            <div className="eyebrow">
              FACTORY LOGISTICS / CONTROL ROOM
            </div>
            <h1>Traffic Operations</h1>
          </div>

          <div className="top-actions">
            <span className="live">
              <i /> LIVE MONITORING
            </span>

            <button
              type="button"
              className="icon-btn"
              onClick={load}
            >
              <RefreshCw size={17} />
            </button>
          </div>
        </header>

        {error && (
          <div className="alert error">
            <AlertTriangle size={17} />
            {error}
          </div>
        )}

        {notice && (
          <div className="alert success">
            {notice}
            <button
              type="button"
              onClick={() => setNotice('')}
            >
              ×
            </button>
          </div>
        )}

        <section className="toolbar">
          <div>
            <label>ACTIVE JUNCTION</label>

            <select
              value={selected}
              onChange={e => {
                const newId = e.target.value;
                setSelected(newId);
                setJunction(null);
                setHistory([]);
                setPending([]);
                setControllerHistory([]);
              }}
            >
              {junctions.map(j => (
                <option key={j.id} value={j.id}>
                  {j.name}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            className="secondary"
            onClick={() => setShowCreate(!showCreate)}
          >
            <Plus size={16} /> New junction
          </button>
        </section>

        {showCreate && (
          <section className="panel create-row">
            <input
              value={newName}
              onChange={e => setNewName(e.target.value)}
              placeholder="Junction name"
            />

            <button
              type="button"
              className="primary"
              onClick={createJunction}
              disabled={busy}
            >
              Create junction
            </button>
          </section>
        )}

        <section className="stats">

          <div className="stat-card">
            <div className="stat-icon blue">
              <Truck size={18} />
            </div>
            <small>QUEUED VEHICLES</small>
            <strong>{activeVehicles.length}</strong>
            <span>Across all directions</span>
          </div>

          <div className="stat-card">
            <div className="stat-icon violet">
              <Zap size={18} />
            </div>
            <small>ACTIVE MODE</small>
            <strong className="mode-value">
              {short(junction?.mode || 'AUTOMATIC')}
            </strong>
            <span>Current operating state</span>
          </div>

          <div className="stat-card">
            <div className="stat-icon amber">
              <Clock3 size={18} />
            </div>
            <small>CONTROLLER</small>
            <strong className="mode-value">
              {junction?.controllerStatus || 'ONLINE'}
            </strong>
            <span>Simulated PLC adapter</span>
          </div>

          <div className="stat-card">
            <div className="stat-icon green">
              <ShieldCheck size={18} />
            </div>
            <small>SAFETY STATUS</small>
            <strong className="mode-value">INTERLOCKED</strong>
            <span>No conflicting greens</span>
          </div>

        </section>

        <section className="content-grid">

          <div className="panel intersection-panel">

            <div className="panel-head">
              <div>
                <h2>Intersection overview</h2>
                <p>Desired and controller-reported signal states</p>
              </div>

              <span className="tag">
                JUNCTION {junction?.name || '—'}
              </span>
            </div>

            <div className="intersection">
              <div className="road horizontal" />
              <div className="road vertical" />

              <div className="junction-center">
                <span>INTERLOCK</span>
                <b>4-WAY</b>
              </div>

              {directions.map(d => (
                <div
                  key={d}
                  className={`direction d-${d.toLowerCase()}`}
                >
                  <b>{d}</b>

                  <div className="signal-row">
                    <Signal state={signals[d]} />
                    <span className="signal-label">ACTUAL</span>
                  </div>

                  <div className="signal-row">
                    <Signal state={desired[d]} />
                    <span className="signal-label">DESIRED</span>
                  </div>

                  <small>{counts[d]} QUEUED</small>
                </div>
              ))}
            </div>

            <div className="legend">
              <span><i className="dot green" /> Green</span>
              <span><i className="dot yellow" /> Yellow</span>
              <span><i className="dot red" /> Red</span>
              <span className="legend-note">
                Actual state may lag desired state until controller ACK.
              </span>
            </div>

          </div>

          <div className="panel controls">

            <div className="panel-head">
              <div>
                <h2>Operator controls</h2>
                <p>Simulate factory floor activity</p>
              </div>
              <Zap size={18} className="muted" />
            </div>

            <label>VEHICLE TYPE</label>

            <select
              value={vehicleType}
              onChange={e => setVehicleType(e.target.value)}
            >
              {vehicleTypes.map(v => (
                <option key={v}>{v}</option>
              ))}
            </select>

            <label>DIRECTION</label>

            <select
              value={direction}
              onChange={e => setDirection(e.target.value)}
            >
              {directions.map(d => (
                <option key={d}>{d}</option>
              ))}
            </select>

            <label>VEHICLE ID</label>

            <input
              value={vehicleId}
              onChange={e => setVehicleId(e.target.value)}
            />

            <div className="button-pair">

              <button
                type="button"
                className="primary"
                disabled={busy || !selected}
                onClick={() =>
                  act(
                    () => telemetry('VEHICLE_ARRIVED'),
                    'Vehicle arrival submitted'
                  )
                }
              >
                Vehicle arrived
              </button>

              <button
                type="button"
                className="secondary"
                disabled={busy || !selected}
                onClick={() =>
                  act(
                    () => telemetry('VEHICLE_CLEARED'),
                    'Vehicle clearance submitted'
                  )
                }
              >
                Vehicle cleared
              </button>

            </div>

            <div className="control-divider" />

            <label>EMERGENCY PREEMPTION</label>

            <button
              type="button"
              className="danger full"
              disabled={busy || !selected}
              onClick={() =>
                act(
                  () => api.emergency(selected, direction),
                  'Emergency preemption requested'
                )
              }
            >
              <AlertTriangle size={16} /> Trigger emergency
            </button>

            <label>MANUAL OVERRIDE</label>

            <div className="button-pair">

              <button
                type="button"
                className="secondary"
                disabled={busy || !selected}
                onClick={() =>
                  act(
                    () =>
                      api.command(selected, {
                        type: 'MANUAL_GREEN_REQUEST',
                        direction,
                        operator: 'console-operator'
                      }),
                    'Manual request submitted'
                  )
                }
              >
                Request green
              </button>

              <button
                type="button"
                className="secondary"
                disabled={busy || !selected}
                onClick={handleAutoMode}
              >
                {busy ? 'Processing...' : 'Auto mode'}
              </button>

            </div>

            <div className="control-divider" />

            <label>
              CONTROLLER SIMULATION · {pending.length} PENDING
            </label>

            {pending.slice(0, 3).map((cmd: any) => (
              <div className="pending-command" key={cmd.id}>

                <span>
                  {cmd.id.slice(0, 8)} · {cmd.direction || 'ALL SIGNALS'}
                </span>

                <div>
                  <button
                    type="button"
                    className="mini ack"
                    disabled={busy}
                    onClick={() =>
                      act(
                        () =>
                          api.ack({
                            junction_id: selected,
                            command_id: cmd.id,
                            status: 'ACK'
                          }),
                        'Controller ACK received'
                      )
                    }
                  >
                    ACK
                  </button>

                  <button
                    type="button"
                    className="mini nack"
                    disabled={busy}
                    onClick={() =>
                      act(
                        () =>
                          api.ack({
                            junction_id: selected,
                            command_id: cmd.id,
                            status: 'NACK'
                          }),
                        'Controller NACK received'
                      )
                    }
                  >
                    NACK
                  </button>

                  <button
                    type="button"
                    className="mini nack"
                    disabled={busy}
                    onClick={() =>
                      act(
                        () =>
                          api.ack({
                            junction_id: selected,
                            command_id: cmd.id,
                            status: 'OFFLINE'
                          }),
                        'Controller offline simulated'
                      )
                    }
                  >
                    OFFLINE
                  </button>
                </div>

              </div>
            ))}

            <div className="control-divider" />

            <button
              type="button"
              className="stress full"
              disabled={busy || !selected}
              onClick={() =>
                act(stress, 'Stress test submitted')
              }
            >
              <ArrowDownUp size={16} /> Concurrent stress test
            </button>

          </div>

        </section>

        <section className="panel history-panel">

          <div className="panel-head">
            <div>
              <h2>Controller status & command history</h2>
              <p>
                PLC adapter health, acknowledgement state and recent command outcomes
              </p>
            </div>

            <span
              className={`tag ${junction?.controllerStatus === 'ONLINE'
                  ? ''
                  : 'warning-tag'
                }`}
            >
              {junction?.controllerStatus || 'UNKNOWN'}
            </span>
          </div>

          <div className="controller-summary">

            <div>
              <small>CONNECTION</small>
              <b>
                {junction?.controllerStatus === 'ONLINE'
                  ? 'ONLINE'
                  : 'DEGRADED / CHECK CONTROLLER'}
              </b>
            </div>

            <div>
              <small>COMMANDS PENDING</small>
              <b>{pending.length}</b>
            </div>

            <div>
              <small>LAST ACK</small>
              <b>
                {controllerHistory.find(
                  (x: any) => x.acknowledgedAt
                )?.acknowledgedAt
                  ? new Date(
                    controllerHistory.find(
                      (x: any) => x.acknowledgedAt
                    ).acknowledgedAt
                  ).toLocaleString()
                  : '—'}
              </b>
            </div>

            <div>
              <small>ACTIVE TRANSITION</small>
              <b>{junction?.transition?.stage || 'IDLE'}</b>
            </div>

          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>STAGE</th>
                  <th>DIRECTION</th>
                  <th>RESULT</th>
                  <th>CREATED</th>
                  <th>ACKNOWLEDGED</th>
                </tr>
              </thead>

              <tbody>
                {controllerHistory.map((c: any) => (
                  <tr key={c.id}>
                    <td>{c.stage}</td>
                    <td>{c.direction || '—'}</td>
                    <td>
                      <span className="event-pill">{c.status}</span>
                    </td>
                    <td>{new Date(c.createdAt).toLocaleString()}</td>
                    <td>
                      {c.acknowledgedAt
                        ? new Date(c.acknowledgedAt).toLocaleString()
                        : '—'}
                    </td>
                  </tr>
                ))}

                {!controllerHistory.length && (
                  <tr>
                    <td colSpan={5} className="empty">
                      No controller commands yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

        </section>

        <section className="panel history-panel">

          <div className="panel-head">
            <div>
              <h2>Audit & event history</h2>
              <p>Latest immutable operational records</p>
            </div>

            <span className="tag">
              {history.length} RECORDS
            </span>
          </div>

          <div className="history-filters">

            <select
              value={filterType}
              onChange={e => setFilterType(e.target.value)}
            >
              <option value="">All event types</option>
              <option>VEHICLE_ARRIVED</option>
              <option>VEHICLE_CLEARED</option>
              <option>EMERGENCY_TRANSITION_REQUESTED</option>
              <option>MANUAL_TRANSITION_REQUESTED</option>
            </select>

            <select
              value={filterDirection}
              onChange={e => setFilterDirection(e.target.value)}
            >
              <option value="">All directions</option>
              {directions.map(d => (
                <option key={d}>{d}</option>
              ))}
            </select>

            <select
              value={filterMode}
              onChange={e => setFilterMode(e.target.value)}
            >
              <option value="">All modes</option>
              {['AUTOMATIC', 'MANUAL', 'EMERGENCY', 'DEGRADED'].map(m => (
                <option key={m}>{m}</option>
              ))}
            </select>

          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>EVENT</th>
                  <th>DETAIL</th>
                  <th>DIRECTION</th>
                  <th>MODE</th>
                  <th>TIMESTAMP</th>
                </tr>
              </thead>

              <tbody>
                {history.map((h: any) => (
                  <tr key={h.id}>
                    <td>
                      <span className="event-pill">
                        {short(h.eventType)}
                      </span>
                    </td>
                    <td>{h.message}</td>
                    <td>{h.direction || '—'}</td>
                    <td>{short(h.mode)}</td>
                    <td>{new Date(h.createdAt).toLocaleString()}</td>
                  </tr>
                ))}

                {!history.length && (
                  <tr>
                    <td colSpan={5} className="empty">
                      No events recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

        </section>

        <footer>
          FLOOROPS · FACTORY TRAFFIC & BAY INTERLOCK
          <span>Assessment build · Controller simulation only</span>
        </footer>

      </main>
    </div>
  );
}

export default App;