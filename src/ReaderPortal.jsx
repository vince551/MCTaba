import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, Bookmark, CalendarClock, CheckCircle2, Clock3, LogOut, RefreshCw, Send, ShieldCheck, X } from 'lucide-react';
import { apiRequest } from './api.js';
import './reader-portal.css';

export default function ReaderPortal({ user, onSignOut }) {
  const [records, setRecords] = useState([]);
  const [catalogue, setCatalogue] = useState([]);
  const [reservations, setReservations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyLoan, setBusyLoan] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [result, catalogueResult, reservationResult] = await Promise.all([apiRequest('/api/reader/portal'), apiRequest('/api/reader/portal/catalogue'), apiRequest('/api/reader/portal/reservations')]);
      setRecords(result.data || []);
      setCatalogue(catalogueResult.data || []);
      setReservations(reservationResult.data || []);
    } catch (err) {
      setError(err.message || 'Could not load your reader account.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const requestRenewal = async (record, loan) => {
    setBusyLoan(loan.id); setMessage(''); setError('');
    try {
      await apiRequest('/api/reader/portal/renewal-requests', {
        method: 'POST',
        body: { reader_id: record.reader_id, loan_id: loan.id },
      });
      setMessage('Renewal request sent. Your library team will review it.');
      await refresh();
    } catch (err) { setError(err.message || 'Could not submit your renewal request.'); }
    finally { setBusyLoan(''); }
  };

  const reserveBook = async (book) => {
    setBusyLoan(book.book_id); setMessage(''); setError('');
    try {
      const result = await apiRequest('/api/reader/portal/reservations', { method: 'POST', body: { reader_id: book.reader_id, book_id: book.book_id } });
      setMessage(result.data.status === 'ready' ? 'A copy is ready for collection. Please collect it within 72 hours.' : 'Reservation added to the waiting queue.');
      await refresh();
    } catch (err) { setError(err.message || 'Could not reserve this title.'); }
    finally { setBusyLoan(''); }
  };

  const cancelReservation = async (reservation) => {
    setBusyLoan(reservation.id); setMessage(''); setError('');
    try {
      await apiRequest('/api/reader/portal/reservations/' + reservation.id + '/cancel', { method: 'POST' });
      setMessage('Reservation cancelled.');
      await refresh();
    } catch (err) { setError(err.message || 'Could not cancel this reservation.'); }
    finally { setBusyLoan(''); }
  };

  const activeCount = records.reduce((sum, record) => sum + (record.loans || []).filter(loan => loan.status === 'active').length, 0);
  const totalLoans = records.reduce((sum, record) => sum + (record.loans || []).length, 0);

  return <main className="reader-shell">
    <header className="reader-topbar">
      <a className="reader-brand" href="/"><span className="reader-brand-mark">m.</span><span>libryvo<small>READER SPACE</small></span></a>
      <div className="reader-account"><span>{user?.email}</span><button onClick={onSignOut}><LogOut size={16}/> Sign out</button></div>
    </header>
    <section className="reader-welcome">
      <div><span className="reader-eyebrow"><ShieldCheck size={14}/> SECURE READER ACCOUNT</span><h1>Your reading,<br/><em>all in one place.</em></h1><p>See your borrowed books, keep track of due dates and ask your library to renew a loan.</p></div>
      <div className="reader-stats"><div><strong>{records.length}</strong><span>Libraries</span></div><div><strong>{activeCount}</strong><span>Active loans</span></div><div><strong>{totalLoans}</strong><span>Total loans</span></div></div>
    </section>
    {error && <div className="reader-alert reader-alert--error" role="alert">{error}</div>}
    {message && <div className="reader-alert" role="status"><CheckCircle2 size={17}/>{message}</div>}
    <div className="reader-section-heading"><div><span className="reader-eyebrow">YOUR MEMBERSHIP</span><h2>Library activity</h2></div><button className="reader-refresh" onClick={refresh} disabled={loading}><RefreshCw size={15}/> Refresh</button></div>
    {loading ? <div className="reader-empty">Loading your library records…</div> : records.length === 0 ? <div className="reader-empty"><BookOpen size={30}/><strong>No linked library membership yet</strong><span>Ask your librarian to register your verified email address on your reader profile. Then refresh this page.</span></div> :
      records.map(record => <section className="reader-library" key={record.reader_id}>
        <div className="reader-library-heading"><div><span className="reader-eyebrow">MEMBER AT</span><h3>{record.library_name}</h3><p>{record.library_location || 'Library member'} · {record.reader_type}</p></div><span className="reader-member-status">{record.reader_status}</span></div>
        <div className="reader-loans">
          {(record.loans || []).map(loan => {
            const overdue = loan.status === 'active' && new Date(loan.due_at).getTime() < Date.now();
            return <article className="reader-loan" key={loan.id}>
              <div className="reader-book-icon"><BookOpen size={21}/></div>
              <div className="reader-book-info"><strong>{loan.book_title}</strong><span>{loan.book_author || 'Author not listed'} · {loan.barcode || 'No barcode'}</span><small>{loan.status === 'returned' ? `Returned ${new Date(loan.returned_at).toLocaleDateString()}` : `Due ${new Date(loan.due_at).toLocaleDateString()}`}</small></div>
              <div className={`reader-loan-state ${loan.status === 'returned' ? 'is-returned' : overdue ? 'is-overdue' : 'is-active'}`}>{loan.status === 'returned' ? 'Returned' : overdue ? 'Overdue' : 'On loan'}</div>
              {loan.status === 'active' && <button className="reader-renew" disabled={Boolean(busyLoan) || loan.pending_renewal_request} onClick={() => requestRenewal(record, loan)}>{loan.pending_renewal_request ? <><Clock3 size={14}/> Pending review</> : busyLoan === loan.id ? 'Sending…' : <><CalendarClock size={14}/> Request renewal</>}</button>}
            </article>;
          })}
          {!record.loans?.length && <div className="reader-no-loans">No borrowing history has been recorded yet.</div>}
        </div>
      </section>)
    }
    <section className="reader-library reader-reservations-section">
      <div className="reader-library-heading"><div><span className="reader-eyebrow">DISCOVER & RESERVE</span><h3>Library catalogue</h3><p>Reserve a title from a library where you are registered.</p></div><span className="reader-member-status">{catalogue.length} titles</span></div>
      <div className="reader-loans">
        {catalogue.map(book => <article className="reader-loan" key={book.library_id + '-' + book.book_id}>
          <div className="reader-book-icon"><BookOpen size={21}/></div>
          <div className="reader-book-info"><strong>{book.title}</strong><span>{book.author || 'Author not listed'} · {book.library_name}</span><small>{book.available_copies} of {book.total_copies} copies available</small></div>
          {book.has_active_reservation ? <span className="reader-loan-state is-active">Already requested</span> : <button className="reader-renew" disabled={Boolean(busyLoan) || book.total_copies === 0} onClick={() => reserveBook(book)}>{busyLoan === book.book_id ? 'Sending…' : <><Bookmark size={14}/> Reserve title</>}</button>}
        </article>)}
        {!catalogue.length && <div className="reader-no-loans">No catalogue is linked to this verified reader email yet.</div>}
      </div>
    </section>
    <section className="reader-library">
      <div className="reader-library-heading"><div><span className="reader-eyebrow">YOUR REQUESTS</span><h3>Reservations & holds</h3><p>A ready hold is kept for 72 hours.</p></div><span className="reader-member-status">{reservations.length} requests</span></div>
      <div className="reader-loans">
        {reservations.map(reservation => <article className="reader-loan" key={reservation.id}>
          <div className="reader-book-icon"><Bookmark size={21}/></div>
          <div className="reader-book-info"><strong>{reservation.book_title}</strong><span>{reservation.library_name}</span><small>{reservation.status === 'ready' && reservation.hold_expires_at ? 'Collect by ' + new Date(reservation.hold_expires_at).toLocaleString() : 'Requested ' + new Date(reservation.created_at).toLocaleDateString()}</small></div>
          <span className={'reader-loan-state ' + (reservation.status === 'ready' ? 'is-active' : reservation.status === 'queued' ? 'is-overdue' : 'is-returned')}>{reservation.status === 'ready' ? 'Ready for collection' : reservation.status === 'queued' ? 'Waiting in queue' : reservation.status}</span>
          {['queued', 'ready'].includes(reservation.status) && <button className="reader-renew" disabled={Boolean(busyLoan)} onClick={() => cancelReservation(reservation)}><X size={14}/> Cancel</button>}
        </article>)}
        {!reservations.length && <div className="reader-no-loans">You have no reservations yet.</div>}
      </div>
    </section>
    <footer className="reader-footer"><span>© 2026 Libryvo</span><span>Only your verified email-linked reader records are shown.</span></footer>
  </main>;
}
