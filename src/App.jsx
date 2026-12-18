import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AuthPortal from './AuthPortal.jsx';
const ReaderPortal = lazy(() => import('./ReaderPortal.jsx'));
const AttendanceReports = lazy(() => import('./AttendanceReports.jsx'));
const WorkspaceSettings = lazy(() => import('./WorkspaceSettings.jsx'));
import {
  ArrowDownRight, ArrowRight, ArrowUpRight, Bell, BookMarked, BookOpen,
  CalendarDays, Check, ChevronDown, CircleHelp, Clock3, Command, Download, Upload,
  Ellipsis, FileBarChart, Filter, LayoutDashboard, Menu, Plus,
  Search, Settings2, ShieldCheck, Sparkles, Users, X, ArrowLeftRight,
  CircleAlert, CheckCircle2, Bookmark, Mail, CreditCard, ScanLine, History, UserCheck
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiRequest, normalizeBook, normalizeUser, signOut } from './api.js';
import { supabase } from './supabase.js';

const navGroups = [
  { label: 'WORKSPACE', items: [
    { id: 'Overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'Inventory', label: 'Book inventory', icon: BookOpen },
    { id: 'Circulation', label: 'Circulation', icon: ArrowLeftRight },
    { id: 'Reservations', label: 'Reservations & holds', icon: Bookmark },
    { id: 'Attendance', label: 'Learner attendance', icon: UserCheck },
    { id: 'RenewalRequests', label: 'Renewal requests', icon: CalendarDays },
    { id: 'Members', label: 'Members', icon: Users },
  ]},
  { label: 'MANAGE', items: [
    { id: 'Reports', label: 'Reports & insights', icon: FileBarChart },
    { id: 'AttendanceReports', label: 'Attendance reports', icon: UserCheck },
    { id: 'Notifications', label: 'Notifications', icon: Bell },
    { id: 'Activity', label: 'Activity log', icon: History },
    { id: 'Subscriptions', label: 'Subscription & billing', icon: CreditCard },
    { id: 'Settings', label: 'Library settings', icon: Settings2 },
  ]},
];

function Badge({ children, tone = 'neutral' }) {
  return <span className={`badge badge--${tone}`}><span className="badge-dot" />{children}</span>;
}

function SectionHeading({ eyebrow, title, subtitle, action }) {
  return <div className="section-heading">
    <div><div className="eyebrow">{eyebrow}</div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
    {action}
  </div>;
}

function Dashboard({ user, library, onSwitchLibrary }) {
  const [activePage, setActivePage] = useState('Overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [books, setBooks] = useState([]);
  const [showAddBook, setShowAddBook] = useState(false);
  const [toast, setToast] = useState('');
  const [newBook, setNewBook] = useState({ title: '', author: '', category: 'Literature', isbn: '', copies: '1' });
  const [range, setRange] = useState('This week');
  const [dashboard, setDashboard] = useState(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const todayLabel = new Intl.DateTimeFormat('en-KE', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date());

  useEffect(() => {
    let cancelled = false;
    async function loadBooks() {
      if (!library?.id) return;
      try {
        const result = await apiRequest(`/api/libraries/${library.id}/books`);
        if (!cancelled) setBooks((result.data || []).map(normalizeBook));
      } catch (error) {
        if (!cancelled) setToast(error.message || 'Could not load books from the Libryvo API.');
      }
    }
    loadBooks();
    return () => { cancelled = true; };
  }, [library?.id]);

  useEffect(() => {
    let cancelled = false;
    async function loadDashboard() {
      if (!library?.id || activePage !== 'Overview') return;
      setDashboardLoading(true);
      try {
        const result = await apiRequest(`/api/libraries/${library.id}/dashboard`);
        if (!cancelled) setDashboard(result.data || null);
      } catch (error) {
        if (!cancelled) setToast(error.message || 'Could not load live dashboard metrics.');
      } finally {
        if (!cancelled) setDashboardLoading(false);
      }
    }
    loadDashboard();
    return () => { cancelled = true; };
  }, [library?.id, activePage]);

  const filteredBooks = useMemo(() => books.filter(book =>
    [book.title, book.author, book.category, book.isbn].some(value => value.toLowerCase().includes(query.toLowerCase()))
  ), [books, query]);

  const notify = (message) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 3200);
  };

  const handleAddBook = async (event) => {
    event.preventDefault();
    if (!newBook.title.trim() || !newBook.author.trim()) return;
    const copies = Math.max(1, Number(newBook.copies) || 1);
    try {
      await apiRequest(`/api/libraries/${library.id}/books`, {
        method: 'POST',
        body: {
          title: newBook.title.trim(),
          author: newBook.author.trim(),
          category: newBook.category,
          isbn: newBook.isbn.trim() || null,
          copies,
        },
      });
      const refreshed = await apiRequest(`/api/libraries/${library.id}/books`);
      setBooks((refreshed.data || []).map(normalizeBook));
    } catch (error) {
      setToast(error.message || 'Could not save the book to the Libryvo API. Please try again.');
      return;
    }
    setNewBook({ title: '', author: '', category: 'Literature', isbn: '', copies: '1' });
    setShowAddBook(false);
    setActivePage('Inventory');
    notify('Book and physical copies saved to Libryvo.');
  };

  const pageSubtitle = {
    Overview: 'Here’s what’s happening in your library today.',
    Inventory: 'Keep your collection organized and easy to find.',
    Circulation: 'Track checkouts, returns and upcoming due dates.',
    Attendance: 'Record learner arrivals and departures in your library.',
    Reservations: 'Manage reader requests, collection holds and the waiting queue.',
    RenewalRequests: 'Review reader requests to extend their borrowing period.',
    Members: 'Manage your readers and their library activity.',
    Reports: 'Understand how your library is being used.',
    AttendanceReports: 'Review learner visits, attendance trends and time spent in the library.',
    Notifications: 'Keep up with reminders and important updates.',
    Settings: 'Manage your library profile and workspace preferences.',
    Subscriptions: 'Manage your plan, renewal cycle and subscription status.',
  }[activePage];

  const exportBooks = () => {
    const rows = [['ID', 'Title', 'Author', 'Category', 'ISBN', 'Copies', 'Available'], ...filteredBooks.map(b => [b.id, b.title, b.author, b.category, b.isbn, b.copies, b.available])];
    const csv = rows.map(row => row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'libryvo-book-inventory.csv';
    link.click();
    URL.revokeObjectURL(url);
    notify('Inventory export downloaded.');
  };

  return <div className="app-shell">
    {mobileNavOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}
    <aside className={`sidebar ${mobileNavOpen ? 'sidebar--open' : ''}`}>
      <div className="brand-lockup">
        <img className="brand-mark" src="/icons/mctaba-logo.jpg" alt="Libryvo logo" />
        <div className="brand-word">libryvo<span>.</span><small>LIBRARY WORKSPACE</small></div>
        <button className="icon-button sidebar-close" onClick={() => setMobileNavOpen(false)} aria-label="Close menu"><X size={18}/></button>
      </div>

      <button className="workspace-switcher" onClick={onSwitchLibrary}>
        <div className="workspace-avatar">G</div>
        <div className="workspace-info"><strong>{library.name}</strong><span>{library.location || (library.type ? library.type.charAt(0).toUpperCase() + library.type.slice(1) + ' library' : 'Library workspace')}</span></div>
        <ChevronDown size={16} className="muted-icon"/>
      </button>

      <div className="nav-scroll">
        {navGroups.map(group => {
          const visibleItems = group.items.filter(item => item.id !== 'Subscriptions' || library.role === 'owner');
          if (!visibleItems.length) return null;
          return <div className="nav-group" key={group.label}>
          <div className="nav-label">{group.label}</div>
          {visibleItems.map(item => {
            const Icon = item.icon;
            return <button key={item.id} className={`nav-item ${activePage === item.id ? 'nav-item--active' : ''}`} onClick={() => { setActivePage(item.id); setMobileNavOpen(false); }}>
              <Icon size={18} strokeWidth={1.8}/><span>{item.label}</span>{item.count && <span className="nav-count">{item.count}</span>}
            </button>;
          })}
        </div>;
        })}
      </div>

      <div className="sidebar-bottom">
        <div className="help-card">
          <div className="help-icon"><Sparkles size={16}/></div>
          <strong>Your library, in sync.</strong>
          <p>Everything your team needs to keep knowledge moving.</p>
          <button onClick={() => notify('Help centre is coming soon.')}>Explore Libryvo <ArrowRight size={14}/></button>
        </div>
        <button className="profile-button" onClick={onSwitchLibrary}>
          <div className="profile-avatar">{(user.displayName || user.email || 'L').slice(0, 2).toUpperCase()}</div><div className="profile-meta"><strong>{user.displayName || user.email}</strong><span>{(library.role || 'member').replaceAll('_', ' ')} · switch workspace</span></div><Ellipsis size={19} className="muted-icon"/>
        </button>
      </div>
    </aside>

    <main className="main-area">
      <header className="topbar">
        <div className="topbar-left">
          <button className="icon-button mobile-menu" aria-label="Open menu" onClick={() => setMobileNavOpen(true)}><Menu size={21}/></button>
          <div className="breadcrumbs"><span>Workspace</span><span className="crumb-slash">/</span><strong>{activePage}</strong></div>
        </div>
        <div className="topbar-actions">
          <div className="global-search"><Search size={16}/><input aria-label="Search books" placeholder="Search anything..." value={query} onChange={e => { setQuery(e.target.value); if (e.target.value) setActivePage('Inventory'); }}/><kbd><Command size={11}/> K</kbd></div>
          <button className="icon-button notification-button" aria-label="Notifications" onClick={() => setActivePage('Notifications')}><Bell size={19}/><i/></button>
          <div className="topbar-divider"/>
          <div className="date-chip"><CalendarDays size={15}/><span>{todayLabel}</span></div>
        </div>
      </header>

      <div className="page-content">
        <div className="welcome-row">
          <div className="welcome-copy"><div className="welcome-kicker"><span className="live-dot"/> {todayLabel.toUpperCase()}</div><h1>{activePage === 'Overview' ? <>A good day to <em>grow minds.</em></> : activePage}</h1><p>{pageSubtitle}</p></div>
          {['Overview', 'Inventory'].includes(activePage) && <div className="welcome-actions">
            <button className="button button--secondary" onClick={exportBooks}><Download size={16}/> Export</button>
            <button className="button button--primary" onClick={() => setShowAddBook(true)}><Plus size={17}/> Add a book</button>
          </div>}
        </div>

        

        {activePage === 'Overview' && <Overview books={books} dashboard={dashboard} loading={dashboardLoading} setActivePage={setActivePage} notify={notify} range={range} setRange={setRange}/>}
        {activePage === 'Inventory' && <Inventory books={filteredBooks} query={query} setQuery={setQuery} onAdd={() => setShowAddBook(true)} onExport={exportBooks} notify={notify} library={library} onImported={async () => { const refreshed = await apiRequest(`/api/libraries/${library.id}/books`); setBooks((refreshed.data || []).map(normalizeBook)); }} />}
        {activePage === 'Circulation' && <Circulation notify={notify} library={library} user={user} />}
        {activePage === 'Reservations' && <Reservations notify={notify} library={library} />}
        {activePage === 'Attendance' && <Attendance notify={notify} library={library} />}
        {activePage === 'RenewalRequests' && <RenewalRequests notify={notify} library={library} />}
        {activePage === 'Members' && <Members notify={notify} library={library} user={user} />}
        {activePage === 'Reports' && <Reports range={range} setRange={setRange} notify={notify} library={library}/>}
        {activePage === 'AttendanceReports' && <Suspense fallback={<div className="panel">Loading attendance reports…</div>}><AttendanceReports library={library} notify={notify}/></Suspense>}
        {activePage === 'Notifications' && <Notifications notify={notify} library={library} setActivePage={setActivePage}/>}
        {activePage === 'Activity' && <ActivityLog library={library}/>}
        {activePage === 'Settings' && <Suspense fallback={<div className="panel">Loading library settings…</div>}><WorkspaceSettings notify={notify} library={library} user={user}/></Suspense>}
        {activePage === 'Subscriptions' && <Subscriptions notify={notify} library={library} />}
      </div>
      <footer className="app-footer"><span>© 2026 Libryvo</span><span><span className="footer-status"/> Workspace connected</span><span>Made for the love of libraries <BookOpen size={13}/></span></footer>
    </main>

    {showAddBook && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setShowAddBook(false); }}>
      <form className="modal-card" onSubmit={handleAddBook}>
        <div className="modal-heading"><div><span className="eyebrow">INVENTORY</span><h2>Add a new book</h2><p>Add a title to the {library.name} catalogue.</p></div><button type="button" className="icon-button" onClick={() => setShowAddBook(false)} aria-label="Close dialog"><X size={19}/></button></div>
        <label>Book title <input required autoFocus value={newBook.title} onChange={e => setNewBook({ ...newBook, title: e.target.value })} placeholder="e.g. The River and the Source"/></label>
        <label>Author <input required value={newBook.author} onChange={e => setNewBook({ ...newBook, author: e.target.value })} placeholder="Author's full name"/></label>
        <div className="form-row"><label>Category<select value={newBook.category} onChange={e => setNewBook({ ...newBook, category: e.target.value })}><option>Literature</option><option>Science</option><option>History</option><option>Technology</option><option>Finance</option><option>Personal development</option><option>Reference</option></select></label><label>Number of copies<input type="number" min="1" max="300" value={newBook.copies} onChange={e => setNewBook({ ...newBook, copies: e.target.value })}/></label></div>
        <label>ISBN <span className="optional-label">OPTIONAL</span><input value={newBook.isbn} onChange={e => setNewBook({ ...newBook, isbn: e.target.value })} placeholder="ISBN-13"/></label>
        <div className="modal-actions"><button type="button" className="button button--secondary" onClick={() => setShowAddBook(false)}>Cancel</button><button className="button button--primary" type="submit"><Plus size={16}/> Add to inventory</button></div>
      </form>
    </div>}
    {toast && <div className="toast"><CheckCircle2 size={18}/>{toast}<button aria-label="Dismiss" onClick={() => setToast('')}><X size={15}/></button></div>}
  </div>;
}

function Overview({ books, dashboard, loading, setActivePage, notify, range, setRange }) {
  const metrics = dashboard || {};
  const stats = [
    { label: 'Books in collection', value: Number(metrics.copies || 0).toLocaleString(), detail: `${Number(metrics.titles || 0).toLocaleString()} unique titles`, icon: BookOpen, color: 'green' },
    { label: 'Active members', value: Number(metrics.active_readers || 0).toLocaleString(), detail: `${Number(metrics.total_readers || 0).toLocaleString()} registered readers`, icon: Users, color: 'purple' },
    { label: 'Currently on loan', value: Number(metrics.active_loans || 0).toLocaleString(), detail: `${Number(metrics.issued_this_week || 0)} checkouts this week`, icon: ArrowLeftRight, color: 'orange' },
    { label: 'Overdue returns', value: Number(metrics.overdue_loans || 0).toLocaleString(), detail: `${Number(metrics.due_today || 0)} due today`, icon: Clock3, color: 'red' },
  ];
  const activity = metrics.activity || [];
  return <>
    <div className="stats-grid">{stats.map((stat) => { const Icon = stat.icon; return <article className="stat-card" key={stat.label}><div className="stat-top"><span>{stat.label}</span><div className={`stat-icon stat-icon--${stat.color}`}><Icon size={18}/></div></div><div className="stat-value">{loading ? '—' : stat.value}</div><div className="stat-bottom"><span className={stat.color === 'red' && Number(metrics.overdue_loans) > 0 ? 'stat-alert' : 'stat-detail'}>{loading ? 'Loading live records…' : stat.detail}</span></div><div className={`stat-sparkline stat-sparkline--${stat.color}`}><span/><span/><span/><span/><span/><span/><span/><span/><span/><span/><span/><span/></div></article>; })}</div>
    <div className="dashboard-grid">
      <section className="panel activity-panel">
        <div className="panel-heading"><div><h3>Circulation activity</h3><p>Actual checkouts and returns over the last seven days</p></div><span className="badge badge--success">Live records</span></div>
        <div className="chart-legend"><span><i className="legend-dot legend-dot--issued"/> Issued</span><span><i className="legend-dot legend-dot--returned"/> Returned</span><span className="chart-total"><strong>{Number(metrics.issued_this_week || 0) + Number(metrics.returned_this_week || 0)}</strong><small>movements this week</small></span></div>
        <div className="chart-wrap"><ResponsiveContainer width="100%" height="100%"><BarChart data={activity} barGap={5} margin={{ top: 12, right: 4, left: -22, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#edf0ed"/><XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: '#8b948e', fontSize: 12 }} dy={10}/><YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#8b948e', fontSize: 11 }}/><Tooltip cursor={{ fill: '#f5f7f5' }} contentStyle={{ border: '1px solid #e6eae6', borderRadius: 12, fontSize: 12 }}/><Bar dataKey="issued" name="Issued" fill="#245c4b" radius={[5,5,0,0]} maxBarSize={18}/><Bar dataKey="returned" name="Returned" fill="#b8d7c9" radius={[5,5,0,0]} maxBarSize={18}/></BarChart></ResponsiveContainer></div>
        {!loading && activity.every((day) => !day.issued && !day.returned) && <div className="empty-state"><ArrowLeftRight size={24}/><strong>No circulation activity yet</strong><span>Checkout and return transactions will appear here.</span></div>}
      </section>
      <section className="panel attention-panel">
        <div className="panel-heading"><div><h3>Needs your attention</h3><p>Based on current library records</p></div><button className="text-link" onClick={() => setActivePage('Circulation')}>View loans <ArrowRight size={14}/></button></div>
        <div className="attention-list">
          <div className="attention-item"><div className="attention-symbol attention-symbol--red"><Clock3 size={17}/></div><div className="attention-copy"><strong>{Number(metrics.overdue_loans || 0)} overdue loans</strong><span>Active loans past their due date.</span><button onClick={() => setActivePage('Circulation')}>Review overdue loans <ArrowRight size={13}/></button></div></div>
          <div className="attention-item"><div className="attention-symbol attention-symbol--orange"><BookMarked size={17}/></div><div className="attention-copy"><strong>{books.filter((book) => book.available > 0 && book.available <= 3).length} titles running low</strong><span>Three or fewer available copies.</span><button onClick={() => setActivePage('Inventory')}>Check inventory <ArrowRight size={13}/></button></div></div>
          <div className="attention-item"><div className="attention-symbol attention-symbol--purple"><Users size={17}/></div><div className="attention-copy"><strong>{Number(metrics.due_today || 0)} books due today</strong><span>Returns expected before the end of today.</span><button onClick={() => setActivePage('Circulation')}>Review due loans <ArrowRight size={13}/></button></div></div>
          <div className="attention-item"><div className="attention-symbol attention-symbol--purple"><Bookmark size={17}/></div><div className="attention-copy"><strong>{Number(metrics.active_reservations || 0)} active reservations</strong><span>{Number(metrics.ready_holds || 0)} ready for collection · {Number(metrics.queued_reservations || 0)} waiting.</span><button onClick={() => setActivePage('Reservations')}>Manage reservations <ArrowRight size={13}/></button></div></div>
        </div>
      </section>
    </div>
    <section className="panel books-panel">
      <div className="panel-heading"><div><h3>Recently added to your library</h3><p>Latest titles in the live catalogue</p></div><button className="text-link" onClick={() => setActivePage('Inventory')}>View inventory <ArrowRight size={14}/></button></div>
      <div className="popular-books">{books.slice(0, 4).map((book) => <div className="popular-book" key={book.id}><div className={`book-cover book-cover--${book.color}`}><span>{book.title.split(' ').slice(0,3).map(w => w[0]).join('')}</span><small>{book.category}</small></div><div className="popular-book-info"><strong>{book.title}</strong><span>{book.author}</span><div className="book-meta"><span>{book.available} available</span><span className="book-meta-separator">·</span><span>{book.copies} copies</span></div></div></div>)}</div>
      {books.length === 0 && <div className="empty-state"><BookOpen size={24}/><strong>No books in this catalogue yet</strong><span>Add the first title to start building your collection.</span></div>}
    </section>
    <div className="bottom-grid">
      <section className="panel mini-panel"><div className="panel-heading"><div><h3>Quick actions</h3><p>Common tasks, right at hand</p></div><Sparkles size={18} className="muted-icon"/></div><div className="quick-actions"><button onClick={() => setActivePage('Inventory')}><span className="quick-icon quick-icon--green"><Plus size={17}/></span><span><strong>Add new book</strong><small>Expand your collection</small></span><ArrowRight size={15}/></button><button onClick={() => setActivePage('Members')}><span className="quick-icon quick-icon--purple"><Users size={17}/></span><span><strong>Register a member</strong><small>Welcome a new reader</small></span><ArrowRight size={15}/></button><button onClick={() => setActivePage('Circulation')}><span className="quick-icon quick-icon--orange"><ArrowLeftRight size={17}/></span><span><strong>Issue or return</strong><small>Manage book movement</small></span><ArrowRight size={15}/></button></div></section>
      <section className="quote-card"><div className="quote-mark">“</div><blockquote>A library is not a luxury but one of the necessities of life.</blockquote><div className="quote-author"><span/> Henry Ward Beecher</div><div className="quote-decoration"><BookOpen size={94}/></div></section>
    </div>
  </>;
}
function downloadCsvTemplate(filename, headers, sample) {
  const csv = [headers, sample].map((row) => row.map((value) => {
    const text = String(value ?? '');
    return `"${text.replaceAll('"', '""')}"`;
  }).join(',')).join('\\r\\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function Inventory({ books, query, setQuery, onAdd, onExport, notify, library, onImported }) {
  const [importRows, setImportRows] = useState(null);
  const [importName, setImportName] = useState('');
  const [importing, setImporting] = useState(false);
  const fileInput = useRef(null);
  const parseCsv = (source) => {
    const rows = []; let row = [], cell = '', quoted = false;
    for (let i = 0; i < source.length; i += 1) {
      const char = source[i];
      if (quoted && char === '"' && source[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = !quoted;
      else if (char === ',' && !quoted) { row.push(cell.trim()); cell = ''; }
      else if ((char === '\n' || char === '\r') && !quoted) {
        if (char === '\r' && source[i + 1] === '\n') i += 1;
        row.push(cell.trim()); cell = ''; if (row.some((v) => v !== '')) rows.push(row); row = [];
      } else cell += char;
    }
    row.push(cell.trim()); if (row.some((v) => v !== '')) rows.push(row);
    if (rows.length < 2) throw new Error('The CSV needs a header row and at least one book.');
    const headers = rows[0].map((v) => v.toLowerCase().replace(/^\uFEFF/, '').trim());
    const titleIndex = headers.indexOf('title'), authorIndex = headers.indexOf('author');
    if (titleIndex < 0 || authorIndex < 0) throw new Error('CSV headers must include title and author.');
    if (rows.length - 1 > 250) throw new Error('Import up to 250 books per file.');
    return rows.slice(1).map((values, index) => ({
      title: values[titleIndex] || '', author: values[authorIndex] || '',
      category: values[headers.indexOf('category')] || 'Uncategorized',
      isbn: values[headers.indexOf('isbn')] || null, copies: values[headers.indexOf('copies')] || '1',
      _row: index + 2,
    }));
  };
  const chooseCsv = async (event) => {
    const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
    try {
      const rows = parseCsv(await file.text());
      const invalid = rows.find((item) => !item.title || !item.author || !Number.isInteger(Number(item.copies)) || Number(item.copies) < 1 || Number(item.copies) > 300);
      if (invalid) throw new Error(`Check row ${invalid._row}: title, author and a copy count from 1 to 300 are required.`);
      setImportRows(rows); setImportName(file.name);
    } catch (error) { notify(error.message || 'Could not read this CSV file.'); }
  };
  const runImport = async () => {
    setImporting(true);
    try {
      const result = await apiRequest(`/api/libraries/${library.id}/books/import`, {
        method: 'POST', body: { books: importRows.map(({ _row, ...book }) => ({ ...book, copies: Number(book.copies) })) },
      });
      setImportRows(null); setImportName(''); await onImported();
      notify(`${result.data.imported} book titles imported; ${result.data.skipped} duplicate rows skipped.`);
    } catch (error) { notify(error.message || 'Book import failed.'); }
    finally { setImporting(false); }
  };
  return <><div className="inventory-toolbar"><div className="inventory-search"><Search size={17}/><input placeholder="Search title, author, ISBN..." value={query} onChange={e => setQuery(e.target.value)}/><kbd>/</kbd></div><button className="button button--secondary" onClick={() => notify('Category filters will be connected to the live catalogue.')}><Filter size={15}/> Filters</button><button className="button button--secondary" onClick={() => downloadCsvTemplate("libryvo-books-template.csv", ["title", "author", "category", "isbn", "copies"], ["The River Between", "Ngugi wa Thiong’o", "Fiction", "", "3"])}><Download size={15}/> CSV template</button><button className="button button--secondary" onClick={() => fileInput.current?.click()}><Upload size={15}/> Import CSV</button><input ref={fileInput} type="file" accept=".csv,text/csv" hidden onChange={chooseCsv}/><button className="button button--secondary" onClick={onExport}><Download size={15}/> Export</button><button className="button button--primary" onClick={onAdd}><Plus size={16}/> Add a book</button></div>{importRows && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !importing) setImportRows(null); }}><section className="modal-card"><div className="modal-heading"><div><span className="eyebrow">BULK IMPORT</span><h2>Review book import</h2><p>{importName} · {importRows.length} rows ready to import</p></div><button className="icon-button" disabled={importing} onClick={() => setImportRows(null)} aria-label="Close import preview"><X size={19}/></button></div><div className="table-scroll"><table><thead><tr><th>TITLE</th><th>AUTHOR</th><th>CATEGORY</th><th>COPIES</th></tr></thead><tbody>{importRows.slice(0, 6).map((book) => <tr key={book._row}><td>{book.title}</td><td>{book.author}</td><td>{book.category}</td><td>{book.copies}</td></tr>)}</tbody></table></div>{importRows.length > 6 && <p className="muted-copy">Showing first 6 rows. All {importRows.length} rows will be processed.</p>}<p className="circulation-help">Required columns: title, author. Optional: category, isbn, copies. Duplicate ISBNs already in this library are skipped. Every imported copy gets its own barcode.</p><div className="modal-actions"><button className="button button--secondary" disabled={importing} onClick={() => setImportRows(null)}>Cancel</button><button className="button button--primary" disabled={importing} onClick={runImport}><Upload size={15}/>{importing ? 'Importing…' : `Import ${importRows.length} rows`}</button></div></section></div>}<section className="panel table-panel"><div className="panel-heading"><div><h3>All books <span className="subtle-count">{books.length}</span></h3><p>Manage titles in your collection</p></div><button className="icon-button" aria-label="More inventory actions" onClick={() => notify('More inventory actions are coming soon.')}><Ellipsis size={20}/></button></div><div className="table-scroll"><table><thead><tr><th>BOOK</th><th>ISBN</th><th>CATEGORY</th><th>COPIES</th><th>AVAILABILITY</th><th/></tr></thead><tbody>{books.map(book => <tr key={book.id}><td><div className="table-book"><div className={`table-book-cover book-cover--${book.color}`}><BookOpen size={17}/></div><div><strong>{book.title}</strong><span>{book.author}</span></div></div></td><td className="isbn-cell">{book.isbn}</td><td><span className="category-pill">{book.category}</span></td><td><strong>{book.copies}</strong></td><td><div className="availability-cell"><span className="availability-track"><i style={{ width: `${book.copies ? (book.available / book.copies) * 100 : 0}%` }}/></span><span>{book.available}/{book.copies}</span></div></td><td><button className="icon-button" aria-label={`Book actions for ${book.title}`} onClick={() => notify(`Book actions for “${book.title}” will be enabled with live data.`)}><Ellipsis size={18}/></button></td></tr>)}</tbody></table>{books.length === 0 && <div className="empty-state"><BookOpen size={28}/><strong>No books found</strong><span>Try a different search or add a new book.</span></div>}</div><div className="table-footer"><span>Showing {books.length} {books.length === 1 ? 'title' : 'titles'}</span><span>Live Libryvo inventory</span></div></section></>;
}

function Circulation({ notify, library, user }) {
  const [books, setBooks] = useState([]);
  const [readers, setReaders] = useState([]);
  const [copies, setCopies] = useState([]);
  const [loans, setLoans] = useState([]);
  const [showCheckout, setShowCheckout] = useState(false);
  const [selectedCopy, setSelectedCopy] = useState('');
  const [selectedReader, setSelectedReader] = useState('');
  const [loanPeriodDays, setLoanPeriodDays] = useState(14);
  const [dueAt, setDueAt] = useState(() => new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 16));
  const [saving, setSaving] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showOverdueOnly, setShowOverdueOnly] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadCirculation() {
      if (!library?.id) return;
      try {
        const [bookResult, readerResult, copyResult, loanResult, settingsResult] = await Promise.all([
          apiRequest(`/api/libraries/${library.id}/books`),
          apiRequest(`/api/libraries/${library.id}/readers`),
          apiRequest(`/api/libraries/${library.id}/copies`),
          apiRequest(`/api/libraries/${library.id}/loans`),
          apiRequest(`/api/libraries/${library.id}/settings`),
        ]);
        if (cancelled) return;
        const configuredDays = Number(settingsResult.settings?.loan_period_days || 14);
        setLoanPeriodDays(configuredDays);
        setDueAt(new Date(Date.now() + configuredDays * 86400000).toISOString().slice(0, 16));
        setBooks((bookResult.data || []).map(normalizeBook));
        setReaders((readerResult.data || []).map((reader) => ({
          ...reader, id: String(reader.id), type: reader.type || 'community',
          status: String(reader.status || 'active').toLowerCase(),
        })));
        setCopies((copyResult.data || []).map((copy) => ({
          ...copy, id: String(copy.id), bookId: String(copy.book_id), copyNumber: copy.barcode, reservedForReaderId: copy.reserved_for_reader_id ? String(copy.reserved_for_reader_id) : '',
        })));
        setLoans((loanResult.data || []).map((loan) => ({
          ...loan, id: String(loan.id), bookId: String(loan.copy?.book?.id || ''),
          readerId: String(loan.reader_id), dueAt: loan.due_at ? { toDate: () => new Date(loan.due_at) } : null,
          reader: loan.reader, book: loan.copy?.book,
        })));
      } catch (error) {
        if (!cancelled) notify(error.message || 'Could not load circulation records from the Libryvo API.');
      }
    }
    loadCirculation();
    return () => { cancelled = true; };
  }, [library?.id]);

  const activeLoans = loans.filter((loan) => loan.status === 'active');
  const availableCopies = copies.filter((copy) => copy.status === 'available');
  const checkoutCopies = copies.filter((copy) => copy.status === 'available' || (copy.status === 'reserved' && copy.reservedForReaderId === String(selectedReader)));
  const bookById = new Map(books.map((book) => [book.id, book]));
  const readerById = new Map(readers.map((reader) => [reader.id, reader]));
  const dueToday = activeLoans.filter((loan) => loan.dueAt?.toDate && loan.dueAt.toDate().toDateString() === new Date().toDateString()).length;
  const overdue = activeLoans.filter((loan) => loan.dueAt?.toDate && loan.dueAt.toDate().getTime() < Date.now()).length;
  const overdueLoans = activeLoans.filter((loan) => loan.dueAt?.toDate && loan.dueAt.toDate().getTime() < Date.now());
  const visibleLoans = showHistory ? loans : (showOverdueOnly ? overdueLoans : activeLoans);
  const exportOverdueLoans = () => {
    const rows = [['Book', 'Author', 'Reader', 'Reader email', 'Due date', 'Days overdue'], ...overdueLoans.map((loan) => {
      const due = loan.dueAt?.toDate ? loan.dueAt.toDate() : null;
      const reader = readerById.get(loan.readerId) || loan.reader || {};
      const book = bookById.get(loan.bookId) || loan.book || {};
      return [book.title || '', book.author || '', reader.name || '', reader.email || '', due ? due.toISOString() : '', due ? Math.max(1, Math.ceil((Date.now() - due.getTime()) / 86400000)) : ''];
    })];
    const csv = rows.map((row) => row.map((value) => '"' + String(value ?? '').replaceAll('"', '""') + '"').join(',')).join(String.fromCharCode(10));
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'libryvo-overdue-loans.csv';
    link.click();
    URL.revokeObjectURL(url);
    notify('Overdue loan report downloaded.');
  };


  const checkout = async (event) => {
    event.preventDefault();
    if (!selectedCopy || !selectedReader || !dueAt) {
      notify('Choose an available copy or a copy held for this reader, a reader and a due date.');
      return;
    }
    setSaving(true);
    try {
      const result = await apiRequest(`/api/libraries/${library.id}/loans/checkout`, {
        method: 'POST',
        body: { copy_id: selectedCopy, reader_id: selectedReader, due_at: new Date(dueAt).toISOString() },
      });
      const loan = result.data;
      setLoans((current) => [{
        ...loan,
        id: String(loan.id),
        bookId: String(loan.copy?.book?.id || ''),
        readerId: String(loan.reader_id),
        dueAt: loan.due_at ? { toDate: () => new Date(loan.due_at) } : null,
        reader: loan.reader,
        book: loan.copy?.book,
      }, ...current]);
      setCopies((current) => current.map((copy) => String(copy.id) === String(selectedCopy) ? { ...copy, status: 'borrowed' } : copy));
      setShowCheckout(false);
      setSelectedCopy('');
      setSelectedReader('');
      notify('Book checked out successfully.');
    } catch (error) {
      notify(error.message || 'Checkout failed. Verify that the reader is active and the copy is available.');
    } finally {
      setSaving(false);
    }
  };

  const returnLoan = async (loanId) => {
    setSaving(true);
    try {
      await apiRequest(`/api/libraries/${library.id}/loans/${loanId}/return`, { method: 'POST' });
      const returnedLoan = loans.find((loan) => String(loan.id) === String(loanId));
      setLoans((current) => current.map((loan) => String(loan.id) === String(loanId)
        ? { ...loan, status: 'returned', returned_at: new Date().toISOString() }
        : loan));
      if (returnedLoan?.copy_id) {
        setCopies((current) => current.map((copy) => String(copy.id) === String(returnedLoan.copy_id) ? { ...copy, status: 'available' } : copy));
      }
      notify('Book returned and its physical copy released.');
    } catch (error) {
      notify(error.message || 'Could not process this return.');
    } finally {
      setSaving(false);
    }
  };

  const renewLoan = async (loanId) => {
    const loan = loans.find((item) => String(item.id) === String(loanId));
    const currentDue = loan?.dueAt?.toDate ? loan.dueAt.toDate() : null;
    const base = currentDue && currentDue > new Date() ? currentDue : new Date();
    const nextDue = new Date(base.getTime() + loanPeriodDays * 86400000);
    setSaving(true);
    try {
      const result = await apiRequest(`/api/libraries/${library.id}/loans/${loanId}/renew`, {
        method: 'POST', body: { due_at: nextDue.toISOString() },
      });
      setLoans((current) => current.map((item) => String(item.id) === String(loanId)
        ? { ...item, due_at: result.data.due_at, dueAt: { toDate: () => new Date(result.data.due_at) } }
        : item));
      notify('Loan renewed for ' + loanPeriodDays + ' more days. The change was recorded in the audit log.');
    } catch (error) {
      notify(error.message || 'Could not renew this loan.');
    } finally {
      setSaving(false);
    }
  };

  return <>
    <div className="stats-grid stats-grid--three">
      <article className="stat-card"><div className="stat-top"><span>Active loans</span><div className="stat-icon stat-icon--green"><ArrowLeftRight size={18}/></div></div><div className="stat-value">{activeLoans.length}</div><div className="stat-bottom"><span className="stat-detail">Currently borrowed</span></div></article>
      <article className="stat-card"><div className="stat-top"><span>Due today</span><div className="stat-icon stat-icon--orange"><Clock3 size={18}/></div></div><div className="stat-value">{dueToday}</div><div className="stat-bottom"><span className="stat-detail">Return reminders needed</span></div></article>
      <article className="stat-card"><div className="stat-top"><span>Overdue</span><div className="stat-icon stat-icon--red"><CircleAlert size={18}/></div></div><div className="stat-value">{overdue}</div><div className="stat-bottom"><span className="stat-alert">Requires follow-up</span></div></article>
    </div>
    {showCheckout && <form className="panel circulation-checkout" onSubmit={checkout}>
      <div className="panel-heading"><div><h3>New checkout</h3><p>Issue an available physical copy to an active reader.</p></div><button className="icon-button" type="button" aria-label="Close checkout form" onClick={() => setShowCheckout(false)}><X size={18}/></button></div>
      <div className="circulation-form-grid">
        <label>Available or reserved copy<select required value={selectedCopy} onChange={(event) => setSelectedCopy(event.target.value)}><option value="">Choose a book copy</option>{checkoutCopies.map((copy) => <option key={copy.id} value={copy.id}>{bookById.get(copy.bookId)?.title || 'Unknown title'} · Copy {copy.copyNumber || '—'}{copy.status === 'reserved' ? ' · Held for this reader' : ''}</option>)}</select></label>
        <label>Reader<select required value={selectedReader} onChange={(event) => setSelectedReader(event.target.value)}><option value="">Choose a reader</option>{readers.filter((reader) => reader.status === 'active').map((reader) => <option key={reader.id} value={reader.id}>{reader.name}</option>)}</select></label>
        <label>Due date and time<input required type="datetime-local" value={dueAt} min={new Date().toISOString().slice(0, 16)} onChange={(event) => setDueAt(event.target.value)}/></label>
      </div>
      {availableCopies.length === 0 && <p className="circulation-help">No copies are currently available for this reader. Reserved copies can only be checked out to the reader holding them.</p>}
      {readers.filter((reader) => reader.status === 'active').length === 0 && <p className="circulation-help">Register an active reader in Members before checking out books.</p>}
      <div className="modal-actions"><button className="button button--secondary" type="button" onClick={() => setShowCheckout(false)}>Cancel</button><button className="button button--primary" type="submit" disabled={saving || !checkoutCopies.length || !readers.some((reader) => reader.status === 'active')}><ScanLine size={16}/>{saving ? 'Processing…' : 'Confirm checkout'}</button></div>
    </form>}
    <section className="panel table-panel">
      <div className="panel-heading"><div><h3>{showHistory ? 'Loan history' : showOverdueOnly ? 'Overdue loans' : 'Current loans'} <span className="subtle-count">{visibleLoans.length}</span></h3><p>{showOverdueOnly ? 'Follow up on books that have passed their due date.' : 'Live circulation records for ' + library.name}</p></div><div className="panel-actions">{!showHistory && <><button className="button button--secondary" onClick={() => setShowOverdueOnly((value) => !value)}>{showOverdueOnly ? 'All active loans' : 'Overdue (' + overdue + ')'}</button><button className="button button--secondary" onClick={exportOverdueLoans} disabled={!overdueLoans.length}><Download size={15}/> Export overdue</button></>}<button className="button button--secondary" onClick={() => { setShowHistory((value) => !value); setShowOverdueOnly(false); }}>{showHistory ? 'Current loans' : 'View history'}</button><button className="button button--primary" onClick={() => setShowCheckout((open) => !open)}><ScanLine size={16}/> New checkout</button></div></div>
      <div className="table-scroll"><table><thead><tr><th>BOOK & MEMBER</th><th>DUE DATE</th><th>STATUS</th><th>ACTION</th></tr></thead><tbody>
        {visibleLoans.map((loan, index) => {
          const book = bookById.get(loan.bookId);
          const reader = readerById.get(loan.readerId);
          const due = loan.dueAt?.toDate ? loan.dueAt.toDate() : null;
          const isOverdue = due && due.getTime() < Date.now();
          const isDueToday = due && due.toDateString() === new Date().toDateString();
          return <tr key={loan.id}><td><div className="loan-cell"><div className={`member-avatar member-avatar--${['sage', 'blue', 'peach', 'lavender'][index % 4]}`}>{(reader?.name || 'R').split(/\s+/).slice(0,2).map((part) => part[0]).join('').toUpperCase()}</div><div><strong>{book?.title || 'Book title unavailable'}</strong><span>{reader?.name || 'Reader unavailable'}</span></div></div></td><td>{due ? due.toLocaleString() : 'No due date'}</td><td><Badge tone={loan.status === 'returned' ? 'neutral' : isOverdue ? 'danger' : isDueToday ? 'warning' : 'success'}>{loan.status === 'returned' ? 'Returned' : isOverdue ? 'Overdue' : isDueToday ? 'Due today' : 'On loan'}</Badge></td><td>{loan.status === 'active' ? <div className="table-actions"><button className="text-link" disabled={saving} onClick={() => renewLoan(loan.id)}>Renew {loanPeriodDays} days</button><button className="text-link" disabled={saving} onClick={() => returnLoan(loan.id)}>Return <ArrowRight size={13}/></button></div> : <span className="muted-copy">{loan.returned_at ? `Returned ${new Date(loan.returned_at).toLocaleDateString()}` : '—'}</span>}</td></tr>;
        })}
      </tbody></table>{visibleLoans.length === 0 && <div className="empty-state"><ArrowLeftRight size={28}/><strong>{showHistory ? 'No loan history yet' : showOverdueOnly ? 'No overdue loans' : 'No active loans'}</strong><span>{showHistory ? 'Completed and active loans will appear here.' : showOverdueOnly ? 'All active loans are currently within their due dates.' : 'Use New checkout to issue an available copy to a registered reader.'}</span></div>}</div>
      <div className="table-footer"><span>{activeLoans.length} active · {loans.filter((loan) => loan.status === 'returned').length} returned</span><span>Live Libryvo API transactions</span></div>
    </section>
  </>;
}


function Reservations({ notify, library }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loadError, setLoadError] = useState('');

  const load = async (showLoader = false) => {
    if (!library?.id) return;
    if (showLoader) setLoading(true);
    setLoadError('');
    try {
      const result = await apiRequest(`/api/libraries/${library.id}/reservations`);
      setItems(result.data || []);
    } catch (error) {
      const message = error.message || 'Could not load reservations.';
      setLoadError(message);
      notify(message);
    } finally {
      if (showLoader) setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    async function run() {
      setLoading(true);
      setLoadError('');
      try {
        const result = await apiRequest(`/api/libraries/${library.id}/reservations`);
        if (!cancelled) setItems(result.data || []);
      } catch (error) {
        if (!cancelled) {
          const message = error.message || 'Could not load reservations.';
          setLoadError(message);
          notify(message);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    if (library?.id) run();
    return () => { cancelled = true; };
  }, [library?.id]);

  const cancel = async (id) => {
    setSavingId(id);
    try {
      await apiRequest(`/api/libraries/${library.id}/reservations/${id}/cancel`, { method: 'POST' });
      await load();
      notify('Reservation cancelled. Any held copy was released to the next reader in the queue.');
    } catch (error) { notify(error.message || 'Could not cancel this reservation.'); }
    finally { setSavingId(''); }
  };

  const active = items.filter((item) => ['queued', 'ready'].includes(item.status));
  const ready = active.filter((item) => item.status === 'ready').length;
  const queued = active.filter((item) => item.status === 'queued').length;
  const filtered = items.filter((item) => {
    const matchesStatus = statusFilter === 'all' || item.status === statusFilter;
    const term = query.trim().toLowerCase();
    const matchesQuery = !term || [item.book_title, item.reader_name, item.reader_email, item.message]
      .some((value) => String(value || '').toLowerCase().includes(term));
    return matchesStatus && matchesQuery;
  });
  const statusLabel = (status) => ({
    queued: 'Waiting', ready: 'Ready for collection', fulfilled: 'Collected',
    cancelled: 'Cancelled', expired: 'Expired',
  }[status] || String(status || 'Unknown').replaceAll('_', ' '));

  return <>
    <div className="stats-grid stats-grid--three">
      <article className="stat-card"><div className="stat-top"><span>Active reservations</span><div className="stat-icon stat-icon--green"><Bookmark size={18}/></div></div><div className="stat-value">{active.length}</div><div className="stat-bottom"><span className="stat-detail">Open reader requests</span></div></article>
      <article className="stat-card"><div className="stat-top"><span>Ready for collection</span><div className="stat-icon stat-icon--orange"><CheckCircle2 size={18}/></div></div><div className="stat-value">{ready}</div><div className="stat-bottom"><span className="stat-detail">Copies held for readers</span></div></article>
      <article className="stat-card"><div className="stat-top"><span>Waiting in queue</span><div className="stat-icon stat-icon--purple"><Clock3 size={18}/></div></div><div className="stat-value">{queued}</div><div className="stat-bottom"><span className="stat-detail">Awaiting returned copies</span></div></article>
    </div>
    <section className="panel table-panel">
      <div className="panel-heading"><div><h3>Reservations <span className="subtle-count">{filtered.length}</span></h3><p>Manage active requests and review completed or cancelled reservations. Ready holds expire after 72 hours.</p></div><button className="button button--secondary" onClick={() => load(true)} disabled={loading}><ArrowLeftRight size={15}/> {loading ? 'Refreshing…' : 'Refresh'}</button></div>
      <div className="inventory-toolbar">
        <div className="inventory-search"><Search size={16}/><input aria-label="Search reservations" placeholder="Search book or reader…" value={query} onChange={(event) => setQuery(event.target.value)}/></div>
        <select aria-label="Filter reservations by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
          <option value="all">All statuses</option>
          <option value="queued">Waiting</option>
          <option value="ready">Ready for collection</option>
          <option value="fulfilled">Collected</option>
          <option value="cancelled">Cancelled</option>
          <option value="expired">Expired</option>
        </select>
      </div>
      {loadError && <div className="empty-state"><CircleAlert size={22}/><strong>Reservations could not be loaded</strong><span>{loadError}</span><button className="button button--secondary" onClick={() => load(true)}>Try again</button></div>}
      <div className="table-scroll"><table><thead><tr><th>BOOK</th><th>READER</th><th>QUEUE / HOLD</th><th>STATUS</th><th>ACTION</th></tr></thead><tbody>
        {filtered.map((item) => <tr key={item.id}><td><div className="loan-cell"><div className="member-avatar member-avatar--sage"><BookOpen size={16}/></div><div><strong>{item.book_title}</strong><span>{item.message || 'No additional note'}</span></div></div></td><td><div><strong>{item.reader_name}</strong><span className="muted-copy">{item.reader_email || 'No email on file'}</span></div></td><td>{item.status === 'ready' ? <span>{item.hold_expires_at ? 'Until ' + new Date(item.hold_expires_at).toLocaleString() : 'Ready'}</span> : item.status === 'queued' ? <span>Queue #{item.queue_position || '—'}</span> : <span className="muted-copy">{item.updated_at ? new Date(item.updated_at).toLocaleDateString() : '—'}</span>}</td><td><Badge tone={item.status === 'ready' ? 'success' : item.status === 'queued' ? 'warning' : 'neutral'}>{statusLabel(item.status)}</Badge></td><td>{['queued', 'ready'].includes(item.status) ? <button className="text-link" disabled={savingId === item.id} onClick={() => cancel(item.id)}>{savingId === item.id ? 'Processing…' : item.status === 'ready' ? 'Cancel hold' : 'Cancel request'}</button> : <span className="muted-copy">—</span>}</td></tr>)}
      </tbody></table>
      {!loading && !loadError && filtered.length === 0 && <div className="empty-state"><Bookmark size={28}/><strong>{query || statusFilter !== 'all' ? 'No matching reservations' : 'No reservations yet'}</strong><span>{query || statusFilter !== 'all' ? 'Try changing the search or status filter.' : 'Reader requests and holds will appear here when submitted through the reader portal.'}</span></div>}
      {loading && <div className="empty-state">Loading reservations…</div>}</div>
      <div className="table-footer"><span>{ready} ready · {queued} waiting · {items.length} total records</span><span>Tenant-scoped reservation records</span></div>
    </section>
  </>;
}

function Attendance({ notify, library }) {
  const [readers, setReaders] = useState([]);
  const [visits, setVisits] = useState([]);
  const [selectedReader, setSelectedReader] = useState('');
  const [note, setNote] = useState('');
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadAttendance = async () => {
    if (!library?.id) return;
    const [readerResult, attendanceResult] = await Promise.all([
      apiRequest(`/api/libraries/${library.id}/readers`),
      apiRequest(`/api/libraries/${library.id}/attendance`),
    ]);
    setReaders((readerResult.data || []).filter((reader) => reader.status === 'active'));
    setVisits(attendanceResult.data || []);
  };

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const [readerResult, attendanceResult] = await Promise.all([
          apiRequest(`/api/libraries/${library.id}/readers`),
          apiRequest(`/api/libraries/${library.id}/attendance`),
        ]);
        if (!cancelled) {
          setReaders((readerResult.data || []).filter((reader) => reader.status === 'active'));
          setVisits(attendanceResult.data || []);
        }
      } catch (error) {
        if (!cancelled) notify(error.message || 'Could not load the attendance register.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    if (library?.id) load();
    return () => { cancelled = true; };
  }, [library?.id]);

  const inside = visits.filter((visit) => !visit.checked_out_at);
  const completed = visits.filter((visit) => visit.checked_out_at);
  const filteredVisits = visits.filter((visit) =>
    [visit.reader_name || '', visit.reader_type || ''].some((value) => value.toLowerCase().includes(query.toLowerCase()))
  );

  const checkIn = async (event) => {
    event.preventDefault();
    if (!selectedReader) return;
    setSaving(true);
    try {
      await apiRequest(`/api/libraries/${library.id}/attendance/check-in`, {
        method: 'POST', body: { reader_id: selectedReader, note: note.trim() || null },
      });
      setSelectedReader('');
      setNote('');
      await loadAttendance();
      notify('Learner checked in successfully.');
    } catch (error) {
      notify(error.message || 'Could not check in this learner.');
    } finally {
      setSaving(false);
    }
  };

  const checkOut = async (visitId) => {
    setSaving(true);
    try {
      await apiRequest(`/api/libraries/${library.id}/attendance/${visitId}/check-out`, { method: 'POST' });
      await loadAttendance();
      notify('Learner checked out successfully.');
    } catch (error) {
      notify(error.message || 'Could not check out this learner.');
    } finally {
      setSaving(false);
    }
  };

  return <>
    <div className="stats-grid stats-grid--three">
      <article className="stat-card"><div className="stat-top"><span>Visits today</span><div className="stat-icon stat-icon--green"><Users size={18}/></div></div><div className="stat-value">{visits.length}</div><div className="stat-bottom"><span className="stat-detail">Learner arrivals recorded</span></div></article>
      <article className="stat-card"><div className="stat-top"><span>Currently inside</span><div className="stat-icon stat-icon--orange"><UserCheck size={18}/></div></div><div className="stat-value">{inside.length}</div><div className="stat-bottom"><span className="stat-detail">Not yet checked out</span></div></article>
      <article className="stat-card"><div className="stat-top"><span>Completed visits</span><div className="stat-icon stat-icon--purple"><CheckCircle2 size={18}/></div></div><div className="stat-value">{completed.length}</div><div className="stat-bottom"><span className="stat-detail">Departures recorded</span></div></article>
    </div>
    <form className="panel circulation-checkout" onSubmit={checkIn}>
      <div className="panel-heading"><div><h3>Check a learner in</h3><p>Record the learner's arrival at {library.name}.</p></div><Badge tone="success">Attendance register</Badge></div>
      <div className="circulation-form-grid">
        <label>Learner<select required value={selectedReader} onChange={(event) => setSelectedReader(event.target.value)}><option value="">Select a registered learner</option>{readers.map((reader) => <option key={reader.id} value={reader.id}>{reader.name} · {reader.type}</option>)}</select></label>
        <label>Visit note <span className="optional-label">OPTIONAL</span><input maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Reading, research, study session"/></label>
      </div>
      {readers.length === 0 && <p className="circulation-help">Register learners in Members before recording attendance.</p>}
      <div className="modal-actions"><button className="button button--primary" type="submit" disabled={saving || !selectedReader}><UserCheck size={16}/>{saving ? 'Recording…' : 'Check in learner'}</button></div>
    </form>
    <section className="panel table-panel">
      <div className="panel-heading"><div><h3>Today's attendance <span className="subtle-count">{visits.length}</span></h3><p>Live arrivals and departures · East Africa Time</p></div><div className="inventory-search"><Search size={16}/><input placeholder="Search learner..." value={query} onChange={(event) => setQuery(event.target.value)}/></div></div>
      <div className="table-scroll"><table><thead><tr><th>LEARNER</th><th>CHECKED IN</th><th>CHECKED OUT</th><th>STATUS</th><th>ACTION</th></tr></thead><tbody>
        {filteredVisits.map((visit, index) => <tr key={visit.id}><td><div className="loan-cell"><div className={`member-avatar member-avatar--${['sage', 'blue', 'peach', 'lavender'][index % 4]}`}>{(visit.reader_name || 'L').split(/\\s+/).slice(0,2).map((part) => part[0]).join('').toUpperCase()}</div><div><strong>{visit.reader_name}</strong><span>{visit.reader_type || 'Learner'}{visit.note ? ` · ${visit.note}` : ''}</span></div></div></td><td>{new Date(visit.checked_in_at).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })}</td><td>{visit.checked_out_at ? new Date(visit.checked_out_at).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }) : '—'}</td><td><Badge tone={visit.checked_out_at ? 'neutral' : 'success'}>{visit.checked_out_at ? 'Checked out' : 'Inside library'}</Badge></td><td>{!visit.checked_out_at ? <button className="text-link" disabled={saving} onClick={() => checkOut(visit.id)}>Check out <ArrowRight size={13}/></button> : <span className="muted-copy">Completed</span>}</td></tr>)}
      </tbody></table>
      {loading && <div className="empty-state"><Clock3 size={24}/><strong>Loading attendance…</strong><span>Retrieving today's learner visits.</span></div>}
      {!loading && filteredVisits.length === 0 && <div className="empty-state"><UserCheck size={28}/><strong>{query ? 'No matching learners' : 'No visits recorded today'}</strong><span>{query ? 'Try another learner name.' : 'Check in a learner when they arrive at the library.'}</span></div>}</div>
      <div className="table-footer"><span>{inside.length} currently inside · {completed.length} checked out</span><span>Attendance records are saved securely</span></div>
    </section>
  </>;
}

function Members({ notify, library, user }) {
  const [members, setMembers] = useState([]);
  const [readerImportRows, setReaderImportRows] = useState(null);
  const [readerImportName, setReaderImportName] = useState('');
  const [readerImporting, setReaderImporting] = useState(false);
  const readerFileInput = useRef(null);
  const [query, setQuery] = useState('');
  const [showAddMember, setShowAddMember] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newMember, setNewMember] = useState({ name: '', email: '', type: 'Student' });

  useEffect(() => {
    let cancelled = false;
    async function loadMembers() {
      if (!library?.id) return;
      try {
        const result = await apiRequest(`/api/libraries/${library.id}/readers`);
        if (!cancelled) setMembers((result.data || []).map((member) => ({ ...member, id: String(member.id), type: member.type || 'community' })));
      } catch (error) {
        if (!cancelled) notify(error.message || 'Could not load members from the Libryvo API.');
      }
    }
    loadMembers();
    return () => { cancelled = true; };
  }, [library?.id]);

  const parseReaderCsv = (source) => {
    const rows = []; let row = [], cell = '', quoted = false;
    for (let i = 0; i < source.length; i += 1) {
      const char = source[i];
      if (quoted && char === '"' && source[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = !quoted;
      else if (char === ',' && !quoted) { row.push(cell.trim()); cell = ''; }
      else if ((char === '\n' || char === '\r') && !quoted) {
        if (char === '\r' && source[i + 1] === '\n') i += 1;
        row.push(cell.trim()); cell = ''; if (row.some((v) => v !== '')) rows.push(row); row = [];
      } else cell += char;
    }
    row.push(cell.trim()); if (row.some((v) => v !== '')) rows.push(row);
    if (rows.length < 2) throw new Error('The CSV needs a header row and at least one reader.');
    const headers = rows[0].map((v) => v.toLowerCase().replace(/^\uFEFF/, '').trim());
    const nameIndex = headers.indexOf('name'), emailIndex = headers.indexOf('email'), typeIndex = headers.indexOf('type');
    if (nameIndex < 0) throw new Error('CSV headers must include name. Optional: email, type.');
    if (rows.length - 1 > 250) throw new Error('Import up to 250 readers per file.');
    return rows.slice(1).map((values, index) => ({
      name: values[nameIndex] || '', email: emailIndex < 0 ? '' : values[emailIndex] || '',
      type: (typeIndex < 0 ? 'community' : values[typeIndex] || 'community').toLowerCase(),
      _row: index + 2,
    }));
  };
  const chooseReaderCsv = async (event) => {
    const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
    try {
      const rows = parseReaderCsv(await file.text());
      const invalid = rows.find((item) => item.name.trim().length < 2 || item.name.length > 120 || (item.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.email)) || item.type.length < 2 || item.type.length > 32 || !/^[a-z0-9 _-]+$/.test(item.type));
      if (invalid) throw new Error(`Check row ${invalid._row}: enter a valid name, optional email and member type.`);
      setReaderImportRows(rows); setReaderImportName(file.name);
    } catch (error) { notify(error.message || 'Could not read this CSV file.'); }
  };
  const runReaderImport = async () => {
    setReaderImporting(true);
    try {
      const result = await apiRequest(`/api/libraries/${library.id}/readers/import`, {
        method: 'POST',
        body: { readers: readerImportRows.map(({ _row, ...reader }) => ({ ...reader, email: reader.email || null })) },
      });
      const refreshed = await apiRequest(`/api/libraries/${library.id}/readers`);
      setMembers((refreshed.data || []).map((member) => ({ ...member, id: String(member.id), type: member.type || 'community' })));
      setReaderImportRows(null); setReaderImportName('');
      notify(`${result.data.imported} readers imported; ${result.data.skipped} duplicate emails skipped.`);
    } catch (error) { notify(error.message || 'Reader import failed.'); }
    finally { setReaderImporting(false); }
  };

  const filteredMembers = members.filter((member) =>
    [member.name || '', member.email || '', member.type || '', member.id || '']
      .some((value) => value.toLowerCase().includes(query.toLowerCase()))
  );

  const handleAddMember = async (event) => {
    event.preventDefault();
    if (!newMember.name.trim()) return;
    setSaving(true);
    try {
      await apiRequest(`/api/libraries/${library.id}/readers`, {
        method: 'POST',
        body: {
          name: newMember.name.trim(),
          email: newMember.email.trim() || null,
          type: newMember.type.toLowerCase(),
        },
      });
      const refreshed = await apiRequest(`/api/libraries/${library.id}/readers`);
      setMembers((refreshed.data || []).map((member) => ({ ...member, id: String(member.id), type: member.type || 'community' })));
      setNewMember({ name: '', email: '', type: 'Student' });
      setShowAddMember(false);
      notify('Member registered successfully.');
    } catch (error) {
      notify(error.status === 403 ? 'You do not have permission to add members.' : error.message || 'Could not save this member. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return <>
    <div className="inventory-toolbar">
      <div className="inventory-search"><Search size={17}/><input placeholder="Search members..." value={query} onChange={(e) => setQuery(e.target.value)}/><kbd>/</kbd></div>
      <button className="button button--secondary" onClick={() => readerFileInput.current?.click()}><Upload size={15}/> Import CSV</button><input ref={readerFileInput} type="file" accept=".csv,text/csv" hidden onChange={chooseReaderCsv}/><button className="button button--secondary" onClick={() => {
        const rows = [['Name', 'Email', 'Type', 'Status'], ...filteredMembers.map((member) => [member.name, member.email || '', member.type, member.status])];
        const csv = rows.map((row) => row.map((value) => `"${String(value || '').replaceAll('"', '""')}"`).join(',')).join('\n');
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
        const link = document.createElement('a'); link.href = url; link.download = 'libryvo-members.csv'; link.click(); URL.revokeObjectURL(url);
      }}><Download size={15}/> Export</button>
      <button className="button button--primary" onClick={() => setShowAddMember(true)}><Plus size={16}/> Add member</button>
    </div>
    <section className="panel table-panel">
      <div className="panel-heading"><div><h3>Library members <span className="subtle-count">{members.length}</span></h3><p>Readers registered with {library.name}</p></div><Badge tone="success">Live Libryvo API</Badge></div>
      <div className="table-scroll"><table><thead><tr><th>MEMBER</th><th>MEMBER ID</th><th>TYPE</th><th>ACTIVE LOANS</th><th>STATUS</th></tr></thead><tbody>
        {filteredMembers.map((member, index) => {
          const initials = (member.name || 'Reader').split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
          const status = member.status === 'active';
          return <tr key={member.id}><td><div className="loan-cell"><div className={`member-avatar member-avatar--${['sage', 'blue', 'peach', 'lavender'][index % 4]}`}>{initials}</div><div className="member-table-name"><strong>{member.name}</strong><span>{member.email || 'No email provided'}</span></div></div></td><td className="isbn-cell">MB-{member.id.slice(0, 6).toUpperCase()}</td><td>{member.type || 'Community'}</td><td><strong>{Number(member.active_loans || 0)}</strong><span className="muted-copy">{Number(member.total_loans || 0)} total</span></td><td><Badge tone={status ? 'success' : 'warning'}>{status ? 'Active' : 'Inactive'}</Badge></td></tr>;
        })}
      </tbody></table>{filteredMembers.length === 0 && <div className="empty-state"><Users size={28}/><strong>{query ? 'No matching members' : 'No members yet'}</strong><span>{query ? 'Try another name or email.' : 'Register your first reader to start building your member directory.'}</span></div>}</div>
      <div className="table-footer"><span>Showing {filteredMembers.length} {filteredMembers.length === 1 ? 'member' : 'members'}</span><span>Live Libryvo API records</span></div>
    </section>
    {readerImportRows && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !readerImporting) setReaderImportRows(null); }}><section className="modal-card"><div className="modal-heading"><div><span className="eyebrow">BULK IMPORT</span><h2>Review reader import</h2><p>{readerImportName} · {readerImportRows.length} rows ready</p></div><button className="icon-button" disabled={readerImporting} onClick={() => setReaderImportRows(null)} aria-label="Close reader import preview"><X size={19}/></button></div><div className="table-scroll"><table><thead><tr><th>NAME</th><th>EMAIL</th><th>TYPE</th></tr></thead><tbody>{readerImportRows.slice(0, 6).map((reader) => <tr key={reader._row}><td>{reader.name}</td><td>{reader.email || '—'}</td><td>{reader.type}</td></tr>)}</tbody></table></div>{readerImportRows.length > 6 && <p className="muted-copy">Showing first 6 rows. All {readerImportRows.length} rows will be processed.</p>}<p className="circulation-help">Required column: name. Optional: email, type. Duplicate email addresses already registered in this library will be skipped. Readers without email addresses are allowed.</p><div className="modal-actions"><button className="button button--secondary" disabled={readerImporting} onClick={() => setReaderImportRows(null)}>Cancel</button><button className="button button--primary" disabled={readerImporting} onClick={runReaderImport}><Upload size={15}/>{readerImporting ? 'Importing…' : `Import ${readerImportRows.length} readers`}</button></div></section></div>}
    {showAddMember && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAddMember(false); }}>
      <form className="modal-card" onSubmit={handleAddMember}>
        <div className="modal-heading"><div><span className="eyebrow">MEMBERS</span><h2>Register a reader</h2><p>Add a reader to {library.name}.</p></div><button type="button" className="icon-button" onClick={() => setShowAddMember(false)} aria-label="Close dialog"><X size={19}/></button></div>
        <label>Full name<input required autoFocus maxLength={120} value={newMember.name} onChange={(event) => setNewMember({ ...newMember, name: event.target.value })} placeholder="Reader's full name"/></label>
        <label>Email <span className="optional-label">OPTIONAL</span><input type="email" maxLength={180} value={newMember.email} onChange={(event) => setNewMember({ ...newMember, email: event.target.value })} placeholder="reader@example.com"/></label>
        <label>Member type<select value={newMember.type} onChange={(event) => setNewMember({ ...newMember, type: event.target.value })}><option>Student</option><option>Staff</option><option>Community</option><option>Teacher</option><option>Researcher</option><option>Other</option></select></label>
        <div className="modal-actions"><button type="button" className="button button--secondary" onClick={() => setShowAddMember(false)}>Cancel</button><button className="button button--primary" type="submit" disabled={saving}><Plus size={16}/>{saving ? 'Saving…' : 'Register member'}</button></div>
      </form>
    </div>}
  </>;
}

function ActivityLog({ library }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function loadActivity() {
      setLoading(true);
      setError('');
      try {
        const result = await apiRequest(`/api/libraries/${library.id}/audit-logs?limit=75`);
        if (!cancelled) setItems(result.data || []);
      } catch (err) {
        if (!cancelled) setError(err.message || 'Could not load the activity log.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    if (library?.id) loadActivity();
    return () => { cancelled = true; };
  }, [library?.id]);

  const detailFor = (item) => {
    const metadata = item.metadata || {};
    if (item.action === 'loan.renewed' && metadata.previous_due_at && metadata.new_due_at) {
      return `Due date moved from ${new Date(metadata.previous_due_at).toLocaleDateString()} to ${new Date(metadata.new_due_at).toLocaleDateString()}.`;
    }
    if (item.action === 'loan.checked_out') return 'A book copy was issued to a registered reader.';
    if (item.action === 'loan.returned') return 'A borrowed copy was checked back into the library.';
    if (item.action === 'book.created') return 'A new title was added to the catalogue.';
    if (item.action === 'reader.created') return 'A new reader profile was registered.';
    if (item.action === 'attendance.checked_in') return 'A learner was checked into the library.';
    if (item.action === 'attendance.checked_out') return 'A learner was checked out of the library.';
    return item.resource_type ? `Updated ${item.resource_type.replaceAll('_', ' ')} record.` : 'Library activity recorded.';
  };

  return <>
    <SectionHeading eyebrow="WORKSPACE HISTORY" title="Activity log" subtitle="A clear record of important actions taken in this library."/>
    <section className="panel notification-list-panel">
      <div className="panel-heading"><div><h3>Recent activity</h3><p>Latest 75 recorded actions · visible to library staff</p></div><span className="muted-copy">{items.length} records</span></div>
      {error && <div className="auth-error" role="alert">{error}</div>}
      {loading && <div className="empty-state"><History size={24}/><strong>Loading activity…</strong><span>Checking the library audit trail.</span></div>}
      {!loading && items.map((item) => <div className="notification-row" key={item.id}>
        <div className="attention-symbol attention-symbol--green"><History size={17}/></div>
        <div className="notification-content"><strong>{item.description}</strong><p>{detailFor(item)}</p><span>{item.actor_name} · {new Date(item.created_at).toLocaleString()}</span></div>
      </div>)}
      {!loading && !items.length && <div className="empty-state"><CheckCircle2 size={26}/><strong>No activity recorded yet</strong><span>Checkouts, returns, renewals and catalogue updates will appear here.</span></div>}
    </section>
  </>;
}

function Reports({ range, setRange, notify, library }) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const rangeKey = range === 'This month' ? 'month' : range === 'This year' ? 'year' : 'week';

  useEffect(() => {
    let cancelled = false;
    async function loadReport() {
      setLoading(true);
      setError('');
      try {
        const result = await apiRequest(`/api/libraries/${library.id}/reports?range=${rangeKey}`);
        if (!cancelled) setReport(result.data || null);
      } catch (err) {
        if (!cancelled) setError(err.message || 'Could not load live circulation reports.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    if (library?.id) loadReport();
    return () => { cancelled = true; };
  }, [library?.id, rangeKey]);

  const exportReport = () => {
    if (!report) return;
    const rows = [
      ['Metric', 'Value'],
      ['Books issued', report.issued || 0],
      ['Returns completed', report.returned || 0],
      ['New readers', report.new_readers || 0],
      ['Active loans', report.active_loans || 0],
      ['Overdue loans', report.overdue_loans || 0],
      ['Return rate (%)', report.return_rate || 0],
      [],
      ['Period', 'Issued', 'Returned'],
      ...(report.activity || []).map((item) => [item.day, item.issued, item.returned]),
    ];
    const csv = rows.map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url; link.download = `libryvo-circulation-${rangeKey}.csv`; link.click();
    URL.revokeObjectURL(url);
    notify('Live circulation report exported.');
  };

  const stats = [
    { label: 'Books issued', value: report?.issued || 0, icon: ArrowLeftRight, color: 'green', detail: 'In selected period' },
    { label: 'Returns completed', value: report?.returned || 0, icon: Check, color: 'purple', detail: 'In selected period' },
    { label: 'New readers', value: report?.new_readers || 0, icon: Users, color: 'orange', detail: 'Joined in selected period' },
    { label: 'Return rate', value: `${report?.return_rate || 0}%`, icon: Bookmark, color: 'blue', detail: 'Returns ÷ checkouts' },
  ];
  return <>
    <div className="report-controls"><span className="muted-copy">Verified activity from your library database.</span><select className="select-compact" value={range} onChange={e => setRange(e.target.value)}><option>This week</option><option>This month</option><option>This year</option></select></div>
    {error && <div className="auth-error" role="alert">{error}</div>}
    <div className="stats-grid">{stats.map((stat) => { const Icon = stat.icon; return <article className="stat-card" key={stat.label}><div className="stat-top"><span>{stat.label}</span><div className={`stat-icon stat-icon--${stat.color}`}><Icon size={18}/></div></div><div className="stat-value">{loading ? '—' : typeof stat.value === 'number' ? stat.value.toLocaleString() : stat.value}</div><div className="stat-bottom"><span className="stat-detail">{loading ? 'Loading live records…' : stat.detail}</span></div></article>; })}</div>
    <section className="panel activity-panel report-chart-panel"><div className="panel-heading"><div><h3>Circulation overview</h3><p>Actual checkouts and returns · {range.toLowerCase()}</p></div><button className="button button--secondary" onClick={exportReport} disabled={!report || loading}><Download size={15}/> Export report</button></div>
      <div className="chart-wrap chart-wrap--large"><ResponsiveContainer width="100%" height="100%"><BarChart data={report?.activity || []} barGap={7} margin={{ top: 15, right: 12, left: -18, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#edf0ed"/><XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: '#8b948e', fontSize: 12 }} dy={10}/><YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#8b948e', fontSize: 11 }}/><Tooltip contentStyle={{ border: '1px solid #e6eae6', borderRadius: 12, fontSize: 12 }}/><Bar dataKey="issued" name="Issued" fill="#245c4b" radius={[5,5,0,0]} maxBarSize={24}/><Bar dataKey="returned" name="Returned" fill="#b8d7c9" radius={[5,5,0,0]} maxBarSize={24}/></BarChart></ResponsiveContainer></div>
      {!loading && report?.activity?.every((item) => !item.issued && !item.returned) && <div className="empty-state"><ArrowLeftRight size={24}/><strong>No circulation activity in this period</strong><span>Checkout and return transactions will appear here.</span></div>}
    </section>
    <div className="stats-grid stats-grid--three"><article className="stat-card"><div className="stat-top"><span>Currently on loan</span><div className="stat-icon stat-icon--green"><ArrowLeftRight size={18}/></div></div><div className="stat-value">{loading ? '—' : Number(report?.active_loans || 0).toLocaleString()}</div><div className="stat-bottom"><span className="stat-detail">Active loans now</span></div></article><article className="stat-card"><div className="stat-top"><span>Overdue now</span><div className="stat-icon stat-icon--red"><Clock3 size={18}/></div></div><div className="stat-value">{loading ? '—' : Number(report?.overdue_loans || 0).toLocaleString()}</div><div className="stat-bottom"><span className="stat-detail">Require follow-up</span></div></article></div>
  </>;
}

function Notifications({ notify, library, setActivePage }) {
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest(`/api/libraries/${library.id}/notifications`);
      setItems(result.data || []);
      setUnread(Number(result.unread || 0));
    } catch (err) {
      setError(err.message || 'Could not load library notifications.');
    } finally {
      setLoading(false);
    }
  }, [library?.id]);

  useEffect(() => { refresh(); }, [refresh]);

  const markAllRead = async () => {
    try {
      await apiRequest(`/api/libraries/${library.id}/notifications/read`, { method: 'POST' });
      setItems((current) => current.map((item) => ({ ...item, read_at: item.read_at || new Date().toISOString() })));
      setUnread(0);
      notify('All notifications marked as read.');
    } catch (err) {
      notify(err.message || 'Could not update notifications.');
    }
  };

  return <section className="panel notification-list-panel">
    <div className="panel-heading"><div><h3>Library notifications</h3><p>{unread} unread · loan reminders and reservation activity</p></div><button className="text-link" onClick={markAllRead} disabled={!unread || loading}>Mark all as read <Check size={14}/></button></div>
    {error && <div className="auth-error" role="alert">{error}</div>}
    {loading && <div className="empty-state"><Clock3 size={24}/><strong>Checking your library records…</strong><span>Loading reminders from Libryvo.</span></div>}
    {!loading && items.map((item) => {
      const overdue = item.notification_type === 'overdue';
      const reservation = String(item.notification_type || '').startsWith('reservation_');
      const Icon = overdue ? CircleAlert : reservation ? Bookmark : Clock3;
      return <div className="notification-row" key={item.id}>
        <div className={`attention-symbol attention-symbol--${overdue ? 'red' : 'orange'}`}><Icon size={17}/></div>
        <div className="notification-content"><strong>{item.title}</strong><p>{item.message}</p><span>{new Date(item.created_at).toLocaleString()}</span></div>
        {!item.read_at && <span className="unread-dot"/>}
        <button className="text-link" onClick={() => setActivePage(reservation ? 'Reservations' : 'Circulation')}>{reservation ? 'Review hold' : 'Review loan'} <ArrowRight size={13}/></button>
      </div>;
    })}
    {!loading && !items.length && <div className="empty-state"><CheckCircle2 size={26}/><strong>You're all caught up</strong><span>No new loan reminders or reservation updates for this library.</span></div>}
  </section>;
}


function RenewalRequests({ notify, library }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiRequest(`/api/libraries/${library.id}/renewal-requests`);
      setItems(result.data || []);
      setError('');
    } catch (err) { setError(err.message || 'Could not load renewal requests.'); }
    finally { setLoading(false); }
  }, [library.id]);

  useEffect(() => { refresh(); }, [refresh]);

  const decide = async (item, decision) => {
    setBusy(item.id); setError('');
    try {
      await apiRequest(`/api/libraries/${library.id}/renewal-requests/${item.id}/decision`, {
        method: 'POST', body: { decision },
      });
      notify(decision === 'approved' ? 'Renewal approved. The due date was extended by 14 days.' : 'Renewal request declined.');
      await refresh();
    } catch (err) { setError(err.message || 'Could not update this request.'); }
    finally { setBusy(''); }
  };

  return <section className="panel table-panel">
    <div className="panel-heading"><div><h3>Reader renewal requests <span className="subtle-count">{items.filter(item => item.status === 'pending').length} pending</span></h3><p>Requests submitted from the reader self-service portal.</p></div><button className="button button--secondary" onClick={refresh} disabled={loading}>Refresh</button></div>
    {error && <div className="auth-error" role="alert">{error}</div>}
    {loading ? <div className="empty-state">Loading renewal requests…</div> : items.length === 0 ? <div className="empty-state"><CalendarDays size={27}/><strong>No renewal requests</strong><span>Reader requests will appear here when submitted.</span></div> :
      <div className="table-scroll"><table><thead><tr><th>READER & BOOK</th><th>CURRENT DUE DATE</th><th>REQUESTED</th><th>STATUS</th><th>ACTION</th></tr></thead><tbody>
        {items.map(item => <tr key={item.id}><td><div className="loan-cell"><div className="member-avatar member-avatar--sage">{(item.reader_name || 'R').split(/\\s+/).slice(0,2).map(part => part[0]).join('').toUpperCase()}</div><div><strong>{item.book_title}</strong><span>{item.reader_name} · {item.reader_email || 'No email'}</span>{item.message && <span>{item.message}</span>}</div></div></td><td>{new Date(item.due_at).toLocaleDateString()}</td><td>{new Date(item.created_at).toLocaleDateString()}</td><td><Badge tone={item.status === 'approved' ? 'success' : item.status === 'declined' ? 'danger' : 'warning'}>{item.status}</Badge></td><td>{item.status === 'pending' ? <div className="table-actions"><button className="text-link" disabled={Boolean(busy)} onClick={() => decide(item, 'approved')}>{busy === item.id ? 'Saving…' : 'Approve'}</button><button className="text-link" disabled={Boolean(busy)} onClick={() => decide(item, 'declined')}>Decline</button></div> : <span className="muted-copy">{item.decision_note || 'Reviewed'}</span>}</td></tr>)}
      </tbody></table></div>}
  </section>;
}

function Subscriptions({ notify, library }) {
  const [subscription, setSubscription] = useState(null);
  const [payments, setPayments] = useState([]);
  const [cycle, setCycle] = useState('monthly');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const prices = { weekly: 1200, monthly: 3500, yearly: 35000 };

  const refresh = useCallback(async () => {
    try {
      const result = await apiRequest(`/api/libraries/${library.id}/billing`);
      setSubscription(result.subscription);
      setPayments(result.payments || []);
      setError('');
    } catch (err) { setError(err.message || 'Could not load subscription status.'); }
  }, [library.id]);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    if (subscription?.paymentStatus !== 'pending') return undefined;
    const timer = window.setInterval(() => { refresh(); }, 6000);
    return () => window.clearInterval(timer);
  }, [subscription?.paymentStatus, refresh]);

  const startTrial = async () => {
    setLoading(true); setError('');
    try {
      const result = await apiRequest(`/api/libraries/${library.id}/billing/trial`, { method: 'POST', body: {} });
      setSubscription(result.subscription);
      notify('Your 14-day Libryvo trial is now active.');
    } catch (err) { setError(err.message || 'Could not start the free trial.'); }
    finally { setLoading(false); }
  };

  const payWithMpesa = async (event) => {
    event.preventDefault(); setLoading(true); setError('');
    try {
      const result = await apiRequest(`/api/libraries/${library.id}/billing/stk-push`, {
        method: 'POST', body: { billingCycle: cycle, phoneNumber: phoneNumber.trim() },
      });
      notify(result.message || 'M-Pesa prompt sent. Check your phone.');
      await refresh();
    } catch (err) { setError(err.message || 'Could not start M-Pesa payment.'); }
    finally { setLoading(false); }
  };

  const active = subscription?.status === 'active' || subscription?.status === 'trialing';
  return <div className="subscription-page">
    <section className="subscription-hero"><div className="subscription-hero-copy"><span className="eyebrow">LIBRYVO BILLING</span><h2>Your library. Your plan.</h2><p>Manage {library.name}'s subscription and pay securely using Safaricom M-Pesa.</p></div>
      <div className="subscription-status-card"><div className="subscription-status-top"><CreditCard size={18}/><span>Current subscription</span></div><strong>{subscription?.status ? subscription.status.replaceAll('_', ' ') : 'Loading status…'}</strong><Badge tone={active ? 'success' : 'warning'}>{active ? 'In good standing' : subscription?.paymentStatus || 'Checking'}</Badge><div className="subscription-status-meta"><span>Next renewal / expiry</span><strong>{subscription?.currentPeriodEnd || subscription?.trialEndsAt ? new Date(subscription.currentPeriodEnd || subscription.trialEndsAt).toLocaleDateString() : 'Not scheduled'}</strong></div><button className="button button--secondary" onClick={refresh} disabled={loading}>Refresh status</button></div>
    </section>
    {payments.length > 0 && <section className="panel table-panel subscription-history"><div className="panel-heading"><div><h3>Payment history</h3><p>Your latest M-Pesa subscription transactions.</p></div></div><div className="table-scroll"><table><thead><tr><th>DATE</th><th>PLAN</th><th>AMOUNT</th><th>STATUS</th><th>RECEIPT</th></tr></thead><tbody>{payments.map(payment => <tr key={payment.reference}><td>{new Date(payment.createdAt).toLocaleDateString()}</td><td>{payment.billingCycle}</td><td>{payment.currency} {Number(payment.amount).toLocaleString()}</td><td><Badge tone={payment.status === 'paid' ? 'success' : payment.status === 'failed' ? 'danger' : 'warning'}>{payment.status}</Badge></td><td>{payment.receipt || '—'}</td></tr>)}</tbody></table></div></section>}
    <div className="subscription-notice"><ShieldCheck size={18}/><div><strong>Payments verified by Daraja</strong><span>Libryvo activates a paid plan only after Safaricom confirms the M-Pesa transaction. Never share your M-Pesa PIN.</span></div></div>
    {error && <div className="auth-error" role="alert">{error}</div>}
    <SectionHeading eyebrow="BILLING CYCLE" title="Choose your plan" subtitle="Prices are in Kenyan shillings (KES)." />
    <div className="subscription-plans">{Object.entries(prices).map(([key, amount]) => <button key={key} type="button" className={cycle === key ? 'subscription-plan subscription-plan--selected' : 'subscription-plan'} onClick={() => setCycle(key)}><h3>{key.charAt(0).toUpperCase() + key.slice(1)}</h3><p>{key === 'weekly' ? 'Flexible short-term access.' : key === 'monthly' ? 'A balanced option for active libraries.' : 'Best value for long-term use.'}</p><div className='subscription-price'>KES {amount.toLocaleString()} <small>/ {key === 'weekly' ? 'week' : key === 'monthly' ? 'month' : 'year'}</small></div><span className='subscription-select'>{cycle === key ? 'Selected plan' : 'Choose plan'}</span></button>)}</div>
    <form className="panel settings-panel" onSubmit={payWithMpesa}><div className="panel-heading"><div><h3>Pay with M-Pesa</h3><p>Enter the Safaricom number that should receive the STK Push prompt.</p></div><Badge tone="success">Daraja</Badge></div><div className="settings-fields"><label>M-Pesa phone number<input required inputMode="tel" autoComplete="tel" value={phoneNumber} onChange={e => setPhoneNumber(e.target.value)} placeholder="0712345678 or 254712345678"/></label></div><div className="settings-actions"><button className="button button--primary" type="submit" disabled={loading}>{loading ? 'Sending prompt…' : `Pay KES ${prices[cycle].toLocaleString()} with M-Pesa`}</button>{(!subscription || (!subscription.trialEndsAt && !active)) && <button className="button button--secondary" type="button" onClick={startTrial} disabled={loading}>Start 14-day free trial</button>}</div></form>
  </div>;
}

function App() {
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [library, setLibrary] = useState(null);

  useEffect(() => {
    let cancelled = false;
    async function restoreSession() {
      try {
        const { data: { session } = {} } = supabase ? await supabase.auth.getSession() : {};
        if (session?.user) {
          const result = await apiRequest('/auth/me');
          if (!cancelled) setUser(normalizeUser(result.user));
        }
      } catch (error) {
        console.error('Could not restore Libryvo session:', error.message);
      } finally {
        if (!cancelled) setAuthReady(true);
      }
    }
    restoreSession();
    return () => { cancelled = true; };
  }, []);

  const handleAuthReady = useCallback((nextUser) => {
    setUser(nextUser);
    setLibrary(null);
  }, []);
  const handleLibraryReady = useCallback((nextLibrary) => setLibrary(nextLibrary), []);
  const readerPortalRequested = new URLSearchParams(window.location.search).get('portal') === 'reader';
  const handleReaderSignOut = useCallback(async () => {
    try { await signOut(); } finally { setUser(null); setLibrary(null); window.location.assign('/'); }
  }, []);
  const switchLibrary = useCallback(() => setLibrary(null), []);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('staffInvite');
    if (!user || !token) return;
    let cancelled = false;
    apiRequest('/api/staff/invitations/accept', { method: 'POST', body: { token } })
      .then(() => { if (!cancelled) { window.history.replaceState({}, '', '/'); window.location.replace('/'); } })
      .catch(error => { if (!cancelled) { window.history.replaceState({}, '', '/'); window.alert(error.message || 'This staff invitation could not be accepted.'); } });
    return () => { cancelled = true; };
  }, [user]);

  if (!authReady) {
    return <div className="auth-shell"><section className="auth-card"><div className="auth-brand"><img className="auth-logo-image" src="/icons/mctaba-logo.jpg" alt="Libryvo logo" /><span>libryvo<span className="auth-period">.</span></span></div><p className="auth-description">Loading your secure library workspace…</p></section></div>;
  }

  if (user && readerPortalRequested) return <Suspense fallback={<div className="auth-shell"><section className="auth-card">Loading your reader space…</section></div>}><ReaderPortal user={user} onSignOut={handleReaderSignOut} /></Suspense>;

  if (!user || !library) {
    return <AuthPortal user={user} onAuthReady={handleAuthReady} onLibraryReady={handleLibraryReady} />;
  }

  return <Dashboard user={user} library={library} onSwitchLibrary={switchLibrary} />;
}

export default App;
