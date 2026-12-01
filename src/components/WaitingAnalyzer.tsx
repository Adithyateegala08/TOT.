import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  ShieldAlert,
  Stethoscope,
} from 'lucide-react';
import { analyzeClinicWait, DoctorWaitAnalytics } from '../lib/waitingAnalytics';
import { Booking, Doctor, DoctorSlot } from '../types/hospital';

interface WaitingAnalyzerProps {
  mode: 'patient' | 'reception';
  doctors: Doctor[];
  slotsByDoctor: Record<string, DoctorSlot[]>;
  bookings?: Booking[];
  selectedDoctorId?: string;
  onSelectDoctor?: (doctorId: string) => void;
}

function getToneClasses(tone: DoctorWaitAnalytics['progressTone']): string {
  switch (tone) {
    case 'emerald':
      return 'bg-emerald-50 border-emerald-200 text-emerald-800';
    case 'blue':
      return 'bg-blue-50 border-blue-200 text-blue-800';
    case 'amber':
      return 'bg-amber-50 border-amber-200 text-amber-900';
    case 'rose':
      return 'bg-rose-50 border-rose-200 text-rose-800';
  }
}

export function WaitingAnalyzer({
  mode,
  doctors,
  slotsByDoctor,
  bookings,
  selectedDoctorId,
  onSelectDoctor,
}: WaitingAnalyzerProps) {
  const summary = analyzeClinicWait({
    doctors,
    slotsByDoctor,
    bookings,
  });

  const bookedStepClasses = [
    'w-0',
    'w-1/12',
    'w-2/12',
    'w-3/12',
    'w-4/12',
    'w-5/12',
    'w-6/12',
    'w-7/12',
    'w-8/12',
    'w-9/12',
    'w-10/12',
    'w-11/12',
    'w-full',
  ] as const;

  return (
    <section
      aria-label="Waiting Analyzer"
      className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-display text-lg font-bold text-slate-900">
              Waiting Analyzer — Live Doctor Queue & Emergency Analytics
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              {mode === 'reception'
                ? 'Real-time average wait per doctor calculated from booked tokens, check-in/consultation progress, attendance, and active emergency holds.'
                : 'Average wait time per specialist calculated live from booked tokens, consultation progress, and hospital emergency buffers.'}
            </p>
          </div>
        </div>

        {summary.fastestDoctor && (
          <button
            type="button"
            onClick={() => onSelectDoctor?.(summary.fastestDoctor!.doctor.id)}
            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold hover:bg-emerald-100 transition-colors text-left shrink-0"
          >
            Fastest Queue: <span className="font-bold">{summary.fastestDoctor.doctor.name}</span>{' '}
            <span className="font-mono-tabular">({summary.fastestDoctor.avgEffectiveWaitMins}m avg)</span>
          </button>
        )}
      </div>

      {/* Clinic-wide Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
          <p className="text-[11px] font-medium text-slate-500">Clinic Avg Wait (Current)</p>
          <p className="font-mono-tabular text-xl font-bold text-slate-900 mt-1">
            {summary.clinicAvgWaitMins} mins
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Based on live tokens & pace</p>
        </div>

        <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200">
          <p className="text-[11px] font-medium text-amber-900">Avg Wait + Emergency</p>
          <p className="font-mono-tabular text-xl font-bold text-amber-950 mt-1">
            {summary.clinicAvgWithEmergencyMins} mins
          </p>
          <p className="text-[11px] text-amber-800 mt-0.5">
            {summary.totalActiveEmergencies > 0
              ? `${summary.totalActiveEmergencies} active emergency hold(s)`
              : 'Includes 60m reserve buffer'}
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-blue-50/60 border border-blue-200">
          <p className="text-[11px] font-medium text-blue-900">Active Booked Tokens</p>
          <p className="font-mono-tabular text-xl font-bold text-blue-950 mt-1">
            {summary.totalBookedTokens}
          </p>
          <p className="text-[11px] text-blue-800 mt-0.5 font-mono-tabular">
            {summary.totalOpenSlots} regular slots open
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
          <p className="text-[11px] font-medium text-slate-500">Emergency Status</p>
          <p className="font-mono-tabular text-xl font-bold text-slate-900 mt-1 flex items-center gap-1.5">
            <ShieldAlert
              className={`w-5 h-5 shrink-0 ${
                summary.totalActiveEmergencies > 0 ? 'text-amber-600' : 'text-slate-400'
              }`}
            />
            <span>
              {summary.totalActiveEmergencies > 0
                ? `${summary.totalActiveEmergencies} Active`
                : 'Standby'}
            </span>
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">2 reserve slots / doctor</p>
        </div>
      </div>

      {/* Per-Doctor Analytics Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {summary.doctorAnalytics.map((item) => {
          const isSelected = item.doctor.id === selectedDoctorId;
          const bookedSteps =
            item.totalRegularSlots > 0
              ? Math.min(
                  12,
                  Math.max(
                    item.bookedTokensCount > 0 ? 1 : 0,
                    Math.round((item.bookedTokensCount / item.totalRegularSlots) * 12)
                  )
                )
              : 0;
          const bookedWidthClass = bookedStepClasses[bookedSteps];
          const hasActiveEmergency = item.activeEmergencyCount > 0 && bookedSteps < 12;

          return (
            <div
              key={item.doctor.id}
              className={`rounded-xl border p-4 transition-all flex flex-col justify-between gap-3.5 ${
                isSelected
                  ? 'border-blue-600 bg-blue-50/30 shadow-sm'
                  : 'border-slate-200 bg-white hover:border-blue-300'
              }`}
            >
              {/* Top Row: Doctor + Progress Badge */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Stethoscope className="w-4 h-4 text-blue-700 shrink-0" />
                    <h4 className="font-display text-sm sm:text-base font-bold text-slate-900 truncate">
                      {item.doctor.name}
                    </h4>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">
                    {item.doctor.specialization} · <span className="font-mono-tabular">{item.doctor.roomNumber}</span>
                  </p>
                </div>

                <span
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 ${getToneClasses(
                    item.progressTone
                  )}`}
                >
                  {item.progressTone === 'emerald' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  ) : item.progressTone === 'blue' ? (
                    <Activity className="w-3.5 h-3.5 shrink-0" />
                  ) : item.progressTone === 'amber' ? (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{item.progressLabel}</span>
                </span>
              </div>

              {/* Average Wait Metrics (Normal/Current vs Emergency-Inclusive) */}
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500">Current Avg Wait</p>
                  <p className="font-mono-tabular text-sm sm:text-base font-bold text-slate-900 mt-0.5">
                    {item.avgEffectiveWaitMins} min
                  </p>
                </div>

                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200">
                  <p className="text-[11px] text-amber-800">With Emergency</p>
                  <p className="font-mono-tabular text-sm sm:text-base font-bold text-amber-950 mt-0.5">
                    {item.avgWithEmergencyWaitMins} min
                  </p>
                </div>

                <div className="p-2.5 rounded-lg bg-blue-50/70 border border-blue-100">
                  <p className="text-[11px] text-blue-800">Booked Tokens</p>
                  <p className="font-mono-tabular text-sm sm:text-base font-bold text-blue-950 mt-0.5">
                    {item.bookedTokensCount} / {item.totalRegularSlots}
                  </p>
                </div>
              </div>

              {/* Queue Capacity & Emergency Hold Progress Bar */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-600">
                  <span>Queue Load & Emergency Buffer</span>
                  <span className="font-mono-tabular font-semibold text-slate-800">
                    {item.openSlotsCount} open ·{' '}
                    {item.activeEmergencyMins > 0
                      ? `+${item.activeEmergencyMins}m emergency active`
                      : '+60m reserve'}
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden flex border border-slate-200/70">
                  <div
                    className={`${bookedWidthClass} bg-blue-600 h-full transition-all`}
                    title={`${item.bookedTokensCount} booked token(s)`}
                  />
                  {hasActiveEmergency && (
                    <div
                      className="w-2/12 bg-amber-500 h-full transition-all"
                      title={`Active emergency hold (+${item.activeEmergencyMins}m)`}
                    />
                  )}
                </div>
              </div>

              {/* Footer: Reception Granular Breakdown OR Patient Next Open Slot + Select */}
              {mode === 'reception' ? (
                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-slate-700">
                    <span className="px-2 py-0.5 rounded bg-slate-100">
                      Wait: <strong>{item.waitingCount}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800">
                      Arrived: <strong>{item.arrivedCount}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800">
                      Consult: <strong>{item.inConsultationCount}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                      Done: <strong>{item.completedCount}</strong>
                    </span>
                  </div>
                  {onSelectDoctor && (
                    <button
                      type="button"
                      onClick={() => onSelectDoctor(item.doctor.id)}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition-colors ${
                        isSelected
                          ? 'bg-blue-600 text-white'
                          : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {isSelected ? 'Managing' : 'Manage'}
                    </button>
                  )}
                </div>
              ) : (
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 text-slate-600 min-w-0">
                    <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    {item.nextOpenSlot && item.doctor.isAvailable && item.doctor.bookingOpen ? (
                      <span className="truncate">
                        Next open:{' '}
                        <strong className="font-mono-tabular text-slate-900">
                          TOT-{String(item.nextOpenSlot.slotNumber).padStart(2, '0')} · {item.nextOpenSlot.timeLabel}
                        </strong>
                      </span>
                    ) : (
                      <span className="truncate text-slate-500">
                        {!item.doctor.isAvailable
                          ? item.doctor.tomorrowBookingOpen === false
                            ? `Today Closed · Exp: ${item.doctor.expectedArrivalTime}`
                            : `Today Closed · Tomorrow Slots Open (Exp: ${item.doctor.expectedArrivalTime})`
                          : 'No open regular slots'}
                      </span>
                    )}
                  </div>
                  {onSelectDoctor && (
                    <button
                      type="button"
                      onClick={() => onSelectDoctor(item.doctor.id)}
                      className={`min-h-[32px] px-3 py-1 rounded-lg text-xs font-semibold shrink-0 transition-colors ${
                        isSelected
                          ? 'bg-blue-600 text-white'
                          : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                      }`}
                    >
                      {isSelected ? 'Selected' : 'View Queue'}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
