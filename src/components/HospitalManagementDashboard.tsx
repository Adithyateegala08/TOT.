import { useEffect, useState } from 'react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
} from 'firebase/auth';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarCheck,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Lock,
  MailCheck,
  RotateCcw,
  ShieldCheck,
  Ticket,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
} from 'lucide-react';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import {
  auth,
  BOOTSTRAP_RECEPTION_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  buildPortalUrl,
  getExpectedDeskPassword,
  RECEPTION_ACCESS_ID,
  RECEPTION_DESK_NUMBERS,
} from '../lib/portalRouting';
import {
  addManagementMember,
  allotReceptionRequest,
  rejectReceptionRequest,
  removeManagementMember,
  removeReceptionMailId,
  resetReceptionDeskPassword,
  updateAllottedReceptionDesk,
  updateReceptionDeskPassword,
} from '../services/hospitalService';
import {
  AllottedReception,
  Booking,
  Doctor,
  DoctorAttendanceStatus,
  DoctorSlot,
  ManagementMember,
  ReceptionDeskSecret,
  ReceptionRequest,
  UserProfile,
} from '../types/hospital';
import { WaitingAnalyzer } from './WaitingAnalyzer';

interface HospitalManagementDashboardProps {
  doctors: Doctor[];
  slotsByDoctor: Record<string, DoctorSlot[]>;
  currentUserEmail: string;
  isPrimaryReception: boolean;
  onAccessReceptionDesk: (deskNumber: string) => void;
  onSelectDoctorForDesk?: (doctorId: string, deskNumber: string) => void;
  onOpenPatientPortal?: () => void;
  onOpenTokens?: () => void;
}

export function HospitalManagementDashboard({
  doctors,
  slotsByDoctor,
  currentUserEmail,
  isPrimaryReception,
  onAccessReceptionDesk,
  onSelectDoctorForDesk,
  onOpenPatientPortal,
  onOpenTokens,
}: HospitalManagementDashboardProps) {
  const [receptionRequests, setReceptionRequests] = useState<ReceptionRequest[]>([]);
  const [allottedReceptions, setAllottedReceptions] = useState<AllottedReception[]>([]);
  const [managementMembers, setManagementMembers] = useState<ManagementMember[]>([]);
  const [deskSecrets, setDeskSecrets] = useState<ReceptionDeskSecret[]>([]);
  const [registeredUsers, setRegisteredUsers] = useState<UserProfile[]>([]);
  const [allBookings, setAllBookings] = useState<Booking[]>([]);

  const [requestDeskSelections, setRequestDeskSelections] = useState<Record<string, string>>({});
  const [allottedDeskEdits, setAllottedDeskEdits] = useState<Record<string, string>>({});
  const [directUserDeskSelections, setDirectUserDeskSelections] = useState<Record<string, string>>({});
  const [editingPasswordDesk, setEditingPasswordDesk] = useState<string | null>(null);
  const [passwordDrafts, setPasswordDrafts] = useState<Record<string, string>>({});
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});
  const [userSearch, setUserSearch] = useState('');
  const [mgmtSearch, setMgmtSearch] = useState('');
  const [customDeskId, setCustomDeskId] = useState('103');
  const [customDeskPassword, setCustomDeskPassword] = useState('');
  const [currentAccountPwd, setCurrentAccountPwd] = useState('');
  const [newAccountPwd, setNewAccountPwd] = useState('');
  const [confirmAccountPwd, setConfirmAccountPwd] = useState('');
  const [accountPwdError, setAccountPwdError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const reqUnsub = onSnapshot(
      collection(db, 'receptionRequests'),
      (snap) => {
        setReceptionRequests(snap.docs.map((d) => d.data() as ReceptionRequest));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'receptionRequests')
    );

    const allotUnsub = onSnapshot(
      collection(db, 'allottedReceptions'),
      (snap) => {
        setAllottedReceptions(snap.docs.map((d) => d.data() as AllottedReception));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'allottedReceptions')
    );

    const usersUnsub = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        setRegisteredUsers(snap.docs.map((d) => d.data() as UserProfile));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'users')
    );

    const mgmtUnsub = onSnapshot(
      collection(db, 'managementMembers'),
      (snap) => {
        setManagementMembers(snap.docs.map((d) => d.data() as ManagementMember));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'managementMembers')
    );

    const deskSecretsUnsub = onSnapshot(
      collection(db, 'receptionDeskSecrets'),
      (snap) => {
        setDeskSecrets(snap.docs.map((d) => d.data() as ReceptionDeskSecret));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'receptionDeskSecrets')
    );

    const bookingsUnsub = onSnapshot(
      query(collection(db, 'bookings'), orderBy('slotNumber', 'asc')),
      (snap) => {
        setAllBookings(snap.docs.map((d) => d.data() as Booking));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'bookings')
    );

    return () => {
      reqUnsub();
      allotUnsub();
      usersUnsub();
      mgmtUnsub();
      deskSecretsUnsub();
      bookingsUnsub();
    };
  }, []);

  async function runAction(label: string, fn: () => Promise<void>) {
    setBusy(true);
    setToast(null);
    try {
      await fn();
      setToast(label);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Action failed. Please try again.';
      setToast(msg);
    } finally {
      setBusy(false);
    }
  }

  const deskSecretMap = new Map<string, ReceptionDeskSecret>(
    deskSecrets.map((item) => [item.deskNumber, item])
  );

  function getLiveDeskPassword(deskNum: string): string {
    return deskSecretMap.get(deskNum)?.password || getExpectedDeskPassword(deskNum);
  }

  function hasCustomDeskPassword(deskNum: string): boolean {
    return deskSecretMap.has(deskNum);
  }

  const pendingRequests = receptionRequests.filter((r) => r.status === 'pending');
  const rejectedRequests = receptionRequests.filter((r) => r.status === 'rejected');
  const activeAllotted = allottedReceptions.filter((a) => a.active);
  const allottedUidSet = new Set(activeAllotted.map((a) => a.uid));
  const activeManagementMembers = managementMembers
    .filter((m) => m.active)
    .sort((a, b) => a.email.localeCompare(b.email));
  const managementUidSet = new Set(activeManagementMembers.map((m) => m.uid));

  const unallottedUsers = registeredUsers
    .filter((u) => {
      if (u.email === BOOTSTRAP_RECEPTION_EMAIL) return false;
      if (allottedUidSet.has(u.uid)) return false;
      const term = userSearch.trim().toLowerCase();
      if (!term) return true;
      return (
        u.email.toLowerCase().includes(term) ||
        u.displayName.toLowerCase().includes(term)
      );
    })
    .sort((a, b) => a.email.localeCompare(b.email));

  const candidateManagementUsers = registeredUsers
    .filter((u) => {
      if (u.email === BOOTSTRAP_RECEPTION_EMAIL) return false;
      if (managementUidSet.has(u.uid)) return false;
      const term = mgmtSearch.trim().toLowerCase();
      if (!term) return true;
      return (
        u.email.toLowerCase().includes(term) ||
        u.displayName.toLowerCase().includes(term)
      );
    })
    .sort((a, b) => a.email.localeCompare(b.email));

  const allDeskNumbers = Array.from(
    new Set([
      ...RECEPTION_DESK_NUMBERS,
      ...activeAllotted.map((a) => a.deskNumber || RECEPTION_ACCESS_ID),
      ...deskSecrets.map((s) => s.deskNumber),
    ])
  );

  const hasPasswordProvider = Boolean(
    auth.currentUser?.providerData.some((p) => p.providerId === 'password')
  );

  async function handleUpdateOwnAccountPassword(e: React.FormEvent) {
    e.preventDefault();
    const activeUser = auth.currentUser;
    if (!activeUser || !activeUser.email) return;
    if (newAccountPwd.length < 6) {
      setAccountPwdError('New login password must be at least 6 characters.');
      return;
    }
    if (newAccountPwd !== confirmAccountPwd) {
      setAccountPwdError('New password and confirmation do not match.');
      return;
    }
    setAccountPwdError(null);
    setBusy(true);
    setToast(null);
    try {
      try {
        await updatePassword(activeUser, newAccountPwd);
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code || '';
        if (code === 'auth/requires-recent-login') {
          if (!currentAccountPwd) {
            setAccountPwdError('Enter your current account password to confirm this change.');
            return;
          }
          const cred = EmailAuthProvider.credential(activeUser.email, currentAccountPwd);
          await reauthenticateWithCredential(activeUser, cred);
          await updatePassword(activeUser, newAccountPwd);
        } else {
          throw err;
        }
      }
      setCurrentAccountPwd('');
      setNewAccountPwd('');
      setConfirmAccountPwd('');
      setToast('Updated your Management login password.');
    } catch (err) {
      setAccountPwdError(
        err instanceof Error ? err.message : 'Unable to update login password.'
      );
    } finally {
      setBusy(false);
    }
  }

  const unavailableDoctorsCount = doctors.filter((d) => !d.isAvailable).length;
  const activeBookingsCount = allBookings.filter(
    (b) => b.status === 'booked' || b.status === 'arrived' || b.status === 'in_consultation'
  ).length;

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center shrink-0">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <p className="text-xs font-semibold text-blue-700 mb-0.5">
              Hospital Management Desk · Exclusive Command Center
            </p>
            <h2 className="font-display text-2xl font-bold text-slate-900">
              Hospital Management &amp; Reception Desk Allocation
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-1">
              Signed in as{' '}
              <strong className="font-mono-tabular text-slate-900">{currentUserEmail}</strong>. Accept or deny staff requests, allocate email IDs to Reception Desks 100 / 101 / 102, and open any Reception Desk directly.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenPatientPortal && (
            <button
              type="button"
              onClick={onOpenPatientPortal}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <CalendarCheck className="w-3.5 h-3.5 text-blue-700" />
              <span>Patient Portal</span>
            </button>
          )}
          {onOpenTokens && (
            <button
              type="button"
              onClick={onOpenTokens}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs font-semibold hover:bg-blue-100 inline-flex items-center gap-1.5"
            >
              <Ticket className="w-3.5 h-3.5" />
              <span>My Tokens</span>
            </button>
          )}
          {RECEPTION_DESK_NUMBERS.map((deskNum) => (
            <button
              key={deskNum}
              type="button"
              onClick={() => onAccessReceptionDesk(deskNum)}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 inline-flex items-center gap-1.5"
            >
              <span>Access Desk {deskNum}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ))}
        </div>
      </div>

      {toast && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 font-medium">
          {toast}
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500">Reception Desks</p>
          <p className="font-display text-2xl font-bold text-slate-900 mt-1 font-mono-tabular">
            {allDeskNumbers.length} Active
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Desks 100, 101, 102+</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500">Reception Waiting List</p>
          <p className="font-display text-2xl font-bold text-amber-700 mt-1 font-mono-tabular">
            {pendingRequests.length}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Password verified · Ready to allot</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500">Allocated Staff Emails</p>
          <p className="font-display text-2xl font-bold text-emerald-700 mt-1 font-mono-tabular">
            {activeAllotted.length}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Active across desks</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500">Doctors / Active Queue</p>
          <p className="font-display text-2xl font-bold text-blue-700 mt-1 font-mono-tabular">
            {doctors.length - unavailableDoctorsCount}/{doctors.length} Open
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {unavailableDoctorsCount > 0
              ? `${unavailableDoctorsCount} unavailable (today's slots closed)`
              : `${activeBookingsCount} active patient tokens`}
          </p>
        </div>
      </div>

      {/* 1. Reception Desks Hub (Manage & Change Passwords + Direct Access) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-start gap-3">
            <KeyRound className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="font-display text-lg font-bold text-slate-900">
                Reception Desks &amp; Desk Passwords (Change Any Desk Password)
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                View or change the entry password for Desks 100, 101, 102, or custom desks. Updated passwords apply immediately for both Waiting List applications and Reception Desk login.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              aria-label="Custom desk number"
              type="text"
              maxLength={20}
              value={customDeskId}
              onChange={(e) => setCustomDeskId(e.target.value)}
              placeholder="Desk 103"
              className="w-24 min-h-[38px] px-2.5 py-1 rounded-xl border border-slate-300 text-xs font-mono-tabular"
            />
            <input
              aria-label="Custom desk password"
              type="text"
              maxLength={64}
              value={customDeskPassword}
              onChange={(e) => setCustomDeskPassword(e.target.value)}
              placeholder="Password (opt.)"
              className="w-32 min-h-[38px] px-2.5 py-1 rounded-xl border border-slate-300 text-xs font-mono-tabular"
            />
            {customDeskPassword.trim().length >= 3 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const clean = customDeskId.trim().replace(/[^a-zA-Z0-9_-]/g, '') || '103';
                  const pwd = customDeskPassword.trim();
                  void runAction(`Saved password for Desk ${clean}.`, async () => {
                    await updateReceptionDeskPassword({
                      deskNumber: clean,
                      newPassword: pwd,
                      updatedBy: currentUserEmail,
                    });
                    setCustomDeskPassword('');
                  });
                }}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Save Desk</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const clean = customDeskId.trim().replace(/[^a-zA-Z0-9_-]/g, '') || '103';
                onAccessReceptionDesk(clean);
              }}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs font-semibold hover:bg-blue-100 inline-flex items-center gap-1.5"
            >
              <span>Open Desk {customDeskId || '103'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {allDeskNumbers.map((deskNum) => {
            const deskStaff = activeAllotted.filter(
              (a) => (a.deskNumber || RECEPTION_ACCESS_ID) === deskNum
            );
            const deskPwd = getLiveDeskPassword(deskNum);
            const isCustom = hasCustomDeskPassword(deskNum);
            const isPwdVisible = Boolean(visiblePasswords[deskNum]);
            const isEditingPwd = editingPasswordDesk === deskNum;
            const pwdDraft = passwordDrafts[deskNum] ?? deskPwd;

            return (
              <div
                key={deskNum}
                className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-base font-bold text-slate-900 font-mono-tabular">
                      Reception Desk {deskNum}
                    </span>
                    <div className="flex items-center gap-1">
                      <span className="px-2 py-0.5 rounded-lg bg-blue-50 border border-blue-200 text-[11px] font-mono-tabular font-bold text-blue-800">
                        PW: {isPwdVisible ? deskPwd : '••••'}
                      </span>
                      <button
                        type="button"
                        aria-label={isPwdVisible ? `Hide Desk ${deskNum} password` : `Show Desk ${deskNum} password`}
                        onClick={() =>
                          setVisiblePasswords((prev) => ({
                            ...prev,
                            [deskNum]: !prev[deskNum],
                          }))
                        }
                        className="p-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                      >
                        {isPwdVisible ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isEditingPwd ? (
                    <div className="p-2.5 rounded-lg bg-white border border-blue-200 space-y-2">
                      <label
                        htmlFor={`desk-pwd-edit-${deskNum}`}
                        className="block text-[11px] font-semibold text-slate-700"
                      >
                        New Password for Desk {deskNum} (min 3 chars)
                      </label>
                      <input
                        id={`desk-pwd-edit-${deskNum}`}
                        type="text"
                        minLength={3}
                        maxLength={64}
                        value={pwdDraft}
                        onChange={(e) =>
                          setPasswordDrafts((prev) => ({
                            ...prev,
                            [deskNum]: e.target.value,
                          }))
                        }
                        placeholder="Enter new desk password"
                        className="w-full min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-mono-tabular focus:outline-none focus:border-blue-600"
                      />
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy || pwdDraft.trim().length < 3}
                          onClick={() =>
                            runAction(
                              `Updated password for Reception Desk ${deskNum}.`,
                              async () => {
                                await updateReceptionDeskPassword({
                                  deskNumber: deskNum,
                                  newPassword: pwdDraft,
                                  updatedBy: currentUserEmail,
                                });
                                setEditingPasswordDesk(null);
                              }
                            )
                          }
                          className="min-h-[30px] px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 disabled:opacity-50"
                        >
                          Save Password
                        </button>
                        {isCustom && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              runAction(
                                `Reset Desk ${deskNum} password to default (${getExpectedDeskPassword(deskNum)}).`,
                                async () => {
                                  await resetReceptionDeskPassword({ deskNumber: deskNum });
                                  setEditingPasswordDesk(null);
                                }
                              )
                            }
                            className="min-h-[30px] px-2 py-1 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-[11px] font-semibold hover:bg-amber-100 inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingPasswordDesk(null)}
                          className="min-h-[30px] px-2 py-1 rounded-lg border border-slate-200 text-slate-600 text-[11px] font-semibold hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500">
                        {isCustom ? 'Custom password active' : 'Default password active'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setPasswordDrafts((prev) => ({
                            ...prev,
                            [deskNum]: deskPwd,
                          }));
                          setEditingPasswordDesk(deskNum);
                        }}
                        className="min-h-[28px] px-2.5 py-1 rounded-lg border border-blue-200 bg-white text-blue-700 text-[11px] font-semibold hover:bg-blue-50 inline-flex items-center gap-1"
                      >
                        <KeyRound className="w-3 h-3" />
                        <span>Change Password</span>
                      </button>
                    </div>
                  )}

                  <p className="text-xs font-semibold text-slate-700">
                    Allocated Emails ({deskStaff.length}):
                  </p>
                  {deskStaff.length === 0 ? (
                    <p className="text-xs text-slate-500 italic">
                      No staff allocated yet (Management can access anytime).
                    </p>
                  ) : (
                    <ul className="space-y-1">
                      {deskStaff.map((staff) => (
                        <li
                          key={staff.uid}
                          className="text-xs font-mono-tabular text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 flex items-center justify-between gap-2"
                        >
                          <span className="truncate">{staff.email}</span>
                          <button
                            type="button"
                            disabled={busy}
                            title={`Remove ${staff.email} from Desk ${deskNum}`}
                            onClick={() =>
                              runAction(
                                `Removed Reception mail ID ${staff.email}.`,
                                () => removeReceptionMailId({ userId: staff.uid })
                              )
                            }
                            className="text-rose-700 hover:text-rose-900 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onAccessReceptionDesk(deskNum)}
                    className="flex-1 min-h-[40px] px-3 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 inline-flex items-center justify-center gap-1.5"
                  >
                    <span>Access Desk {deskNum}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(
                        buildPortalUrl(window.location.origin, 'reception', deskNum)
                      );
                      setToast(`Copied Desk ${deskNum} Reception link.`);
                    }}
                    title={`Copy Desk ${deskNum} URL`}
                    className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 inline-flex items-center gap-1"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Link</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. Accept Incoming Requests & Manage Allotted Staff Mails */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Reception Waiting List (Password Verified) */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <MailCheck className="w-5 h-5 text-amber-700" />
              <h3 className="font-display text-base font-bold text-slate-900">
                Reception Waiting List ({pendingRequests.length})
              </h3>
            </div>
            <span className="text-[11px] font-semibold text-amber-800">
              Password Verified · Allot &amp; Approve
            </span>
          </div>

          {pendingRequests.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-xl">
              Waiting list is empty. When any mail ID enters the assigned Reception Desk password, they enter the waiting list here for allotment &amp; approval.
            </p>
          ) : (
            <div className="space-y-3">
              {pendingRequests.map((req, idx) => {
                const defaultDesk =
                  req.requestedDesk && /^[a-zA-Z0-9_-]{1,20}$/.test(req.requestedDesk)
                    ? req.requestedDesk
                    : RECEPTION_DESK_NUMBERS[idx % RECEPTION_DESK_NUMBERS.length];
                const chosenDesk = requestDeskSelections[req.uid] ?? defaultDesk;
                return (
                  <div
                    key={req.uid}
                    className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {req.displayName}
                        </p>
                        <p className="text-xs font-mono-tabular text-blue-700 truncate">
                          {req.email}
                        </p>
                      </div>
                      {req.requestedDesk && (
                        <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-[11px] font-mono-tabular font-bold text-amber-900 shrink-0">
                          Requested: Desk {req.requestedDesk}
                        </span>
                      )}
                    </div>

                    {req.note && (
                      <p className="text-xs text-slate-700 p-2 rounded-lg bg-white border border-slate-200">
                        &ldquo;{req.note}&rdquo;
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <select
                        aria-label={`Allocate desk for ${req.email}`}
                        value={chosenDesk}
                        onChange={(e) =>
                          setRequestDeskSelections((prev) => ({
                            ...prev,
                            [req.uid]: e.target.value,
                          }))
                        }
                        className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular"
                      >
                        {RECEPTION_DESK_NUMBERS.map((d) => (
                          <option key={d} value={d}>
                            Desk {d} (PW: {getLiveDeskPassword(d)})
                          </option>
                        ))}
                        {!RECEPTION_DESK_NUMBERS.includes(
                          chosenDesk as (typeof RECEPTION_DESK_NUMBERS)[number]
                        ) && <option value={chosenDesk}>Desk {chosenDesk}</option>}
                      </select>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            `Accepted ${req.email} and allocated to Desk ${chosenDesk} (Password: ${getLiveDeskPassword(chosenDesk)}).`,
                            () =>
                              allotReceptionRequest({
                                request: req,
                                deskNumber: chosenDesk,
                                primaryEmail: currentUserEmail,
                              })
                          )
                        }
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>Allot Desk &amp; Approve</span>
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            `Denied Reception Desk request from ${req.email}.`,
                            () =>
                              rejectReceptionRequest({
                                requestUid: req.uid,
                                primaryEmail: currentUserEmail,
                              })
                          )
                        }
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 inline-flex items-center gap-1"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        <span>Deny</span>
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            `Removed ${req.email} from the Reception Waiting List.`,
                            () => removeReceptionMailId({ userId: req.uid })
                          )
                        }
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {rejectedRequests.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <p className="text-[11px] font-semibold text-slate-500">
                Denied Mail IDs ({rejectedRequests.length})
              </p>
              <div className="space-y-2">
                {rejectedRequests.map((req) => (
                  <div
                    key={req.uid}
                    className="p-2.5 rounded-xl bg-rose-50/50 border border-rose-200 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {req.displayName}
                      </p>
                      <p className="text-[11px] font-mono-tabular text-rose-800 truncate">
                        {req.email}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            `Approved ${req.email} to Desk ${req.requestedDesk || '100'}.`,
                            () =>
                              allotReceptionRequest({
                                request: req,
                                deskNumber: req.requestedDesk || '100',
                                primaryEmail: currentUserEmail,
                              })
                          )
                        }
                        className="min-h-[30px] px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            `Removed denied mail ID ${req.email}.`,
                            () => removeReceptionMailId({ userId: req.uid })
                          )
                        }
                        className="min-h-[30px] px-2.5 py-1 rounded-lg border border-rose-200 bg-white text-rose-700 text-[11px] font-semibold hover:bg-rose-100 inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Remove Mail ID</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Allotted Staff Emails */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-700" />
              <h3 className="font-display text-base font-bold text-slate-900">
                Allocated Reception Emails ({activeAllotted.length})
              </h3>
            </div>
            <span className="text-[11px] font-semibold text-emerald-700">
              Manage Desks &amp; Remove Mail IDs
            </span>
          </div>

          {activeAllotted.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-xl">
              No external staff emails allocated yet. Accept incoming requests or allocate any registered email below.
            </p>
          ) : (
            <div className="space-y-3">
              {activeAllotted.map((allotted) => {
                const currentDesk = allotted.deskNumber || RECEPTION_ACCESS_ID;
                const editedDesk = allottedDeskEdits[allotted.uid] ?? currentDesk;
                return (
                  <div
                    key={allotted.uid}
                    className="p-3.5 rounded-xl bg-emerald-50/40 border border-emerald-200 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {allotted.displayName}
                        </p>
                        <p className="text-xs font-mono-tabular text-emerald-800 truncate">
                          {allotted.email}
                        </p>
                      </div>
                      <span className="px-2 py-0.5 rounded-lg bg-blue-50 border border-blue-200 font-mono-tabular text-[11px] font-bold text-blue-800 shrink-0">
                        Desk {currentDesk}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label={`Change desk for ${allotted.email}`}
                        value={editedDesk}
                        onChange={(e) =>
                          setAllottedDeskEdits((prev) => ({
                            ...prev,
                            [allotted.uid]: e.target.value,
                          }))
                        }
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular"
                      >
                        {RECEPTION_DESK_NUMBERS.map((d) => (
                          <option key={d} value={d}>
                            Desk {d}
                          </option>
                        ))}
                        {!RECEPTION_DESK_NUMBERS.includes(
                          editedDesk as (typeof RECEPTION_DESK_NUMBERS)[number]
                        ) && <option value={editedDesk}>Desk {editedDesk}</option>}
                      </select>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            `Updated ${allotted.email} to Desk ${editedDesk}.`,
                            () =>
                              updateAllottedReceptionDesk({
                                userId: allotted.uid,
                                deskNumber: editedDesk,
                                primaryEmail: currentUserEmail,
                              })
                          )
                        }
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 text-blue-800 text-xs font-semibold hover:bg-blue-100"
                      >
                        Update Desk
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(
                            buildPortalUrl(window.location.origin, 'reception', currentDesk)
                          );
                          setToast(`Copied Desk ${currentDesk} link for ${allotted.email}.`);
                        }}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy Link</span>
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            `Removed Reception mail ID ${allotted.email} and revoked desk access.`,
                            () => removeReceptionMailId({ userId: allotted.uid })
                          )
                        }
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove Mail ID</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 3. Direct Mail-to-Desk Allocator (Allocate Any Registered Email Directly) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-start gap-2.5">
            <Users className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">
                Allocate Registered Mail IDs Directly to Reception Desks (100 · 101 · 102)
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Select any signed-in email account and allocate them directly to Desk 100, Desk 101, or Desk 102.
              </p>
            </div>
          </div>
          <input
            type="search"
            value={userSearch}
            onChange={(e) => setUserSearch(e.target.value)}
            placeholder="Search signed-in email..."
            className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs sm:text-sm"
          />
        </div>

        {unallottedUsers.length === 0 ? (
          <p className="text-xs text-slate-500 py-3 text-center">
            No additional signed-in email accounts match your filter. Once another user signs in with their email or Google account, you can allocate them to Desk 100, 101, or 102 here.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {unallottedUsers.slice(0, 12).map((u, idx) => {
              const defaultDesk = RECEPTION_DESK_NUMBERS[idx % RECEPTION_DESK_NUMBERS.length];
              const chosenDesk = directUserDeskSelections[u.uid] ?? defaultDesk;
              return (
                <div
                  key={u.uid}
                  className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">{u.displayName}</p>
                    <p className="text-xs font-mono-tabular text-blue-700 truncate">{u.email}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={`Select desk for ${u.email}`}
                      value={chosenDesk}
                      onChange={(e) =>
                        setDirectUserDeskSelections((prev) => ({
                          ...prev,
                          [u.uid]: e.target.value,
                        }))
                      }
                      className="flex-1 min-h-[34px] px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular"
                    >
                      {RECEPTION_DESK_NUMBERS.map((d) => (
                        <option key={d} value={d}>
                          Desk {d} (PW {getLiveDeskPassword(d)})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        runAction(
                          `Allocated ${u.email} directly to Reception Desk ${chosenDesk}.`,
                          () =>
                            allotReceptionRequest({
                              request: {
                                uid: u.uid,
                                email: u.email,
                                displayName: u.displayName,
                              },
                              deskNumber: chosenDesk,
                              primaryEmail: currentUserEmail,
                            })
                        )
                      }
                      className="min-h-[34px] px-3 py-1 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 inline-flex items-center gap-1 shrink-0"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Allocate</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3B. Hospital Management Desk Members (Add / Remove Members who can allot & approve Waiting List) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-start gap-2.5">
            <Building2 className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">
                Hospital Management Desk Members ({activeManagementMembers.length + 1})
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Management Desk members can review the Reception Waiting List, allot mail IDs to Desks 100 / 101 / 102, approve/deny staff, and open any Reception Desk.{' '}
                {isPrimaryReception
                  ? 'Add or remove Management Desk members below.'
                  : `Managed by Primary Admin (${BOOTSTRAP_RECEPTION_EMAIL}).`}
              </p>
            </div>
          </div>
          {isPrimaryReception && (
            <input
              type="search"
              value={mgmtSearch}
              onChange={(e) => setMgmtSearch(e.target.value)}
              placeholder="Search user to add as Management..."
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs sm:text-sm"
            />
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/50 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">Primary Admin</span>
              <span className="px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-semibold">
                Owner
              </span>
            </div>
            <p className="text-xs font-mono-tabular text-blue-800 truncate">
              {BOOTSTRAP_RECEPTION_EMAIL}
            </p>
          </div>

          {activeManagementMembers.map((member) => (
            <div
              key={member.uid}
              className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/40 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 truncate">{member.displayName}</p>
                <p className="text-xs font-mono-tabular text-emerald-800 truncate">{member.email}</p>
              </div>
              {isPrimaryReception && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    runAction(
                      `Removed ${member.email} from Hospital Management Desk.`,
                      () => removeManagementMember({ userId: member.uid })
                    )
                  }
                  className="min-h-[32px] px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 shrink-0"
                >
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>

        {isPrimaryReception && (
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <p className="text-xs font-semibold text-slate-700">
              Add Signed-In Account to Hospital Management Desk:
            </p>
            {candidateManagementUsers.length === 0 ? (
              <p className="text-xs text-slate-500">
                No additional signed-in email accounts available to add as Management Desk members.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {candidateManagementUsers.slice(0, 9).map((u) => (
                  <div
                    key={u.uid}
                    className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">{u.displayName}</p>
                      <p className="text-xs font-mono-tabular text-slate-600 truncate">{u.email}</p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        runAction(
                          `Added ${u.email} as a Hospital Management Desk member.`,
                          () =>
                            addManagementMember({
                              member: {
                                uid: u.uid,
                                email: u.email,
                                displayName: u.displayName,
                              },
                              primaryEmail: currentUserEmail,
                            })
                        )
                      }
                      className="min-h-[32px] px-3 py-1 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 inline-flex items-center gap-1 shrink-0"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Add Member</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 4. Hospital-Wide Doctor Availability (Today's Slots Closed / Open) & Waiting Analyzer */}
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {doctors.map((d) => {
            const att: DoctorAttendanceStatus =
              d.attendanceStatus || (d.isAvailable ? 'present' : 'absent');
            return (
              <div
                key={d.id}
                className="p-4 rounded-2xl border border-slate-200 bg-white flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between text-xs font-mono-tabular text-slate-500">
                    <span>{d.roomNumber}</span>
                    <span>{d.isAvailable ? 'Slots Open' : "Today's Slots Closed"}</span>
                  </div>
                  <p className="font-display text-sm font-bold text-slate-900 mt-1">{d.name}</p>
                  <p
                    className={`text-xs font-semibold mt-1 flex items-center gap-1 ${
                      att === 'present'
                        ? 'text-emerald-700'
                        : att === 'mid_shift_exit'
                          ? 'text-amber-800'
                          : 'text-rose-700'
                    }`}
                  >
                    {att === 'present' ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Available · Today&apos;s Slots Open</span>
                      </>
                    ) : att === 'mid_shift_exit' ? (
                      <>
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>Mid-Shift Exit · Today&apos;s Slots Closed</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>Unavailable · Today&apos;s Slots Closed</span>
                      </>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (onSelectDoctorForDesk) {
                      onSelectDoctorForDesk(d.id, '100');
                    } else {
                      onAccessReceptionDesk('100');
                    }
                  }}
                  className="min-h-[34px] px-3 py-1.5 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs font-semibold hover:bg-blue-100"
                >
                  Manage in Reception Desk
                </button>
              </div>
            );
          })}
        </div>

        <WaitingAnalyzer
          mode="reception"
          doctors={doctors}
          slotsByDoctor={slotsByDoctor}
          bookings={allBookings}
        />
      </div>

      {/* 5. Hospital Management & Portal Share Links */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <Link2 className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
          <div>
            <h3 className="font-display text-base font-bold text-slate-900">
              Dedicated Portal Links (Management · Desks 100 / 101 / 102 · Patient)
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Share Patient link for patients, Reception Desk links (100 / 101 / 102) for allotted staff, and Hospital Management link for {BOOTSTRAP_RECEPTION_EMAIL}.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900">Public Patient Portal Link</p>
              <p className="text-[11px] text-slate-500 truncate font-mono-tabular mt-0.5">
                {buildPortalUrl(window.location.origin, 'patient')}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenPatientPortal && (
                <button
                  type="button"
                  onClick={onOpenPatientPortal}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-xs font-semibold text-blue-700 hover:bg-blue-50 inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(
                    buildPortalUrl(window.location.origin, 'patient')
                  );
                  setToast('Patient Portal link copied.');
                }}
                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
              >
                <Copy className="w-3 h-3" />
                <span>Copy</span>
              </button>
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-sky-200 bg-sky-50/50 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-sky-950">My Tokens Link (All Mail IDs)</p>
              <p className="text-[11px] text-sky-800 truncate font-mono-tabular mt-0.5">
                {buildPortalUrl(window.location.origin, 'tokens')}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenTokens && (
                <button
                  type="button"
                  onClick={onOpenTokens}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-sky-200 text-xs font-semibold text-sky-800 hover:bg-sky-100 inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(
                    buildPortalUrl(window.location.origin, 'tokens')
                  );
                  setToast('My Tokens link copied.');
                }}
                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
              >
                <Copy className="w-3 h-3" />
                <span>Copy</span>
              </button>
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/50 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-emerald-950">Reception Board (All Mail IDs)</p>
              <p className="text-[11px] text-emerald-800 truncate font-mono-tabular mt-0.5">
                {buildPortalUrl(window.location.origin, 'reception')}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onAccessReceptionDesk(RECEPTION_ACCESS_ID)}
                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 inline-flex items-center gap-1"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Open</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(
                    buildPortalUrl(window.location.origin, 'reception')
                  );
                  setToast('Reception Board link copied.');
                }}
                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1"
              >
                <Copy className="w-3 h-3" />
                <span>Copy</span>
              </button>
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/50 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-blue-950">Hospital Management Desk Link</p>
              <p className="text-[11px] text-blue-800 truncate font-mono-tabular mt-0.5">
                {buildPortalUrl(window.location.origin, 'management')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(
                  buildPortalUrl(window.location.origin, 'management')
                );
                setToast('Hospital Management Desk link copied.');
              }}
              className="min-h-[34px] px-3 py-1 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 inline-flex items-center gap-1.5 shrink-0"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </button>
          </div>

          {RECEPTION_DESK_NUMBERS.map((deskNum) => (
            <div
              key={deskNum}
              className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900">
                  Reception Desk {deskNum}
                </p>
                <p className="text-[11px] text-slate-500 truncate font-mono-tabular mt-0.5">
                  {buildPortalUrl(window.location.origin, 'reception', deskNum)}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onAccessReceptionDesk(deskNum)}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-xs font-semibold text-blue-700 hover:bg-blue-50 inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(
                      buildPortalUrl(window.location.origin, 'reception', deskNum)
                    );
                    setToast(`Reception Desk ${deskNum} link copied.`);
                  }}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 6. Management Login Password Update (Email/Password Sign-In Accounts) */}
      {hasPasswordProvider && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-2.5">
            <Lock className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">
                Change My Management Login Password
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Update the login password for your email account ({currentUserEmail}).
              </p>
            </div>
          </div>

          <form
            onSubmit={handleUpdateOwnAccountPassword}
            className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label
                htmlFor="mgmt-current-pwd"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Current Password (if prompted)
              </label>
              <input
                id="mgmt-current-pwd"
                type="password"
                value={currentAccountPwd}
                onChange={(e) => setCurrentAccountPwd(e.target.value)}
                placeholder="Current password"
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label
                htmlFor="mgmt-new-pwd"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                New Password
              </label>
              <input
                id="mgmt-new-pwd"
                type="password"
                required
                minLength={6}
                value={newAccountPwd}
                onChange={(e) => setNewAccountPwd(e.target.value)}
                placeholder="Min 6 characters"
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label
                htmlFor="mgmt-confirm-pwd"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Confirm New Password
              </label>
              <input
                id="mgmt-confirm-pwd"
                type="password"
                required
                minLength={6}
                value={confirmAccountPwd}
                onChange={(e) => setConfirmAccountPwd(e.target.value)}
                placeholder="Re-enter new password"
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[38px] px-4 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-60"
            >
              Update Account Password
            </button>
          </form>

          {accountPwdError && (
            <p className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
              {accountPwdError}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
