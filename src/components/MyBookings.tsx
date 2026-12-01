import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Copy,
  Receipt,
  Ticket,
  Trash2,
} from 'lucide-react';
import { buildPortalUrl } from '../lib/portalRouting';
import { addMinutesToClockLabel } from '../lib/seedData';
import {
  cancelPatientBooking,
  getTodayLocalIso,
  respondToSlotOffer,
} from '../services/hospitalService';
import { Booking, Doctor } from '../types/hospital';

interface MyBookingsProps {
  bookings: Booking[];
  doctors: Doctor[];
  isSignedIn: boolean;
  onSignIn: () => void;
  onGoToPortal: () => void;
  onBookingCleared?: () => void;
}

export function MyBookings({
  bookings,
  doctors,
  isSignedIn,
  onSignIn,
  onGoToPortal,
  onBookingCleared,
}: MyBookingsProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedLinkType, setCopiedLinkType] = useState<'tokens' | 'patient' | null>(null);

  function copyLink(type: 'tokens' | 'patient') {
    if (typeof window === 'undefined') return;
    navigator.clipboard.writeText(buildPortalUrl(window.location.origin, type));
    setCopiedLinkType(type);
    setTimeout(() => setCopiedLinkType(null), 2000);
  }

  if (!isSignedIn) {
    return (
      <section className="max-w-4xl mx-auto px-4 sm:px-6 py-12">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <Ticket className="w-10 h-10 text-blue-600 mx-auto mb-3" />
          <h2 className="font-display text-xl font-bold text-slate-900 mb-2">
            View Your Private Tokens & Bookings
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto mb-6">
            Sign in with your Email or Google account to view your personal appointment tokens, OP fee status, and 15-minute Reception check-in confirmation.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onSignIn}
              className="min-h-[44px] px-6 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-colors"
            >
              Sign In (Email / Google)
            </button>
            <button
              type="button"
              onClick={onGoToPortal}
              className="min-h-[44px] px-4 py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-sm font-semibold hover:bg-blue-100 inline-flex items-center gap-1.5"
            >
              <CalendarCheck className="w-4 h-4" />
              <span>Patient Portal</span>
            </button>
          </div>
          <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => copyLink('tokens')}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 text-xs font-semibold hover:bg-slate-100 inline-flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copiedLinkType === 'tokens' ? 'Token Link Copied' : 'Copy Token Link'}</span>
            </button>
            <button
              type="button"
              onClick={() => copyLink('patient')}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 text-xs font-semibold hover:bg-slate-100 inline-flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copiedLinkType === 'patient' ? 'Patient Link Copied' : 'Copy Patient Link'}</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  async function handleCancel(booking: Booking) {
    setBusyId(booking.id);
    setActionError(null);
    setActionMessage(null);
    try {
      await cancelPatientBooking(booking);
      onBookingCleared?.();
      setActionMessage(
        `Booking ${booking.tokenNumber} has been cancelled, cleared from your dashboard, and slot reopened.`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to cancel booking.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRespondOffer(booking: Booking, accept: boolean) {
    setBusyId(booking.id);
    setActionError(null);
    setActionMessage(null);
    try {
      await respondToSlotOffer({ booking, accept });
      if (accept && booking.offeredSlotNumber) {
        const newTok = `TOT-${String(booking.offeredSlotNumber).padStart(2, '0')}`;
        setActionMessage(
          `Moved up to earlier slot ${newTok} (${booking.offeredSlotTimeLabel})! Your previous slot is now open.`
        );
      } else {
        setActionMessage(
          `Kept your current slot ${booking.tokenNumber} (${booking.slotTimeLabel}). The earlier slot remains free.`
        );
      }
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Unable to process slot move request. The earlier slot may have already been taken.'
      );
    } finally {
      setBusyId(null);
    }
  }

  const sortedBookings = bookings
    .filter((b) => b.status !== 'completed' && b.status !== 'cancelled')
    .sort((a, b) => {
      const dateCmp = (a.appointmentDate || '').localeCompare(b.appointmentDate || '');
      if (dateCmp !== 0) return dateCmp;
      return a.slotNumber - b.slotNumber;
    });

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">
            My Bookings & Token Numbers
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Only your active appointments appear here (completed or cancelled bookings are cleared automatically). Visit Reception 15 minutes before your slot to pay the OP fee and get Reception confirmation.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onGoToPortal}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-blue-200 bg-blue-50 text-blue-700 text-xs sm:text-sm font-semibold hover:bg-blue-100 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <CalendarCheck className="w-4 h-4" />
            <span>Patient Portal</span>
          </button>
          <button
            type="button"
            onClick={() => copyLink('tokens')}
            className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>{copiedLinkType === 'tokens' ? 'Token Link Copied' : 'Token Link'}</span>
          </button>
          <button
            type="button"
            onClick={() => copyLink('patient')}
            className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>{copiedLinkType === 'patient' ? 'Patient Link Copied' : 'Patient Link'}</span>
          </button>
        </div>
      </div>

      {actionMessage && (
        <div className="mb-4 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 font-medium">
          {actionMessage}
        </div>
      )}
      {actionError && (
        <div className="mb-4 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-900 font-medium">
          {actionError}
        </div>
      )}

      {sortedBookings.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <Ticket className="w-9 h-9 text-slate-400 mx-auto mb-3" />
          <h3 className="font-display text-lg font-bold text-slate-900 mb-1">
            No Active Appointments
          </h3>
          <p className="text-sm text-slate-600 mb-5">
            Completed or cancelled appointments are cleared from your dashboard. Select a specialist from the Patient Portal to reserve a new appointment token.
          </p>
          <button
            type="button"
            onClick={onGoToPortal}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700"
          >
            Browse Doctors & Slots
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {sortedBookings.map((booking) => {
            const doctor = doctors.find((d) => d.id === booking.doctorId);
            const doctorAvailable = doctor ? doctor.isAvailable : false;
            const docAttendance =
              doctor?.attendanceStatus || (doctorAvailable ? 'present' : 'absent');
            const normalWait = doctor ? doctor.estimatedWaitMins : 0;
            const emergencyAdded =
              doctor && doctor.emergencyHoldMinutes > 0 ? doctor.emergencyHoldMinutes : 60;
            const emergencyWait = normalWait + emergencyAdded;
            const emergencySlotClock = addMinutesToClockLabel(
              booking.slotTimeLabel,
              emergencyAdded
            );
            const todayIso = getTodayLocalIso();
            const isFutureBooking = Boolean(
              booking.appointmentDate && booking.appointmentDate > todayIso
            );
            const isCancelled = booking.status === 'cancelled';
            const isCompleted = booking.status === 'completed';
            const canCancel =
              (booking.status === 'booked' || booking.status === 'arrived') &&
              (doctorAvailable || isFutureBooking);

            return (
              <div
                key={booking.id}
                className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6"
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1">
                      <span className="font-mono-tabular font-bold text-blue-700 text-sm">
                        {booking.tokenNumber}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{booking.doctorSpecialization}</span>
                      {doctor && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">{doctor.roomNumber}</span>
                        </>
                      )}
                    </div>
                    <h3 className="font-display text-lg font-bold text-slate-900">
                      {booking.doctorName}
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Patient: <span className="font-semibold text-slate-800">{booking.patientName}</span>
                      {booking.patientPhone && (
                        <>
                          {' · '}
                          <span className="font-mono-tabular text-slate-500">
                            SMS: {booking.patientPhone}
                          </span>
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <div>
                      <p className="text-slate-500">Day, Date & Year</p>
                      <p className="text-sm font-bold text-slate-900">
                        {booking.appointmentDateDisplay || 'Today · OPD Queue'}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Case 1 · Normal Timing</p>
                      <p className="font-mono-tabular text-sm font-bold text-slate-900">
                        {booking.slotTimeLabel}
                      </p>
                      <p className="font-mono-tabular text-[11px] text-slate-500">
                        Wait: {doctor ? `${normalWait} mins` : 'Syncing'}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Case 2 · With Emergency</p>
                      <p className="font-mono-tabular text-sm font-bold text-amber-800">
                        {emergencySlotClock}
                      </p>
                      <p className="font-mono-tabular text-[11px] text-amber-700">
                        Wait: {doctor ? `${emergencyWait} mins` : 'Syncing'}{' '}
                        ({doctor && doctor.emergencyHoldMinutes > 0 ? 'Active' : '+60m buffer'})
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Check-In By (15m prior)</p>
                      <p className="font-mono-tabular text-sm font-bold text-blue-700">
                        {booking.checkinDeadlineLabel}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Doctor availability, mid-shift exit / out statement & presence status */}
                <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      {docAttendance === 'present' ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span className="text-emerald-700">
                            Doctor Present · Expected Arrival: {doctor?.expectedArrivalTime}
                          </span>
                        </>
                      ) : docAttendance === 'mid_shift_exit' ? (
                        <>
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                          <span className="text-amber-800">
                            Mid-Shift Exit ({doctor?.outTimeLabel || 'Out'}) · Expected Return: {doctor?.expectedArrivalTime || 'Pending'}
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                          <span className="text-rose-700">
                            Doctor Absent · Expected Arrival: {doctor?.expectedArrivalTime || 'Pending'}
                          </span>
                        </>
                      )}
                    </div>

                    {!doctorAvailable && doctor?.outStatement && (
                      <p className="text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                        Reception Out Statement: “{doctor.outStatement}”
                      </p>
                    )}

                    {(booking.presenceNote.includes('Moved from Today') ||
                      booking.presenceNote.includes('Flow shifted')) && (
                      <p className="text-xs font-semibold text-blue-900 bg-blue-50 border border-blue-200 rounded-lg px-2.5 py-1.5">
                        Doctor Unavailable · Queue Updated: {booking.presenceNote}
                      </p>
                    )}

                    <div className="flex items-center gap-2 text-xs text-slate-600">
                      <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>
                        Status: <strong className="text-slate-900 capitalize">{booking.status.replace('_', ' ')}</strong>
                        {' · '}
                        {booking.presenceNote}
                      </span>
                    </div>

                    <div
                      className={`inline-flex flex-wrap items-center gap-2 text-xs font-semibold px-3 py-1.5 rounded-lg border ${
                        booking.presenceUpdated && booking.opFeePaid
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : booking.opFeePaid
                            ? 'bg-blue-50 border-blue-200 text-blue-800'
                            : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      <Receipt className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {booking.presenceUpdated
                          ? `OP Fee Paid${booking.opFeeAmount ? ` (₹${booking.opFeeAmount})` : ''} · 15m Check-In Confirmed by Reception`
                          : booking.opFeePaid
                            ? `OP Fee Paid (₹${booking.opFeeAmount || 300}) · Awaiting Reception Check-In Confirmation`
                            : `OP Fee Pending · Visit Reception by ${booking.checkinDeadlineLabel} to pay OP fee & confirm check-in`}
                      </span>
                    </div>
                  </div>

                  {!isCancelled && !isCompleted && (
                    <div className="flex flex-wrap items-center gap-3 shrink-0">
                      <button
                        type="button"
                        disabled={!canCancel || busyId === booking.id}
                        onClick={() => handleCancel(booking)}
                        title={
                          canCancel
                            ? 'Cancel your appointment'
                            : "Today's cancellation is locked while the doctor is unavailable"
                        }
                        className="min-h-[44px] px-4 py-2.5 rounded-xl border border-rose-200 text-rose-700 bg-white hover:bg-rose-50 disabled:opacity-50 disabled:cursor-not-allowed text-xs sm:text-sm font-semibold inline-flex items-center gap-2"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>
                          {canCancel
                            ? 'Cancel Booking'
                            : 'Cancel Locked (Doctor Unavailable Today)'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Queue Advancement Request from Reception */}
                {!isCancelled &&
                  !isCompleted &&
                  booking.offerStatus === 'pending' &&
                  booking.offeredSlotNumber &&
                  booking.offeredSlotTimeLabel && (
                    <div className="mt-4 p-4 rounded-xl bg-blue-50 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <p className="text-xs font-bold text-blue-900 flex items-center gap-1.5">
                          <ArrowUpRight className="w-4 h-4 text-blue-700 shrink-0" />
                          <span>
                            Earlier Slot Available Request · Move to TOT-
                            {String(booking.offeredSlotNumber).padStart(2, '0')} (
                            {booking.offeredSlotTimeLabel})
                          </span>
                        </p>
                        <p className="text-xs text-blue-800">
                          A patient ahead did not complete check-in in time. Accept to advance into{' '}
                          <span className="font-mono-tabular font-semibold">
                            {booking.offeredSlotTimeLabel}
                          </span>{' '}
                          (check-in by{' '}
                          <span className="font-mono-tabular font-semibold">
                            {booking.offeredCheckinDeadlineLabel}
                          </span>
                          ), or decline to keep your current slot.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyId === booking.id}
                          onClick={() => handleRespondOffer(booking, true)}
                          className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs sm:text-sm font-semibold hover:bg-blue-700 disabled:opacity-60"
                        >
                          Accept Earlier Slot
                        </button>
                        <button
                          type="button"
                          disabled={busyId === booking.id}
                          onClick={() => handleRespondOffer(booking, false)}
                          className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs sm:text-sm font-semibold hover:bg-slate-50 disabled:opacity-60"
                        >
                          Decline (Keep Current)
                        </button>
                      </div>
                    </div>
                  )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
