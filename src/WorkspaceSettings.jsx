import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Check, Copy, Mail, ShieldCheck, Users, BookOpen, Settings2, X } from 'lucide-react';
import { apiRequest } from './api.js';

const libraryTypes = [
  ['school', 'School library'], ['university', 'University library'], ['public', 'Public library'],
  ['community', 'Community library'], ['church', 'Church library'], ['private', 'Private library'], ['other', 'Other'],
];

export default function WorkspaceSettings({ library, user, notify }) {
  const [settings, setSettings] = useState(null);
  const [profile, setProfile] = useState({ name: '', library_type: 'school', location: '', contact_email: '' });
  const [policy, setPolicy] = useState({ loan_period_days: 14, max_active_loans: 5, allow_renewals: true });
  const [staff, setStaff] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [role, setRole] = useState('staff');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteLink, setInviteLink] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('profile');
  const canManage = ['owner', 'admin'].includes(settings?.role);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const settingsResult = await apiRequest('/api/libraries/' + library.id + '/settings');
      const data = settingsResult.settings;
      const staffResult = ['owner', 'admin'].includes(settingsResult.role)
        ? await apiRequest('/api/libraries/' + library.id + '/staff')
        : { members: [], invitations: [] };
      setSettings({ ...data, role: settingsResult.role });
      setProfile({
        name: data.name || '',
        library_type: data.library_type || 'school',
        location: data.location || '',
        contact_email: data.contact_email || '',
      });
      setPolicy({
        loan_period_days: data.loan_period_days || 14,
        max_active_loans: data.max_active_loans || 5,
        allow_renewals: data.allow_renewals !== false,
      });
      setStaff(staffResult.members || []);
      setInvitations(staffResult.invitations || []);
    } catch (err) {
      setError(err.message || 'Could not load workspace settings.');
    } finally { setLoading(false); }
  }, [library.id]);

  useEffect(() => { refresh(); }, [refresh]);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const result = await apiRequest('/api/libraries/' + library.id + '/settings', {
        method: 'PATCH', body: { profile, policy },
      });
      setSettings(current => ({ ...current, ...result.settings }));
      notify('Library profile and borrowing policy saved.');
    } catch (err) { setError(err.message || 'Could not save settings.'); }
    finally { setSaving(false); }
  };

  const invite = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const result = await apiRequest('/api/libraries/' + library.id + '/staff/invitations', {
        method: 'POST', body: { email: inviteEmail.trim(), role },
      });
      const link = window.location.origin + '/?staffInvite=' + result.token;
      setInviteLink(link);
      setInviteEmail('');
      notify('Invitation created. Copy the secure link and send it to the staff member.');
      await refresh();
    } catch (err) { setError(err.message || 'Could not create staff invitation.'); }
    finally { setSaving(false); }
  };

  const copyInvite = async () => {
    try { await navigator.clipboard.writeText(inviteLink); notify('Invitation link copied.'); }
    catch { setError('Copy was blocked by your browser. Select and copy the invitation link manually.'); }
  };

  const changeRole = async (member, nextRole) => {
    try {
      await apiRequest('/api/libraries/' + library.id + '/staff/' + member.id, { method: 'PATCH', body: { role: nextRole } });
      notify('Staff role updated.');
      await refresh();
    } catch (err) { setError(err.message || 'Could not update this role.'); }
  };

  const removeStaff = async (member) => {
    if (!window.confirm('Remove ' + member.full_name + ' from this library workspace?')) return;
    try {
      await apiRequest('/api/libraries/' + library.id + '/staff/' + member.id, { method: 'DELETE' });
      notify('Staff access removed.');
      await refresh();
    } catch (err) { setError(err.message || 'Could not remove this staff member.'); }
  };

  const revokeInvite = async (invitation) => {
    try {
      await apiRequest('/api/libraries/' + library.id + '/staff/invitations/' + invitation.id, { method: 'DELETE' });
      notify('Invitation revoked.');
      await refresh();
    } catch (err) { setError(err.message || 'Could not revoke invitation.'); }
  };

  return <div className="workspace-settings">
    <div className="settings-tabs" role="tablist" aria-label="Workspace settings">
      <button className={tab === 'profile' ? 'settings-tab settings-tab--active' : 'settings-tab'} onClick={() => setTab('profile')}><Settings2 size={15}/> Profile & policy</button>
      <button className={tab === 'staff' ? 'settings-tab settings-tab--active' : 'settings-tab'} onClick={() => setTab('staff')}><Users size={15}/> Staff & access</button>
      <button className={tab === 'security' ? 'settings-tab settings-tab--active' : 'settings-tab'} onClick={() => setTab('security')}><ShieldCheck size={15}/> Security</button>
    </div>
    {error && <div className="auth-error" role="alert">{error}</div>}
    {loading ? <div className="panel settings-panel"><div className="empty-state">Loading your saved workspace settings…</div></div> : <>
      {tab === 'profile' && <form className="workspace-settings-grid" onSubmit={save}>
        <section className="panel settings-panel">
          <div className="panel-heading"><div><h3>Library profile</h3><p>These details identify your library across Mctaba.</p></div><BookOpen size={21} className="muted-icon"/></div>
          <div className="settings-fields">
            <label>Library name<input required minLength="2" maxLength="180" value={profile.name} onChange={e => setProfile({ ...profile, name: e.target.value })}/></label>
            <label>Library type<select value={profile.library_type} onChange={e => setProfile({ ...profile, library_type: e.target.value })}>{libraryTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label>Contact email<input type="email" value={profile.contact_email} onChange={e => setProfile({ ...profile, contact_email: e.target.value })} placeholder="library@example.com"/></label>
            <label>Location<input maxLength="180" value={profile.location} onChange={e => setProfile({ ...profile, location: e.target.value })} placeholder="Town, County, Kenya"/></label>
          </div>
        </section>
        <section className="panel settings-panel">
          <div className="panel-heading"><div><h3>Borrowing policy</h3><p>Defaults used by your circulation team.</p></div><BookOpen size={21} className="muted-icon"/></div>
          <div className="settings-fields">
            <label>Standard loan period (days)<input type="number" min="1" max="90" required value={policy.loan_period_days} onChange={e => setPolicy({ ...policy, loan_period_days: Number(e.target.value) })}/><small>Maximum permitted loan duration: 90 days.</small></label>
            <label>Maximum active loans per reader<input type="number" min="1" max="50" required value={policy.max_active_loans} onChange={e => setPolicy({ ...policy, max_active_loans: Number(e.target.value) })}/><small>Prevents one reader from holding too many books at once.</small></label>
            <label className="settings-toggle"><span><strong>Allow loan renewals</strong><small>Readers may request an extension through their portal.</small></span><input type="checkbox" checked={policy.allow_renewals} onChange={e => setPolicy({ ...policy, allow_renewals: e.target.checked })}/></label>
          </div>
          <div className="settings-actions"><button className="button button--primary" type="submit" disabled={saving || !canManage}>{saving ? 'Saving…' : 'Save workspace settings'}</button>{!canManage && <span className="muted-copy">Only owners and administrators can edit these settings.</span>}</div>
        </section>
      </form>}
      {tab === 'staff' && <div className="workspace-settings-grid">
        <section className="panel settings-panel">
          <div className="panel-heading"><div><h3>Invite a staff member</h3><p>Invite by email. They must sign in with that verified Supabase email to accept.</p></div><Mail size={21} className="muted-icon"/></div>
          {canManage ? <form className="staff-invite-form" onSubmit={invite}>
            <label>Email address<input type="email" required value={inviteEmail} onChange={e => setInviteEmail(e.target.value)} placeholder="colleague@example.com"/></label>
            <label>Workspace role<select value={role} onChange={e => setRole(e.target.value)}><option value="librarian">Librarian</option><option value="staff">Staff</option></select></label>
            <button className="button button--primary" type="submit" disabled={saving || !inviteEmail.trim()}>{saving ? 'Creating…' : 'Create invitation'} <ArrowRight size={15}/></button>
          </form> : <p className="muted-copy">Only owners and administrators can invite or manage staff.</p>}
          {inviteLink && <div className="invite-link-card"><div><strong>Invitation link ready</strong><span>Share this link with {inviteEmail || 'the invited person'}. It expires after seven days and can be used once.</span><input readOnly value={inviteLink}/></div><button className="button button--secondary" onClick={copyInvite}><Copy size={14}/> Copy link</button></div>}
          <div className="staff-list-heading"><strong>Pending invitations</strong><span>{invitations.filter(item => !item.accepted_at && !item.revoked_at && new Date(item.expires_at) > new Date()).length} active</span></div>
          {invitations.length ? invitations.map(item => <div className="staff-row" key={item.id}><div className="staff-avatar"><Mail size={15}/></div><div className="staff-row-copy"><strong>{item.email}</strong><span>{item.role} · expires {new Date(item.expires_at).toLocaleDateString()}</span></div><span className="staff-state">{item.accepted_at ? 'Accepted' : item.revoked_at ? 'Revoked' : new Date(item.expires_at) <= new Date() ? 'Expired' : 'Pending'}</span>{canManage && !item.accepted_at && !item.revoked_at && <button className="text-link" onClick={() => revokeInvite(item)}>Revoke</button>}</div>) : <p className="muted-copy">No invitations have been created yet.</p>}
        </section>
        <section className="panel settings-panel">
          <div className="panel-heading"><div><h3>Workspace members</h3><p>Active access to {library.name}.</p></div><Users size={21} className="muted-icon"/></div>
          {staff.map(member => <div className="staff-row" key={member.id}><div className="staff-avatar">{(member.full_name || member.email || 'M').slice(0,1).toUpperCase()}</div><div className="staff-row-copy"><strong>{member.full_name}</strong><span>{member.email}</span></div>{member.role === 'owner' ? <span className="staff-state staff-state--owner">Owner</span> : canManage ? <select aria-label={'Role for ' + member.full_name} value={member.role} onChange={e => changeRole(member, e.target.value)} disabled={settings.role === 'admin' && member.role === 'admin'}><option value="admin">Admin</option><option value="librarian">Librarian</option><option value="staff">Staff</option></select> : <span className="staff-state">{member.role}</span>}{canManage && member.role !== 'owner' && !(settings.role === 'admin' && member.role === 'admin') && <button className="text-link staff-remove" onClick={() => removeStaff(member)}>Remove</button>}</div>)}
        </section>
      </div>}
      {tab === 'security' && <section className="panel settings-panel security-settings">
        <div className="panel-heading"><div><h3>Security & access boundaries</h3><p>Mctaba protects each library as a separate tenant.</p></div><ShieldCheck size={22} className="muted-icon"/></div>
        <div className="security-check"><Check size={17}/><div><strong>Supabase-authenticated sessions</strong><span>API requests require a valid Supabase access token.</span></div></div>
        <div className="security-check"><Check size={17}/><div><strong>Library-scoped permissions</strong><span>Staff roles are checked against the selected library on every protected operation.</span></div></div>
        <div className="security-check"><Check size={17}/><div><strong>Verified-email invitations</strong><span>Invitation links are single-use, expire after seven days and only work for the invited verified email.</span></div></div>
        <div className="security-check"><Check size={17}/><div><strong>Audit trail</strong><span>Settings changes, staff invitations, role changes and removals are recorded.</span></div></div>
        <p className="muted-copy">Signed in as {user?.email || 'your account'} · Current role: {settings?.role || 'unknown'}</p>
      </section>}
    </>}
  </div>;
}
