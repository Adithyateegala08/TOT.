import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { hashDeskPassword, verifyDeskPasswordWithHash } from '../lib/portalRouting';
import { buildDoctorSlots, DEFAULT_DOCTORS } from '../lib/seedData';
import {
  Booking,
  BookingStatus,
  Doctor,
  DoctorAttendanceStatus,
  DoctorDateSlot,
  DoctorSlot,
  ReceptionDeskConfig,
} from '../types/hospital';
import {
  cancelScheduled30MinTokenReminderSms,
  DoctorUnavailableRescheduleSmsParams,
  notifyPatientsDoctorUnavailable,
  schedule30MinTokenReminderSms,
  sendAppointmentUpdateSms,
  sendPatientSmsNotification,
  SendSmsResponse,
} from './smsService';

export function getTodayLocalIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTomorrowLocalIso(): string {
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const y = tomorrow.getFullYear();
  const m = String(tomorrow.getMonth() + 1).padStart(2, '0');
  const d = String(tomorrow.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatFullAppointmentDate(isoDate: string): string {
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

function sanitizeString(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  try {
    const userRef = doc(db, 'users', user.uid);
    const snap = await getDoc(userRef);
    const fallbackName =
      user.displayName ||
      (user.email ? user.email.split('@')[0] : '') ||
      user.phoneNumber ||
      'Patient';
    const cleanName = sanitizeString(fallbackName, 100) || 'Patient';
    const fallbackEmail =
      user.email ||
      (user.phoneNumber
        ? `${user.phoneNumber.replace(/[^0-9]/g, '') || 'user'}@phone.tot.hospital`
        : 'patient@tot.hospital');
    const cleanEmail = sanitizeString(fallbackEmail, 160);
    const cleanPhone = sanitizeString(user.phoneNumber || '', 20);

    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        role: 'patient',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = snap.data() as { displayName?: string; phone?: string };
      const needsNameSync =
        Boolean(user.displayName) &&
        (!existingData.displayName || existingData.displayName === 'Patient') &&
        cleanName !== existingData.displayName;
      const needsPhoneSync = Boolean(cleanPhone) && !existingData.phone;
      if (needsNameSync || needsPhoneSync) {
        await updateDoc(userRef, {
          displayName: needsNameSync ? cleanName : existingData.displayName || cleanName,
          phone: needsPhoneSync ? cleanPhone : existingData.phone || '',
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function submitReceptionAccessRequest(params: {
  user: User;
  note?: string;
  requestedDesk?: string;
}): Promise<void> {
  const { user, note = '', requestedDesk = '100' } = params;
  if (!user.email) {
    throw new Error(
      'An email address is required to enter the Reception Desk waiting list. Please sign in with Email or Google.'
    );
  }
  const path = `receptionRequests/${user.uid}`;
  const cleanNote = sanitizeString(note, 200);
  const cleanDesk = sanitizeDeskNumber(requestedDesk);
  const cleanName = sanitizeString(
    user.displayName || user.email.split('@')[0] || 'Reception Candidate',
    100
  );
  const cleanEmail = sanitizeString(user.email, 160);

  try {
    const reqRef = doc(db, 'receptionRequests', user.uid);
    const snap = await getDoc(reqRef);
    if (!snap.exists()) {
      await setDoc(reqRef, {
        uid: user.uid,
        email: cleanEmail,
        displayName: cleanName,
        requestedDesk: cleanDesk,
        note: cleanNote,
        status: 'pending',
        reviewedBy: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    await updateDoc(reqRef, {
      requestedDesk: cleanDesk,
      note: cleanNote,
      status: 'pending',
      reviewedBy: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function addManagementMember(params: {
  member: {
    uid: string;
    email: string;
    displayName: string;
  };
  primaryEmail: string;
}): Promise<void> {
  const { member, primaryEmail } = params;
  const path = `managementMembers/${member.uid}`;
  const cleanName = sanitizeString(
    member.displayName || member.email.split('@')[0] || 'Management Member',
    100
  );
  const cleanEmail = sanitizeString(member.email, 160);

  try {
    const ref = doc(db, 'managementMembers', member.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        displayName: cleanName,
        active: true,
        addedBy: primaryEmail,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid: member.uid,
        email: cleanEmail,
        displayName: cleanName,
        active: true,
        addedBy: primaryEmail,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeManagementMember(params: {
  userId: string;
}): Promise<void> {
  const { userId } = params;
  const path = `managementMembers/${userId}`;
  try {
    await deleteDoc(doc(db, 'managementMembers', userId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function sanitizeDeskNumber(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
  return cleaned || '100';
}

export async function allotReceptionRequest(params: {
  request: {
    uid: string;
    email: string;
    displayName: string;
  };
  deskNumber?: string;
  primaryEmail: string;
}): Promise<void> {
  const { request, deskNumber = '100', primaryEmail } = params;
  const path = `allottedReceptions/${request.uid}`;
  const cleanName = sanitizeString(
    request.displayName || request.email.split('@')[0] || 'Reception Desk Staff',
    100
  );
  const cleanEmail = sanitizeString(request.email, 160);
  const cleanDesk = sanitizeDeskNumber(deskNumber);

  try {
    const allottedRef = doc(db, 'allottedReceptions', request.uid);
    const reqRef = doc(db, 'receptionRequests', request.uid);
    const [existingAllotment, existingReq] = await Promise.all([
      getDoc(allottedRef),
      getDoc(reqRef),
    ]);

    const batch = writeBatch(db);
    if (existingAllotment.exists()) {
      batch.update(allottedRef, {
        displayName: cleanName,
        deskNumber: cleanDesk,
        active: true,
        allottedBy: primaryEmail,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(allottedRef, {
        uid: request.uid,
        email: cleanEmail,
        displayName: cleanName,
        deskNumber: cleanDesk,
        active: true,
        allottedBy: primaryEmail,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (existingReq.exists()) {
      batch.update(reqRef, {
        status: 'approved',
        reviewedBy: primaryEmail,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateAllottedReceptionDesk(params: {
  userId: string;
  deskNumber: string;
  primaryEmail: string;
}): Promise<void> {
  const { userId, deskNumber, primaryEmail } = params;
  const path = `allottedReceptions/${userId}`;
  const cleanDesk = sanitizeDeskNumber(deskNumber);
  try {
    await updateDoc(doc(db, 'allottedReceptions', userId), {
      deskNumber: cleanDesk,
      allottedBy: primaryEmail,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function rejectReceptionRequest(params: {
  requestUid: string;
  primaryEmail: string;
}): Promise<void> {
  const { requestUid, primaryEmail } = params;
  const path = `receptionRequests/${requestUid}`;
  try {
    await updateDoc(doc(db, 'receptionRequests', requestUid), {
      status: 'rejected',
      reviewedBy: primaryEmail,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function revokeAllottedReception(params: {
  userId: string;
  primaryEmail: string;
}): Promise<void> {
  const { userId, primaryEmail } = params;
  const path = `allottedReceptions/${userId}`;
  try {
    const reqRef = doc(db, 'receptionRequests', userId);
    const reqSnap = await getDoc(reqRef);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'allottedReceptions', userId));
    if (reqSnap.exists()) {
      batch.update(reqRef, {
        status: 'rejected',
        reviewedBy: primaryEmail,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function removeReceptionMailId(params: {
  userId: string;
}): Promise<void> {
  const { userId } = params;
  const path = `allottedReceptions/${userId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'allottedReceptions', userId));
    batch.delete(doc(db, 'receptionRequests', userId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function verifyEnteredDeskPassword(
  deskNumber: string,
  enteredPassword: string
): Promise<boolean> {
  const cleanDesk = sanitizeDeskNumber(deskNumber);
  const path = `receptionDesks/${cleanDesk}`;
  try {
    const snap = await getDoc(doc(db, 'receptionDesks', cleanDesk));
    const storedHash = snap.exists()
      ? (snap.data() as ReceptionDeskConfig).passwordHash
      : null;
    return verifyDeskPasswordWithHash({
      deskNumber: cleanDesk,
      enteredPassword,
      storedHash,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function updateReceptionDeskPassword(params: {
  deskNumber: string;
  newPassword: string;
  updatedBy: string;
}): Promise<void> {
  const cleanDesk = sanitizeDeskNumber(params.deskNumber);
  const cleanPassword = sanitizeString(params.newPassword, 64);
  const cleanEmail = sanitizeString(params.updatedBy, 160);
  if (cleanPassword.length < 3) {
    throw new Error('Desk password must be at least 3 characters.');
  }
  const passwordHash = await hashDeskPassword(cleanDesk, cleanPassword);
  const path = `receptionDesks/${cleanDesk}`;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'receptionDesks', cleanDesk), {
      deskNumber: cleanDesk,
      passwordHash,
      updatedBy: cleanEmail,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'receptionDeskSecrets', cleanDesk), {
      deskNumber: cleanDesk,
      password: cleanPassword,
      updatedBy: cleanEmail,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function resetReceptionDeskPassword(params: {
  deskNumber: string;
}): Promise<void> {
  const cleanDesk = sanitizeDeskNumber(params.deskNumber);
  const path = `receptionDesks/${cleanDesk}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'receptionDesks', cleanDesk));
    batch.delete(doc(db, 'receptionDeskSecrets', cleanDesk));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function seedInitialClinicData(): Promise<void> {
  const path = 'doctors';
  try {
    const existingDoctors = await getDocs(collection(db, 'doctors'));
    if (!existingDoctors.empty) {
      return;
    }
    await resetClinicSchedule();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function resetClinicSchedule(): Promise<void> {
  const path = 'doctors';
  const todayIso = getTodayLocalIso();
  try {
    const batch = writeBatch(db);
    for (const doctor of DEFAULT_DOCTORS) {
      const doctorRef = doc(db, 'doctors', doctor.id);
      batch.set(doctorRef, {
        id: doctor.id,
        name: doctor.name,
        specialization: doctor.specialization,
        roomNumber: doctor.roomNumber,
        isAvailable: doctor.isAvailable,
        bookingOpen: doctor.isAvailable ? doctor.bookingOpen : false,
        tomorrowBookingOpen: true,
        unavailableDate: doctor.isAvailable ? '' : todayIso,
        estimatedWaitMins: doctor.estimatedWaitMins,
        expectedArrivalTime: doctor.expectedArrivalTime,
        totalRegularSlots: doctor.totalRegularSlots,
        emergencySlotsCount: 2,
        emergencyHoldMinutes: 0,
        statusMessage: doctor.statusMessage,
        attendanceStatus: doctor.attendanceStatus,
        openingHoursLabel: doctor.openingHoursLabel,
        outStatement: doctor.outStatement,
        outTimeLabel: doctor.outTimeLabel,
        updatedAt: serverTimestamp(),
      });

      const slots = buildDoctorSlots(doctor.id, doctor.totalRegularSlots);
      for (const slot of slots) {
        const slotId = `slot_${slot.slotNumber}`;
        const slotRef = doc(db, 'doctors', doctor.id, 'slots', slotId);
        const initialStatus =
          !doctor.isAvailable && !slot.isEmergency ? 'closed' : slot.status;
        batch.set(slotRef, {
          ...slot,
          status: initialStatus,
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function bookAppointment(params: {
  doctor: Doctor;
  slot: DoctorSlot;
  patientUid: string;
  patientName: string;
  patientPhone: string;
  appointmentDate: string;
  appointmentDateDisplay: string;
}): Promise<string> {
  const {
    doctor,
    slot,
    patientUid,
    patientName,
    patientPhone,
    appointmentDate,
    appointmentDateDisplay,
  } = params;
  const bookingId = `bk_${doctor.id}_s${slot.slotNumber}_${Date.now()}`;
  const slotId = `slot_${slot.slotNumber}`;
  const tokenNumber = `TOT-${String(slot.slotNumber).padStart(2, '0')}`;
  const path = `bookings/${bookingId}`;

  const cleanName = sanitizeString(patientName, 80);
  const cleanPhone = sanitizeString(patientPhone, 20);
  const cleanDate = sanitizeString(appointmentDate, 20);
  const cleanDateDisplay = sanitizeString(appointmentDateDisplay, 60);
  if (cleanName.length < 2) {
    throw new Error('Please enter a valid patient name (at least 2 characters).');
  }
  if (cleanPhone.length < 7) {
    throw new Error('Please enter a valid phone number (at least 7 digits).');
  }
  if (cleanDate.length < 8 || cleanDateDisplay.length < 6) {
    throw new Error('Please select a valid appointment date.');
  }
  const todayIso = getTodayLocalIso();
  const tomorrowIso = getTomorrowLocalIso();
  if (cleanDate !== todayIso && cleanDate !== tomorrowIso) {
    throw new Error('Appointments can only be booked for Today or Tomorrow.');
  }
  if (slot.isEmergency || slot.slotNumber > 13) {
    throw new Error('Emergency slots cannot be booked by patients.');
  }

  const isFutureDate = cleanDate === tomorrowIso;
  if (isFutureDate) {
    if (doctor.tomorrowBookingOpen === false) {
      throw new Error('Tomorrow appointment slots are currently closed for this doctor.');
    }
  } else if (!doctor.isAvailable || !doctor.bookingOpen || slot.status !== 'open') {
    throw new Error("Doctor is unavailable today — today's slots are closed. Select Tomorrow to book open slots.");
  }

  try {
    const batch = writeBatch(db);
    const bookingRef = doc(db, 'bookings', bookingId);

    if (isFutureDate) {
      const dateSlotId = `${cleanDate}_${slotId}`;
      const dateSlotRef = doc(db, 'doctors', doctor.id, 'dateSlots', dateSlotId);
      const dateSlotSnap = await getDoc(dateSlotRef);
      if (dateSlotSnap.exists() && (dateSlotSnap.data() as DoctorDateSlot).status === 'booked') {
        throw new Error('This slot is already reserved for the selected date. Please pick another open slot.');
      }
      batch.set(dateSlotRef, {
        dateSlotId,
        doctorId: doctor.id,
        appointmentDate: cleanDate,
        slotId,
        slotNumber: slot.slotNumber,
        status: 'booked',
        activeBookingId: bookingId,
        updatedAt: serverTimestamp(),
      });
    } else {
      const slotRef = doc(db, 'doctors', doctor.id, 'slots', slotId);
      batch.update(slotRef, {
        status: 'booked',
        activeBookingId: bookingId,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(bookingRef, {
      id: bookingId,
      patientUid,
      patientName: cleanName,
      patientPhone: cleanPhone,
      doctorId: doctor.id,
      doctorName: sanitizeString(doctor.name, 100),
      doctorSpecialization: sanitizeString(doctor.specialization, 100),
      slotId,
      slotNumber: slot.slotNumber,
      slotTimeLabel: sanitizeString(slot.timeLabel, 30),
      appointmentDate: cleanDate,
      appointmentDateDisplay: cleanDateDisplay,
      checkinDeadlineLabel: sanitizeString(slot.checkinDeadlineLabel, 30),
      tokenNumber,
      status: 'booked',
      presenceUpdated: false,
      presenceNote: 'Awaiting 15-min Reception OP fee & confirmation',
      offerStatus: 'none',
      offeredSlotId: '',
      offeredSlotNumber: 0,
      offeredSlotTimeLabel: '',
      offeredCheckinDeadlineLabel: '',
      checkinTimerEndsAtMs: 0,
      opFeePaid: false,
      opFeeAmount: 0,
      opFeeNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    if (auth.currentUser?.uid === patientUid) {
      try {
        await updateDoc(doc(db, 'users', patientUid), {
          displayName: cleanName,
          phone: cleanPhone,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking sync of registered phone number to patient profile
      }
    }

    void sendPatientSmsNotification({
      eventType: 'booking_confirmed',
      bookingId,
      toPhone: cleanPhone,
      patientName: cleanName,
      tokenNumber,
      doctorName: doctor.name,
      roomNumber: doctor.roomNumber,
      slotTimeLabel: slot.timeLabel,
      checkinDeadlineLabel: slot.checkinDeadlineLabel,
      appointmentDateDisplay: cleanDateDisplay,
    });
    void schedule30MinTokenReminderSms({
      bookingId,
      toPhone: cleanPhone,
      patientName: cleanName,
      tokenNumber,
      doctorName: doctor.name,
      roomNumber: doctor.roomNumber,
      slotTimeLabel: slot.timeLabel,
      checkinDeadlineLabel: slot.checkinDeadlineLabel,
      appointmentDate: cleanDate,
      appointmentDateDisplay: cleanDateDisplay,
    });
    return tokenNumber;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateReceptionOpFee(params: {
  bookingId: string;
  opFeePaid: boolean;
  opFeeAmount: number;
  opFeeNote?: string;
}): Promise<void> {
  const { bookingId, opFeePaid, opFeeAmount, opFeeNote } = params;
  const path = `bookings/${bookingId}`;
  const cleanAmount = opFeePaid
    ? Math.max(0, Math.min(50000, Math.round(opFeeAmount)))
    : 0;
  try {
    await updateDoc(doc(db, 'bookings', bookingId), {
      opFeePaid,
      opFeeAmount: cleanAmount,
      opFeeNote: sanitizeString(
        opFeePaid
          ? opFeeNote || `OP Fee Paid (₹${cleanAmount}) at Reception`
          : '',
        80
      ),
      updatedAt: serverTimestamp(),
    });
    if (opFeePaid) {
      void sendAppointmentUpdateSms({
        bookingId,
        toPhone: '',
        patientName: 'Patient',
        tokenNumber: 'TOT',
        doctorName: 'Doctor',
        updateMessage: `OP Fee ₹${cleanAmount} received at Reception. Your slot is unlocked for check-in confirmation.`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

async function resolveBookingSlotRef(booking: Booking) {
  if (booking.appointmentDate) {
    const dateSlotId = `${booking.appointmentDate}_${booking.slotId}`;
    const dateSlotRef = doc(db, 'doctors', booking.doctorId, 'dateSlots', dateSlotId);
    const dateSlotSnap = await getDoc(dateSlotRef);
    if (
      dateSlotSnap.exists() &&
      (dateSlotSnap.data() as DoctorDateSlot).activeBookingId === booking.id
    ) {
      return dateSlotRef;
    }
  }
  return doc(db, 'doctors', booking.doctorId, 'slots', booking.slotId);
}

export async function cancelPatientBooking(booking: Booking): Promise<void> {
  const path = `bookings/${booking.id}`;
  try {
    const targetSlotRef = await resolveBookingSlotRef(booking);
    const batch = writeBatch(db);
    batch.update(doc(db, 'bookings', booking.id), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
    batch.update(targetSlotRef, {
      status: 'open',
      activeBookingId: '',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    void cancelScheduled30MinTokenReminderSms(booking.id);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface UnavailableFlowResult {
  movedFromTodayCount: number;
  shiftedTomorrowCount: number;
  notifiedCount: number;
  deliveredCount: number;
}

export interface DoctorUnavailableNotificationSummary {
  total: number;
  queuedCount: number;
  deliveredCount: number;
  failedCount: number;
}

/**
 * Triggers Twilio SMS notifications to all affected patients when a Receptionist
 * marks a doctor as unavailable, informing them about the change and providing
 * their rescheduled Tomorrow slot details (or cancellation if capacity is full).
 */
export async function triggerDoctorUnavailableSmsNotifications(params: {
  rescheduledPatients: DoctorUnavailableRescheduleSmsParams[];
  overflowCancelledPatients?: {
    patientPhone: string;
    patientName: string;
    tokenNumber: string;
    doctorName: string;
    slotTimeLabel: string;
    reason?: string;
  }[];
}): Promise<DoctorUnavailableNotificationSummary> {
  const { rescheduledPatients, overflowCancelledPatients = [] } = params;

  const rescheduleResult = await notifyPatientsDoctorUnavailable(rescheduledPatients);

  let overflowQueued = 0;
  let overflowDelivered = 0;
  let overflowFailed = 0;

  if (overflowCancelledPatients.length > 0) {
    const overflowSettled = await Promise.allSettled(
      overflowCancelledPatients.map((item) =>
        sendPatientSmsNotification({
          eventType: 'slot_cancelled',
          toPhone: item.patientPhone,
          patientName: item.patientName,
          tokenNumber: item.tokenNumber,
          doctorName: item.doctorName,
          slotTimeLabel: item.slotTimeLabel,
          reason:
            item.reason ||
            'Doctor unavailable today and tomorrow slots full',
        })
      )
    );
    for (const entry of overflowSettled) {
      if (entry.status === 'fulfilled' && entry.value.ok) {
        overflowQueued += 1;
        if (entry.value.delivered) overflowDelivered += 1;
      } else {
        overflowFailed += 1;
      }
    }
  }

  return {
    total: rescheduleResult.total + overflowCancelledPatients.length,
    queuedCount: rescheduleResult.queuedCount + overflowQueued,
    deliveredCount: rescheduleResult.deliveredCount + overflowDelivered,
    failedCount: rescheduleResult.failedCount + overflowFailed,
  };
}

export async function updateDoctorSchedule(
  doctorId: string,
  updates: Partial<
    Pick<
      Doctor,
      | 'isAvailable'
      | 'bookingOpen'
      | 'tomorrowBookingOpen'
      | 'unavailableDate'
      | 'estimatedWaitMins'
      | 'expectedArrivalTime'
      | 'statusMessage'
      | 'emergencyHoldMinutes'
      | 'attendanceStatus'
      | 'openingHoursLabel'
      | 'outStatement'
      | 'outTimeLabel'
    >
  >
): Promise<UnavailableFlowResult> {
  const path = `doctors/${doctorId}`;
  const result: UnavailableFlowResult = {
    movedFromTodayCount: 0,
    shiftedTomorrowCount: 0,
    notifiedCount: 0,
    deliveredCount: 0,
  };

  try {
    const todayIso = getTodayLocalIso();
    const tomorrowIso = getTomorrowLocalIso();
    const tomorrowDisplay = formatFullAppointmentDate(tomorrowIso);

    const cleanUpdates: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (typeof updates.isAvailable === 'boolean') {
      cleanUpdates.isAvailable = updates.isAvailable;
      if (updates.bookingOpen === undefined) {
        cleanUpdates.bookingOpen = updates.isAvailable;
      }
      if (!updates.isAvailable) {
        cleanUpdates.tomorrowBookingOpen = updates.tomorrowBookingOpen ?? true;
        cleanUpdates.unavailableDate = sanitizeString(
          updates.unavailableDate || todayIso,
          20
        );
      } else {
        cleanUpdates.tomorrowBookingOpen = updates.tomorrowBookingOpen ?? true;
        cleanUpdates.unavailableDate = '';
      }
    }
    if (typeof updates.bookingOpen === 'boolean') {
      cleanUpdates.bookingOpen = updates.bookingOpen;
    }
    if (typeof updates.tomorrowBookingOpen === 'boolean') {
      cleanUpdates.tomorrowBookingOpen = updates.tomorrowBookingOpen;
    }
    if (typeof updates.unavailableDate === 'string') {
      cleanUpdates.unavailableDate = sanitizeString(updates.unavailableDate, 20);
    }
    if (typeof updates.estimatedWaitMins === 'number') {
      cleanUpdates.estimatedWaitMins = Math.max(0, Math.min(360, Math.round(updates.estimatedWaitMins)));
    }
    if (typeof updates.expectedArrivalTime === 'string') {
      cleanUpdates.expectedArrivalTime = sanitizeString(updates.expectedArrivalTime, 40);
    }
    if (typeof updates.statusMessage === 'string') {
      cleanUpdates.statusMessage = sanitizeString(updates.statusMessage, 200);
    }
    if (typeof updates.emergencyHoldMinutes === 'number') {
      cleanUpdates.emergencyHoldMinutes =
        updates.emergencyHoldMinutes === 0
          ? 0
          : Math.max(60, Math.min(240, Math.round(updates.emergencyHoldMinutes)));
    }
    if (
      updates.attendanceStatus === 'present' ||
      updates.attendanceStatus === 'absent' ||
      updates.attendanceStatus === 'mid_shift_exit'
    ) {
      cleanUpdates.attendanceStatus = updates.attendanceStatus;
    }
    if (typeof updates.openingHoursLabel === 'string') {
      cleanUpdates.openingHoursLabel = sanitizeString(updates.openingHoursLabel, 60);
    }
    if (typeof updates.outStatement === 'string') {
      cleanUpdates.outStatement = sanitizeString(updates.outStatement, 240);
    }
    if (typeof updates.outTimeLabel === 'string') {
      cleanUpdates.outTimeLabel = sanitizeString(updates.outTimeLabel, 40);
    }

    const batch = writeBatch(db);
    const rescheduledSmsList: DoctorUnavailableRescheduleSmsParams[] = [];
    const rescheduledReminderList: {
      bookingId: string;
      toPhone: string;
      patientName: string;
      tokenNumber: string;
      doctorName: string;
      roomNumber?: string;
      slotTimeLabel: string;
      checkinDeadlineLabel?: string;
      appointmentDate: string;
      appointmentDateDisplay: string;
    }[] = [];
    const overflowCancelledBookingIds: string[] = [];
    const overflowCancelledSmsList: {
      patientPhone: string;
      patientName: string;
      tokenNumber: string;
      doctorName: string;
      slotTimeLabel: string;
      reason?: string;
    }[] = [];

    if (typeof updates.isAvailable === 'boolean') {
      const [docSnap, slotsSnap, dateSlotsSnap, bookingsSnap] = await Promise.all([
        getDoc(doc(db, 'doctors', doctorId)),
        getDocs(collection(db, 'doctors', doctorId, 'slots')),
        getDocs(collection(db, 'doctors', doctorId, 'dateSlots')),
        getDocs(query(collection(db, 'bookings'), where('doctorId', '==', doctorId))),
      ]);

      const doctorData = docSnap.exists() ? (docSnap.data() as Doctor) : null;
      const totalReg = doctorData?.totalRegularSlots ?? 13;
      const doctorName = doctorData?.name || doctorId;
      const doctorRoom = doctorData?.roomNumber || '';
      const outReason =
        (typeof updates.outStatement === 'string' && updates.outStatement.trim()) ||
        doctorData?.outStatement ||
        'Doctor is unavailable today; prebooked slots moved to Tomorrow.';

      if (!updates.isAvailable) {
        // 1. Collect active Today & Tomorrow prebooked patients
        const activeBookings = bookingsSnap.docs
          .map((d) => d.data() as Booking)
          .filter((b) => b.status === 'booked' || b.status === 'arrived');

        const todayQueue = activeBookings
          .filter((b) => !b.appointmentDate || b.appointmentDate <= todayIso)
          .sort((a, b) => a.slotNumber - b.slotNumber);

        const tomorrowQueue = activeBookings
          .filter((b) => b.appointmentDate === tomorrowIso)
          .sort((a, b) => a.slotNumber - b.slotNumber);

        // 2. Close all Today regular slots and clear activeBookingId if Today's bookings are moving
        for (const slotDoc of slotsSnap.docs) {
          const slot = slotDoc.data() as DoctorSlot;
          if (slot.isEmergency) continue;
          if (slot.status === 'open' || (slot.status === 'booked' && todayQueue.length > 0)) {
            batch.update(slotDoc.ref, {
              status: 'closed',
              activeBookingId: '',
              updatedAt: serverTimestamp(),
            });
          }
        }

        // 3. Move Today prebooked slots to Tomorrow in queue flow, shifting existing Tomorrow bookings
        if (todayQueue.length > 0) {
          const maxRegular = 13;
          const templateSlots = buildDoctorSlots(doctorId, maxRegular);
          const combinedFlow: { booking: Booking; wasToday: boolean }[] = [
            ...todayQueue.map((booking) => ({ booking, wasToday: true })),
            ...tomorrowQueue.map((booking) => ({ booking, wasToday: false })),
          ];

          const assignedCount = Math.min(maxRegular, combinedFlow.length);
          if (assignedCount === 13 && totalReg < 13) {
            cleanUpdates.totalRegularSlots = 13;
          }

          for (let idx = 0; idx < assignedCount; idx++) {
            const { booking, wasToday } = combinedFlow[idx];
            const newSlotNumber = idx + 1;
            const newSlotId = `slot_${newSlotNumber}`;
            const newTokenNumber = `TOT-${String(newSlotNumber).padStart(2, '0')}`;
            const slotMeta =
              templateSlots.find((s) => s.slotNumber === newSlotNumber) || templateSlots[idx];
            const prevDayLabel = wasToday ? 'Today' : 'Tomorrow';
            const prevSlotLabel = `${prevDayLabel} ${booking.tokenNumber} (${booking.slotTimeLabel})`;

            const noteText = wasToday
              ? `Moved from Today (${booking.tokenNumber} ${booking.slotTimeLabel}) to Tomorrow (${newTokenNumber} ${slotMeta.timeLabel}) — Doctor unavailable today`
              : booking.slotNumber !== newSlotNumber
                ? `Flow shifted from ${booking.tokenNumber} (${booking.slotTimeLabel}) to ${newTokenNumber} (${slotMeta.timeLabel}) — Today's queue moved to Tomorrow`
                : `Tomorrow slot ${newTokenNumber} (${slotMeta.timeLabel}) confirmed — Doctor unavailable today`;

            batch.update(doc(db, 'bookings', booking.id), {
              appointmentDate: tomorrowIso,
              appointmentDateDisplay: tomorrowDisplay,
              slotId: newSlotId,
              slotNumber: newSlotNumber,
              slotTimeLabel: sanitizeString(slotMeta.timeLabel, 30),
              checkinDeadlineLabel: sanitizeString(slotMeta.checkinDeadlineLabel, 30),
              tokenNumber: newTokenNumber,
              offerStatus: 'none',
              offeredSlotId: '',
              offeredSlotNumber: 0,
              offeredSlotTimeLabel: '',
              offeredCheckinDeadlineLabel: '',
              presenceNote: sanitizeString(noteText, 120),
              updatedAt: serverTimestamp(),
            });

            const dateSlotId = `${tomorrowIso}_${newSlotId}`;
            batch.set(doc(db, 'doctors', doctorId, 'dateSlots', dateSlotId), {
              dateSlotId,
              doctorId,
              appointmentDate: tomorrowIso,
              slotId: newSlotId,
              slotNumber: newSlotNumber,
              status: 'booked',
              activeBookingId: booking.id,
              updatedAt: serverTimestamp(),
            });

            if (wasToday) {
              result.movedFromTodayCount += 1;
            } else if (booking.slotNumber !== newSlotNumber) {
              result.shiftedTomorrowCount += 1;
            }

            rescheduledSmsList.push({
              patientPhone: booking.patientPhone,
              patientName: booking.patientName,
              doctorName,
              roomNumber: doctorRoom,
              outStatement: outReason,
              newTokenNumber,
              newSlotTimeLabel: slotMeta.timeLabel,
              newCheckinDeadlineLabel: slotMeta.checkinDeadlineLabel,
              newAppointmentDateDisplay: tomorrowDisplay,
              previousSlotLabel: prevSlotLabel,
            });
            rescheduledReminderList.push({
              bookingId: booking.id,
              toPhone: booking.patientPhone,
              patientName: booking.patientName,
              tokenNumber: newTokenNumber,
              doctorName,
              roomNumber: doctorRoom,
              slotTimeLabel: slotMeta.timeLabel,
              checkinDeadlineLabel: slotMeta.checkinDeadlineLabel,
              appointmentDate: tomorrowIso,
              appointmentDateDisplay: tomorrowDisplay,
            });
          }

          // Handle overflow if combined queue exceeds 13 regular slots in a day
          for (let idx = maxRegular; idx < combinedFlow.length; idx++) {
            const { booking } = combinedFlow[idx];
            batch.update(doc(db, 'bookings', booking.id), {
              status: 'cancelled',
              presenceNote: sanitizeString(
                'Doctor unavailable today — tomorrow capacity (13 slots) full, please rebook',
                120
              ),
              updatedAt: serverTimestamp(),
            });
            overflowCancelledBookingIds.push(booking.id);
            overflowCancelledSmsList.push({
              patientPhone: booking.patientPhone,
              patientName: booking.patientName,
              tokenNumber: booking.tokenNumber,
              doctorName,
              slotTimeLabel: booking.slotTimeLabel,
              reason: 'Doctor unavailable today and tomorrow slots full',
            });
          }

          // Free any Tomorrow dateSlots beyond assignedCount
          for (const dsDoc of dateSlotsSnap.docs) {
            const ds = dsDoc.data() as DoctorDateSlot;
            if (
              ds.appointmentDate === tomorrowIso &&
              ds.slotNumber > assignedCount &&
              ds.status === 'booked'
            ) {
              batch.update(dsDoc.ref, {
                status: 'open',
                activeBookingId: '',
                updatedAt: serverTimestamp(),
              });
            }
          }
        } else if (tomorrowQueue.length > 0) {
          // Notify Tomorrow patients that doctor is unavailable today while their Tomorrow slot holds
          for (const booking of tomorrowQueue) {
            rescheduledSmsList.push({
              patientPhone: booking.patientPhone,
              patientName: booking.patientName,
              doctorName,
              roomNumber: doctorRoom,
              outStatement: outReason,
              newTokenNumber: booking.tokenNumber,
              newSlotTimeLabel: booking.slotTimeLabel,
              newCheckinDeadlineLabel: booking.checkinDeadlineLabel,
              newAppointmentDateDisplay: booking.appointmentDateDisplay || tomorrowDisplay,
            });
          }
        }
      } else {
        // Marked Available / Present again: reopen Today's closed regular slots within capacity
        for (const slotDoc of slotsSnap.docs) {
          const slot = slotDoc.data() as DoctorSlot;
          if (slot.isEmergency) continue;
          if (slot.status === 'closed' && slot.slotNumber <= totalReg) {
            batch.update(slotDoc.ref, {
              status: 'open',
              updatedAt: serverTimestamp(),
            });
          }
        }
      }
    }

    batch.update(doc(db, 'doctors', doctorId), cleanUpdates);
    await batch.commit();

    if (rescheduledSmsList.length > 0 || overflowCancelledSmsList.length > 0) {
      const smsSummary = await triggerDoctorUnavailableSmsNotifications({
        rescheduledPatients: rescheduledSmsList,
        overflowCancelledPatients: overflowCancelledSmsList,
      });
      result.notifiedCount = smsSummary.queuedCount;
      result.deliveredCount = smsSummary.deliveredCount;
    }

    for (const item of rescheduledReminderList) {
      void schedule30MinTokenReminderSms(item);
    }
    for (const cancelledId of overflowCancelledBookingIds) {
      void cancelScheduled30MinTokenReminderSms(cancelledId);
    }

    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setDoctorAttendanceAndOutStatement(params: {
  doctorId: string;
  attendanceStatus: DoctorAttendanceStatus;
  openingHoursLabel?: string;
  outStatement?: string;
  outTimeLabel?: string;
  expectedArrivalTime?: string;
  statusMessage?: string;
}): Promise<UnavailableFlowResult> {
  const {
    doctorId,
    attendanceStatus,
    openingHoursLabel,
    outStatement,
    outTimeLabel,
    expectedArrivalTime,
    statusMessage,
  } = params;
  const isPresent = attendanceStatus === 'present';
  const nowClock = new Date().toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const computedOutTime = isPresent
    ? ''
    : outTimeLabel !== undefined
      ? outTimeLabel
      : attendanceStatus === 'mid_shift_exit'
        ? `Stepped out at ${nowClock}`
        : `Absent from ${nowClock}`;

  const computedStatement = isPresent
    ? ''
    : outStatement && outStatement.trim().length > 0
      ? outStatement
      : attendanceStatus === 'mid_shift_exit'
        ? "Doctor stepped out mid-session — today's slots closed and prebooked slots moved to Tomorrow."
        : "Doctor unavailable today — today's slots closed and prebooked slots moved to Tomorrow.";

  return updateDoctorSchedule(doctorId, {
    attendanceStatus,
    isAvailable: isPresent,
    bookingOpen: isPresent,
    tomorrowBookingOpen: true,
    unavailableDate: isPresent ? '' : getTodayLocalIso(),
    ...(openingHoursLabel !== undefined ? { openingHoursLabel } : {}),
    outStatement: computedStatement,
    outTimeLabel: computedOutTime,
    ...(expectedArrivalTime !== undefined ? { expectedArrivalTime } : {}),
    ...(statusMessage !== undefined ? { statusMessage } : {}),
  });
}

export async function updateDoctorSlotCount(
  doctorId: string,
  targetCount: 12 | 13,
  slot13?: DoctorSlot
): Promise<void> {
  const path = `doctors/${doctorId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'doctors', doctorId), {
      totalRegularSlots: targetCount,
      updatedAt: serverTimestamp(),
    });

    if (slot13 && slot13.status !== 'booked') {
      batch.update(doc(db, 'doctors', doctorId, 'slots', 'slot_13'), {
        status: targetCount === 13 ? 'open' : 'closed',
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleIndividualSlot(
  doctorId: string,
  slotNumber: number,
  nextStatus: 'open' | 'closed'
): Promise<void> {
  const path = `doctors/${doctorId}/slots/slot_${slotNumber}`;
  try {
    await updateDoc(doc(db, 'doctors', doctorId, 'slots', `slot_${slotNumber}`), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleEmergencySlot(params: {
  doctorId: string;
  slotNumber: number;
  activate: boolean;
  durationMins: number;
  note: string;
  allSlots: DoctorSlot[];
}): Promise<void> {
  const { doctorId, slotNumber, activate, durationMins, note, allSlots } = params;
  const safeDuration = activate ? Math.max(60, Math.min(240, Math.round(durationMins))) : 60;
  const path = `doctors/${doctorId}/slots/slot_${slotNumber}`;

  const activeEmergencyTotal = allSlots.reduce((acc, s) => {
    if (s.slotNumber === slotNumber) {
      return acc + (activate ? safeDuration : 0);
    }
    return acc + (s.status === 'emergency_active' ? s.emergencyDurationMins : 0);
  }, 0);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'doctors', doctorId, 'slots', `slot_${slotNumber}`), {
      status: activate ? 'emergency_active' : 'emergency_reserved',
      emergencyDurationMins: safeDuration,
      emergencyNote: sanitizeString(
        note || (activate ? `Active emergency care (${safeDuration} min hold)` : 'Reserved for critical care (min 60 min hold)'),
        120
      ),
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'doctors', doctorId), {
      emergencyHoldMinutes: Math.min(240, activeEmergencyTotal),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleMidQueueEmergencyHold(params: {
  doctorId: string;
  slotNumber: number;
  holdEmergency: boolean;
  durationMins: number;
  note: string;
  allSlots: DoctorSlot[];
}): Promise<void> {
  const { doctorId, slotNumber, holdEmergency, durationMins, note, allSlots } = params;
  const safeDuration = holdEmergency ? Math.max(60, Math.min(240, Math.round(durationMins))) : 0;
  const path = `doctors/${doctorId}/slots/slot_${slotNumber}`;

  const activeEmergencyTotal = allSlots.reduce((acc, s) => {
    if (s.slotNumber === slotNumber) {
      return acc + (holdEmergency ? safeDuration : 0);
    }
    return acc + (s.status === 'emergency_active' ? s.emergencyDurationMins : 0);
  }, 0);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'doctors', doctorId, 'slots', `slot_${slotNumber}`), {
      status: holdEmergency ? 'emergency_active' : 'open',
      emergencyDurationMins: safeDuration,
      emergencyNote: holdEmergency
        ? sanitizeString(note || `Mid-queue emergency hold (${safeDuration} min buffer)`, 120)
        : '',
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'doctors', doctorId), {
      emergencyHoldMinutes: Math.min(240, activeEmergencyTotal),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function receptionAcceptAppointment(
  booking: Booking,
  options?: {
    note?: string;
    opFeePaid?: boolean;
    opFeeAmount?: number;
    opFeeNote?: string;
  }
): Promise<void> {
  const path = `bookings/${booking.id}`;
  const isPaid = options?.opFeePaid ?? Boolean(booking.opFeePaid);
  if (!isPaid) {
    throw new Error('OP Fee must be marked paid before confirming 15-minute Reception check-in.');
  }
  const cleanAmount = Math.max(
    0,
    Math.min(50000, Math.round(options?.opFeeAmount ?? booking.opFeeAmount ?? 300))
  );
  const feeNote = sanitizeString(
    options?.opFeeNote || booking.opFeeNote || `OP Fee Paid (₹${cleanAmount}) at Reception`,
    80
  );
  const checkInNote = sanitizeString(
    options?.note || `OP Fee Paid (₹${cleanAmount}) & 15-min check-in confirmed by Reception`,
    120
  );

  try {
    await updateDoc(doc(db, 'bookings', booking.id), {
      status: 'arrived',
      presenceUpdated: true,
      opFeePaid: true,
      opFeeAmount: cleanAmount,
      opFeeNote: feeNote,
      presenceNote: checkInNote,
      updatedAt: serverTimestamp(),
    });
    void sendPatientSmsNotification({
      eventType: 'op_fee_confirmed',
      bookingId: booking.id,
      toPhone: booking.patientPhone,
      patientName: booking.patientName,
      tokenNumber: booking.tokenNumber,
      doctorName: booking.doctorName,
      slotTimeLabel: booking.slotTimeLabel,
      checkinDeadlineLabel: booking.checkinDeadlineLabel,
      appointmentDateDisplay: booking.appointmentDateDisplay,
      opFeeAmount: cleanAmount,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function receptionUpdateBookingStatus(
  booking: Booking,
  nextStatus: BookingStatus,
  customNote?: string
): Promise<void> {
  if ((nextStatus === 'arrived' || nextStatus === 'in_consultation') && !booking.opFeePaid) {
    throw new Error('Update OP Fee Paid first before Reception accesses or advances this slot.');
  }
  const path = `bookings/${booking.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'bookings', booking.id), {
      status: nextStatus,
      presenceUpdated:
        nextStatus === 'arrived' || nextStatus === 'in_consultation' || nextStatus === 'completed'
          ? true
          : booking.presenceUpdated,
      presenceNote: sanitizeString(
        customNote ||
          (nextStatus === 'arrived'
            ? 'Accepted & checked in at Reception Desk'
            : nextStatus === 'in_consultation'
              ? 'In doctor cabin'
              : nextStatus === 'completed'
                ? 'Consultation completed'
                : nextStatus === 'cancelled'
                  ? 'Cancelled by Reception Desk'
                  : booking.presenceNote),
        120
      ),
      updatedAt: serverTimestamp(),
    });

    if (nextStatus === 'cancelled' || nextStatus === 'completed') {
      const targetSlotRef = await resolveBookingSlotRef(booking);
      batch.update(targetSlotRef, {
        status: 'open',
        activeBookingId: '',
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    if (nextStatus === 'in_consultation') {
      void sendPatientSmsNotification({
        eventType: 'queue_call_in',
        bookingId: booking.id,
        toPhone: booking.patientPhone,
        patientName: booking.patientName,
        tokenNumber: booking.tokenNumber,
        doctorName: booking.doctorName,
        slotTimeLabel: booking.slotTimeLabel,
      });
    } else if (nextStatus === 'arrived') {
      void sendPatientSmsNotification({
        eventType: 'op_fee_confirmed',
        bookingId: booking.id,
        toPhone: booking.patientPhone,
        patientName: booking.patientName,
        tokenNumber: booking.tokenNumber,
        doctorName: booking.doctorName,
        slotTimeLabel: booking.slotTimeLabel,
        opFeeAmount: booking.opFeeAmount,
      });
    } else if (nextStatus === 'completed') {
      void cancelScheduled30MinTokenReminderSms(booking.id);
    } else if (nextStatus === 'cancelled') {
      void cancelScheduled30MinTokenReminderSms(booking.id);
      void sendPatientSmsNotification({
        eventType: 'slot_cancelled',
        bookingId: booking.id,
        toPhone: booking.patientPhone,
        patientName: booking.patientName,
        tokenNumber: booking.tokenNumber,
        doctorName: booking.doctorName,
        slotTimeLabel: booking.slotTimeLabel,
        reason: customNote || 'Cancelled by Reception Desk',
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function startReceptionCheckinTimer(
  bookingId: string,
  durationMinutes = 15
): Promise<void> {
  const path = `bookings/${bookingId}`;
  const endsAtMs = Date.now() + durationMinutes * 60 * 1000;
  try {
    await updateDoc(doc(db, 'bookings', bookingId), {
      checkinTimerEndsAtMs: endsAtMs,
      presenceNote: `15-min Reception countdown active`,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cancelExpiredAndNotifyNext(params: {
  expiredBooking: Booking;
  nextBooking?: Booking | null;
  reason?: string;
}): Promise<void> {
  const { expiredBooking, nextBooking, reason } = params;
  const path = `bookings/${expiredBooking.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'bookings', expiredBooking.id), {
      status: 'cancelled',
      presenceNote: sanitizeString(
        reason || 'Cancelled by Reception: 15-min check-in timer expired',
        120
      ),
      updatedAt: serverTimestamp(),
    });

    const targetSlotRef = await resolveBookingSlotRef(expiredBooking);
    batch.update(targetSlotRef, {
      status: 'open',
      activeBookingId: '',
      updatedAt: serverTimestamp(),
    });

    if (nextBooking) {
      batch.update(doc(db, 'bookings', nextBooking.id), {
        offerStatus: 'pending',
        offeredSlotId: expiredBooking.slotId,
        offeredSlotNumber: expiredBooking.slotNumber,
        offeredSlotTimeLabel: sanitizeString(expiredBooking.slotTimeLabel, 30),
        offeredCheckinDeadlineLabel: sanitizeString(expiredBooking.checkinDeadlineLabel, 30),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    void cancelScheduled30MinTokenReminderSms(expiredBooking.id);
    void sendPatientSmsNotification({
      eventType: 'slot_cancelled',
      bookingId: expiredBooking.id,
      toPhone: expiredBooking.patientPhone,
      patientName: expiredBooking.patientName,
      tokenNumber: expiredBooking.tokenNumber,
      doctorName: expiredBooking.doctorName,
      slotTimeLabel: expiredBooking.slotTimeLabel,
      reason: reason || '15-min check-in timer expired',
    });

    if (nextBooking) {
      void sendPatientSmsNotification({
        eventType: 'earlier_slot_offer',
        bookingId: nextBooking.id,
        toPhone: nextBooking.patientPhone,
        patientName: nextBooking.patientName,
        tokenNumber: nextBooking.tokenNumber,
        doctorName: nextBooking.doctorName,
        offeredTokenNumber: `TOT-${String(expiredBooking.slotNumber).padStart(2, '0')}`,
        offeredSlotTimeLabel: expiredBooking.slotTimeLabel,
        offeredCheckinDeadlineLabel: expiredBooking.checkinDeadlineLabel,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function sendEarlierSlotOffer(params: {
  targetBooking: Booking;
  openSlot: DoctorSlot;
}): Promise<void> {
  const { targetBooking, openSlot } = params;
  const path = `bookings/${targetBooking.id}`;
  try {
    await updateDoc(doc(db, 'bookings', targetBooking.id), {
      offerStatus: 'pending',
      offeredSlotId: `slot_${openSlot.slotNumber}`,
      offeredSlotNumber: openSlot.slotNumber,
      offeredSlotTimeLabel: sanitizeString(openSlot.timeLabel, 30),
      offeredCheckinDeadlineLabel: sanitizeString(openSlot.checkinDeadlineLabel, 30),
      updatedAt: serverTimestamp(),
    });
    void sendPatientSmsNotification({
      eventType: 'earlier_slot_offer',
      bookingId: targetBooking.id,
      toPhone: targetBooking.patientPhone,
      patientName: targetBooking.patientName,
      tokenNumber: targetBooking.tokenNumber,
      doctorName: targetBooking.doctorName,
      offeredTokenNumber: `TOT-${String(openSlot.slotNumber).padStart(2, '0')}`,
      offeredSlotTimeLabel: openSlot.timeLabel,
      offeredCheckinDeadlineLabel: openSlot.checkinDeadlineLabel,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function resolveRegisteredPatientPhone(
  booking: Booking
): Promise<string> {
  const direct = booking.patientPhone?.trim();
  if (direct && direct.length >= 7) {
    return direct;
  }
  try {
    const userSnap = await getDoc(doc(db, 'users', booking.patientUid));
    if (userSnap.exists()) {
      const profilePhone = (userSnap.data() as { phone?: string }).phone?.trim();
      if (profilePhone && profilePhone.length >= 7) {
        return profilePhone;
      }
    }
  } catch {
    // Fallback handled on server via bookingId lookup
  }
  return direct || '';
}

export async function sendPatientAppointmentUpdateSms(params: {
  booking: Booking;
  doctor?: Doctor;
  updateMessage?: string;
}): Promise<SendSmsResponse> {
  const { booking, doctor, updateMessage } = params;
  const registeredPhone = await resolveRegisteredPatientPhone(booking);
  const fallbackMessage = doctor
    ? `Status: ${booking.status.replace('_', ' ')}. Doctor wait ~${doctor.estimatedWaitMins}m (${doctor.expectedArrivalTime || 'On Time'}).${doctor.outStatement ? ` Note: ${doctor.outStatement}` : ''}`
    : `Status: ${booking.status.replace('_', ' ')}. ${booking.presenceNote || 'Check TOT Patient Portal for live queue updates.'}`;

  return sendAppointmentUpdateSms({
    bookingId: booking.id,
    toPhone: registeredPhone,
    patientName: booking.patientName,
    tokenNumber: booking.tokenNumber,
    doctorName: doctor?.name || booking.doctorName,
    roomNumber: doctor?.roomNumber,
    slotTimeLabel: booking.slotTimeLabel,
    checkinDeadlineLabel: booking.checkinDeadlineLabel,
    appointmentDateDisplay: booking.appointmentDateDisplay,
    updateMessage: (updateMessage || fallbackMessage).trim(),
  });
}

export async function send30MinReminderSms(
  booking: Booking,
  roomNumber?: string
): Promise<boolean> {
  const registeredPhone = await resolveRegisteredPatientPhone(booking);
  const res = await sendPatientSmsNotification({
    eventType: 'reminder_30m',
    bookingId: booking.id,
    toPhone: registeredPhone,
    patientName: booking.patientName,
    tokenNumber: booking.tokenNumber,
    doctorName: booking.doctorName,
    roomNumber,
    slotTimeLabel: booking.slotTimeLabel,
    checkinDeadlineLabel: booking.checkinDeadlineLabel,
    appointmentDateDisplay: booking.appointmentDateDisplay,
  });
  return res.delivered;
}

export async function send15MinReminderSms(
  booking: Booking,
  roomNumber?: string
): Promise<boolean> {
  const registeredPhone = await resolveRegisteredPatientPhone(booking);
  const res = await sendPatientSmsNotification({
    eventType: 'reminder_15m',
    bookingId: booking.id,
    toPhone: registeredPhone,
    patientName: booking.patientName,
    tokenNumber: booking.tokenNumber,
    doctorName: booking.doctorName,
    roomNumber,
    slotTimeLabel: booking.slotTimeLabel,
    checkinDeadlineLabel: booking.checkinDeadlineLabel,
    appointmentDateDisplay: booking.appointmentDateDisplay,
  });
  return res.delivered;
}

export async function broadcastDoctorStatusSms(params: {
  doctor: Doctor;
  bookings: Booking[];
  customMessage?: string;
}): Promise<{ total: number; queuedCount: number; deliveredCount: number }> {
  const { doctor, bookings, customMessage } = params;
  const activeTargets = bookings.filter(
    (b) =>
      b.doctorId === doctor.id &&
      (b.status === 'booked' || b.status === 'arrived')
  );
  if (activeTargets.length === 0) {
    return { total: 0, queuedCount: 0, deliveredCount: 0 };
  }

  const statementText =
    customMessage?.trim() ||
    doctor.outStatement ||
    doctor.statusMessage ||
    `Wait ~${doctor.estimatedWaitMins} mins`;

  const settled = await Promise.allSettled(
    activeTargets.map(async (booking) => {
      const registeredPhone = await resolveRegisteredPatientPhone(booking);
      return sendPatientSmsNotification({
        eventType: customMessage?.trim() ? 'appointment_update' : 'doctor_status_alert',
        bookingId: booking.id,
        toPhone: registeredPhone,
        patientName: booking.patientName,
        tokenNumber: booking.tokenNumber,
        doctorName: doctor.name,
        roomNumber: doctor.roomNumber,
        slotTimeLabel: booking.slotTimeLabel,
        checkinDeadlineLabel: booking.checkinDeadlineLabel,
        appointmentDateDisplay: booking.appointmentDateDisplay,
        reason: statementText,
        outStatement: statementText,
        expectedArrivalTime: doctor.expectedArrivalTime,
      });
    })
  );

  let queuedCount = 0;
  let deliveredCount = 0;
  for (const entry of settled) {
    if (entry.status === 'fulfilled' && entry.value.ok) {
      queuedCount += 1;
      if (entry.value.delivered) {
        deliveredCount += 1;
      }
    }
  }
  return { total: activeTargets.length, queuedCount, deliveredCount };
}

export async function respondToSlotOffer(params: {
  booking: Booking;
  accept: boolean;
}): Promise<void> {
  const { booking, accept } = params;
  const path = `bookings/${booking.id}`;
  try {
    if (!accept) {
      await updateDoc(doc(db, 'bookings', booking.id), {
        offerStatus: 'declined',
        presenceNote: 'Kept current slot; earlier freed slot stays open',
        updatedAt: serverTimestamp(),
      });
      return;
    }

    if (
      !booking.offeredSlotId ||
      !booking.offeredSlotNumber ||
      !booking.offeredSlotTimeLabel ||
      !booking.offeredCheckinDeadlineLabel
    ) {
      throw new Error('Offered slot details are no longer available.');
    }

    const newTokenNumber = `TOT-${String(booking.offeredSlotNumber).padStart(2, '0')}`;
    const batch = writeBatch(db);

    batch.update(doc(db, 'bookings', booking.id), {
      slotId: booking.offeredSlotId,
      slotNumber: booking.offeredSlotNumber,
      slotTimeLabel: sanitizeString(booking.offeredSlotTimeLabel, 30),
      checkinDeadlineLabel: sanitizeString(booking.offeredCheckinDeadlineLabel, 30),
      tokenNumber: newTokenNumber,
      offerStatus: 'accepted',
      presenceNote: sanitizeString(
        `Moved to earlier slot ${newTokenNumber} (${booking.offeredSlotTimeLabel})`,
        120
      ),
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'doctors', booking.doctorId, 'slots', booking.offeredSlotId), {
      status: 'booked',
      activeBookingId: booking.id,
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'doctors', booking.doctorId, 'slots', booking.slotId), {
      status: 'open',
      activeBookingId: '',
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    void schedule30MinTokenReminderSms({
      bookingId: booking.id,
      toPhone: booking.patientPhone,
      patientName: booking.patientName,
      tokenNumber: newTokenNumber,
      doctorName: booking.doctorName,
      slotTimeLabel: booking.offeredSlotTimeLabel,
      checkinDeadlineLabel: booking.offeredCheckinDeadlineLabel,
      appointmentDate: booking.appointmentDate,
      appointmentDateDisplay: booking.appointmentDateDisplay,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
