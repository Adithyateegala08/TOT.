import { auth } from '../lib/firebase';

export type SmsEventType =
  | 'booking_confirmed'
  | 'reminder_30m'
  | 'reminder_15m'
  | 'op_fee_confirmed'
  | 'queue_call_in'
  | 'earlier_slot_offer'
  | 'slot_cancelled'
  | 'doctor_status_alert'
  | 'doctor_unavailable_rescheduled'
  | 'appointment_update';

export interface SendSmsRequest {
  eventType: SmsEventType;
  bookingId?: string;
  toPhone: string;
  patientName: string;
  tokenNumber: string;
  doctorName: string;
  roomNumber?: string;
  slotTimeLabel?: string;
  checkinDeadlineLabel?: string;
  appointmentDateDisplay?: string;
  previousSlotLabel?: string;
  opFeeAmount?: number;
  offeredTokenNumber?: string;
  offeredSlotTimeLabel?: string;
  offeredCheckinDeadlineLabel?: string;
  reason?: string;
  outStatement?: string;
  expectedArrivalTime?: string;
}

export interface SendSmsResponse {
  ok: boolean;
  delivered: boolean;
  mode: 'twilio' | 'unconfigured' | 'failed';
  sid?: string;
  toMasked?: string;
  messagePreview?: string;
  detail?: string;
  error?: string;
}

export interface SmsLogEntry {
  id: string;
  eventType: SmsEventType;
  toMasked: string;
  patientName: string;
  tokenNumber: string;
  doctorName: string;
  delivered: boolean;
  mode: 'twilio' | 'unconfigured' | 'failed';
  sid?: string;
  messagePreview: string;
  detail: string;
  createdAtIso: string;
}

export async function fetchSmsGatewayStatus(): Promise<{
  configured: boolean;
  provider: string;
}> {
  try {
    const resp = await fetch('/api/sms/status');
    if (!resp.ok) return { configured: false, provider: 'twilio' };
    return (await resp.json()) as { configured: boolean; provider: string };
  } catch {
    return { configured: false, provider: 'twilio' };
  }
}

export async function fetchReceptionSmsLogs(): Promise<{
  configured: boolean;
  logs: SmsLogEntry[];
}> {
  const user = auth.currentUser;
  if (!user) return { configured: false, logs: [] };
  try {
    const idToken = await user.getIdToken();
    const resp = await fetch('/api/sms/logs', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resp.ok) return { configured: false, logs: [] };
    return (await resp.json()) as { configured: boolean; logs: SmsLogEntry[] };
  } catch {
    return { configured: false, logs: [] };
  }
}

export async function sendPatientSmsNotification(
  payload: SendSmsRequest
): Promise<SendSmsResponse> {
  const user = auth.currentUser;
  if (!user) {
    return {
      ok: false,
      delivered: false,
      mode: 'failed',
      error: 'Sign in required to dispatch SMS notification.',
    };
  }

  try {
    const idToken = await user.getIdToken();
    const resp = await fetch('/api/sms/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
    });

    const data = (await resp.json()) as SendSmsResponse;
    if (!resp.ok) {
      return {
        ok: false,
        delivered: false,
        mode: 'failed',
        error: data.error || 'SMS dispatch failed.',
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      delivered: false,
      mode: 'failed',
      error: err instanceof Error ? err.message : 'Unable to reach SMS server.',
    };
  }
}

export interface DoctorUnavailableRescheduleSmsParams {
  patientPhone: string;
  patientName: string;
  doctorName: string;
  roomNumber?: string;
  outStatement?: string;
  newTokenNumber: string;
  newSlotTimeLabel: string;
  newCheckinDeadlineLabel: string;
  newAppointmentDateDisplay: string;
  previousSlotLabel?: string;
}

export async function sendDoctorUnavailableRescheduleSms(
  params: DoctorUnavailableRescheduleSmsParams
): Promise<SendSmsResponse> {
  return sendPatientSmsNotification({
    eventType: 'doctor_unavailable_rescheduled',
    toPhone: params.patientPhone,
    patientName: params.patientName,
    tokenNumber: params.newTokenNumber,
    doctorName: params.doctorName,
    roomNumber: params.roomNumber,
    slotTimeLabel: params.newSlotTimeLabel,
    checkinDeadlineLabel: params.newCheckinDeadlineLabel,
    appointmentDateDisplay: params.newAppointmentDateDisplay,
    previousSlotLabel: params.previousSlotLabel,
    outStatement: params.outStatement,
  });
}

export async function notifyPatientsDoctorUnavailable(
  notifications: DoctorUnavailableRescheduleSmsParams[]
): Promise<{
  total: number;
  queuedCount: number;
  deliveredCount: number;
  failedCount: number;
}> {
  if (notifications.length === 0) {
    return { total: 0, queuedCount: 0, deliveredCount: 0, failedCount: 0 };
  }

  const settled = await Promise.allSettled(
    notifications.map((item) => sendDoctorUnavailableRescheduleSms(item))
  );

  let queuedCount = 0;
  let deliveredCount = 0;
  let failedCount = 0;

  for (const entry of settled) {
    if (entry.status === 'fulfilled' && entry.value.ok) {
      queuedCount += 1;
      if (entry.value.delivered) {
        deliveredCount += 1;
      }
    } else {
      failedCount += 1;
    }
  }

  return {
    total: notifications.length,
    queuedCount,
    deliveredCount,
    failedCount,
  };
}

export interface Schedule30MinReminderParams {
  bookingId: string;
  toPhone: string;
  patientName: string;
  tokenNumber: string;
  doctorName: string;
  roomNumber?: string;
  slotTimeLabel: string;
  checkinDeadlineLabel?: string;
  appointmentDate?: string;
  appointmentDateDisplay?: string;
}

export interface Schedule30MinReminderResponse {
  ok: boolean;
  status:
    | 'sent_immediately'
    | 'scheduled'
    | 'already_sent'
    | 'slot_passed'
    | 'invalid_slot_time'
    | 'failed';
  sendAtIso?: string;
  delivered?: boolean;
  mode?: 'twilio' | 'unconfigured' | 'failed';
  sid?: string;
  toMasked?: string;
  messagePreview?: string;
  detail?: string;
  error?: string;
}

export async function schedule30MinTokenReminderSms(
  params: Schedule30MinReminderParams
): Promise<Schedule30MinReminderResponse> {
  const user = auth.currentUser;
  if (!user) {
    return {
      ok: false,
      status: 'failed',
      error: 'Sign in required to schedule 30-minute SMS reminder.',
    };
  }

  try {
    const idToken = await user.getIdToken();
    const resp = await fetch('/api/sms/schedule-30m-reminder', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        ...params,
        timezoneOffsetMinutes: new Date().getTimezoneOffset(),
      }),
    });

    const data = (await resp.json()) as Schedule30MinReminderResponse;
    if (!resp.ok) {
      return {
        ok: false,
        status: data.status || 'failed',
        error: data.error || 'Failed to schedule 30-minute SMS reminder.',
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      status: 'failed',
      error: err instanceof Error ? err.message : 'Unable to reach SMS server.',
    };
  }
}

export async function cancelScheduled30MinTokenReminderSms(
  bookingId: string
): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !bookingId) return false;
  try {
    const idToken = await user.getIdToken();
    const resp = await fetch(
      `/api/sms/schedule-30m-reminder/${encodeURIComponent(bookingId)}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      }
    );
    return resp.ok;
  } catch {
    return false;
  }
}

export async function sendAppointmentUpdateSms(params: {
  bookingId: string;
  toPhone: string;
  patientName: string;
  tokenNumber: string;
  doctorName: string;
  roomNumber?: string;
  slotTimeLabel?: string;
  checkinDeadlineLabel?: string;
  appointmentDateDisplay?: string;
  updateMessage: string;
}): Promise<SendSmsResponse> {
  return sendPatientSmsNotification({
    eventType: 'appointment_update',
    bookingId: params.bookingId,
    toPhone: params.toPhone,
    patientName: params.patientName,
    tokenNumber: params.tokenNumber,
    doctorName: params.doctorName,
    roomNumber: params.roomNumber,
    slotTimeLabel: params.slotTimeLabel,
    checkinDeadlineLabel: params.checkinDeadlineLabel,
    appointmentDateDisplay: params.appointmentDateDisplay,
    reason: params.updateMessage,
  });
}
