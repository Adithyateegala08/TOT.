export type UserRole = 'patient' | 'doctor' | 'reception';

export type SlotStatus =
  | 'open'
  | 'booked'
  | 'closed'
  | 'emergency_reserved'
  | 'emergency_active';

export type BookingStatus =
  | 'booked'
  | 'arrived'
  | 'in_consultation'
  | 'completed'
  | 'cancelled';

export type SlotOfferStatus = 'none' | 'pending' | 'accepted' | 'declined';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  phone: string;
  role: 'patient';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ReceptionRequestStatus = 'pending' | 'approved' | 'rejected';

export interface ReceptionRequest {
  uid: string;
  email: string;
  displayName: string;
  requestedDesk?: string;
  note: string;
  status: ReceptionRequestStatus;
  reviewedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AllottedReception {
  uid: string;
  email: string;
  displayName: string;
  deskNumber?: string;
  active: boolean;
  allottedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ManagementMember {
  uid: string;
  email: string;
  displayName: string;
  active: boolean;
  addedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReceptionDeskConfig {
  deskNumber: string;
  passwordHash: string;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface ReceptionDeskSecret {
  deskNumber: string;
  password: string;
  updatedBy: string;
  updatedAt?: unknown;
}

export type DoctorAttendanceStatus = 'present' | 'absent' | 'mid_shift_exit';

export interface Doctor {
  id: string;
  name: string;
  specialization: string;
  roomNumber: string;
  isAvailable: boolean;
  bookingOpen: boolean;
  tomorrowBookingOpen?: boolean;
  unavailableDate?: string;
  estimatedWaitMins: number;
  expectedArrivalTime: string;
  totalRegularSlots: 12 | 13;
  emergencySlotsCount: 2;
  emergencyHoldMinutes: number;
  statusMessage: string;
  attendanceStatus?: DoctorAttendanceStatus;
  openingHoursLabel?: string;
  outStatement?: string;
  outTimeLabel?: string;
  updatedAt?: unknown;
}

export interface DoctorSlot {
  slotNumber: number;
  doctorId: string;
  timeLabel: string;
  checkinDeadlineLabel: string;
  isEmergency: boolean;
  status: SlotStatus;
  emergencyDurationMins: number;
  emergencyNote: string;
  activeBookingId: string;
  updatedAt?: unknown;
}

export interface DoctorDateSlot {
  dateSlotId: string;
  doctorId: string;
  appointmentDate: string;
  slotId: string;
  slotNumber: number;
  status: 'open' | 'booked';
  activeBookingId: string;
  updatedAt?: unknown;
}

export interface Booking {
  id: string;
  patientUid: string;
  patientName: string;
  patientPhone: string;
  doctorId: string;
  doctorName: string;
  doctorSpecialization: string;
  slotId: string;
  slotNumber: number;
  slotTimeLabel: string;
  appointmentDate?: string;
  appointmentDateDisplay?: string;
  checkinDeadlineLabel: string;
  tokenNumber: string;
  status: BookingStatus;
  presenceUpdated: boolean;
  presenceNote: string;
  offerStatus?: SlotOfferStatus;
  offeredSlotId?: string;
  offeredSlotNumber?: number;
  offeredSlotTimeLabel?: string;
  offeredCheckinDeadlineLabel?: string;
  checkinTimerEndsAtMs?: number;
  opFeePaid?: boolean;
  opFeeAmount?: number;
  opFeeNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}
