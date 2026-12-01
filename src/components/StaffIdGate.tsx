import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  Clock,
  KeyRound,
  MailPlus,
  Send,
  ShieldAlert,
  Ticket,
} from 'lucide-react';
import { RECEPTION_DESK_NUMBERS } from '../lib/portalRouting';
import { verifyEnteredDeskPassword } from '../services/hospitalService';
import { Doctor, DoctorSlot, ReceptionRequest } from '../types/hospital';
import { WaitingAnalyzer } from './WaitingAnalyzer';

interface StaffIdGateProps {
  title: string;
  subtitle: string;
  expectedId: string;
  acceptedIds?: string[];
  idLabel: string;
  placeholder: string;
  doctors?: Doctor[];
  slotsByDoctor?: Record<string, DoctorSlot[]>;
  isSignedIn: boolean;
  isAuthorizedEmail: boolean;
  isPrimaryHolder?: boolean;
  isManagementMember?: boolean;
  userEmail: string | null;
  userIdentifier: string | null;
  primaryHolderEmail: string;
  receptionRequest: ReceptionRequest | null;
  onSignIn: () => void;
  onUnlock: (unlockedDeskId: string) => void;
  onGoToPatientPortal: () => void;
  onOpenTokens?: () => void;
  onOpenManagementDesk?: () => void;
  onRequestReceptionAccess: (note: string, requestedDesk: string) => Promise<void>;
  onSwitchAccount?: () => void;
}

const DESK_DESCRIPTIONS: Record<string, { name: string; scope: string }> = {
  '100': {
    name: 'OPD Main Counter',
    scope: 'OP Fee Check-In, Token Queue & Patient Intake',
  },
  '101': {
    name: 'Specialist Coordination Desk',
    scope: 'Doctor Schedule, Attendance & Slot Buffers',
  },
  '102': {
    name: 'Priority & Queue Desk',
    scope: '15-Min Reminders, Earlier-Slot Offers & SMS Alerts',
  },
};

function getVerifiedDeskStorageKey(email: string | null): string | null {
  if (!email) return null;
  return `tot_verified_desk_${email.toLowerCase()}`;
}

export function StaffIdGate({
  title,
  subtitle,
  expectedId,
  acceptedIds,
  idLabel,
  placeholder,
  doctors = [],
  slotsByDoctor = {},
  isSignedIn,
  isAuthorizedEmail,
  isPrimaryHolder = false,
  isManagementMember = false,
  userEmail,
  userIdentifier,
  primaryHolderEmail,
  receptionRequest,
  onSignIn,
  onUnlock,
  onGoToPatientPortal,
  onOpenTokens,
  onOpenManagementDesk,
  onRequestReceptionAccess,
  onSwitchAccount,
}: StaffIdGateProps) {
  const [enteredId, setEnteredId] = useState(expectedId || '100');
  const [enteredPassword, setEnteredPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [requestedDesk, setRequestedDesk] = useState(
    RECEPTION_DESK_NUMBERS.includes(expectedId as (typeof RECEPTION_DESK_NUMBERS)[number])
      ? expectedId
      : '100'
  );
  const [deskPasswordForRequest, setDeskPasswordForRequest] = useState('');
  const [requestNote, setRequestNote] = useState('');
  const [requestBusy, setRequestBusy] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [editingPendingRequest, setEditingPendingRequest] = useState(false);

  useEffect(() => {
    if (expectedId) {
      setEnteredId(expectedId);
    }
  }, [expectedId]);

  const validIds =
    acceptedIds && acceptedIds.length > 0 ? acceptedIds : [expectedId];

  // If the user already verified this exact allotted desk's password to enter the waiting list
  // during the current session, allow them straight into Reception once Management approves & allots them!
  useEffect(() => {
    if (!isSignedIn || !isAuthorizedEmail || isManagementMember || !userEmail) return;
    if (typeof window === 'undefined') return;
    const key = getVerifiedDeskStorageKey(userEmail);
    if (!key) return;
    const verifiedDesk = window.sessionStorage.getItem(key);
    if (verifiedDesk && validIds.includes(verifiedDesk)) {
      window.sessionStorage.removeItem(key);
      onUnlock(verifiedDesk);
    }
  }, [isSignedIn, isAuthorizedEmail, isManagementMember, userEmail, validIds.join(',')]);

  function handleSelectDeskCard(deskNum: string) {
    setRequestedDesk(deskNum);
    setRequestError(null);
    setError(null);
    if (isManagementMember || validIds.includes(deskNum)) {
      setEnteredId(deskNum);
    }
  }

  async function handleSubmitAccessRequest(e: React.FormEvent) {
    e.preventDefault();
    const cleanDesk = requestedDesk.trim() || '100';
    setRequestBusy(true);
    setRequestError(null);
    try {
      const passwordMatches = await verifyEnteredDeskPassword(
        cleanDesk,
        deskPasswordForRequest
      );
      if (!passwordMatches) {
        setRequestError(
          `Incorrect password for Desk ${cleanDesk}. Enter the valid desk password assigned by Hospital Management.`
        );
        return;
      }

      const finalNote =
        requestNote.trim() ||
        `Password verified for Desk ${cleanDesk} — awaiting Management approval & allotment`;
      await onRequestReceptionAccess(finalNote, cleanDesk);
      if (typeof window !== 'undefined') {
        const key = getVerifiedDeskStorageKey(userEmail);
        if (key) {
          window.sessionStorage.setItem(key, cleanDesk);
        }
      }
      setRequestNote('');
      setDeskPasswordForRequest('');
      setEditingPendingRequest(false);
    } catch (err) {
      let friendly = 'Unable to add your mail ID to the waiting list.';
      if (err instanceof Error && err.message) {
        friendly = err.message;
        try {
          const parsed = JSON.parse(err.message) as { error?: string };
          if (parsed && typeof parsed.error === 'string') {
            friendly = parsed.error;
          }
        } catch {
          // Plain error message
        }
      }
      setRequestError(friendly);
    } finally {
      setRequestBusy(false);
    }
  }

  async function handleSubmitUnlock(e: React.FormEvent) {
    e.preventDefault();
    const cleanDesk = enteredId.trim();
    const cleanPwd = enteredPassword.trim();

    const deskAllowed = isManagementMember
      ? validIds.includes(cleanDesk) || /^[a-zA-Z0-9_-]{1,20}$/.test(cleanDesk)
      : validIds.includes(cleanDesk);

    if (!deskAllowed) {
      setError(
        `You are allotted to Desk ${validIds.join(' / ')}. Enter your allotted ${idLabel}.`
      );
      return;
    }

    setUnlockBusy(true);
    setError(null);
    try {
      const passwordMatches = await verifyEnteredDeskPassword(cleanDesk, cleanPwd);
      if (!passwordMatches) {
        setError(
          `Incorrect desk password for Desk ${cleanDesk}. Enter the valid password assigned by Hospital Management.`
        );
        return;
      }
      onUnlock(cleanDesk);
    } catch {
      setError('Unable to verify desk password right now. Please try again.');
    } finally {
      setUnlockBusy(false);
    }
  }

  const isPending = receptionRequest?.status === 'pending';
  const isRejected = receptionRequest?.status === 'rejected';
  const signedLabel = userIdentifier || userEmail || 'Signed-in User';
  const activeCardDesk = isAuthorizedEmail ? enteredId.trim() || expectedId : requestedDesk;

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Header (mirrors PatientPortal header so all mail IDs can open & apply right away) */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">
            Reception Board — Select Desk &amp; Apply
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Open to all email IDs just like the Patient Dashboard. Choose Desk 100, 101, or 102 and apply with its desk password to join the Waiting List for Hospital Management approval.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onGoToPatientPortal}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs sm:text-sm font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <CalendarCheck className="w-4 h-4 text-blue-700" />
            <span>Patient Portal</span>
          </button>
          {onOpenTokens && (
            <button
              type="button"
              onClick={onOpenTokens}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs sm:text-sm font-semibold hover:bg-blue-100 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Ticket className="w-4 h-4" />
              <span>My Tokens</span>
            </button>
          )}
          {onOpenManagementDesk && (
            <button
              type="button"
              onClick={onOpenManagementDesk}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs sm:text-sm font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Building2 className="w-4 h-4 text-blue-700" />
              <span>Management Desk</span>
            </button>
          )}
          {!isSignedIn ? (
            <button
              type="button"
              onClick={onSignIn}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs sm:text-sm font-semibold hover:bg-blue-700 transition-colors whitespace-nowrap"
            >
              Sign In (Email / Google)
            </button>
          ) : (
            <>
              {onSwitchAccount && (
                <button
                  type="button"
                  onClick={onSwitchAccount}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs sm:text-sm font-semibold hover:bg-slate-50 whitespace-nowrap"
                >
                  Switch Mail ({userEmail || signedLabel})
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Multi-Desk Selector Grid (100 · 101 · 102 — mirrors PatientPortal's Doctor Selector Grid) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {RECEPTION_DESK_NUMBERS.map((deskNum) => {
          const info = DESK_DESCRIPTIONS[deskNum] || {
            name: `Reception Desk ${deskNum}`,
            scope: 'OPD Check-In & Queue Control',
          };
          const isSelected = activeCardDesk === deskNum;
          const isThisDeskApproved =
            isSignedIn &&
            isAuthorizedEmail &&
            (isManagementMember || validIds.includes(deskNum));
          const isThisDeskPending =
            isSignedIn &&
            !isAuthorizedEmail &&
            isPending &&
            receptionRequest?.requestedDesk === deskNum;

          return (
            <button
              key={deskNum}
              type="button"
              onClick={() => handleSelectDeskCard(deskNum)}
              className={`text-left p-5 rounded-2xl border transition-all min-h-[44px] ${
                isSelected
                  ? 'border-blue-600 bg-blue-50/50 shadow-sm'
                  : 'border-slate-200 bg-white hover:border-blue-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                  <ClipboardList className="w-5 h-5" />
                </div>
                <span className="text-xs font-bold text-blue-700 font-mono-tabular">
                  Desk {deskNum}
                </span>
              </div>

              <h3 className="font-display text-base font-bold text-slate-900">
                Reception Desk {deskNum} — {info.name}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5 mb-3">{info.scope}</p>

              <div className="flex items-center gap-1.5 text-xs font-semibold pt-2 border-t border-slate-100">
                {isThisDeskApproved ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="text-emerald-700">Approved · Ready to Enter</span>
                  </>
                ) : isThisDeskPending ? (
                  <>
                    <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                    <span className="text-amber-800">On Waiting List · Awaiting Approval</span>
                  </>
                ) : (
                  <>
                    <MailPlus className="w-4 h-4 text-blue-600 shrink-0" />
                    <span className="text-blue-700">Open for All Mail IDs · Apply Below</span>
                  </>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Desk Application or Reception Access Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
        {!isSignedIn ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-7 space-y-2.5">
              <div className="inline-flex items-center gap-2 text-xs font-bold text-blue-700">
                <MailPlus className="w-4 h-4" />
                <span>Apply for Reception Desk {requestedDesk} · All Mail IDs Welcome</span>
              </div>
              <h3 className="font-display text-xl font-bold text-slate-900">
                Sign in with your Mail ID to Apply for Desk {requestedDesk}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Just like booking a token on the Patient Dashboard, sign in with any Google account or registered email ID, enter the Desk {requestedDesk} password, and submit your application to the Reception Waiting List. Once a Hospital Management Desk member allots Desk {requestedDesk} and approves you, your Reception console unlocks automatically.
              </p>
            </div>

            <div className="lg:col-span-5 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={onSignIn}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 inline-flex items-center justify-center gap-2 transition-colors"
              >
                <span>Sign In (Email / Google) &amp; Apply for Desk {requestedDesk}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onGoToPatientPortal}
                className="w-full min-h-[42px] px-5 py-2 rounded-xl border border-slate-200 text-slate-700 text-xs sm:text-sm font-semibold hover:bg-slate-50 transition-colors"
              >
                Open Patient Portal
              </button>
            </div>
          </div>
        ) : !isAuthorizedEmail ? (
          <div className="max-w-xl mx-auto space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                <MailPlus className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display text-xl font-bold text-slate-900">
                  Apply for Reception Desk {requestedDesk} · Waiting List Entry
                </h3>
                <p className="text-sm text-slate-600 mt-0.5">
                  Signed in as <strong className="text-slate-900">{signedLabel}</strong>. Enter the Desk {requestedDesk} password to verify and join the Reception Waiting List.
                </p>
              </div>
            </div>

            {!userEmail ? (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <p className="text-xs text-slate-700">
                  Sign in with an Email or Google account so a Management Desk member can allot your mail ID to Desk 100, 101, or 102 and approve you.
                </p>
                {onSwitchAccount && (
                  <button
                    type="button"
                    onClick={onSwitchAccount}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs sm:text-sm font-semibold hover:bg-blue-700"
                  >
                    Sign In with Email / Google
                  </button>
                )}
              </div>
            ) : isPending && !editingPendingRequest ? (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                    <Clock className="w-4 h-4 shrink-0" />
                    <span>
                      On Waiting List · Desk {receptionRequest?.requestedDesk || '100'} Password Verified
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingPendingRequest(true)}
                    className="text-xs font-semibold text-blue-700 hover:underline"
                  >
                    Change Desk / Update
                  </button>
                </div>
                <p className="text-xs text-amber-800">
                  Your email (<span className="font-mono-tabular font-semibold">{userEmail}</span>) is in the{' '}
                  <strong>Reception Waiting List</strong>. Once a Hospital Management Desk member allots your desk and approves you, you will enter Reception automatically.
                </p>
                {receptionRequest?.note && (
                  <p className="text-xs text-amber-900">
                    Note: &ldquo;{receptionRequest.note}&rdquo;
                  </p>
                )}
              </div>
            ) : (
              <form onSubmit={handleSubmitAccessRequest} className="space-y-4">
                {isRejected && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2 text-xs text-rose-800">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
                    <span>
                      Your previous request was declined by Management Desk. Verify your desk password below to re-apply to the waiting list.
                    </span>
                  </div>
                )}

                <div>
                  <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Selected Reception Desk (100 · 101 · 102)
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {RECEPTION_DESK_NUMBERS.map((num) => (
                      <button
                        key={num}
                        type="button"
                        onClick={() => {
                          setRequestedDesk(num);
                          setRequestError(null);
                        }}
                        className={`min-h-[40px] rounded-xl border text-xs font-mono-tabular font-bold transition-colors ${
                          requestedDesk === num
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-blue-300'
                        }`}
                      >
                        Desk {num}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="req-desk-password"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Desk {requestedDesk} Password
                  </label>
                  <input
                    id="req-desk-password"
                    type="password"
                    required
                    value={deskPasswordForRequest}
                    onChange={(e) => setDeskPasswordForRequest(e.target.value)}
                    placeholder={`Enter password for Desk ${requestedDesk}`}
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono-tabular focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="req-access-note"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Staff Name / Shift Note (Sent to Management Desk)
                  </label>
                  <textarea
                    id="req-access-note"
                    rows={2}
                    maxLength={200}
                    value={requestNote}
                    onChange={(e) => setRequestNote(e.target.value)}
                    placeholder={`e.g. Morning shift staff for Desk ${requestedDesk}`}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
                  />
                </div>

                {requestError && (
                  <p className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                    {requestError}
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={requestBusy}
                    className="flex-1 min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <Send className="w-4 h-4" />
                    <span>
                      {requestBusy
                        ? 'Submitting...'
                        : `Verify Password & Apply (Desk ${requestedDesk})`}
                    </span>
                  </button>
                  {editingPendingRequest && (
                    <button
                      type="button"
                      onClick={() => setEditingPendingRequest(false)}
                      className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            )}

            <div className="pt-2 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={onGoToPatientPortal}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50 transition-colors"
              >
                Open Patient Portal
              </button>
            </div>
          </div>
        ) : (
          <div className="max-w-xl mx-auto space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display text-xl font-bold text-slate-900">{title}</h3>
                <p className="text-sm text-slate-600 mt-0.5">{subtitle}</p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
              {isManagementMember ? (
                <span>
                  {isPrimaryHolder ? 'Primary Admin' : 'Management Desk Member'} ({userEmail}) · Select Desk{' '}
                  <strong className="font-mono-tabular">100 / 101 / 102</strong> and enter its desk password, or open Hospital Management directly.
                </span>
              ) : (
                <span>
                  Approved by Management Desk ({primaryHolderEmail}) · Allocated to{' '}
                  <strong className="font-mono-tabular">Desk {expectedId}</strong>. Enter Desk Number &amp; Desk Password to enter Reception.
                </span>
              )}
            </div>

            <form onSubmit={handleSubmitUnlock} className="space-y-4">
              {isManagementMember && (
                <div className="grid grid-cols-3 gap-2">
                  {RECEPTION_DESK_NUMBERS.map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => {
                        setEnteredId(num);
                        setError(null);
                      }}
                      className={`min-h-[38px] rounded-xl border text-xs font-mono-tabular font-bold transition-colors ${
                        enteredId.trim() === num
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-blue-300'
                      }`}
                    >
                      Desk {num}
                    </button>
                  ))}
                </div>
              )}

              <div>
                <label
                  htmlFor="staff-id-verify"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  {idLabel}
                </label>
                <input
                  id="staff-id-verify"
                  type="text"
                  required
                  value={enteredId}
                  onChange={(e) => setEnteredId(e.target.value)}
                  placeholder={placeholder}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono-tabular focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label
                  htmlFor="staff-desk-password"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Desk Password
                </label>
                <input
                  id="staff-desk-password"
                  type="password"
                  required
                  value={enteredPassword}
                  onChange={(e) => setEnteredPassword(e.target.value)}
                  placeholder="Enter password for your desk"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono-tabular focus:outline-none focus:border-blue-600"
                />
              </div>

              {error && (
                <p className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={unlockBusy}
                className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors"
              >
                <span>{unlockBusy ? 'Verifying Password...' : 'Enter Reception Desk'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              {isManagementMember && onOpenManagementDesk && (
                <button
                  type="button"
                  onClick={onOpenManagementDesk}
                  className="w-full min-h-[44px] px-5 py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-sm font-semibold hover:bg-blue-100 inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Building2 className="w-4 h-4" />
                  <span>Open Hospital Management Desk</span>
                </button>
              )}
            </form>
          </div>
        )}
      </div>

      {/* Live Public Waiting Analyzer (same live overview as Patient Dashboard) */}
      {doctors.length > 0 && (
        <WaitingAnalyzer
          mode="patient"
          doctors={doctors}
          slotsByDoctor={slotsByDoctor}
        />
      )}
    </section>
  );
}
