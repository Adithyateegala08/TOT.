import { buildDoctorSlots } from './seedData';
import { Booking, Doctor, DoctorAttendanceStatus, DoctorSlot } from '../types/hospital';

export interface DoctorWaitAnalytics {
  doctor: Doctor;
  attendanceStatus: DoctorAttendanceStatus;
  totalRegularSlots: number;
  bookedTokensCount: number;
  openSlotsCount: number;
  closedSlotsCount: number;
  emergencyHoldSlotsCount: number;
  activeEmergencyCount: number;
  activeEmergencyMins: number;
  projectedEmergencyBufferMins: number;
  waitingCount: number;
  arrivedCount: number;
  inConsultationCount: number;
  completedCount: number;
  avgNormalWaitMins: number;
  avgEffectiveWaitMins: number;
  avgWithEmergencyWaitMins: number;
  progressLabel: string;
  progressTone: 'emerald' | 'blue' | 'amber' | 'rose';
  nextOpenSlot: DoctorSlot | null;
  utilizationPct: number;
}

export interface ClinicWaitSummary {
  totalBookedTokens: number;
  totalOpenSlots: number;
  totalActiveEmergencies: number;
  clinicAvgWaitMins: number;
  clinicAvgWithEmergencyMins: number;
  fastestDoctor: DoctorWaitAnalytics | null;
  doctorAnalytics: DoctorWaitAnalytics[];
}

export function analyzeDoctorWait(params: {
  doctor: Doctor;
  slots: DoctorSlot[];
  bookings?: Booking[];
}): DoctorWaitAnalytics {
  const { doctor, bookings } = params;
  const effectiveSlots =
    params.slots && params.slots.length > 0
      ? params.slots
      : (buildDoctorSlots(doctor.id, doctor.totalRegularSlots) as DoctorSlot[]);

  const attendanceStatus: DoctorAttendanceStatus =
    doctor.attendanceStatus || (doctor.isAvailable ? 'present' : 'absent');

  const regularSlots = effectiveSlots
    .filter((s) => !s.isEmergency && s.slotNumber <= doctor.totalRegularSlots)
    .sort((a, b) => a.slotNumber - b.slotNumber);

  const emergencySlots = effectiveSlots.filter((s) => s.isEmergency);

  const slotBookedCount = regularSlots.filter((s) => s.status === 'booked').length;
  const openSlots = regularSlots.filter((s) => s.status === 'open');
  const closedSlotsCount = regularSlots.filter((s) => s.status === 'closed').length;
  const midQueueEmergencySlots = regularSlots.filter(
    (s) => s.status === 'emergency_active' || s.status === 'emergency_reserved'
  );

  const activeEmergencySlots = [
    ...emergencySlots.filter((s) => s.status === 'emergency_active'),
    ...midQueueEmergencySlots.filter((s) => s.status === 'emergency_active'),
  ];

  const sumActiveEmergencyMins = activeEmergencySlots.reduce(
    (acc, slot) => acc + Math.max(60, slot.emergencyDurationMins || 60),
    0
  );
  const activeEmergencyMins = Math.max(
    doctor.emergencyHoldMinutes || 0,
    sumActiveEmergencyMins
  );
  const activeEmergencyCount =
    activeEmergencySlots.length > 0
      ? activeEmergencySlots.length
      : activeEmergencyMins > 0
        ? 1
        : 0;

  const projectedEmergencyBufferMins =
    activeEmergencyMins > 0 ? activeEmergencyMins : 60;

  // When Reception bookings are available, include granular progress status counts
  const docBookings = bookings
    ? bookings.filter((b) => b.doctorId === doctor.id)
    : [];
  const waitingCount = bookings
    ? docBookings.filter((b) => b.status === 'booked').length
    : slotBookedCount;
  const arrivedCount = bookings
    ? docBookings.filter((b) => b.status === 'arrived').length
    : 0;
  const inConsultationCount = bookings
    ? docBookings.filter((b) => b.status === 'in_consultation').length
    : 0;
  const completedCount = bookings
    ? docBookings.filter((b) => b.status === 'completed').length
    : 0;

  const activeQueueFromBookings = waitingCount + arrivedCount + inConsultationCount;
  const bookedTokensCount = bookings
    ? Math.max(slotBookedCount, activeQueueFromBookings)
    : slotBookedCount;

  // Average wait across booked tokens:
  // Base clinic wait + average queue position delay (15m pace factor per queued token ahead)
  // minus 5m progress credit when a patient is actively in consultation.
  const queueDepth = bookedTokensCount;
  const queuePositionWait = queueDepth > 1 ? ((queueDepth - 1) * 15) / 2 : 0;
  const consultProgressCredit = inConsultationCount > 0 ? 5 : 0;
  const rawNormalAvg = Math.round(
    Math.max(
      doctor.estimatedWaitMins,
      doctor.estimatedWaitMins + queuePositionWait - consultProgressCredit
    )
  );

  const avgNormalWaitMins = rawNormalAvg;
  const avgEffectiveWaitMins = rawNormalAvg + activeEmergencyMins;
  const avgWithEmergencyWaitMins = rawNormalAvg + projectedEmergencyBufferMins;

  let progressLabel = 'Present · On Schedule';
  let progressTone: 'emerald' | 'blue' | 'amber' | 'rose' = 'emerald';

  if (attendanceStatus === 'absent') {
    progressLabel = 'Doctor Absent · Paused';
    progressTone = 'rose';
  } else if (attendanceStatus === 'mid_shift_exit') {
    progressLabel = 'Mid-Shift Exit · Delayed';
    progressTone = 'amber';
  } else if (activeEmergencyMins > 0) {
    progressLabel = `Emergency Hold (+${activeEmergencyMins}m)`;
    progressTone = 'amber';
  } else if (inConsultationCount > 0) {
    progressLabel = 'In Consultation · Moving';
    progressTone = 'blue';
  } else if (bookedTokensCount > 0) {
    progressLabel = `${bookedTokensCount} Token${bookedTokensCount > 1 ? 's' : ''} Queued`;
    progressTone = 'blue';
  } else if (!doctor.bookingOpen) {
    progressLabel = 'Bookings Closed';
    progressTone = 'rose';
  }

  const utilizationPct =
    doctor.totalRegularSlots > 0
      ? Math.min(
          100,
          Math.round(
            ((bookedTokensCount + midQueueEmergencySlots.length) /
              doctor.totalRegularSlots) *
              100
          )
        )
      : 0;

  return {
    doctor,
    attendanceStatus,
    totalRegularSlots: doctor.totalRegularSlots,
    bookedTokensCount,
    openSlotsCount: openSlots.length,
    closedSlotsCount,
    emergencyHoldSlotsCount:
      emergencySlots.length + midQueueEmergencySlots.length,
    activeEmergencyCount,
    activeEmergencyMins,
    projectedEmergencyBufferMins,
    waitingCount,
    arrivedCount,
    inConsultationCount,
    completedCount,
    avgNormalWaitMins,
    avgEffectiveWaitMins,
    avgWithEmergencyWaitMins,
    progressLabel,
    progressTone,
    nextOpenSlot: openSlots[0] || null,
    utilizationPct,
  };
}

export function analyzeClinicWait(params: {
  doctors: Doctor[];
  slotsByDoctor: Record<string, DoctorSlot[]>;
  bookings?: Booking[];
}): ClinicWaitSummary {
  const { doctors, slotsByDoctor, bookings } = params;

  const doctorAnalytics = doctors.map((doctor) =>
    analyzeDoctorWait({
      doctor,
      slots: slotsByDoctor[doctor.id] || [],
      bookings,
    })
  );

  const totalBookedTokens = doctorAnalytics.reduce(
    (sum, item) => sum + item.bookedTokensCount,
    0
  );
  const totalOpenSlots = doctorAnalytics.reduce(
    (sum, item) => sum + item.openSlotsCount,
    0
  );
  const totalActiveEmergencies = doctorAnalytics.reduce(
    (sum, item) => sum + item.activeEmergencyCount,
    0
  );

  // Weighted average across booked tokens when tokens exist; otherwise mean of available doctors
  const activePool = doctorAnalytics.filter(
    (d) => d.attendanceStatus === 'present' || d.bookedTokensCount > 0
  );
  const divisor =
    totalBookedTokens > 0
      ? totalBookedTokens
      : Math.max(1, activePool.length);

  const clinicAvgWaitMins =
    totalBookedTokens > 0
      ? Math.round(
          doctorAnalytics.reduce(
            (sum, d) => sum + d.avgEffectiveWaitMins * d.bookedTokensCount,
            0
          ) / divisor
        )
      : Math.round(
          activePool.reduce((sum, d) => sum + d.avgEffectiveWaitMins, 0) / divisor
        );

  const clinicAvgWithEmergencyMins =
    totalBookedTokens > 0
      ? Math.round(
          doctorAnalytics.reduce(
            (sum, d) => sum + d.avgWithEmergencyWaitMins * d.bookedTokensCount,
            0
          ) / divisor
        )
      : Math.round(
          activePool.reduce((sum, d) => sum + d.avgWithEmergencyWaitMins, 0) /
            divisor
        );

  const bookableDoctors = doctorAnalytics
    .filter(
      (d) =>
        d.doctor.isAvailable && d.doctor.bookingOpen && d.openSlotsCount > 0
    )
    .sort((a, b) => a.avgEffectiveWaitMins - b.avgEffectiveWaitMins);

  return {
    totalBookedTokens,
    totalOpenSlots,
    totalActiveEmergencies,
    clinicAvgWaitMins,
    clinicAvgWithEmergencyMins,
    fastestDoctor: bookableDoctors[0] || null,
    doctorAnalytics,
  };
}
