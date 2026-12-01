import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  Copy,
  Lock,
  ShieldAlert,
  Stethoscope,
  Ticket,
  X,
} from 'lucide-react';
import { buildPortalUrl } from '../lib/portalRouting';
import { addMinutesToClockLabel, buildDoctorSlots } from '../lib/seedData';
import { bookAppointment, getTodayLocalIso } from '../services/hospitalService';
import { Doctor, DoctorDateSlot, DoctorSlot } from '../types/hospital';
import { WaitingAnalyzer } from './WaitingAnalyzer';

interface PatientPortalProps {
  doctors: Doctor[];
  selectedDoctorId: string;
  onSelectDoctor: (doctorId: string) => void;
  slots: DoctorSlot[];
  dateSlots?: DoctorDateSlot[];
  slotsByDoctor?: Record<string, DoctorSlot[]>;
  isSignedIn: boolean;
  userUid: string | null;
  defaultName: string;
  defaultPhone?: string;
  onRequireSignIn: () => void;
  onBookingSuccess: (tokenNumber: string) => void;
  onOpenTokens?: () => void;
}

function formatFullAppointmentDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const localDate = new Date(parts[0], parts[1] - 1, parts[2]);
  return localDate.toLocaleDateString('en-US', {
    weekday: 'long',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function addDaysIso(baseIso: string, offsetDays: number): string {
  const parts = baseIso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return baseIso;
  const d = new Date(parts[0], parts[1] - 1, parts[2] + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShortDateParts(isoDate: string, offsetDays: number): {
  topLabel: string;
  dayNum: string;
  monthYear: string;
} {
  const parts = isoDate.split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  const topLabel =
    offsetDays === 0
      ? 'Today'
      : offsetDays === 1
        ? 'Tomorrow'
        : d.toLocaleDateString('en-US', { weekday: 'short' });
  const dayNum = String(d.getDate()).padStart(2, '0');
  const monthYear = d.toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
  });
  return { topLabel, dayNum, monthYear };
}

export function PatientPortal({
  doctors,
  selectedDoctorId,
  onSelectDoctor,
  slots,
  dateSlots = [],
  slotsByDoctor = {},
  isSignedIn,
  userUid,
  defaultName,
  defaultPhone = '',
  onRequireSignIn,
  onBookingSuccess,
  onOpenTokens,
}: PatientPortalProps) {
  const todayIso = getTodayLocalIso();
  const tomorrowIso = addDaysIso(todayIso, 1);
  const appointmentDates = [
    { iso: todayIso, offset: 0 },
    { iso: tomorrowIso, offset: 1 },
  ];
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);
  const [bookingSlot, setBookingSlot] = useState<DoctorSlot | null>(null);
  const [appointmentDate, setAppointmentDate] = useState<string>(todayIso);
  const [patientName, setPatientName] = useState(defaultName);
  const [patientPhone, setPatientPhone] = useState(defaultPhone);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedPatientLink, setCopiedPatientLink] = useState(false);

  const selectedDoctor =
    doctors.find((d) => d.id === selectedDoctorId) ?? doctors[0];

  const isTodaySelected = selectedDate === todayIso;
  const isFutureDateSelected = selectedDate === tomorrowIso;
  const isTomorrowOpen = selectedDoctor
    ? selectedDoctor.tomorrowBookingOpen !== false
    : true;

  const fallbackRegularSlots: DoctorSlot[] = selectedDoctor
    ? (
        buildDoctorSlots(
          selectedDoctor.id,
          selectedDoctor.totalRegularSlots
        ) as DoctorSlot[]
      ).filter(
        (s) => !s.isEmergency && s.slotNumber <= selectedDoctor.totalRegularSlots
      )
    : [];

  const syncedRegularSlots = slots
    .filter(
      (s) =>
        !s.isEmergency &&
        s.slotNumber <= (selectedDoctor?.totalRegularSlots || 13)
    )
    .sort((a, b) => a.slotNumber - b.slotNumber);

  const regularSlots =
    syncedRegularSlots.length > 0
      ? syncedRegularSlots
      : isFutureDateSelected
        ? fallbackRegularSlots
        : [];

  const emergencySlots = slots
    .filter((s) => s.isEmergency)
    .sort((a, b) => a.slotNumber - b.slotNumber);

  const bookedDateSlotsForSelected = dateSlots.filter(
    (ds) => ds.appointmentDate === selectedDate && ds.status === 'booked'
  );

  const normalWaitMins = selectedDoctor?.estimatedWaitMins ?? 0;
  const activeEmergencyMins = selectedDoctor?.emergencyHoldMinutes ?? 0;
  const emergencyCaseAddedMins = activeEmergencyMins > 0 ? activeEmergencyMins : 60;
  const emergencyWaitMins = normalWaitMins + emergencyCaseAddedMins;
  const selectedAttendance =
    selectedDoctor?.attendanceStatus ||
    (selectedDoctor?.isAvailable ? 'present' : 'absent');

  const openRegularCount = isFutureDateSelected
    ? isTomorrowOpen
      ? regularSlots.filter(
          (s) =>
            !bookedDateSlotsForSelected.some(
              (ds) => ds.slotNumber === s.slotNumber
            )
        ).length
      : 0
    : selectedDoctor?.isAvailable && selectedDoctor?.bookingOpen
      ? regularSlots.filter((s) => s.status === 'open').length
      : 0;

  function handleSlotClick(slot: DoctorSlot, canBookForDate: boolean) {
    if (!isSignedIn) {
      onRequireSignIn();
      return;
    }
    if (slot.isEmergency || !canBookForDate) {
      return;
    }
    setPatientName(defaultName || '');
    setPatientPhone(defaultPhone || '');
    setAppointmentDate(selectedDate || todayIso);
    setFormError(null);
    setBookingSlot(slot);
  }

  async function handleConfirmBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!bookingSlot || !selectedDoctor || !userUid) return;

    setSubmitting(true);
    setFormError(null);
    try {
      const formattedDate = formatFullAppointmentDate(appointmentDate);
      const token = await bookAppointment({
        doctor: selectedDoctor,
        slot: bookingSlot,
        patientUid: userUid,
        patientName,
        patientPhone,
        appointmentDate,
        appointmentDateDisplay: formattedDate,
      });
      setBookingSlot(null);
      setPatientPhone('');
      onBookingSuccess(token);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to complete booking.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section id="patient-portal" className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">
            Patient Portal — Select Doctor & Slot
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Real-time queue estimates and private token booking. Other patients' names are never shown.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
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
          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined') {
                navigator.clipboard.writeText(buildPortalUrl(window.location.origin, 'patient'));
                setCopiedPatientLink(true);
                setTimeout(() => setCopiedPatientLink(false), 2000);
              }
            }}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs sm:text-sm font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>{copiedPatientLink ? 'Patient Link Copied' : 'Patient Link'}</span>
          </button>
          {!isSignedIn && (
            <button
              type="button"
              onClick={onRequireSignIn}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs sm:text-sm font-semibold hover:bg-blue-700 transition-colors whitespace-nowrap"
            >
              Sign In (Email / Google)
            </button>
          )}
        </div>
      </div>

      {/* Multi-Doctor Selector Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        {doctors.map((doctor) => {
          const isSelected = doctor.id === selectedDoctor?.id;
          const docAttendance =
            doctor.attendanceStatus || (doctor.isAvailable ? 'present' : 'absent');
          const docNormalWait = doctor.estimatedWaitMins;
          const docEmergencyAdd =
            doctor.emergencyHoldMinutes > 0 ? doctor.emergencyHoldMinutes : 60;
          const docEmergencyWait = docNormalWait + docEmergencyAdd;

          return (
            <button
              key={doctor.id}
              type="button"
              onClick={() => onSelectDoctor(doctor.id)}
              className={`text-left p-5 rounded-2xl border transition-all min-h-[44px] ${
                isSelected
                  ? 'border-blue-600 bg-blue-50/50 shadow-sm'
                  : 'border-slate-200 bg-white hover:border-blue-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                  <Stethoscope className="w-5 h-5" />
                </div>
                <span className="text-xs font-medium text-slate-500 font-mono-tabular">
                  {doctor.roomNumber}
                </span>
              </div>

              <h3 className="font-display text-base font-bold text-slate-900">
                {doctor.name}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5 mb-3">
                {doctor.specialization}
              </p>

              {/* Explicit Attendance + Availability Text + Icon */}
              <div className="flex items-center gap-1.5 text-xs font-semibold mb-2">
                {docAttendance === 'present' ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="text-emerald-700">Present · Available</span>
                  </>
                ) : docAttendance === 'mid_shift_exit' ? (
                  <>
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span className="text-amber-800">Mid-Shift Exit · Today Closed</span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span className="text-rose-700">Unavailable · Today Closed</span>
                  </>
                )}
              </div>

              <div className="text-xs text-slate-600 space-y-1 pt-2 border-t border-slate-100 font-mono-tabular">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-sans">Case 1 · Normal</span>
                  <span className="font-semibold text-slate-900">{docNormalWait} mins</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-sans">Case 2 · +Emergency</span>
                  <span className="font-semibold text-amber-800">{docEmergencyWait} mins</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-sans">Open Hours</span>
                  <span className="font-medium text-slate-700 truncate">
                    {doctor.openingHoursLabel || '09:00 AM–01:00 PM'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-sans">Appointment Dates</span>
                  <span
                    className={`font-semibold ${
                      !doctor.isAvailable && doctor.tomorrowBookingOpen !== false
                        ? 'text-emerald-700'
                        : !doctor.isAvailable
                          ? 'text-rose-700'
                          : 'text-blue-700'
                    }`}
                  >
                    {!doctor.isAvailable
                      ? doctor.tomorrowBookingOpen !== false
                        ? 'Today Closed · Tomorrow Open'
                        : 'Today Closed'
                      : 'Today & Tomorrow'}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Waiting Analyzer across all specialists */}
      <div className="mb-8">
        <WaitingAnalyzer
          mode="patient"
          doctors={doctors}
          slotsByDoctor={{
            ...slotsByDoctor,
            ...(selectedDoctor ? { [selectedDoctor.id]: slots } : {}),
          }}
          selectedDoctorId={selectedDoctor?.id}
          onSelectDoctor={onSelectDoctor}
        />
      </div>

      {/* Selected Doctor Live Queue Board */}
      {selectedDoctor && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1">
                <span>{selectedDoctor.specialization}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">{selectedDoctor.roomNumber}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">
                  Open: {selectedDoctor.openingHoursLabel || '09:00 AM – 01:00 PM'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">
                  {selectedDoctor.totalRegularSlots} Regular + 2 Emergency
                </span>
              </div>
              <h3 className="font-display text-xl font-bold text-slate-900">
                {selectedDoctor.name} — Live Queue & Patient Timings
              </h3>
              <p className="text-sm text-slate-600 mt-1">
                {selectedDoctor.statusMessage}
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 shrink-0">
              <div>
                <p className="text-xs text-slate-500">Attendance (Reception)</p>
                <p
                  className={`text-sm font-bold mt-0.5 flex items-center gap-1.5 ${
                    selectedAttendance === 'present'
                      ? 'text-emerald-700'
                      : selectedAttendance === 'mid_shift_exit'
                        ? 'text-amber-800'
                        : 'text-rose-700'
                  }`}
                >
                  {selectedAttendance === 'present' ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Present</span>
                    </>
                  ) : selectedAttendance === 'mid_shift_exit' ? (
                    <>
                      <AlertTriangle className="w-4 h-4" />
                      <span>Mid-Shift Exit</span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-4 h-4" />
                      <span>Doctor Absent</span>
                    </>
                  )}
                </p>
              </div>

              <div>
                <p className="text-xs text-slate-500">Two Patient Timing Cases</p>
                <p className="font-mono-tabular text-xs sm:text-sm font-bold text-slate-900 mt-0.5">
                  Normal: {normalWaitMins}m
                </p>
                <p className="font-mono-tabular text-xs font-bold text-amber-800">
                  +Emergency: {emergencyWaitMins}m{' '}
                  <span className="font-sans font-normal text-amber-700">
                    ({activeEmergencyMins > 0 ? 'Active' : 'If +60m'})
                  </span>
                </p>
              </div>

              <div>
                <p className="text-xs text-slate-500">Booking Window</p>
                <p className="text-sm font-bold text-slate-900 mt-0.5 font-mono-tabular">
                  {isFutureDateSelected
                    ? isTomorrowOpen
                      ? `${openRegularCount} Open (Tomorrow)`
                      : 'Tomorrow Closed'
                    : selectedDoctor.isAvailable && selectedDoctor.bookingOpen
                      ? `${openRegularCount} Open Today`
                      : isTomorrowOpen
                        ? 'Today Closed · Tomorrow Open'
                        : 'Today Closed'}
                </p>
              </div>
            </div>
          </div>

          {/* Doctor Absent / Mid-Shift Exit & Tomorrow Flow Rescheduling Banner */}
          {!selectedDoctor.isAvailable && (
            <div className="mt-5 p-4 rounded-xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                {selectedAttendance === 'mid_shift_exit' ? (
                  <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1">
                  <p className="text-sm font-bold text-rose-900">
                    {selectedAttendance === 'mid_shift_exit'
                      ? `Doctor Stepped Out Mid-Shift (${selectedDoctor.outTimeLabel || 'Temporary Exit'}) — Today's Slots Closed`
                      : `Doctor Unavailable Today — Today's Slots Closed (${selectedDoctor.outTimeLabel || 'Hospital Open Timings'})`}
                  </p>
                  {selectedDoctor.outStatement && (
                    <p className="text-xs sm:text-sm font-medium text-rose-950">
                      Reception Out Statement: “{selectedDoctor.outStatement}”
                    </p>
                  )}
                  <p className="text-xs text-rose-800">
                    Expected return/arrival:{' '}
                    <span className="font-semibold">{selectedDoctor.expectedArrivalTime}</span>.{' '}
                    {isTomorrowOpen
                      ? "Already prebooked Today slots are automatically moved to Tomorrow in queue flow (with SMS updates to affected patients), and remaining Tomorrow slots are OPEN."
                      : "Today's appointment slots are closed until Reception marks the doctor Present."}
                  </p>
                </div>
              </div>

              {isTomorrowOpen && isTodaySelected && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(tomorrowIso)}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors inline-flex items-center gap-1.5 shrink-0"
                >
                  <Calendar className="w-4 h-4 shrink-0" />
                  <span>Open Tomorrow&apos;s Slots</span>
                </button>
              )}
            </div>
          )}

          {!selectedDoctor.isAvailable && isFutureDateSelected && isTomorrowOpen && (
            <div className="mt-4 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center gap-2.5 text-xs sm:text-sm text-emerald-900 font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                Showing Tomorrow&apos;s queue ({formatFullAppointmentDate(selectedDate)}). Prebooked patients from Today are moved into Tomorrow&apos;s flow automatically, and open slots are ready to book.
              </span>
            </div>
          )}

          {/* 2-Date Appointment Selector (Today & Tomorrow Only) */}
          <div className="mt-6 p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>Select Appointment Date (Today &amp; Tomorrow Only)</span>
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Selected Date:{' '}
                  <strong className="text-blue-800">
                    {formatFullAppointmentDate(selectedDate)}
                  </strong>
                </p>
              </div>
              <span className="text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 px-3 py-1.5 rounded-lg self-start sm:self-auto">
                2-Day Window · Auto Flow Shift on Unavailability
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {appointmentDates.map(({ iso, offset }) => {
                const { topLabel, dayNum, monthYear } = formatShortDateParts(iso, offset);
                const isActive = selectedDate === iso;
                const dateBadge =
                  offset === 0
                    ? selectedDoctor.isAvailable && selectedDoctor.bookingOpen
                      ? 'Open Today'
                      : 'Closed Today'
                    : isTomorrowOpen
                      ? 'Open Tomorrow'
                      : 'Closed Tomorrow';
                const badgeIsOpen =
                  offset === 0
                    ? selectedDoctor.isAvailable && selectedDoctor.bookingOpen
                    : isTomorrowOpen;

                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => setSelectedDate(iso)}
                    className={`min-h-[64px] px-4 py-3 rounded-xl border text-left transition-all flex items-center justify-between gap-3 ${
                      isActive
                        ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                        : 'bg-white border-slate-200 text-slate-800 hover:border-blue-400'
                    }`}
                  >
                    <div>
                      <p
                        className={`text-xs font-semibold ${
                          isActive ? 'text-blue-100' : 'text-slate-500'
                        }`}
                      >
                        {topLabel} · {formatFullAppointmentDate(iso)}
                      </p>
                      <p className="font-mono-tabular text-base font-bold leading-tight mt-0.5">
                        {dayNum}{' '}
                        <span className="font-sans text-xs font-medium">
                          {monthYear}
                        </span>
                      </p>
                    </div>
                    <span
                      className={`text-xs font-bold shrink-0 px-2.5 py-1 rounded-lg ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : badgeIsOpen
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}
                    >
                      {dateBadge}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Regular Appointment Slots (12 or 13) */}
          <div className="mt-6">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h4 className="text-sm font-semibold text-slate-900">
                Patient Appointment Slots ({selectedDoctor.totalRegularSlots} Slots) ·{' '}
                <span className="text-blue-700">{formatFullAppointmentDate(selectedDate)}</span>
              </h4>
              <p className="text-xs text-slate-500">
                Tap an open slot to book · Pay OP fee & get Reception confirmation 15 mins before slot
              </p>
            </div>

            {regularSlots.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-xl">
                {isSignedIn
                  ? 'Waiting for Reception Desk to publish today’s clinic slots.'
                  : 'Sign in with Email or Google to view live synchronized appointment slots.'}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                {regularSlots.map((slot) => {
                  const isDateBooked =
                    isFutureDateSelected &&
                    bookedDateSlotsForSelected.some(
                      (ds) => ds.slotNumber === slot.slotNumber
                    );
                  const isEmergencyHold =
                    isTodaySelected &&
                    (slot.status === 'emergency_active' ||
                      slot.status === 'emergency_reserved');
                  const isBooked = isFutureDateSelected
                    ? isDateBooked
                    : slot.status === 'booked';
                  const isClosed = isFutureDateSelected
                    ? !isTomorrowOpen
                    : slot.status === 'closed' ||
                      !selectedDoctor.isAvailable ||
                      !selectedDoctor.bookingOpen;
                  const canBook = !isEmergencyHold && !isBooked && !isClosed;

                  return (
                    <button
                      key={slot.slotNumber}
                      type="button"
                      disabled={!canBook && isSignedIn}
                      onClick={() => handleSlotClick(slot, canBook)}
                      className={`min-h-[76px] p-3.5 rounded-xl border text-left transition-all flex flex-col justify-between ${
                        isEmergencyHold
                          ? 'bg-amber-50 border-amber-300 text-amber-950 cursor-not-allowed'
                          : isBooked
                            ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed'
                            : isClosed
                              ? 'bg-rose-50/40 border-rose-200 text-slate-500 cursor-not-allowed'
                              : 'bg-white border-blue-200 hover:border-blue-600 hover:bg-blue-50/40 text-slate-900 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tabular text-xs font-bold text-blue-700">
                          TOT-{String(slot.slotNumber).padStart(2, '0')}
                        </span>
                        <span
                          className={`text-[11px] font-medium ${
                            isEmergencyHold
                              ? 'text-amber-800 font-semibold'
                              : isClosed
                                ? 'text-rose-700 font-semibold'
                                : 'text-slate-500'
                          }`}
                        >
                          {isEmergencyHold
                            ? 'Emergency Hold'
                            : isBooked
                              ? 'Reserved'
                              : isClosed
                                ? isTodaySelected && !selectedDoctor.isAvailable
                                  ? 'Closed Today'
                                  : 'Closed'
                                : 'Open'}
                        </span>
                      </div>
                      <div className="mt-2">
                        <p className="font-mono-tabular text-sm font-semibold">
                          {slot.timeLabel}
                        </p>
                        {isEmergencyHold ? (
                          <p className="text-[11px] text-amber-800 mt-0.5">
                            {slot.emergencyNote || 'Mid-queue emergency buffer'}
                          </p>
                        ) : (
                          <>
                            <p className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                              With Emg: {addMinutesToClockLabel(slot.timeLabel, emergencyCaseAddedMins)}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Check-in {slot.checkinDeadlineLabel}
                            </p>
                          </>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 2 Emergency Slots (Non-bookable by patients, min 1 hr buffer) */}
          <div className="mt-8 pt-6 border-t border-slate-200">
            <div className="flex items-center gap-2 mb-3">
              <ShieldAlert className="w-4 h-4 text-amber-700" />
              <h4 className="text-sm font-semibold text-slate-900">
                2 Emergency Reserve Slots (Cannot Be Booked Online · Min 1 Hour Hold)
              </h4>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(emergencySlots.length > 0
                ? emergencySlots
                : [
                    {
                      slotNumber: 14,
                      doctorId: selectedDoctor.id,
                      timeLabel: 'Emergency E1',
                      checkinDeadlineLabel: 'Priority Hold',
                      isEmergency: true,
                      status: 'emergency_reserved' as const,
                      emergencyDurationMins: 60,
                      emergencyNote: 'Reserved for critical care (min 60 min hold)',
                      activeBookingId: '',
                    },
                    {
                      slotNumber: 15,
                      doctorId: selectedDoctor.id,
                      timeLabel: 'Emergency E2',
                      checkinDeadlineLabel: 'Priority Hold',
                      isEmergency: true,
                      status: 'emergency_reserved' as const,
                      emergencyDurationMins: 60,
                      emergencyNote: 'Reserved for trauma / urgent intake (min 60 min hold)',
                      activeBookingId: '',
                    },
                  ]
              ).map((eSlot) => {
                const isActive = eSlot.status === 'emergency_active';
                return (
                  <div
                    key={eSlot.slotNumber}
                    className={`p-4 rounded-xl border flex items-start justify-between gap-3 ${
                      isActive
                        ? 'bg-amber-50 border-amber-300 text-amber-950'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 text-xs font-bold">
                        <Lock className="w-3.5 h-3.5" />
                        <span>
                          {eSlot.timeLabel} · {isActive ? 'Active Emergency Hold' : 'Reserved Buffer'}
                        </span>
                      </div>
                      <p className="text-xs mt-1 text-slate-600">
                        {eSlot.emergencyNote}
                      </p>
                    </div>
                    <span className="font-mono-tabular text-xs font-semibold shrink-0">
                      {Math.max(60, eSlot.emergencyDurationMins)} min+
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Book Appointment Modal / Bottom Sheet */}
      {bookingSlot && selectedDoctor && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="book-dialog-title"
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl p-6 shadow-xl border border-slate-200">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <p className="text-xs font-semibold text-blue-700">
                  Token TOT-{String(bookingSlot.slotNumber).padStart(2, '0')}
                </p>
                <h3 id="book-dialog-title" className="font-display text-lg font-bold text-slate-900">
                  Book Appointment
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setBookingSlot(null)}
                aria-label="Close booking dialog"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-100 text-xs text-slate-700 space-y-1.5 mb-5">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Doctor</span>
                <span className="font-semibold text-slate-900 text-right">
                  {selectedDoctor.name} ({selectedDoctor.specialization})
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Day, Date & Year</span>
                <span className="font-semibold text-slate-900 text-right">
                  {formatFullAppointmentDate(appointmentDate)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Case 1 · Normal Timing</span>
                <span className="font-mono-tabular font-semibold text-slate-900">
                  {bookingSlot.timeLabel} (~{normalWaitMins}m wait)
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Case 2 · Including Emergency</span>
                <span className="font-mono-tabular font-semibold text-amber-900">
                  {addMinutesToClockLabel(bookingSlot.timeLabel, emergencyCaseAddedMins)} (~{emergencyWaitMins}m wait)
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Reception Check-In Deadline</span>
                <span className="font-mono-tabular font-semibold text-blue-800">
                  {bookingSlot.checkinDeadlineLabel} (15 min prior)
                </span>
              </div>
            </div>

            <form onSubmit={handleConfirmBooking} className="space-y-4">
              <div>
                <p className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Appointment Date (Today or Tomorrow Only)
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {appointmentDates.map(({ iso, offset }) => {
                    const isTodayBtn = offset === 0;
                    const dateSelectable = isTodayBtn
                      ? selectedDoctor.isAvailable && selectedDoctor.bookingOpen
                      : isTomorrowOpen;
                    const isPicked = appointmentDate === iso;
                    return (
                      <button
                        key={iso}
                        type="button"
                        disabled={!dateSelectable}
                        onClick={() => setAppointmentDate(iso)}
                        className={`min-h-[46px] px-3 py-2 rounded-xl border text-left transition-colors ${
                          isPicked
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : !dateSelectable
                              ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                              : 'bg-white border-slate-300 text-slate-800 hover:border-blue-500'
                        }`}
                      >
                        <p className="text-xs font-bold">
                          {isTodayBtn ? 'Today' : 'Tomorrow'}
                        </p>
                        <p className="text-[11px] opacity-90 truncate">
                          {dateSelectable ? formatFullAppointmentDate(iso) : 'Closed Today'}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label
                  htmlFor="patient-name-input"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Patient Full Name
                </label>
                <input
                  id="patient-name-input"
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={patientName}
                  onChange={(e) => setPatientName(e.target.value)}
                  placeholder="Enter patient name"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label
                  htmlFor="patient-phone-input"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Mobile Number (for SMS Reminders & Queue Updates)
                </label>
                <input
                  id="patient-phone-input"
                  type="tel"
                  required
                  minLength={7}
                  maxLength={20}
                  value={patientPhone}
                  onChange={(e) => setPatientPhone(e.target.value)}
                  placeholder="e.g. 9876543210 or +919876543210"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 font-mono-tabular focus:outline-none focus:border-blue-600"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Booking confirmation, 30-min & 15-min reminders, and all appointment updates are sent to this registered number.
                </p>
              </div>

              {formError && (
                <p className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                  {formError}
                </p>
              )}

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setBookingSlot(null)}
                  className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60 inline-flex items-center justify-center gap-2"
                >
                  <CalendarClock className="w-4 h-4" />
                  <span>{submitting ? 'Confirming...' : 'Confirm Booking'}</span>
                </button>
              </div>
            </form>

            <p className="mt-3 text-[11px] text-slate-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>Your booking is private and visible only to you and Reception Desk.</span>
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
