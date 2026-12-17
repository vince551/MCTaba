import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Download, Search, Users, UserCheck, Clock3, CheckCircle2 } from 'lucide-react';
import { apiRequest } from './api.js';

function localDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function csvCell(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

export default function AttendanceReports({ library, notify }) {
  const today = localDate(new Date());
  const monthStart = localDate(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [startDate, setStartDate] = useState(monthStart);
  const [endDate, setEndDate] = useState(today);
  const [report, setReport] = useState(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!library?.id || !startDate || !endDate) return;
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams({ start_date: startDate, end_date: endDate });
        const result = await apiRequest(`/api/libraries/${library.id}/attendance/report?${params}`);
        if (!cancelled) setReport(result.data || null);
      } catch (err) {
        if (!cancelled) setError(err.message || 'Could not load attendance report.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [library?.id, startDate, endDate]);

  const visits = report?.visits || [];
  const filteredVisits = useMemo(() => visits.filter((visit) =>
    [visit.reader_name, visit.reader_type, visit.checked_in_by_name, visit.checked_out_by_name, visit.note]
      .some((value) => String(value || '').toLowerCase().includes(query.toLowerCase()))
  ), [visits, query]);
  const summary = report?.summary || {};

  const exportCsv = () => {
    if (!report) return;
    const rows = [
      ['Learner', 'Learner type', 'Date', 'Checked in', 'Checked out', 'Duration (minutes)', 'Checked in by', 'Checked out by', 'Visit note'],
      ...filteredVisits.map((visit) => [
        visit.reader_name, visit.reader_type,
        new Date(visit.checked_in_at).toLocaleDateString('en-KE', { timeZone: 'Africa/Nairobi' }),
        new Date(visit.checked_in_at).toLocaleTimeString('en-KE', { timeZone: 'Africa/Nairobi' }),
        visit.checked_out_at ? new Date(visit.checked_out_at).toLocaleTimeString('en-KE', { timeZone: 'Africa/Nairobi' }) : 'Still inside',
        visit.duration_minutes, visit.checked_in_by_name, visit.checked_out_by_name, visit.note,
      ]),
    ];
    const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `mctaba-attendance-${startDate}-to-${endDate}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    notify('Attendance report exported.');
  };

  const cards = [
    { label: 'Total visits', value: summary.total_visits || 0, detail: 'Recorded arrivals', icon: Users, tone: 'green' },
    { label: 'Unique learners', value: summary.unique_learners || 0, detail: 'Learners who visited', icon: UserCheck, tone: 'orange' },
    { label: 'Completed visits', value: summary.completed_visits || 0, detail: 'Checked in and out', icon: CheckCircle2, tone: 'purple' },
    { label: 'Average visit', value: `${summary.average_visit_minutes || 0} min`, detail: 'Completed visits only', icon: Clock3, tone: 'blue' },
  ];

  return <>
    <div className="report-controls">
      <span className="muted-copy">Attendance records use East Africa Time (EAT).</span>
      <div className="attendance-report-filters">
        <label>From <input type="date" value={startDate} max={endDate || today} onChange={(event) => setStartDate(event.target.value)} /></label>
        <label>To <input type="date" value={endDate} min={startDate} max={today} onChange={(event) => setEndDate(event.target.value)} /></label>
        <button className="button button--secondary" onClick={exportCsv} disabled={!report || loading}><Download size={15}/> Export CSV</button>
      </div>
    </div>
    {error && <div className="auth-error" role="alert">{error}</div>}
    <div className="stats-grid">
      {cards.map((card) => { const Icon = card.icon; return <article className="stat-card" key={card.label}><div className="stat-top"><span>{card.label}</span><div className={`stat-icon stat-icon--${card.tone}`}><Icon size={18}/></div></div><div className="stat-value">{loading ? '—' : typeof card.value === 'number' ? card.value.toLocaleString() : card.value}</div><div className="stat-bottom"><span className="stat-detail">{card.detail}</span></div></article>; })}
    </div>
    <section className="panel table-panel">
      <div className="panel-heading">
        <div><h3>Daily attendance summary</h3><p>{startDate} to {endDate} · {report?.daily?.length || 0} days with visits</p></div>
      </div>
      <div className="table-scroll"><table><thead><tr><th>DATE</th><th>VISITS</th><th>UNIQUE LEARNERS</th><th>STILL INSIDE</th></tr></thead><tbody>
        {(report?.daily || []).map((day) => <tr key={day.visit_date}><td>{new Date(`${day.visit_date}T00:00:00`).toLocaleDateString('en-KE', { weekday: 'short', day: 'numeric', month: 'short' })}</td><td>{day.visits}</td><td>{day.unique_learners}</td><td>{day.still_inside}</td></tr>)}
        {!loading && !(report?.daily || []).length && <tr><td colSpan="4"><div className="empty-state">No attendance recorded in this period.</div></td></tr>}
      </tbody></table></div>
    </section>
    <section className="panel table-panel">
      <div className="panel-heading"><div><h3>Visit history <span className="subtle-count">{filteredVisits.length}</span></h3><p>Individual learner visits and staff records.</p></div><div className="inventory-search"><Search size={16}/><input placeholder="Search learner or staff..." value={query} onChange={(event) => setQuery(event.target.value)}/></div></div>
      {report?.truncated && <p className="circulation-help">This report reached the 5,000-record display limit. Narrow the date range to see and export a smaller period.</p>}
      <div className="table-scroll"><table><thead><tr><th>LEARNER</th><th>DATE & ARRIVAL</th><th>DEPARTURE</th><th>DURATION</th><th>RECORDED BY</th></tr></thead><tbody>
        {filteredVisits.map((visit) => <tr key={visit.id}><td><div className="loan-cell"><div className="member-avatar member-avatar--sage">{(visit.reader_name || 'L').split(/\\s+/).slice(0,2).map((part) => part[0]).join('').toUpperCase()}</div><div><strong>{visit.reader_name}</strong><span>{visit.reader_type || 'Learner'}{visit.note ? ` · ${visit.note}` : ''}</span></div></div></td><td>{new Date(visit.checked_in_at).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short' })}</td><td>{visit.checked_out_at ? new Date(visit.checked_out_at).toLocaleTimeString('en-KE', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit' }) : <span className="muted-copy">Still inside</span>}</td><td>{visit.duration_minutes == null ? '—' : `${visit.duration_minutes} min`}</td><td><span>{visit.checked_in_by_name || 'Staff'}</span>{visit.checked_out_by_name && <span className="muted-copy"> · out: {visit.checked_out_by_name}</span>}</td></tr>)}
        {!loading && !filteredVisits.length && <tr><td colSpan="5"><div className="empty-state">No matching attendance records.</div></td></tr>}
      </tbody></table></div>
    </section>
  </>;
}
