import { Doctor, DoctorAttendanceStatus, DoctorSlot } from '../types/hospital';

export interface SeedDoctorConfig {
  id: string;
  name: string;
  specialization: string;
  roomNumber: string;
  isAvailable: boolean;
  bookingOpen: boolean;
  estimatedWaitMins: number;
  expectedArrivalTime: string;
  totalRegularSlots: 12 | 13;
  statusMessage: string;
  attendanceStatus: DoctorAttendanceStatus;
  openingHoursLabel: string;
  outStatement: string;
  outTimeLabel: string;
}

export const DEFAULT_DOCTORS: SeedDoctorConfig[] = [
  {
    id: 'dr-aditya',
    name: 'Dr. Aditya',
    specialization: 'General Physician & Internal Medicine',
    roomNumber: 'Room 101',
    isAvailable: true,
    bookingOpen: true,
    estimatedWaitMins: 15,
    expectedArrivalTime: 'On Time (09:00 AM)',
    totalRegularSlots: 13,
    statusMessage: 'OPD morning queue active. Please confirm presence 15 mins prior.',
    attendanceStatus: 'present',
    openingHoursLabel: '09:00 AM – 01:00 PM',
    outStatement: '',
    outTimeLabel: '',
  },
  {
    id: 'dr-priya-sharma',
    name: 'Dr. Priya Sharma',
    specialization: 'Cardiology',
    roomNumber: 'Room 204',
    isAvailable: true,
    bookingOpen: true,
    estimatedWaitMins: 25,
    expectedArrivalTime: '09:15 AM',
    totalRegularSlots: 12,
    statusMessage: 'Cardiac OPD in session. Emergency buffer slots reserved.',
    attendanceStatus: 'present',
    openingHoursLabel: '09:00 AM – 01:00 PM',
    outStatement: '',
    outTimeLabel: '',
  },
  {
    id: 'dr-karthik-rao',
    name: 'Dr. Karthik Rao',
    specialization: 'Pediatrics',
    roomNumber: 'Room 108',
    isAvailable: true,
    bookingOpen: true,
    estimatedWaitMins: 20,
    expectedArrivalTime: 'On Time (09:00 AM)',
    totalRegularSlots: 13,
    statusMessage: 'Pediatric care & vaccination queue open.',
    attendanceStatus: 'present',
    openingHoursLabel: '09:00 AM – 01:00 PM',
    outStatement: '',
    outTimeLabel: '',
  },
  {
    id: 'dr-meera-nair',
    name: 'Dr. Meera Nair',
    specialization: 'Orthopedics',
    roomNumber: 'Room 302',
    isAvailable: false,
    bookingOpen: false,
    estimatedWaitMins: 45,
    expectedArrivalTime: '10:30 AM',
    totalRegularSlots: 12,
    statusMessage: 'Doctor in surgical rounds; today slots closed and tomorrow slots open.',
    attendanceStatus: 'mid_shift_exit',
    openingHoursLabel: '09:00 AM – 01:00 PM',
    outStatement: 'In surgical OT rounds — today slots closed, tomorrow slots open.',
    outTimeLabel: 'Stepped out at 09:30 AM',
  },
];

function formatMinutesToClock(totalMins: number): string {
  const normalized = ((totalMins % 1440) + 1440) % 1440;
  const hours24 = Math.floor(normalized / 60);
  const mins = normalized % 60;
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${String(hours12).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${period}`;
}

export function addMinutesToClockLabel(label: string, addMins: number): string {
  const match = label.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return label;
  let hours = Number(match[1]);
  const mins = Number(match[2]);
  const period = match[3].toUpperCase();
  if (period === 'PM' && hours !== 12) hours += 12;
  if (period === 'AM' && hours === 12) hours = 0;
  return formatMinutesToClock(hours * 60 + mins + addMins);
}

export function buildDoctorSlots(
  doctorId: string,
  totalRegularSlots: 12 | 13 = 13
): Omit<DoctorSlot, 'updatedAt'>[] {
  const slots: Omit<DoctorSlot, 'updatedAt'>[] = [];
  const startMinutes = 9 * 60; // 09:00 AM

  for (let i = 1; i <= 13; i++) {
    const slotMins = startMinutes + (i - 1) * 20;
    const deadlineMins = slotMins - 15;
    slots.push({
      slotNumber: i,
      doctorId,
      timeLabel: formatMinutesToClock(slotMins),
      checkinDeadlineLabel: formatMinutesToClock(deadlineMins),
      isEmergency: false,
      status: i <= totalRegularSlots ? 'open' : 'closed',
      emergencyDurationMins: 0,
      emergencyNote: '',
      activeBookingId: '',
    });
  }

  // 2 permanent Emergency Slots (cannot be booked by patients; min 1 hr hold)
  slots.push({
    slotNumber: 14,
    doctorId,
    timeLabel: 'Emergency E1',
    checkinDeadlineLabel: 'Priority Hold',
    isEmergency: true,
    status: 'emergency_reserved',
    emergencyDurationMins: 60,
    emergencyNote: 'Reserved for critical care (min 60 min hold)',
    activeBookingId: '',
  });

  slots.push({
    slotNumber: 15,
    doctorId,
    timeLabel: 'Emergency E2',
    checkinDeadlineLabel: 'Priority Hold',
    isEmergency: true,
    status: 'emergency_reserved',
    emergencyDurationMins: 60,
    emergencyNote: 'Reserved for trauma / urgent intake (min 60 min hold)',
    activeBookingId: '',
  });

  return slots;
}

export function buildPreviewDoctors(): Doctor[] {
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return DEFAULT_DOCTORS.map((d) => ({
    ...d,
    tomorrowBookingOpen: true,
    unavailableDate: d.isAvailable ? '' : todayIso,
    emergencySlotsCount: 2,
    emergencyHoldMinutes: 0,
  }));
}
