import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Link2,
  Lock,
  MessageSquare,
  Receipt,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Ticket,
  Timer,
  UserCheck,
  UserX,
} from 'lucide-react';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import {
  BOOTSTRAP_RECEPTION_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  buildPortalUrl,
  RECEPTION_ACCESS_ID,
  RECEPTION_DESK_NUMBERS,
} from '../lib/portalRouting';
import {
  allotReceptionRequest,
  broadcastDoctorStatusSms,
  cancelExpiredAndNotifyNext,
  receptionAcceptAppointment,
  receptionUpdateBookingStatus,
  rejectReceptionRequest,
  resetClinicSchedule,
  revokeAllottedReception,
  send15MinReminderSms,
  send30MinReminderSms,
  sendEarlierSlotOffer,
  sendPatientAppointmentUpdateSms,
  setDoctorAttendanceAndOutStatement,
  startReceptionCheckinTimer,
  toggleEmergencySlot,
  toggleIndividualSlot,
  toggleMidQueueEmergencyHold,
  updateAllottedReceptionDesk,
  updateDoctorSchedule,
  updateDoctorSlotCount,
  updateReceptionOpFee,
} from '../services/hospitalService';
import {
  fetchReceptionSmsLogs,
  schedule30MinTokenReminderSms,
  SmsLogEntry,
} from '../services/smsService';
import {
  AllottedReception,
  Booking,
  BookingStatus,
  Doctor,
  DoctorAttendanceStatus,
  DoctorSlot,
  ReceptionRequest,
} from '../types/hospital';
import { WaitingAnalyzer } from './WaitingAnalyzer';

function parseClockLabelToEpochMs(label: string, isoDate?: string): number | null {
  const match = label.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const mins = Number(match[2]);
  const period = match[3].toUpperCase();
  if (period === 'PM' && hours !== 12) hours += 12;
  if (period === 'AM' && hours === 12) hours = 0;

  const base = new Date();
  if (isoDate) {
    const parts = isoDate.split('-').map(Number);
    if (parts.length === 3 && !parts.some(Number.isNaN)) {
      base.setFullYear(parts[0], parts[1] - 1, parts[2]);
    }
  }
  base.setHours(hours, mins, 0, 0);
  return base.getTime();
}

function formatMmSs(ms: number): string {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface CountdownState {
  isExpired: boolean;
  isCountingDown: boolean;
  isUrgent: boolean;
  remainingMs: number;
  displayLabel: string;
}

function getCheckinCountdown(booking: Booking, nowMs: number): CountdownState {
  const deadlineMs =
    booking.checkinTimerEndsAtMs && booking.checkinTimerEndsAtMs > 0
      ? booking.checkinTimerEndsAtMs
      : parseClockLabelToEpochMs(booking.checkinDeadlineLabel, booking.appointmentDate);

  if (deadlineMs === null) {
    return {
      isExpired: false,
      isCountingDown: false,
      isUrgent: false,
      remainingMs: 0,
      displayLabel: `Due ${booking.checkinDeadlineLabel}`,
    };
  }

  const remainingMs = deadlineMs - nowMs;
  if (remainingMs <= 0) {
    const elapsedMins = Math.floor(Math.abs(remainingMs) / 60000);
    return {
      isExpired: true,
      isCountingDown: false,
      isUrgent: true,
      remainingMs: 0,
      displayLabel:
        elapsedMins > 0 ? `00:00 (Expired ${elapsedMins}m ago)` : '00:00 (Timer Expired)',
    };
  }

  if (remainingMs <= 15 * 60 * 1000) {
    return {
      isExpired: false,
      isCountingDown: true,
      isUrgent: remainingMs <= 5 * 60 * 1000,
      remainingMs,
      displayLabel: `${formatMmSs(remainingMs)} left`,
    };
  }

  return {
    isExpired: false,
    isCountingDown: false,
    isUrgent: false,
    remainingMs,
    displayLabel: `Due ${booking.checkinDeadlineLabel}`,
  };
}

interface ReceptionDashboardProps {
  doctors: Doctor[];
  slotsByDoctor?: Record<string, DoctorSlot[]>;
  currentUserEmail: string;
  isPrimaryReception: boolean;
  isManagementMember?: boolean;
  activeDeskNumber?: string;
  onSwitchDesk?: (deskNumber: string) => void;
  onOpenManagementDesk?: () => void;
  onOpenPatientPortal?: () => void;
  onOpenTokens?: () => void;
}

export function ReceptionDashboard({
  doctors,
  slotsByDoctor = {},
  currentUserEmail,
  isPrimaryReception,
  isManagementMember = false,
  activeDeskNumber = RECEPTION_ACCESS_ID,
  onSwitchDesk,
  onOpenManagementDesk,
  onOpenPatientPortal,
  onOpenTokens,
}: ReceptionDashboardProps) {
  const canManageDesks = isPrimaryReception || isManagementMember;
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>(
    doctors[0]?.id || 'dr-aditya'
  );
  const [doctorSlots, setDoctorSlots] = useState<DoctorSlot[]>([]);
  const [allBookings, setAllBookings] = useState<Booking[]>([]);
  const [receptionRequests, setReceptionRequests] = useState<ReceptionRequest[]>([]);
  const [allottedReceptions, setAllottedReceptions] = useState<AllottedReception[]>([]);
  const [bookingFilter, setBookingFilter] = useState<'all' | 'pending_15m' | 'expired_15m' | BookingStatus>('all');
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [waitMins, setWaitMins] = useState(15);
  const [arrivalTime, setArrivalTime] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [openingHours, setOpeningHours] = useState('09:00 AM – 01:00 PM');
  const [outStatement, setOutStatement] = useState('');
  const [outTimeLabel, setOutTimeLabel] = useState('');
  const [emergencyDuration, setEmergencyDuration] = useState(60);
  const [emergencyNote, setEmergencyNote] = useState('');
  const [opFeeDefaultAmount, setOpFeeDefaultAmount] = useState(300);
  const [opFeeMode, setOpFeeMode] = useState<'UPI' | 'Cash' | 'Card'>('UPI');

  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [smsConfigured, setSmsConfigured] = useState(false);
  const [smsLogs, setSmsLogs] = useState<SmsLogEntry[]>([]);
  const [requestDeskSelections, setRequestDeskSelections] = useState<Record<string, string>>({});
  const [allottedDeskEdits, setAllottedDeskEdits] = useState<Record<string, string>>({});
  const [customDeskLinkId, setCustomDeskLinkId] = useState('103');
  const [customDoctorUpdateMsg, setCustomDoctorUpdateMsg] = useState('');
  const [updateComposerBookingId, setUpdateComposerBookingId] = useState<string | null>(null);
  const [customPatientUpdateMsg, setCustomPatientUpdateMsg] = useState('');

  const selectedDoctor =
    doctors.find((d) => d.id === selectedDoctorId) || doctors[0];

  useEffect(() => {
    if (!selectedDoctor) return;
    setWaitMins(selectedDoctor.estimatedWaitMins);
    setArrivalTime(selectedDoctor.expectedArrivalTime);
    setStatusMessage(selectedDoctor.statusMessage);
    setOpeningHours(selectedDoctor.openingHoursLabel || '09:00 AM – 01:00 PM');
    setOutStatement(selectedDoctor.outStatement || '');
    setOutTimeLabel(selectedDoctor.outTimeLabel || '');
  }, [
    selectedDoctor?.id,
    selectedDoctor?.estimatedWaitMins,
    selectedDoctor?.expectedArrivalTime,
    selectedDoctor?.statusMessage,
    selectedDoctor?.openingHoursLabel,
    selectedDoctor?.outStatement,
    selectedDoctor?.outTimeLabel,
  ]);

  useEffect(() => {
    if (!selectedDoctor) return;
    const path = `doctors/${selectedDoctor.id}/slots`;
    const unsub = onSnapshot(
      collection(db, 'doctors', selectedDoctor.id, 'slots'),
      (snap) => {
        setDoctorSlots(snap.docs.map((d) => d.data() as DoctorSlot));
      },
      (err) => handleFirestoreError(err, OperationType.GET, path)
    );
    return () => unsub();
  }, [selectedDoctor?.id]);

  useEffect(() => {
    const path = 'bookings';
    const q = query(collection(db, 'bookings'), orderBy('slotNumber', 'asc'));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setAllBookings(snap.docs.map((d) => d.data() as Booking));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function refreshSmsLogs() {
    const res = await fetchReceptionSmsLogs();
    setSmsConfigured(res.configured);
    setSmsLogs(res.logs);
  }

  useEffect(() => {
    void refreshSmsLogs();
  }, []);

  const scheduled30mKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (allBookings.length === 0) return;

    const sync30MinReminders = () => {
      const currentMs = Date.now();
      for (const b of allBookings) {
        if (b.status !== 'booked' && b.status !== 'arrived') continue;
        if (!b.patientPhone || !b.slotTimeLabel) continue;
        const slotEpochMs = parseClockLabelToEpochMs(b.slotTimeLabel, b.appointmentDate);
        if (slotEpochMs === null || currentMs >= slotEpochMs) continue;

        const key = `${b.id}:${b.appointmentDate || 'today'}:${b.slotTimeLabel}`;
        if (scheduled30mKeysRef.current.has(key)) continue;
        scheduled30mKeysRef.current.add(key);

        const docRoom = doctors.find((d) => d.id === b.doctorId)?.roomNumber;
        void schedule30MinTokenReminderSms({
          bookingId: b.id,
          toPhone: b.patientPhone,
          patientName: b.patientName,
          tokenNumber: b.tokenNumber,
          doctorName: b.doctorName,
          roomNumber: docRoom,
          slotTimeLabel: b.slotTimeLabel,
          checkinDeadlineLabel: b.checkinDeadlineLabel,
          appointmentDate: b.appointmentDate,
          appointmentDateDisplay: b.appointmentDateDisplay,
        }).then((res) => {
          if (res.status === 'sent_immediately') {
            void refreshSmsLogs();
          } else if (!res.ok) {
            scheduled30mKeysRef.current.delete(key);
          }
        });
      }
    };

    sync30MinReminders();
    const intervalId = window.setInterval(sync30MinReminders, 30_000);
    return () => window.clearInterval(intervalId);
  }, [allBookings, doctors]);

  // Hospital Management Desk members (primary holder or added members) read waiting list & allotted emails
  useEffect(() => {
    if (!canManageDesks) {
      setReceptionRequests([]);
      setAllottedReceptions([]);
      return;
    }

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

    return () => {
      reqUnsub();
      allotUnsub();
    };
  }, [canManageDesks]);

  const pendingReceptionRequests = receptionRequests.filter((r) => r.status === 'pending');
  const activeAllottedReceptions = allottedReceptions.filter((a) => a.active);

  const regularSlots = doctorSlots
    .filter((s) => !s.isEmergency)
    .sort((a, b) => a.slotNumber - b.slotNumber);
  const emergencySlots = doctorSlots
    .filter((s) => s.isEmergency)
    .sort((a, b) => a.slotNumber - b.slotNumber);

  function isMissed15MinCheckin(b: Booking): boolean {
    if (b.status !== 'booked' || b.presenceUpdated) return false;
    return getCheckinCountdown(b, nowMs).isExpired;
  }

  function findNextQueuedPatient(target: Booking): Booking | null {
    const candidates = allBookings
      .filter(
        (cand) =>
          cand.id !== target.id &&
          cand.doctorId === target.doctorId &&
          (!target.appointmentDate ||
            !cand.appointmentDate ||
            cand.appointmentDate === target.appointmentDate) &&
          (cand.status === 'booked' || cand.status === 'arrived') &&
          cand.slotNumber > target.slotNumber &&
          cand.offerStatus !== 'pending'
      )
      .sort((a, b) => a.slotNumber - b.slotNumber);
    return candidates[0] || null;
  }

  function findNextPatientForOpenSlot(doctorId: string, openSlotNumber: number): Booking | null {
    const candidates = allBookings
      .filter(
        (cand) =>
          cand.doctorId === doctorId &&
          (cand.status === 'booked' || cand.status === 'arrived') &&
          cand.slotNumber > openSlotNumber &&
          cand.offerStatus !== 'pending'
      )
      .sort((a, b) => a.slotNumber - b.slotNumber);
    return candidates[0] || null;
  }

  const pendingCheckinCount = allBookings.filter(
    (b) => b.status === 'booked' && !b.presenceUpdated
  ).length;
  const flaggedExpiredBookings = allBookings.filter(isMissed15MinCheckin);
  const missedCheckinCount = flaggedExpiredBookings.length;

  const availableBookingDates = Array.from(
    new Set(
      allBookings
        .map((b) => b.appointmentDate)
        .filter((d): d is string => Boolean(d))
    )
  ).sort((a, b) => a.localeCompare(b));

  const filteredBookings = allBookings
    .filter((b) => {
      const matchesFilter =
        bookingFilter === 'all'
          ? true
          : bookingFilter === 'pending_15m'
            ? b.status === 'booked' && !b.presenceUpdated
            : bookingFilter === 'expired_15m'
              ? isMissed15MinCheckin(b)
              : b.status === bookingFilter;
      const matchesDate =
        dateFilter === 'all' ? true : b.appointmentDate === dateFilter;
      const term = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !term ||
        b.patientName.toLowerCase().includes(term) ||
        b.tokenNumber.toLowerCase().includes(term) ||
        b.doctorName.toLowerCase().includes(term) ||
        b.patientPhone.toLowerCase().includes(term) ||
        (b.appointmentDateDisplay || '').toLowerCase().includes(term);
      return matchesFilter && matchesDate && matchesSearch;
    })
    .sort((a, b) => {
      const dateCmp = (a.appointmentDate || '').localeCompare(b.appointmentDate || '');
      if (dateCmp !== 0) return dateCmp;
      return a.slotNumber - b.slotNumber;
    });

  async function runAction(label: string, fn: () => Promise<unknown>) {
    setBusy(true);
    setToast(null);
    try {
      const customToast = await fn();
      setToast(typeof customToast === 'string' && customToast ? customToast : label);
      setTimeout(() => {
        void refreshSmsLogs();
      }, 400);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-blue-700 mb-1">
            Reception Desk {activeDeskNumber} · Full Queue &amp; Access Control
          </p>
          <h2 className="font-display text-2xl font-bold text-slate-900">
            Hospital Reception Operations (Desk {activeDeskNumber})
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Full responsibility for doctor attendance (absent/mid-shift exit automatically closes today&apos;s slots, moves prebooked Today slots to Tomorrow in queue flow, and sends SMS alerts to affected patients), emergency holds, and 15-min patient queue control. Doctors do not need to sign in.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenPatientPortal && (
            <button
              type="button"
              onClick={onOpenPatientPortal}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <CalendarCheck className="w-4 h-4 text-blue-700" />
              <span>Patient Portal</span>
            </button>
          )}
          {onOpenTokens && (
            <button
              type="button"
              onClick={onOpenTokens}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Ticket className="w-4 h-4" />
              <span>My Tokens</span>
            </button>
          )}
          {onOpenManagementDesk && (
            <button
              type="button"
              onClick={onOpenManagementDesk}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 text-white hover:bg-blue-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap"
            >
              <Building2 className="w-4 h-4" />
              <span>Hospital Management Desk</span>
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              runAction('Clinic schedule initialized with 4 doctors and 13+2 slots.', resetClinicSchedule)
            }
            className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Initialize / Reset Clinic Slots</span>
          </button>
        </div>
      </div>

      {canManageDesks && onSwitchDesk && (
        <div className="p-3.5 rounded-2xl bg-blue-50/70 border border-blue-200 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-semibold text-blue-950">
            Management Desk Switcher · Active: <span className="font-mono-tabular">Desk {activeDeskNumber}</span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {RECEPTION_DESK_NUMBERS.map((num) => (
              <button
                key={num}
                type="button"
                onClick={() => onSwitchDesk(num)}
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-mono-tabular font-bold border transition-colors ${
                  activeDeskNumber === num
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-white border-blue-200 text-blue-800 hover:bg-blue-100'
                }`}
              >
                Desk {num}
              </button>
            ))}
          </div>
        </div>
      )}

      {toast && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 font-medium">
          {toast}
        </div>
      )}

      {/* Quick Attendance Strip for All Doctors */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {doctors.map((d) => {
          const att: DoctorAttendanceStatus =
            d.attendanceStatus || (d.isAvailable ? 'present' : 'absent');
          const isSelected = d.id === selectedDoctor?.id;
          return (
            <button
              key={d.id}
              type="button"
              onClick={() => setSelectedDoctorId(d.id)}
              className={`p-3.5 rounded-xl border text-left transition-all ${
                isSelected
                  ? 'border-blue-600 bg-blue-50/60'
                  : 'border-slate-200 bg-white hover:border-blue-300'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs font-mono-tabular text-slate-500">
                <span>{d.roomNumber}</span>
                <span>{d.openingHoursLabel || '09:00 AM–01:00 PM'}</span>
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
                    <span>Present</span>
                  </>
                ) : att === 'mid_shift_exit' ? (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Mid-Shift Exit · Today Closed
                      {d.tomorrowBookingOpen !== false ? ' · Tomorrow Open' : ''}
                    </span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Absent · Today Closed
                      {d.tomorrowBookingOpen !== false ? ' · Tomorrow Open' : ''}
                    </span>
                  </>
                )}
              </p>
            </button>
          );
        })}
      </div>

      {/* Waiting Analyzer across all doctors (booked tokens, progress status & emergency holds) */}
      <WaitingAnalyzer
        mode="reception"
        doctors={doctors}
        slotsByDoctor={{
          ...slotsByDoctor,
          ...(selectedDoctor ? { [selectedDoctor.id]: doctorSlots } : {}),
        }}
        bookings={allBookings}
        selectedDoctorId={selectedDoctor?.id}
        onSelectDoctor={setSelectedDoctorId}
      />

      {/* 1. Doctor Attendance, Out Statement & Slot Control */}
      {selectedDoctor && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <label htmlFor="rec-doc-select" className="block text-xs font-semibold text-slate-500 mb-1">
                Managing Doctor Attendance & Queue
              </label>
              <select
                id="rec-doc-select"
                value={selectedDoctor.id}
                onChange={(e) => setSelectedDoctorId(e.target.value)}
                className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-900"
              >
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} · {d.specialization}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(`${selectedDoctor.name} marked Present for OPD.`, async () => {
                    await setDoctorAttendanceAndOutStatement({
                      doctorId: selectedDoctor.id,
                      attendanceStatus: 'present',
                      openingHoursLabel: openingHours,
                      expectedArrivalTime: arrivalTime || 'On Time',
                    });
                    const smsRes = await broadcastDoctorStatusSms({
                      doctor: {
                        ...selectedDoctor,
                        isAvailable: true,
                        attendanceStatus: 'present',
                        expectedArrivalTime: arrivalTime || 'On Time',
                        outStatement: '',
                        statusMessage: `${selectedDoctor.name} is Present and OPD queue is active.`,
                      },
                      bookings: allBookings,
                    });
                    if (smsRes.total > 0) {
                      return `${selectedDoctor.name} marked Present — notified ${smsRes.deliveredCount}/${smsRes.total} registered patient phone(s).`;
                    }
                  })
                }
                className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border ${
                  (selectedDoctor.attendanceStatus || (selectedDoctor.isAvailable ? 'present' : 'absent')) === 'present'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Mark Present</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(
                    `${selectedDoctor.name} marked Absent — today closed & tomorrow open.`,
                    async () => {
                      const flow = await setDoctorAttendanceAndOutStatement({
                        doctorId: selectedDoctor.id,
                        attendanceStatus: 'absent',
                        openingHoursLabel: openingHours,
                        outStatement:
                          outStatement ||
                          "Doctor absent today — today's slots closed and prebooked slots moved to Tomorrow.",
                        expectedArrivalTime: arrivalTime,
                      });
                      const smsLabel =
                        flow.deliveredCount > 0
                          ? `delivered ${flow.deliveredCount}/${flow.notifiedCount} Twilio SMS`
                          : `queued ${flow.notifiedCount} SMS alert(s)`;
                      return `${selectedDoctor.name} marked Absent — today closed, tomorrow open. Moved ${flow.movedFromTodayCount} Today booking(s) to Tomorrow, shifted ${flow.shiftedTomorrowCount} Tomorrow booking(s) in queue flow, and ${smsLabel}.`;
                    }
                  )
                }
                className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border ${
                  (selectedDoctor.attendanceStatus || (selectedDoctor.isAvailable ? 'present' : 'absent')) === 'absent'
                    ? 'bg-rose-600 text-white border-rose-600'
                    : 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                }`}
              >
                <AlertCircle className="w-4 h-4" />
                <span>Mark Absent (Open Timings)</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(
                    `${selectedDoctor.name} marked Mid-Shift Exit — today closed & tomorrow open.`,
                    async () => {
                      const flow = await setDoctorAttendanceAndOutStatement({
                        doctorId: selectedDoctor.id,
                        attendanceStatus: 'mid_shift_exit',
                        openingHoursLabel: openingHours,
                        outStatement:
                          outStatement ||
                          "Doctor stepped out mid-session — today's slots closed and prebooked slots moved to Tomorrow.",
                        expectedArrivalTime: arrivalTime,
                      });
                      const smsLabel =
                        flow.deliveredCount > 0
                          ? `delivered ${flow.deliveredCount}/${flow.notifiedCount} Twilio SMS`
                          : `queued ${flow.notifiedCount} SMS alert(s)`;
                      return `${selectedDoctor.name} marked Mid-Shift Exit — today closed, tomorrow open. Moved ${flow.movedFromTodayCount} Today booking(s) to Tomorrow, shifted ${flow.shiftedTomorrowCount} Tomorrow booking(s) in queue flow, and ${smsLabel}.`;
                    }
                  )
                }
                className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border ${
                  selectedDoctor.attendanceStatus === 'mid_shift_exit'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                }`}
              >
                <AlertTriangle className="w-4 h-4" />
                <span>Mid-Shift Exit (Out)</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(
                    `Today's bookings ${!selectedDoctor.bookingOpen ? 'opened' : 'closed'} for ${selectedDoctor.name}.`,
                    async () => {
                      await updateDoctorSchedule(selectedDoctor.id, {
                        bookingOpen: !selectedDoctor.bookingOpen,
                      });
                    }
                  )
                }
                className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-semibold border ${
                  selectedDoctor.bookingOpen
                    ? 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100'
                    : 'border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200'
                }`}
              >
                {selectedDoctor.bookingOpen ? 'Today Open' : 'Today Closed'}
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const nextTomorrowOpen = selectedDoctor.tomorrowBookingOpen === false;
                  void runAction(
                    `Tomorrow's slots ${nextTomorrowOpen ? 'opened' : 'closed'} for ${selectedDoctor.name}.`,
                    () =>
                      updateDoctorSchedule(selectedDoctor.id, {
                        tomorrowBookingOpen: nextTomorrowOpen,
                      })
                  );
                }}
                className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-semibold border ${
                  selectedDoctor.tomorrowBookingOpen !== false
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                    : 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100'
                }`}
              >
                {selectedDoctor.tomorrowBookingOpen !== false ? 'Tomorrow Open' : 'Tomorrow Closed'}
              </button>

              <div className="inline-flex rounded-xl bg-slate-100 p-1">
                {([12, 13] as const).map((count) => (
                  <button
                    key={count}
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(`Set ${selectedDoctor.name} regular capacity to ${count} slots.`, () =>
                        updateDoctorSlotCount(
                          selectedDoctor.id,
                          count,
                          regularSlots.find((s) => s.slotNumber === 13)
                        )
                      )
                    }
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                      selectedDoctor.totalRegularSlots === count
                        ? 'bg-white text-blue-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {count} Slots
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Hospital Open Timings & Reception Out Statement Form */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-900">
                Hospital Open Timings & Reception Out Statement ({selectedDoctor.name})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'In Operation Theatre (OT) — returning soon',
                  'Hospital ICU / ward round — resuming shortly',
                  'Doctor absent during open timings today',
                  'Short mid-session break — back in 20 mins',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setOutStatement(preset)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-blue-50 hover:border-blue-300"
                  >
                    + {preset.split('—')[0].trim()}
                  </button>
                ))}
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const currentAtt: DoctorAttendanceStatus =
                  selectedDoctor.attendanceStatus ||
                  (selectedDoctor.isAvailable ? 'present' : 'absent');
                runAction(`Saved hospital timings & out statement for ${selectedDoctor.name}.`, async () => {
                  await updateDoctorSchedule(selectedDoctor.id, {
                    openingHoursLabel: openingHours,
                    outStatement,
                    outTimeLabel,
                    attendanceStatus: currentAtt,
                  });
                  const smsRes = await broadcastDoctorStatusSms({
                    doctor: {
                      ...selectedDoctor,
                      openingHoursLabel: openingHours,
                      outStatement,
                      outTimeLabel,
                      attendanceStatus: currentAtt,
                    },
                    bookings: allBookings,
                  });
                  if (smsRes.total > 0) {
                    return `Saved timings & statement for ${selectedDoctor.name} — sent update to ${smsRes.deliveredCount}/${smsRes.total} registered patient phone(s).`;
                  }
                });
              }}
              className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
            >
              <div>
                <label htmlFor="rec-open-hours" className="block text-xs font-semibold text-slate-700 mb-1">
                  Hospital Open Timings
                </label>
                <input
                  id="rec-open-hours"
                  type="text"
                  maxLength={60}
                  value={openingHours}
                  onChange={(e) => setOpeningHours(e.target.value)}
                  placeholder="09:00 AM – 01:00 PM"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-mono-tabular"
                />
              </div>

              <div className="md:col-span-2">
                <label htmlFor="rec-out-statement" className="block text-xs font-semibold text-slate-700 mb-1">
                  Reception Out Statement (Shown on Doctor Display & Patient Portal)
                </label>
                <input
                  id="rec-out-statement"
                  type="text"
                  maxLength={240}
                  value={outStatement}
                  onChange={(e) => setOutStatement(e.target.value)}
                  placeholder="Reason if absent or mid-shift exit (e.g. In OT round until 11:30 AM)"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm"
                />
              </div>

              <div className="flex gap-2">
                <div className="flex-1">
                  <label htmlFor="rec-out-time" className="block text-xs font-semibold text-slate-700 mb-1">
                    Out Time Note
                  </label>
                  <input
                    id="rec-out-time"
                    type="text"
                    maxLength={40}
                    value={outTimeLabel}
                    onChange={(e) => setOutTimeLabel(e.target.value)}
                    placeholder="Stepped out 10:15 AM"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="self-end min-h-[42px] px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 shrink-0"
                >
                  Save Statement
                </button>
              </div>
            </form>

            <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex-1 flex flex-col sm:flex-row sm:items-center gap-2">
                <p className="text-[11px] text-slate-600 shrink-0">
                  Send update to {selectedDoctor.name}'s active patients (registered phone numbers):
                </p>
                <input
                  type="text"
                  maxLength={160}
                  value={customDoctorUpdateMsg}
                  onChange={(e) => setCustomDoctorUpdateMsg(e.target.value)}
                  placeholder="Optional custom update (e.g. Doctor running 15 mins late)"
                  className="flex-1 min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(
                    `Queued SMS update for ${selectedDoctor.name}'s active patients.`,
                    async () => {
                      const res = await broadcastDoctorStatusSms({
                        doctor: selectedDoctor,
                        bookings: allBookings,
                        customMessage: customDoctorUpdateMsg,
                      });
                      setCustomDoctorUpdateMsg('');
                      if (res.total === 0) {
                        return `No active booked patients to SMS for ${selectedDoctor.name}.`;
                      }
                      return smsConfigured
                        ? `Sent ${res.deliveredCount}/${res.total} SMS update(s) to ${selectedDoctor.name}'s registered patient phones.`
                        : `Prepared ${res.queuedCount}/${res.total} SMS update(s) in log (add Twilio secrets to deliver to phones).`;
                    }
                  )
                }
                className="min-h-[36px] px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Send Update to Registered Patients</span>
              </button>
            </div>
          </div>

          {/* Wait time & Arrival form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runAction(`Updated wait & arrival schedule for ${selectedDoctor.name}.`, async () => {
                await updateDoctorSchedule(selectedDoctor.id, {
                  estimatedWaitMins: waitMins,
                  expectedArrivalTime: arrivalTime,
                  statusMessage,
                });
                const smsRes = await broadcastDoctorStatusSms({
                  doctor: {
                    ...selectedDoctor,
                    estimatedWaitMins: waitMins,
                    expectedArrivalTime: arrivalTime,
                    statusMessage,
                  },
                  bookings: allBookings,
                  customMessage: `Doctor timing updated: wait ~${waitMins} mins, expected arrival ${arrivalTime || 'On Time'}.${statusMessage ? ` ${statusMessage}` : ''}`,
                });
                if (smsRes.total > 0) {
                  return `Updated timing for ${selectedDoctor.name} & sent SMS update to ${smsRes.deliveredCount}/${smsRes.total} registered patient phone(s).`;
                }
              });
            }}
            className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end"
          >
            <div>
              <label htmlFor="rec-wait" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Waiting Time (mins)
              </label>
              <input
                id="rec-wait"
                type="number"
                min={0}
                max={360}
                value={waitMins}
                onChange={(e) => setWaitMins(Number(e.target.value))}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono-tabular"
              />
            </div>

            <div>
              <label htmlFor="rec-arrival" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Expected Doctor Arrival
              </label>
              <input
                id="rec-arrival"
                type="text"
                maxLength={40}
                value={arrivalTime}
                onChange={(e) => setArrivalTime(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>

            <div>
              <label htmlFor="rec-msg" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Clinic Status Message
              </label>
              <input
                id="rec-msg"
                type="text"
                maxLength={200}
                value={statusMessage}
                onChange={(e) => setStatusMessage(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700"
            >
              Save Doctor Timing
            </button>
          </form>

          {/* Individual Regular Slots Toggle & Mid-Queue Emergency Hold */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold text-slate-900">
                Individual Slot Controls (OP Fee Update Unlocks Booked Slot Access)
              </h3>
              <p className="text-xs text-slate-500">
                Once OP Fee is updated for a booked slot, Reception unlocks check-in, call-in, completion, and slot release controls directly on that slot.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {regularSlots
                .filter((s) => s.slotNumber <= selectedDoctor.totalRegularSlots)
                .map((slot) => {
                  const isBooked = slot.status === 'booked';
                  const isOpen = slot.status === 'open';
                  const isMidEmergency =
                    slot.status === 'emergency_active' || slot.status === 'emergency_reserved';
                  const nextForOpenSlot = isOpen
                    ? findNextPatientForOpenSlot(selectedDoctor.id, slot.slotNumber)
                    : null;
                  const activeBooking =
                    isBooked && slot.activeBookingId
                      ? allBookings.find((b) => b.id === slot.activeBookingId)
                      : undefined;
                  const feePaidForSlot = Boolean(activeBooking?.opFeePaid);

                  return (
                    <div
                      key={slot.slotNumber}
                      className={`p-3 rounded-xl border transition-colors flex flex-col justify-between gap-2 ${
                        isMidEmergency
                          ? 'bg-amber-50 border-amber-300 text-amber-950'
                          : isBooked
                            ? feePaidForSlot
                              ? 'bg-emerald-50/50 border-emerald-300 text-slate-900'
                              : 'bg-blue-50 border-blue-200 text-blue-900'
                            : isOpen
                              ? 'bg-white border-emerald-300 text-slate-900'
                              : 'bg-slate-100 border-slate-300 text-slate-600'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs font-mono-tabular font-bold">
                          <span>
                            S{slot.slotNumber} · {slot.timeLabel}
                          </span>
                          <span className="capitalize">
                            {isMidEmergency
                              ? 'Emergency Hold'
                              : isBooked
                                ? feePaidForSlot
                                  ? 'Slot Unlocked'
                                  : 'Fee Pending'
                                : slot.status}
                          </span>
                        </div>

                        {isBooked && activeBooking && (
                          <div className="text-[11px] leading-snug">
                            <p className="font-semibold text-slate-900 truncate">
                              {activeBooking.tokenNumber} · {activeBooking.patientName}
                            </p>
                            <p
                              className={`font-medium ${
                                feePaidForSlot ? 'text-emerald-700' : 'text-amber-800'
                              }`}
                            >
                              {feePaidForSlot
                                ? `OP Fee Paid (₹${activeBooking.opFeeAmount || opFeeDefaultAmount}) · Reception Access Active`
                                : 'OP Fee not updated yet (slot locked)'}
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {isBooked && activeBooking && !feePaidForSlot && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              runAction(
                                `Updated OP Fee Paid (₹${opFeeDefaultAmount} · ${opFeeMode}) — Reception unlocked slot S${slot.slotNumber}.`,
                                () =>
                                  updateReceptionOpFee({
                                    bookingId: activeBooking.id,
                                    opFeePaid: true,
                                    opFeeAmount: opFeeDefaultAmount,
                                    opFeeNote: `${opFeeMode} · Paid at Reception`,
                                  })
                              )
                            }
                            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-amber-600 text-white hover:bg-amber-700 text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <Receipt className="w-3 h-3 shrink-0" />
                            <span>Update OP Fee (₹{opFeeDefaultAmount})</span>
                          </button>
                        )}

                        {isBooked && activeBooking && feePaidForSlot && (
                          <>
                            {activeBooking.status === 'booked' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  runAction(
                                    `Confirmed 15m Check-In on S${slot.slotNumber} (${activeBooking.patientName}).`,
                                    () =>
                                      receptionAcceptAppointment(activeBooking, {
                                        opFeePaid: true,
                                        opFeeAmount: activeBooking.opFeeAmount || opFeeDefaultAmount,
                                        opFeeNote:
                                          activeBooking.opFeeNote || `${opFeeMode} · Paid at Reception`,
                                      })
                                  )
                                }
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-blue-600 text-white hover:bg-blue-700 text-[11px] font-semibold"
                              >
                                Confirm Check-In
                              </button>
                            )}
                            {activeBooking.status === 'arrived' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  runAction(
                                    `Called ${activeBooking.tokenNumber} into S${slot.slotNumber} consultation.`,
                                    () =>
                                      receptionUpdateBookingStatus(activeBooking, 'in_consultation')
                                  )
                                }
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-[11px] font-semibold"
                              >
                                Call In
                              </button>
                            )}
                            {activeBooking.status === 'in_consultation' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  runAction(
                                    `Completed ${activeBooking.tokenNumber} and freed S${slot.slotNumber}.`,
                                    () => receptionUpdateBookingStatus(activeBooking, 'completed')
                                  )
                                }
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-800 text-white hover:bg-slate-900 text-[11px] font-semibold"
                              >
                                Complete & Free
                              </button>
                            )}
                            {(activeBooking.status === 'booked' || activeBooking.status === 'arrived') && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  runAction(
                                    `Updated OP Fee to ₹${opFeeDefaultAmount} (${opFeeMode}) for S${slot.slotNumber}.`,
                                    () =>
                                      updateReceptionOpFee({
                                        bookingId: activeBooking.id,
                                        opFeePaid: true,
                                        opFeeAmount: opFeeDefaultAmount,
                                        opFeeNote: `${opFeeMode} · Updated at Reception`,
                                      })
                                  )
                                }
                                className="min-h-[32px] px-2 py-1 rounded-lg border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50 text-[11px] font-semibold"
                              >
                                Update Fee
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                runAction(
                                  `Freed slot S${slot.slotNumber} back to open.`,
                                  () =>
                                    cancelExpiredAndNotifyNext({
                                      expiredBooking: activeBooking,
                                      nextBooking: null,
                                      reason: 'Slot released by Reception Desk',
                                    })
                                )
                              }
                              className="min-h-[32px] px-2 py-1 rounded-lg border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 text-[11px] font-semibold"
                            >
                              Free Slot
                            </button>
                          </>
                        )}

                        {!isBooked && !isMidEmergency && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              runAction(
                                `Slot ${slot.slotNumber} ${isOpen ? 'closed' : 'opened'}.`,
                                () =>
                                  toggleIndividualSlot(
                                    selectedDoctor.id,
                                    slot.slotNumber,
                                    isOpen ? 'closed' : 'open'
                                  )
                              )
                            }
                            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 text-[11px] font-semibold"
                          >
                            {isOpen ? 'Close Slot' : 'Open Slot'}
                          </button>
                        )}

                        {isOpen && nextForOpenSlot && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              runAction(
                                `Sent request to ${nextForOpenSlot.tokenNumber} (${nextForOpenSlot.patientName}) to move into S${slot.slotNumber} (${slot.timeLabel}).`,
                                () =>
                                  sendEarlierSlotOffer({
                                    targetBooking: nextForOpenSlot,
                                    openSlot: slot,
                                  })
                              )
                            }
                            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-blue-600 text-white hover:bg-blue-700 text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <ArrowUpRight className="w-3 h-3" />
                            <span>Offer to {nextForOpenSlot.tokenNumber}</span>
                          </button>
                        )}

                        {!isBooked && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              runAction(
                                isMidEmergency
                                  ? `Released S${slot.slotNumber} mid-queue emergency hold back to open.`
                                  : `Held mid-queue S${slot.slotNumber} for Emergency (${emergencyDuration}m+).`,
                                () =>
                                  toggleMidQueueEmergencyHold({
                                    doctorId: selectedDoctor.id,
                                    slotNumber: slot.slotNumber,
                                    holdEmergency: !isMidEmergency,
                                    durationMins: emergencyDuration,
                                    note: emergencyNote,
                                    allSlots: doctorSlots,
                                  })
                              )
                            }
                            className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                              isMidEmergency
                                ? 'bg-white border border-amber-400 text-amber-900 hover:bg-amber-100'
                                : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                            }`}
                          >
                            {isMidEmergency ? 'Free Emergency Hold' : `Emergency Hold (${emergencyDuration}m)`}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>

          {/* 2 Emergency Slots Control (Min 60 min hold) */}
          <div className="pt-5 border-t border-slate-200">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  2 Emergency Slots (At Least 1 Hour Buffer · Non-Bookable by Patients)
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="em-dur" className="text-xs font-medium text-slate-600">
                  Hold Duration:
                </label>
                <select
                  id="em-dur"
                  value={emergencyDuration}
                  onChange={(e) => setEmergencyDuration(Number(e.target.value))}
                  className="min-h-[38px] px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-mono-tabular bg-white"
                >
                  <option value={60}>60 mins (1 hr)</option>
                  <option value={90}>90 mins (1.5 hrs)</option>
                  <option value={120}>120 mins (2 hrs)</option>
                  <option value={180}>180 mins (3 hrs)</option>
                </select>
                <input
                  type="text"
                  value={emergencyNote}
                  onChange={(e) => setEmergencyNote(e.target.value)}
                  placeholder="Optional emergency note"
                  maxLength={120}
                  className="min-h-[38px] px-3 py-1 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {emergencySlots.map((slot) => {
                const isActive = slot.status === 'emergency_active';
                return (
                  <div
                    key={slot.slotNumber}
                    className={`p-4 rounded-xl border flex items-center justify-between gap-3 ${
                      isActive
                        ? 'bg-amber-50 border-amber-300'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-amber-700" />
                        <span>{slot.timeLabel}</span>
                      </p>
                      <p className="text-xs text-slate-600 mt-1">{slot.emergencyNote}</p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        runAction(
                          `${slot.timeLabel} ${isActive ? 'released to reserved' : `activated for ${emergencyDuration} mins`}.`,
                          async () => {
                            await toggleEmergencySlot({
                              doctorId: selectedDoctor.id,
                              slotNumber: slot.slotNumber,
                              activate: !isActive,
                              durationMins: emergencyDuration,
                              note: emergencyNote,
                              allSlots: doctorSlots,
                            });
                            if (!isActive) {
                              const smsRes = await broadcastDoctorStatusSms({
                                doctor: selectedDoctor,
                                bookings: allBookings,
                                customMessage: `Emergency care hold activated (${emergencyDuration} mins buffer). Expect ~${emergencyDuration} mins additional queue delay.`,
                              });
                              if (smsRes.total > 0) {
                                return `${slot.timeLabel} activated (${emergencyDuration}m) & sent delay update to ${smsRes.deliveredCount}/${smsRes.total} registered patient phone(s).`;
                              }
                            }
                          }
                        )
                      }
                      className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold shrink-0 ${
                        isActive
                          ? 'bg-white border border-amber-300 text-amber-900 hover:bg-amber-100'
                          : 'bg-amber-600 text-white hover:bg-amber-700'
                      }`}
                    >
                      {isActive ? 'End Emergency Hold' : `Activate (${emergencyDuration}m+)`}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 2. All Patient Bookings & 15-Min Countdown Control (Reception Only) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
          <div>
            <h3 className="font-display text-lg font-bold text-slate-900">
              All Patient Bookings & 15-Min OP Fee / Check-In Monitor ({filteredBookings.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              15-minute check-in confirmation is done strictly by Reception after marking OP Fee Paid. Expired timers flag unconfirmed patients so Reception can cancel & notify the next patient.
              {pendingCheckinCount > 0 && (
                <span className="font-semibold text-amber-800">
                  {' '}· {pendingCheckinCount} pending check-in ({missedCheckinCount} timer expired)
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-slate-200 bg-slate-50 text-xs">
              <label htmlFor="rec-op-fee" className="font-semibold text-slate-600">
                OP Fee ₹
              </label>
              <input
                id="rec-op-fee"
                type="number"
                min={0}
                max={50000}
                value={opFeeDefaultAmount}
                onChange={(e) => setOpFeeDefaultAmount(Math.max(0, Number(e.target.value)))}
                className="w-16 px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular"
              />
              <select
                aria-label="OP Fee payment mode"
                value={opFeeMode}
                onChange={(e) => setOpFeeMode(e.target.value as 'UPI' | 'Cash' | 'Card')}
                className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="UPI">UPI</option>
                <option value="Cash">Cash</option>
                <option value="Card">Card</option>
              </select>
            </div>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search patient, token, phone..."
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm"
            />
            <select
              aria-label="Filter by appointment date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm bg-white font-mono-tabular"
            >
              <option value="all">All Dates</option>
              {availableBookingDates.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              value={bookingFilter}
              onChange={(e) =>
                setBookingFilter(
                  e.target.value as 'all' | 'pending_15m' | 'expired_15m' | BookingStatus
                )
              }
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm bg-white"
            >
              <option value="all">All Statuses</option>
              <option value="expired_15m">Flagged: Timer Expired</option>
              <option value="pending_15m">Pending 15m Check-In</option>
              <option value="booked">Booked</option>
              <option value="arrived">Arrived (Confirmed)</option>
              <option value="in_consultation">In Consultation</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        </div>

        {updateComposerBookingId && (() => {
          const targetBooking = allBookings.find((item) => item.id === updateComposerBookingId);
          if (!targetBooking) return null;
          const targetDoctor = doctors.find((d) => d.id === targetBooking.doctorId);
          return (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(
                  `Sent appointment update to ${targetBooking.patientName} (${targetBooking.patientPhone || 'registered phone'}).`,
                  async () => {
                    const res = await sendPatientAppointmentUpdateSms({
                      booking: targetBooking,
                      doctor: targetDoctor,
                      updateMessage: customPatientUpdateMsg,
                    });
                    setUpdateComposerBookingId(null);
                    setCustomPatientUpdateMsg('');
                    if (!res.ok) {
                      throw new Error(res.error || 'Failed to send appointment update SMS.');
                    }
                    return res.delivered
                      ? `Sent SMS update to ${targetBooking.patientName} at ${res.toMasked || targetBooking.patientPhone}.`
                      : `Logged SMS update for ${targetBooking.tokenNumber} (${res.toMasked || targetBooking.patientPhone}).`;
                  }
                );
              }}
              className="mb-4 p-4 rounded-xl bg-blue-50 border border-blue-200 flex flex-col sm:flex-row sm:items-center gap-2.5"
            >
              <div className="text-xs text-blue-950 shrink-0">
                <p className="font-bold">
                  Send Update to {targetBooking.patientName} ({targetBooking.tokenNumber})
                </p>
                <p className="font-mono-tabular text-[11px] text-blue-800">
                  Registered Phone: {targetBooking.patientPhone || 'Resolved from profile'}
                </p>
              </div>
              <input
                type="text"
                maxLength={160}
                value={customPatientUpdateMsg}
                onChange={(e) => setCustomPatientUpdateMsg(e.target.value)}
                placeholder="Custom update message (leave blank to send live queue & doctor status)"
                className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg border border-blue-300 bg-white text-xs text-slate-900"
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                >
                  Send Update SMS
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUpdateComposerBookingId(null);
                    setCustomPatientUpdateMsg('');
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg border border-blue-200 bg-white text-blue-900 text-xs font-semibold hover:bg-blue-100"
                >
                  Cancel
                </button>
              </div>
            </form>
          );
        })()}

        {missedCheckinCount > 0 && (
          <div className="mb-5 p-4 rounded-xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs sm:text-sm font-bold text-rose-900">
                  {missedCheckinCount} Patient{missedCheckinCount > 1 ? 's' : ''} Flagged — 15-Minute Check-In Timer Expired
                </p>
                <p className="text-xs text-rose-800 mt-0.5">
                  Presence is unconfirmed. Cancel an expired booking to request the next person in queue, or leave the slot free / set a mid-queue emergency hold.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                setBookingFilter(bookingFilter === 'expired_15m' ? 'all' : 'expired_15m')
              }
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-rose-700 text-white text-xs font-semibold hover:bg-rose-800 shrink-0"
            >
              {bookingFilter === 'expired_15m' ? 'Show All Bookings' : 'Filter Flagged Expired'}
            </button>
          </div>
        )}

        {filteredBookings.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-xl">
            No bookings match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-xs">
                  <th className="py-3 pr-4 font-semibold">Token</th>
                  <th className="py-3 pr-4 font-semibold">Patient & Phone</th>
                  <th className="py-3 pr-4 font-semibold">Doctor & Slot</th>
                  <th className="py-3 pr-4 font-semibold">15m Check-In & OP Fee</th>
                  <th className="py-3 pr-4 font-semibold">Status & Queue</th>
                  <th className="py-3 font-semibold text-right">Reception Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredBookings.map((b) => {
                  const countdown = getCheckinCountdown(b, nowMs);
                  const missed15m = b.status === 'booked' && !b.presenceUpdated && countdown.isExpired;
                  const nextInQueue =
                    b.status === 'booked' ? findNextQueuedPatient(b) : null;

                  return (
                    <tr
                      key={b.id}
                      className={missed15m ? 'bg-rose-50/60 hover:bg-rose-50' : 'hover:bg-slate-50/70'}
                    >
                      <td className="py-3.5 pr-4 font-mono-tabular font-bold text-blue-700 whitespace-nowrap">
                        {b.tokenNumber}
                      </td>
                      <td className="py-3.5 pr-4">
                        <p className="font-semibold text-slate-900">{b.patientName}</p>
                        <p className="text-xs font-mono-tabular text-slate-500">{b.patientPhone}</p>
                      </td>
                      <td className="py-3.5 pr-4">
                        <p className="font-medium text-slate-900">{b.doctorName}</p>
                        {b.appointmentDateDisplay && (
                          <p className="text-xs text-slate-700 font-medium">
                            {b.appointmentDateDisplay}
                          </p>
                        )}
                        <p className="text-xs font-mono-tabular text-slate-500">
                          {b.slotTimeLabel} (Check-in by {b.checkinDeadlineLabel})
                        </p>
                      </td>
                      <td className="py-3.5 pr-4 text-xs space-y-1.5">
                        {b.presenceUpdated ? (
                          <div className="space-y-1">
                            <span className="font-semibold text-emerald-700 inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Confirmed · Slot Unlocked</span>
                            </span>
                            <p className="text-[11px] font-mono-tabular font-semibold text-emerald-800">
                              OP Fee Paid{b.opFeeAmount ? ` · ₹${b.opFeeAmount}` : ''}{' '}
                              {b.opFeeNote ? `(${b.opFeeNote})` : ''}
                            </p>
                            {(b.status === 'arrived' || b.status === 'in_consultation') && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  runAction(
                                    `Updated OP Fee to ₹${opFeeDefaultAmount} (${opFeeMode}) for ${b.tokenNumber}.`,
                                    () =>
                                      updateReceptionOpFee({
                                        bookingId: b.id,
                                        opFeePaid: true,
                                        opFeeAmount: opFeeDefaultAmount,
                                        opFeeNote: `${opFeeMode} · Updated at Reception`,
                                      })
                                  )
                                }
                                className="text-[11px] font-semibold text-blue-700 hover:underline"
                              >
                                Update Fee to ₹{opFeeDefaultAmount} ({opFeeMode})
                              </button>
                            )}
                          </div>
                        ) : b.status === 'cancelled' || b.status === 'completed' ? (
                          <div className="space-y-0.5">
                            <span className="text-slate-500 font-medium">Closed</span>
                            {b.opFeePaid && (
                              <p className="text-[11px] font-mono-tabular text-slate-500">
                                OP Fee Paid (₹{b.opFeeAmount || opFeeDefaultAmount})
                              </p>
                            )}
                          </div>
                        ) : (
                          <>
                            {missed15m ? (
                              <div className="space-y-0.5">
                                <span className="font-mono-tabular font-bold text-rose-700 inline-flex items-center gap-1">
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                  <span>Flagged · {countdown.displayLabel}</span>
                                </span>
                                <p className="text-[11px] text-rose-700">
                                  OP fee & check-in unconfirmed
                                </p>
                              </div>
                            ) : countdown.isCountingDown ? (
                              <span
                                className={`font-mono-tabular font-bold inline-flex items-center gap-1 ${
                                  countdown.isUrgent ? 'text-rose-700' : 'text-amber-700'
                                }`}
                              >
                                <Timer className="w-3.5 h-3.5 shrink-0" />
                                <span>{countdown.displayLabel}</span>
                              </span>
                            ) : (
                              <div className="flex flex-col items-start gap-1">
                                <span className="font-mono-tabular font-semibold text-slate-700 inline-flex items-center gap-1">
                                  <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  <span>{countdown.displayLabel}</span>
                                </span>
                                {b.status === 'booked' && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      runAction(
                                        `Started 15:00 check-in countdown for ${b.tokenNumber} (${b.patientName}).`,
                                        () => startReceptionCheckinTimer(b.id, 15)
                                      )
                                    }
                                    className="text-[11px] font-semibold text-blue-700 hover:underline"
                                  >
                                    Start 15m Timer Now
                                  </button>
                                )}
                              </div>
                            )}

                            {b.status === 'booked' && (
                              <div>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    runAction(
                                      b.opFeePaid
                                        ? `Marked OP Fee unpaid for ${b.tokenNumber}.`
                                        : `Marked OP Fee Paid (₹${opFeeDefaultAmount} · ${opFeeMode}) for ${b.tokenNumber}.`,
                                      () =>
                                        updateReceptionOpFee({
                                          bookingId: b.id,
                                          opFeePaid: !b.opFeePaid,
                                          opFeeAmount: opFeeDefaultAmount,
                                          opFeeNote: `${opFeeMode} · Paid at Reception`,
                                        })
                                    )
                                  }
                                  className={`min-h-[30px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
                                    b.opFeePaid
                                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                                      : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                                  }`}
                                >
                                  <Receipt className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    {b.opFeePaid
                                      ? `OP Fee Paid (₹${b.opFeeAmount || opFeeDefaultAmount})`
                                      : `Mark OP Fee Paid (₹${opFeeDefaultAmount})`}
                                  </span>
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </td>
                      <td className="py-3.5 pr-4 text-xs">
                        <p className="font-semibold capitalize text-slate-800 whitespace-nowrap">
                          {b.status.replace('_', ' ')}
                        </p>
                        {b.offerStatus === 'pending' && b.offeredSlotTimeLabel && (
                          <p className="text-[11px] font-semibold text-blue-700 mt-0.5">
                            Requested move to {b.offeredSlotTimeLabel}
                          </p>
                        )}
                        {b.offerStatus === 'accepted' && (
                          <p className="text-[11px] font-semibold text-emerald-700 mt-0.5">
                            Accepted earlier slot
                          </p>
                        )}
                        {b.offerStatus === 'declined' && (
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Declined move (kept slot)
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {(b.status === 'booked' || b.status === 'arrived') && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setUpdateComposerBookingId(b.id);
                                setCustomPatientUpdateMsg('');
                              }}
                              className="min-h-[36px] px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>Update SMS</span>
                            </button>
                          )}
                          {b.status === 'booked' && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  runAction(
                                    smsConfigured
                                      ? `Sent 30-min slot SMS reminder to ${b.patientName} (${b.tokenNumber}).`
                                      : `Logged 30-min SMS reminder for ${b.tokenNumber} (configure Twilio secrets for live delivery).`,
                                    async () => {
                                      const docRoom = doctors.find((d) => d.id === b.doctorId)?.roomNumber;
                                      await send30MinReminderSms(b, docRoom);
                                    }
                                  )
                                }
                                className="min-h-[36px] px-2.5 py-1 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 text-xs font-semibold inline-flex items-center gap-1"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                                <span>30m SMS</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  runAction(
                                    smsConfigured
                                      ? `Sent 15-min check-in SMS reminder to ${b.patientName} (${b.tokenNumber}).`
                                      : `Logged 15-min SMS reminder for ${b.tokenNumber} (configure Twilio secrets for live delivery).`,
                                    async () => {
                                      const docRoom = doctors.find((d) => d.id === b.doctorId)?.roomNumber;
                                      await send15MinReminderSms(b, docRoom);
                                    }
                                  )
                                }
                                className="min-h-[36px] px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 text-xs font-semibold inline-flex items-center gap-1"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                                <span>15m SMS</span>
                              </button>
                            </>
                          )}
                          {b.status === 'booked' && (
                            <button
                              type="button"
                              disabled={busy || !b.opFeePaid}
                              title={
                                b.opFeePaid
                                  ? 'Confirm 15-minute Reception check-in'
                                  : 'Mark OP Fee Paid first before confirming check-in'
                              }
                              onClick={() =>
                                runAction(
                                  `Confirmed OP Fee & 15m Check-In for ${b.tokenNumber} (${b.patientName}).`,
                                  () =>
                                    receptionAcceptAppointment(b, {
                                      opFeePaid: true,
                                      opFeeAmount: b.opFeeAmount || opFeeDefaultAmount,
                                      opFeeNote: b.opFeeNote || `${opFeeMode} · Paid at Reception`,
                                      note: missed15m
                                        ? `OP Fee Paid (₹${b.opFeeAmount || opFeeDefaultAmount}) · Confirmed by Reception (late override)`
                                        : `OP Fee Paid (₹${b.opFeeAmount || opFeeDefaultAmount}) · 15m Check-In confirmed by Reception`,
                                    })
                                )
                              }
                              className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold ${
                                b.opFeePaid
                                  ? 'bg-blue-600 text-white hover:bg-blue-700'
                                  : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                              }`}
                            >
                              {b.opFeePaid ? 'Confirm Check-In' : 'Pay OP Fee to Confirm'}
                            </button>
                          )}
                          {b.status === 'arrived' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                runAction(`Moved ${b.tokenNumber} into consultation.`, () =>
                                  receptionUpdateBookingStatus(b, 'in_consultation')
                                )
                              }
                              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-semibold"
                            >
                              Call In
                            </button>
                          )}
                          {b.status === 'in_consultation' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                runAction(`Completed ${b.tokenNumber}.`, () =>
                                  receptionUpdateBookingStatus(b, 'completed')
                                )
                              }
                              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 hover:bg-slate-200 text-xs font-semibold"
                            >
                              Complete
                            </button>
                          )}

                          {missed15m && nextInQueue && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                runAction(
                                  `Cancelled expired ${b.tokenNumber} and sent earlier-slot request to ${nextInQueue.tokenNumber} (${nextInQueue.patientName}).`,
                                  () =>
                                    cancelExpiredAndNotifyNext({
                                      expiredBooking: b,
                                      nextBooking: nextInQueue,
                                    })
                                )
                              }
                              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-rose-600 text-white hover:bg-rose-700 text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <ArrowUpRight className="w-3.5 h-3.5" />
                              <span>Cancel & Request {nextInQueue.tokenNumber}</span>
                            </button>
                          )}

                          {b.status !== 'cancelled' && b.status !== 'completed' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                runAction(
                                  `Cancelled ${b.tokenNumber} (${missed15m ? '15m timer expired' : 'cancelled by Reception'}) and freed slot S${b.slotNumber} (${b.slotTimeLabel}).`,
                                  () =>
                                    cancelExpiredAndNotifyNext({
                                      expiredBooking: b,
                                      nextBooking: null,
                                      reason: !b.presenceUpdated
                                        ? 'Cancelled by Reception: 15-min check-in timer expired'
                                        : 'Cancelled by Reception Desk',
                                    })
                                )
                              }
                              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 text-xs font-semibold"
                            >
                              {missed15m ? 'Cancel & Free Slot' : !b.presenceUpdated ? 'Cancel (No 15m Check-In)' : 'Cancel'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 3. Twilio SMS Notification Dispatch Log */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-start gap-3">
            <MessageSquare className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="font-display text-lg font-bold text-slate-900">
                Patient SMS Notifications (Twilio)
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Automatically dispatches booking confirmations, 30-min prior slot reminders, OP fee & 15-min check-in updates, queue call-ins, and earlier-slot alerts to patient phones.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                smsConfigured
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              {smsConfigured
                ? 'Twilio SMS Gateway Active'
                : 'Add Twilio Secrets to Deliver SMS'}
            </span>
            <button
              type="button"
              onClick={() => void refreshSmsLogs()}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {!smsConfigured && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
            Configure <code className="font-mono-tabular font-semibold">TWILIO_ACCOUNT_SID</code>,{' '}
            <code className="font-mono-tabular font-semibold">TWILIO_AUTH_TOKEN</code>, and{' '}
            <code className="font-mono-tabular font-semibold">TWILIO_PHONE_NUMBER</code> in AI Studio{' '}
            <strong>Settings → Secrets</strong> to send live SMS messages to patient phones.
          </div>
        )}

        {smsLogs.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-xl">
            No SMS notifications dispatched yet in this server session. Bookings, check-in confirmations, call-ins, and 15m reminders will appear here.
          </p>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {smsLogs.slice(0, 15).map((log) => (
              <div
                key={log.id}
                className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular font-bold text-blue-700">
                      {log.tokenNumber}
                    </span>
                    <span className="font-semibold text-slate-900">{log.patientName}</span>
                    <span className="font-mono-tabular text-slate-500">{log.toMasked}</span>
                    <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-medium text-slate-700">
                      {log.eventType.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 line-clamp-2">{log.messagePreview}</p>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <span
                    className={`inline-block font-semibold text-[11px] ${
                      log.delivered
                        ? 'text-emerald-700'
                        : log.mode === 'unconfigured'
                          ? 'text-amber-800'
                          : 'text-rose-700'
                    }`}
                  >
                    {log.delivered
                      ? 'Delivered'
                      : log.mode === 'unconfigured'
                        ? 'Twilio Secrets Needed'
                        : 'Failed'}
                  </span>
                  <p className="text-[10px] font-mono-tabular text-slate-500 mt-0.5">
                    {new Date(log.createdAtIso).toLocaleTimeString()}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 4. Reception Access Control, Multi-Desk Allotment (Min 3 Desks) & Portal Links */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-6">
        <div className="flex items-start gap-3 pb-4 border-b border-slate-100">
          <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          <div>
            <h3 className="font-display text-lg font-bold text-slate-900">
              {canManageDesks
                ? 'Management Desk & Multi-Desk Allotment (Min 3 Desks)'
                : `Allotted Reception Access · Desk ${activeDeskNumber}`}
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              {canManageDesks ? (
                <>
                  Signed in as {isPrimaryReception ? 'primary admin' : 'Management Desk member'}{' '}
                  <span className="font-mono-tabular font-semibold text-slate-900">
                    {currentUserEmail}
                  </span>{' '}
                  (Active Desk: <span className="font-mono-tabular font-semibold">{activeDeskNumber}</span>). Waiting list entries from anyone verifying a Reception Desk password arrive here so you can approve or deny them and allot Desk numbers (Desk 100, 101, 102, or custom desks).
                </>
              ) : (
                <>
                  Allotted Desk <span className="font-mono-tabular font-semibold text-slate-900">{activeDeskNumber}</span> · Signed in as{' '}
                  <span className="font-mono-tabular font-semibold text-slate-900">
                    {currentUserEmail}
                  </span>
                  . Managed by{' '}
                  <span className="font-mono-tabular font-semibold text-slate-900">
                    {BOOTSTRAP_RECEPTION_EMAIL}
                  </span>
                  .
                </>
              )}
            </p>
          </div>
        </div>

        {canManageDesks && (
          <div className="space-y-5 pb-5 border-b border-slate-100">
            {/* Minimum 3 Reception Desks Overview Strip */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-slate-900">
                  Reception Desks (Minimum 3 Desks Active: 100, 101, 102)
                </h4>
                <div className="flex items-center gap-2">
                  <input
                    aria-label="Custom desk number"
                    type="text"
                    maxLength={20}
                    value={customDeskLinkId}
                    onChange={(e) => setCustomDeskLinkId(e.target.value)}
                    placeholder="Desk 103"
                    className="w-24 min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-mono-tabular"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const cleanId = customDeskLinkId.trim().replace(/[^a-zA-Z0-9_-]/g, '') || '103';
                      navigator.clipboard.writeText(
                        buildPortalUrl(window.location.origin, 'reception', cleanId)
                      );
                      setToast(`Copied Desk ${cleanId} Reception link.`);
                    }}
                    className="min-h-[34px] px-3 py-1 rounded-lg border border-blue-200 bg-blue-50 text-blue-800 text-xs font-semibold hover:bg-blue-100 inline-flex items-center gap-1"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Extra Desk Link</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {Array.from(
                  new Set([
                    ...RECEPTION_DESK_NUMBERS,
                    ...activeAllottedReceptions.map((a) => a.deskNumber || RECEPTION_ACCESS_ID),
                  ])
                ).map((deskNum) => {
                  const deskStaff = activeAllottedReceptions.filter(
                    (a) => (a.deskNumber || RECEPTION_ACCESS_ID) === deskNum
                  );
                  return (
                    <div
                      key={deskNum}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col justify-between gap-2.5"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-tabular text-xs font-bold text-blue-800">
                            Desk {deskNum}
                          </span>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                              deskStaff.length > 0
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-white text-slate-600 border border-slate-200'
                            }`}
                          >
                            {deskStaff.length > 0 ? `${deskStaff.length} Allotted` : 'Primary / Open'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-1.5 truncate">
                          {deskStaff.length > 0
                            ? deskStaff.map((s) => s.email).join(', ')
                            : `Available (or ${BOOTSTRAP_RECEPTION_EMAIL})`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(
                            buildPortalUrl(window.location.origin, 'reception', deskNum)
                          );
                          setToast(`Copied Desk ${deskNum} Reception link.`);
                        }}
                        className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center gap-1.5"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy Desk {deskNum} Link</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Incoming Messages / Requests to adithyateegala07@gmail.com */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-bold text-slate-900">
                    Incoming Reception Messages ({pendingReceptionRequests.length})
                  </h4>
                  <span className="text-[11px] font-semibold text-slate-500">
                    Allow or Deny + Allot Desk
                  </span>
                </div>

                {pendingReceptionRequests.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">
                    No pending messages right now. Anyone opening the Reception Desk tab or link can send a message here for you to allow or deny.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {pendingReceptionRequests.map((req, idx) => {
                      const defaultDesk =
                        RECEPTION_DESK_NUMBERS[idx % RECEPTION_DESK_NUMBERS.length];
                      const chosenDesk = requestDeskSelections[req.uid] ?? defaultDesk;
                      return (
                        <div
                          key={req.uid}
                          className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 truncate">
                              {req.displayName}
                            </p>
                            <p className="text-xs font-mono-tabular text-blue-700 truncate">
                              {req.email}
                            </p>
                            {req.note && (
                              <p className="text-xs text-slate-700 mt-1.5 p-2 rounded-lg bg-slate-50 border border-slate-200">
                                Message: &ldquo;{req.note}&rdquo;
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <label
                              htmlFor={`desk-pick-${req.uid}`}
                              className="text-[11px] font-semibold text-slate-600"
                            >
                              Allot Desk #:
                            </label>
                            <input
                              id={`desk-pick-${req.uid}`}
                              list={`desk-presets-${req.uid}`}
                              type="text"
                              maxLength={20}
                              value={chosenDesk}
                              onChange={(e) =>
                                setRequestDeskSelections((prev) => ({
                                  ...prev,
                                  [req.uid]: e.target.value,
                                }))
                              }
                              placeholder="100 / 101 / 102"
                              className="w-24 min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-mono-tabular bg-white"
                            />
                            <datalist id={`desk-presets-${req.uid}`}>
                              {RECEPTION_DESK_NUMBERS.map((d) => (
                                <option key={d} value={d} />
                              ))}
                              <option value="103" />
                              <option value="104" />
                            </datalist>

                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                const finalDesk = chosenDesk.trim() || defaultDesk;
                                void runAction(
                                  `Allowed ${req.email} and allotted Desk ${finalDesk}.`,
                                  () =>
                                    allotReceptionRequest({
                                      request: req,
                                      deskNumber: finalDesk,
                                      primaryEmail: currentUserEmail,
                                    })
                                );
                              }}
                              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              <span>Allow & Allot Desk</span>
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
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Allowed Reception Staff & Assigned Desk Numbers */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-bold text-slate-900">
                    Allowed Reception Staff & Desks ({activeAllottedReceptions.length})
                  </h4>
                  <span className="text-[11px] font-semibold text-emerald-700">
                    Min 3 Desks (100, 101, 102)
                  </span>
                </div>

                {activeAllottedReceptions.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">
                    Only primary admin ({BOOTSTRAP_RECEPTION_EMAIL}) currently holds Reception access. Allow incoming requests to allot Desks 100, 101, 102, or additional desk numbers.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {activeAllottedReceptions.map((allotted) => {
                      const currentDesk = allotted.deskNumber || RECEPTION_ACCESS_ID;
                      const editedDesk = allottedDeskEdits[allotted.uid] ?? currentDesk;
                      return (
                        <div
                          key={allotted.uid}
                          className="p-3 rounded-xl bg-white border border-emerald-200 space-y-2"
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

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <input
                              aria-label={`Desk number for ${allotted.email}`}
                              list={`edit-desk-presets-${allotted.uid}`}
                              type="text"
                              maxLength={20}
                              value={editedDesk}
                              onChange={(e) =>
                                setAllottedDeskEdits((prev) => ({
                                  ...prev,
                                  [allotted.uid]: e.target.value,
                                }))
                              }
                              className="w-20 min-h-[34px] px-2 py-1 rounded-lg border border-slate-300 text-xs font-mono-tabular"
                            />
                            <datalist id={`edit-desk-presets-${allotted.uid}`}>
                              {RECEPTION_DESK_NUMBERS.map((d) => (
                                <option key={d} value={d} />
                              ))}
                              <option value="103" />
                              <option value="104" />
                            </datalist>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                runAction(
                                  `Updated ${allotted.email} to Desk ${editedDesk || currentDesk}.`,
                                  () =>
                                    updateAllottedReceptionDesk({
                                      userId: allotted.uid,
                                      deskNumber: editedDesk || currentDesk,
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
                                  `Denied / revoked Reception Desk access for ${allotted.email}.`,
                                  () =>
                                    revokeAllottedReception({
                                      userId: allotted.uid,
                                      primaryEmail: currentUserEmail,
                                    })
                                )
                              }
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100"
                            >
                              Deny / Revoke
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="flex items-start gap-3 mb-4">
          <Link2 className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
          <div>
            <h4 className="font-display text-base font-bold text-slate-900">
              Patient & Reception Portal Access Links
            </h4>
            <p className="text-xs text-slate-600 mt-0.5">
              Doctors have zero app involvement — only doctor schedules, attendance, and out statements are published here by Reception.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900">Patient Portal Link</p>
              <p className="text-[11px] text-slate-500 truncate font-mono-tabular mt-0.5">
                {buildPortalUrl(window.location.origin, 'patient')}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenPatientPortal && (
                <button
                  type="button"
                  onClick={onOpenPatientPortal}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-white border border-blue-200 text-xs font-semibold text-blue-700 hover:bg-blue-50 inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(buildPortalUrl(window.location.origin, 'patient'));
                  setToast('Patient Portal link copied.');
                }}
                className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </button>
            </div>
          </div>

          <div className="p-4 rounded-xl border border-sky-200 bg-sky-50/50 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-sky-950">My Tokens Link</p>
              <p className="text-[11px] text-sky-800 truncate font-mono-tabular mt-0.5">
                {buildPortalUrl(window.location.origin, 'tokens')}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenTokens && (
                <button
                  type="button"
                  onClick={onOpenTokens}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-white border border-sky-200 text-xs font-semibold text-sky-800 hover:bg-sky-100 inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(buildPortalUrl(window.location.origin, 'tokens'));
                  setToast('My Tokens link copied.');
                }}
                className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </button>
            </div>
          </div>

          <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/50 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-blue-950">
                Reception Desk Link · Desk <span className="font-mono-tabular">{activeDeskNumber}</span>
              </p>
              <p className="text-[11px] text-blue-800 truncate font-mono-tabular mt-0.5">
                {buildPortalUrl(window.location.origin, 'reception', activeDeskNumber)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(
                  buildPortalUrl(window.location.origin, 'reception', activeDeskNumber)
                );
                setToast(`Reception Desk link copied (Desk: ${activeDeskNumber}).`);
              }}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 inline-flex items-center gap-1.5 shrink-0"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </button>
          </div>

          <div className="p-4 rounded-xl border border-indigo-200 bg-indigo-50/50 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-indigo-950">Hospital Management Desk Link</p>
              <p className="text-[11px] text-indigo-800 truncate font-mono-tabular mt-0.5">
                {buildPortalUrl(window.location.origin, 'management')}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenManagementDesk && (
                <button
                  type="button"
                  onClick={onOpenManagementDesk}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(buildPortalUrl(window.location.origin, 'management'));
                  setToast('Hospital Management Desk link copied.');
                }}
                className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
