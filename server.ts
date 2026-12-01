import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import twilio from 'twilio';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(
  fs.readFileSync(configPath, 'utf8')
) as FirebaseAppletConfig;

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const PRIMARY_RECEPTION_EMAIL = 'adithyateegala07@gmail.com';
const UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

type SmsEventType =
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

interface SmsPayload {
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

interface SmsLogEntry {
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

const smsLogs: SmsLogEntry[] = [];
const rateBuckets = new Map<string, number[]>();

function recordSmsLog(entry: SmsLogEntry) {
  smsLogs.unshift(entry);
  if (smsLogs.length > 50) {
    smsLogs.length = 50;
  }
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

function maskPhone(e164: string): string {
  if (e164.length <= 6) return '***';
  return `${e164.slice(0, 4)}****${e164.slice(-3)}`;
}

function normalizePhoneToE164(raw: string): string | null {
  const cleaned = raw.replace(/[\s\-().]/g, '').trim();
  if (!cleaned) return null;

  let candidate = cleaned;
  if (!candidate.startsWith('+')) {
    const defaultCc = (process.env.DEFAULT_SMS_COUNTRY_CODE || '+91').replace(/\D/g, '') || '91';
    const digitsOnly = candidate.replace(/\D/g, '').replace(/^0+/, '');
    if (digitsOnly.length === 10) {
      candidate = `+${defaultCc}${digitsOnly}`;
    } else if (digitsOnly.length >= 11 && digitsOnly.length <= 15) {
      candidate = `+${digitsOnly}`;
    } else {
      return null;
    }
  } else {
    candidate = `+${candidate.slice(1).replace(/\D/g, '')}`;
  }

  return /^\+[1-9]\d{7,14}$/.test(candidate) ? candidate : null;
}

function checkRateLimit(uid: string, isReceptionStaff: boolean): boolean {
  const now = Date.now();
  const windowMs = isReceptionStaff ? 60_000 : 5 * 60_000;
  const maxRequests = isReceptionStaff ? 60 : 5;
  const existing = rateBuckets.get(uid) || [];
  const fresh = existing.filter((ts) => now - ts < windowMs);
  if (fresh.length >= maxRequests) {
    rateBuckets.set(uid, fresh);
    return false;
  }
  fresh.push(now);
  rateBuckets.set(uid, fresh);
  return true;
}

function isTwilioConfigured(): boolean {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_PHONE_NUMBER?.trim()
  );
}

async function verifyCallerToken(req: Request): Promise<{
  decoded: DecodedIdToken;
  rawToken: string;
} | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(rawToken);
    return { decoded, rawToken };
  } catch {
    return null;
  }
}

async function isAuthorizedReceptionCaller(
  decoded: DecodedIdToken,
  rawToken: string
): Promise<boolean> {
  if (!decoded.email) {
    return false;
  }
  if (decoded.email.toLowerCase() === PRIMARY_RECEPTION_EMAIL.toLowerCase()) {
    return decoded.email_verified === true;
  }
  if (!UID_REGEX.test(decoded.uid)) {
    return false;
  }

  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents`;

  const checkDoc = async (collectionName: 'allottedReceptions' | 'managementMembers') => {
    const docUrl = `${baseUrl}/${collectionName}/${encodeURIComponent(decoded.uid)}`;
    try {
      const resp = await fetch(docUrl, {
        headers: { Authorization: `Bearer ${rawToken}` },
      });
      if (!resp.ok) return false;
      const json = (await resp.json()) as {
        fields?: {
          active?: { booleanValue?: boolean };
          email?: { stringValue?: string };
        };
      };
      return (
        json.fields?.active?.booleanValue === true &&
        json.fields?.email?.stringValue?.toLowerCase() === decoded.email?.toLowerCase()
      );
    } catch {
      return false;
    }
  };

  if (await checkDoc('allottedReceptions')) return true;
  return checkDoc('managementMembers');
}

function buildSmsText(payload: SmsPayload): string {
  const name = sanitizeText(payload.patientName, 60) || 'Patient';
  const token = sanitizeText(payload.tokenNumber, 20) || 'TOT';
  const doctor = sanitizeText(payload.doctorName, 60) || 'Doctor';
  const room = sanitizeText(payload.roomNumber, 24);
  const slotTime = sanitizeText(payload.slotTimeLabel, 30);
  const deadline = sanitizeText(payload.checkinDeadlineLabel, 30);
  const dateDisplay = sanitizeText(payload.appointmentDateDisplay, 40) || 'Today';

  switch (payload.eventType) {
    case 'booking_confirmed':
      return `TOT Hospital: Hi ${name}, your appointment is booked! Token ${token} with ${doctor}${room ? ` (${room})` : ''} on ${dateDisplay} at ${slotTime}. Arrive at Reception by ${deadline} (15 mins prior) for OP fee & check-in.`;

    case 'reminder_30m':
      return `TOT Hospital 30-Min Reminder: Hi ${name}, your Token ${token} with ${doctor}${room ? ` (${room})` : ''} is in 30 minutes at ${slotTime} (${dateDisplay}). Please reach Reception by ${deadline} (15 mins prior) for OP fee & check-in.`;

    case 'reminder_15m':
      return `TOT Hospital Reminder: Hi ${name}, your Token ${token} (${doctor}, ${slotTime}) requires 15-min Reception check-in & OP fee payment by ${deadline}. Please report to Reception Desk now.`;

    case 'op_fee_confirmed': {
      const feePart =
        typeof payload.opFeeAmount === 'number' && payload.opFeeAmount > 0
          ? ` (OP Fee ₹${Math.round(payload.opFeeAmount)} Paid)`
          : '';
      return `TOT Hospital: Hi ${name}, your 15-min Reception check-in${feePart} is confirmed for Token ${token} (${doctor}, ${slotTime}). Please wait near ${room || 'the OPD lounge'} for your call-in.`;
    }

    case 'queue_call_in':
      return `TOT Hospital Queue Update: Hi ${name}, it's your turn now! Token ${token} has been called in. Please proceed immediately to ${doctor}${room ? ` (${room})` : ''}.`;

    case 'earlier_slot_offer': {
      const offeredTok = sanitizeText(payload.offeredTokenNumber, 20) || 'earlier slot';
      const offeredTime = sanitizeText(payload.offeredSlotTimeLabel, 30) || '';
      const offeredDeadline = sanitizeText(payload.offeredCheckinDeadlineLabel, 30) || '';
      return `TOT Hospital Queue Alert: Hi ${name}, an earlier slot ${offeredTok} (${offeredTime}${offeredDeadline ? `, check-in ${offeredDeadline}` : ''}) just opened with ${doctor}! Open TOT Patient Portal -> My Tokens now to Accept or Decline.`;
    }

    case 'slot_cancelled': {
      const reason = sanitizeText(payload.reason, 90) || '15-min check-in timer expired';
      return `TOT Hospital: Hi ${name}, Token ${token} with ${doctor} (${slotTime}) was cancelled (${reason}). You may book another open slot in TOT Patient Portal.`;
    }

    case 'doctor_status_alert': {
      const statement =
        sanitizeText(payload.outStatement, 120) ||
        'Doctor schedule updated by Reception Desk.';
      const expected = sanitizeText(payload.expectedArrivalTime, 40);
      return `TOT Hospital Update for ${token}: ${doctor} — ${statement}${expected ? ` Expected update: ${expected}.` : ''} Check TOT Patient Portal for live timings.`;
    }

    case 'doctor_unavailable_rescheduled': {
      const statement =
        sanitizeText(payload.outStatement, 120) ||
        'Doctor is unavailable today.';
      const prevSlot = sanitizeText(payload.previousSlotLabel, 80);
      const roomPart = room ? ` (${room})` : '';
      return `TOT Hospital Alert: Hi ${name}, ${doctor}${roomPart} is unavailable today (${statement}).${prevSlot ? ` Your appointment moved from ${prevSlot} to` : ' Your rescheduled slot is'} ${dateDisplay} · Token ${token} at ${slotTime} (15m check-in by ${deadline}).`;
    }

    case 'appointment_update': {
      const updateDetail =
        sanitizeText(payload.reason, 160) ||
        sanitizeText(payload.outStatement, 160) ||
        'Your appointment status and queue timing have been updated.';
      return `TOT Hospital Update: Hi ${name}, update for Token ${token} (${doctor}${room ? `, ${room}` : ''}, ${dateDisplay} at ${slotTime}, check-in by ${deadline}): ${updateDetail}`;
    }
  }
}

interface DispatchSmsResult {
  ok: boolean;
  delivered: boolean;
  mode: 'twilio' | 'unconfigured' | 'failed';
  sid?: string;
  toMasked: string;
  messagePreview: string;
  detail?: string;
  error?: string;
}

async function dispatchTwilioSms(cleanPayload: SmsPayload): Promise<DispatchSmsResult> {
  const messageText = buildSmsText(cleanPayload);
  const masked = maskPhone(cleanPayload.toPhone);

  if (!isTwilioConfigured()) {
    const logItem: SmsLogEntry = {
      id: `sms_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      eventType: cleanPayload.eventType,
      toMasked: masked,
      patientName: cleanPayload.patientName,
      tokenNumber: cleanPayload.tokenNumber,
      doctorName: cleanPayload.doctorName,
      delivered: false,
      mode: 'unconfigured',
      messagePreview: messageText,
      detail:
        'Twilio secrets (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER) not configured yet.',
      createdAtIso: new Date().toISOString(),
    };
    recordSmsLog(logItem);
    return {
      ok: true,
      delivered: false,
      mode: 'unconfigured',
      toMasked: masked,
      messagePreview: messageText,
      detail: logItem.detail,
    };
  }

  try {
    const client = twilio(
      process.env.TWILIO_ACCOUNT_SID!.trim(),
      process.env.TWILIO_AUTH_TOKEN!.trim()
    );
    const result = await client.messages.create({
      body: messageText,
      from: process.env.TWILIO_PHONE_NUMBER!.trim(),
      to: cleanPayload.toPhone,
    });

    const logItem: SmsLogEntry = {
      id: `sms_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      eventType: cleanPayload.eventType,
      toMasked: masked,
      patientName: cleanPayload.patientName,
      tokenNumber: cleanPayload.tokenNumber,
      doctorName: cleanPayload.doctorName,
      delivered: true,
      mode: 'twilio',
      sid: result.sid,
      messagePreview: messageText,
      detail: `Delivered via Twilio (${result.status})`,
      createdAtIso: new Date().toISOString(),
    };
    recordSmsLog(logItem);

    return {
      ok: true,
      delivered: true,
      mode: 'twilio',
      sid: result.sid,
      toMasked: masked,
      messagePreview: messageText,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Twilio SMS delivery failed.';
    const logItem: SmsLogEntry = {
      id: `sms_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      eventType: cleanPayload.eventType,
      toMasked: masked,
      patientName: cleanPayload.patientName,
      tokenNumber: cleanPayload.tokenNumber,
      doctorName: cleanPayload.doctorName,
      delivered: false,
      mode: 'failed',
      messagePreview: messageText,
      detail: errMsg,
      createdAtIso: new Date().toISOString(),
    };
    recordSmsLog(logItem);

    return {
      ok: false,
      delivered: false,
      mode: 'failed',
      toMasked: masked,
      messagePreview: messageText,
      error: errMsg,
    };
  }
}

interface ScheduledReminderEntry {
  bookingId: string;
  dedupKey: string;
  timer: ReturnType<typeof setTimeout>;
  sendAtIso: string;
}

const scheduled30MinReminders = new Map<string, ScheduledReminderEntry>();
const sent30MinReminderKeys = new Set<string>();

function parseSlotTimeToEpochMs(
  slotTimeLabel: string,
  appointmentDate?: string,
  timezoneOffsetMinutes?: number
): number | null {
  const match = slotTimeLabel.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return null;

  let hours24 = Number(match[1]);
  const mins = Number(match[2]);
  const period = match[3].toUpperCase();
  if (period === 'PM' && hours24 !== 12) hours24 += 12;
  if (period === 'AM' && hours24 === 12) hours24 = 0;

  const tzOffset =
    typeof timezoneOffsetMinutes === 'number' &&
    Number.isFinite(timezoneOffsetMinutes) &&
    timezoneOffsetMinutes >= -840 &&
    timezoneOffsetMinutes <= 840
      ? Math.round(timezoneOffsetMinutes)
      : new Date().getTimezoneOffset();

  let year: number;
  let month: number;
  let day: number;

  if (appointmentDate && /^\d{4}-\d{2}-\d{2}$/.test(appointmentDate.trim())) {
    const parts = appointmentDate.trim().split('-').map(Number);
    year = parts[0];
    month = parts[1];
    day = parts[2];
  } else {
    const localNow = new Date(Date.now() - tzOffset * 60_000);
    year = localNow.getUTCFullYear();
    month = localNow.getUTCMonth() + 1;
    day = localNow.getUTCDate();
  }

  return Date.UTC(year, month - 1, day, hours24, mins, 0, 0) + tzOffset * 60_000;
}

export interface TokenSlot30MinReminderParams {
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
  timezoneOffsetMinutes?: number;
}

export interface TokenSlot30MinReminderResult {
  ok: boolean;
  status: 'sent_immediately' | 'scheduled' | 'already_sent' | 'slot_passed' | 'invalid_slot_time' | 'failed';
  sendAtIso?: string;
  delivered?: boolean;
  mode?: 'twilio' | 'unconfigured' | 'failed';
  sid?: string;
  toMasked?: string;
  messagePreview?: string;
  detail?: string;
  error?: string;
}

export function cancelScheduled30MinReminder(bookingId: string): boolean {
  const existing = scheduled30MinReminders.get(bookingId);
  if (!existing) return false;
  clearTimeout(existing.timer);
  scheduled30MinReminders.delete(bookingId);
  return true;
}

/**
 * Uses Twilio credentials in .env (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER)
 * to send an SMS reminder to a patient 30 minutes before their token slot time.
 * Sends immediately if already within the 30-minute window prior to the slot, or schedules
 * automatic dispatch at (slotTime - 30 minutes).
 */
export async function send30MinTokenSlotReminder(
  params: TokenSlot30MinReminderParams
): Promise<TokenSlot30MinReminderResult> {
  const slotEpochMs = parseSlotTimeToEpochMs(
    params.slotTimeLabel,
    params.appointmentDate,
    params.timezoneOffsetMinutes
  );
  if (slotEpochMs === null) {
    return {
      ok: false,
      status: 'invalid_slot_time',
      error: 'Unable to parse token slot time label for 30-minute reminder.',
    };
  }

  const dedupKey = `${params.bookingId}:${params.appointmentDate || 'today'}:${params.slotTimeLabel}`;
  if (sent30MinReminderKeys.has(dedupKey)) {
    return {
      ok: true,
      status: 'already_sent',
      detail: '30-minute reminder SMS was already dispatched for this token slot.',
    };
  }

  const nowMs = Date.now();
  if (nowMs >= slotEpochMs) {
    return {
      ok: true,
      status: 'slot_passed',
      detail: 'Token slot time has already passed; 30-minute reminder not sent.',
    };
  }

  const cleanPayload: SmsPayload = {
    eventType: 'reminder_30m',
    toPhone: params.toPhone,
    patientName: sanitizeText(params.patientName, 60) || 'Patient',
    tokenNumber: sanitizeText(params.tokenNumber, 20) || 'TOT',
    doctorName: sanitizeText(params.doctorName, 60) || 'Doctor',
    roomNumber: sanitizeText(params.roomNumber, 24),
    slotTimeLabel: sanitizeText(params.slotTimeLabel, 30),
    checkinDeadlineLabel: sanitizeText(params.checkinDeadlineLabel, 30),
    appointmentDateDisplay: sanitizeText(params.appointmentDateDisplay, 40) || 'Today',
  };

  const reminderAtMs = slotEpochMs - 30 * 60 * 1000;
  const delayMs = reminderAtMs - nowMs;

  if (delayMs <= 0) {
    cancelScheduled30MinReminder(params.bookingId);
    const dispatchRes = await dispatchTwilioSms(cleanPayload);
    if (dispatchRes.ok) {
      sent30MinReminderKeys.add(dedupKey);
    }
    return {
      ok: dispatchRes.ok,
      status: dispatchRes.ok ? 'sent_immediately' : 'failed',
      sendAtIso: new Date(nowMs).toISOString(),
      delivered: dispatchRes.delivered,
      mode: dispatchRes.mode,
      sid: dispatchRes.sid,
      toMasked: dispatchRes.toMasked,
      messagePreview: dispatchRes.messagePreview,
      detail: dispatchRes.detail,
      error: dispatchRes.error,
    };
  }

  cancelScheduled30MinReminder(params.bookingId);
  const sendAtIso = new Date(reminderAtMs).toISOString();
  const safeDelayMs = Math.min(delayMs, 2_147_483_647);

  const timer = setTimeout(() => {
    scheduled30MinReminders.delete(params.bookingId);
    if (sent30MinReminderKeys.has(dedupKey)) return;
    void dispatchTwilioSms(cleanPayload).then((res) => {
      if (res.ok) {
        sent30MinReminderKeys.add(dedupKey);
      }
    });
  }, safeDelayMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  scheduled30MinReminders.set(params.bookingId, {
    bookingId: params.bookingId,
    dedupKey,
    timer,
    sendAtIso,
  });

  return {
    ok: true,
    status: 'scheduled',
    sendAtIso,
    toMasked: maskPhone(cleanPayload.toPhone),
    messagePreview: buildSmsText(cleanPayload),
    detail: `30-minute reminder SMS scheduled for ${sendAtIso}.`,
  };
}

async function authorizeBookingSmsCaller(
  bookingId: string,
  decoded: DecodedIdToken,
  rawToken: string,
  isReception: boolean
): Promise<{ authorized: boolean; active: boolean }> {
  if (!UID_REGEX.test(bookingId)) {
    return { authorized: false, active: false };
  }
  if (isReception) {
    return { authorized: true, active: true };
  }

  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/bookings/${encodeURIComponent(
    bookingId
  )}`;

  try {
    const resp = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${rawToken}` },
    });
    if (!resp.ok) {
      return { authorized: false, active: false };
    }
    const json = (await resp.json()) as {
      fields?: {
        patientUid?: { stringValue?: string };
        status?: { stringValue?: string };
      };
    };
    const ownerUid = json.fields?.patientUid?.stringValue;
    const status = json.fields?.status?.stringValue || 'booked';
    return {
      authorized: ownerUid === decoded.uid,
      active: status === 'booked' || status === 'arrived',
    };
  } catch {
    return { authorized: false, active: false };
  }
}

async function resolveRegisteredBookingPhoneFromFirestore(
  bookingId: string,
  rawToken: string
): Promise<{
  patientPhone?: string;
  patientName?: string;
  tokenNumber?: string;
  doctorName?: string;
  slotTimeLabel?: string;
  checkinDeadlineLabel?: string;
  appointmentDateDisplay?: string;
} | null> {
  if (!UID_REGEX.test(bookingId)) {
    return null;
  }
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents`;

  try {
    const resp = await fetch(
      `${baseUrl}/bookings/${encodeURIComponent(bookingId)}`,
      { headers: { Authorization: `Bearer ${rawToken}` } }
    );
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      fields?: {
        patientUid?: { stringValue?: string };
        patientPhone?: { stringValue?: string };
        patientName?: { stringValue?: string };
        tokenNumber?: { stringValue?: string };
        doctorName?: { stringValue?: string };
        slotTimeLabel?: { stringValue?: string };
        checkinDeadlineLabel?: { stringValue?: string };
        appointmentDateDisplay?: { stringValue?: string };
      };
    };
    const fields = json.fields;
    if (!fields) return null;

    let phone = fields.patientPhone?.stringValue?.trim() || '';
    const patientUid = fields.patientUid?.stringValue?.trim() || '';
    if (!phone && patientUid && UID_REGEX.test(patientUid)) {
      const userResp = await fetch(
        `${baseUrl}/users/${encodeURIComponent(patientUid)}`,
        { headers: { Authorization: `Bearer ${rawToken}` } }
      );
      if (userResp.ok) {
        const userJson = (await userResp.json()) as {
          fields?: { phone?: { stringValue?: string } };
        };
        phone = userJson.fields?.phone?.stringValue?.trim() || '';
      }
    }

    return {
      patientPhone: phone,
      patientName: fields.patientName?.stringValue,
      tokenNumber: fields.tokenNumber?.stringValue,
      doctorName: fields.doctorName?.stringValue,
      slotTimeLabel: fields.slotTimeLabel?.stringValue,
      checkinDeadlineLabel: fields.checkinDeadlineLabel?.stringValue,
      appointmentDateDisplay: fields.appointmentDateDisplay?.stringValue,
    };
  } catch {
    return null;
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16kb' }));

  app.get('/favicon.ico', (_req: Request, res: Response) => {
    res.status(204).end();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/sms/status', (_req: Request, res: Response) => {
    res.json({
      configured: isTwilioConfigured(),
      provider: 'twilio',
    });
  });

  app.get('/api/sms/logs', async (req: Request, res: Response) => {
    const authResult = await verifyCallerToken(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const isReception = await isAuthorizedReceptionCaller(
      authResult.decoded,
      authResult.rawToken
    );
    if (!isReception) {
      res.status(403).json({ error: 'Reception Desk authorization required.' });
      return;
    }
    res.json({
      configured: isTwilioConfigured(),
      logs: smsLogs,
    });
  });

  app.post('/api/sms/send', async (req: Request, res: Response) => {
    const authResult = await verifyCallerToken(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required to send SMS notifications.' });
      return;
    }

    const body = req.body as Partial<SmsPayload> | null;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid SMS notification payload.' });
      return;
    }

    const allowedEvents: SmsEventType[] = [
      'booking_confirmed',
      'reminder_30m',
      'reminder_15m',
      'op_fee_confirmed',
      'queue_call_in',
      'earlier_slot_offer',
      'slot_cancelled',
      'doctor_status_alert',
      'doctor_unavailable_rescheduled',
      'appointment_update',
    ];
    if (!body.eventType || !allowedEvents.includes(body.eventType)) {
      res.status(400).json({ error: 'Unsupported SMS event type.' });
      return;
    }

    const isReception = await isAuthorizedReceptionCaller(
      authResult.decoded,
      authResult.rawToken
    );

    if (body.eventType !== 'booking_confirmed' && !isReception) {
      res.status(403).json({
        error: 'Only authorized Reception Desk staff can dispatch queue or reminder SMS alerts.',
      });
      return;
    }

    if (!checkRateLimit(authResult.decoded.uid, isReception)) {
      res.status(429).json({
        error: 'Too many SMS notifications dispatched recently. Please wait a moment.',
      });
      return;
    }

    const cleanBookingId = sanitizeText(body.bookingId, 128);
    const registeredBooking =
      cleanBookingId && UID_REGEX.test(cleanBookingId)
        ? await resolveRegisteredBookingPhoneFromFirestore(
            cleanBookingId,
            authResult.rawToken
          )
        : null;

    const rawPhone = registeredBooking?.patientPhone || String(body.toPhone || '');
    const e164Phone = normalizePhoneToE164(rawPhone);
    if (!e164Phone) {
      res.status(400).json({
        error: 'Patient phone number registered on the appointment could not be formatted as a valid mobile number.',
      });
      return;
    }

    const cleanPayload: SmsPayload = {
      eventType: body.eventType,
      bookingId: cleanBookingId || undefined,
      toPhone: e164Phone,
      patientName:
        sanitizeText(body.patientName || registeredBooking?.patientName, 60) || 'Patient',
      tokenNumber:
        sanitizeText(body.tokenNumber || registeredBooking?.tokenNumber, 20) || 'TOT',
      doctorName:
        sanitizeText(body.doctorName || registeredBooking?.doctorName, 60) || 'Doctor',
      roomNumber: sanitizeText(body.roomNumber, 24),
      slotTimeLabel: sanitizeText(
        body.slotTimeLabel || registeredBooking?.slotTimeLabel,
        30
      ),
      checkinDeadlineLabel: sanitizeText(
        body.checkinDeadlineLabel || registeredBooking?.checkinDeadlineLabel,
        30
      ),
      appointmentDateDisplay: sanitizeText(
        body.appointmentDateDisplay || registeredBooking?.appointmentDateDisplay,
        40
      ),
      previousSlotLabel: sanitizeText(body.previousSlotLabel, 80),
      opFeeAmount: typeof body.opFeeAmount === 'number' ? body.opFeeAmount : undefined,
      offeredTokenNumber: sanitizeText(body.offeredTokenNumber, 20),
      offeredSlotTimeLabel: sanitizeText(body.offeredSlotTimeLabel, 30),
      offeredCheckinDeadlineLabel: sanitizeText(body.offeredCheckinDeadlineLabel, 30),
      reason: sanitizeText(body.reason, 90),
      outStatement: sanitizeText(body.outStatement, 120),
      expectedArrivalTime: sanitizeText(body.expectedArrivalTime, 40),
    };

    const result = await dispatchTwilioSms(cleanPayload);
    if (!result.ok) {
      res.status(502).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/sms/schedule-30m-reminder', async (req: Request, res: Response) => {
    const authResult = await verifyCallerToken(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required to schedule SMS reminders.' });
      return;
    }

    const body = req.body as Partial<TokenSlot30MinReminderParams> | null;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid 30-minute reminder payload.' });
      return;
    }

    const bookingId = sanitizeText(body.bookingId, 128);
    if (!bookingId || !UID_REGEX.test(bookingId)) {
      res.status(400).json({ error: 'Valid bookingId is required.' });
      return;
    }

    const isReception = await isAuthorizedReceptionCaller(
      authResult.decoded,
      authResult.rawToken
    );
    const access = await authorizeBookingSmsCaller(
      bookingId,
      authResult.decoded,
      authResult.rawToken,
      isReception
    );
    if (!access.authorized) {
      res.status(403).json({
        error: 'Not authorized to schedule a reminder for this booking.',
      });
      return;
    }
    if (!access.active) {
      res.status(400).json({
        error: 'Cannot schedule a reminder for an inactive booking.',
      });
      return;
    }

    if (!checkRateLimit(authResult.decoded.uid, isReception)) {
      res.status(429).json({
        error: 'Too many SMS reminder requests recently. Please wait a moment.',
      });
      return;
    }

    const e164Phone = normalizePhoneToE164(String(body.toPhone || ''));
    if (!e164Phone) {
      res.status(400).json({
        error: 'Patient phone number could not be formatted as a valid mobile number.',
      });
      return;
    }

    const slotTimeLabel = sanitizeText(body.slotTimeLabel, 30);
    if (!slotTimeLabel) {
      res.status(400).json({ error: 'slotTimeLabel is required.' });
      return;
    }

    const result = await send30MinTokenSlotReminder({
      bookingId,
      toPhone: e164Phone,
      patientName: sanitizeText(body.patientName, 60) || 'Patient',
      tokenNumber: sanitizeText(body.tokenNumber, 20) || 'TOT',
      doctorName: sanitizeText(body.doctorName, 60) || 'Doctor',
      roomNumber: sanitizeText(body.roomNumber, 24),
      slotTimeLabel,
      checkinDeadlineLabel: sanitizeText(body.checkinDeadlineLabel, 30),
      appointmentDate: sanitizeText(body.appointmentDate, 20),
      appointmentDateDisplay: sanitizeText(body.appointmentDateDisplay, 40) || 'Today',
      timezoneOffsetMinutes:
        typeof body.timezoneOffsetMinutes === 'number' ? body.timezoneOffsetMinutes : undefined,
    });

    if (!result.ok) {
      const statusCode = result.status === 'invalid_slot_time' ? 400 : 502;
      res.status(statusCode).json(result);
      return;
    }
    res.json(result);
  });

  app.delete('/api/sms/schedule-30m-reminder/:bookingId', async (req: Request, res: Response) => {
    const authResult = await verifyCallerToken(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const bookingId = sanitizeText(req.params.bookingId, 128);
    if (!bookingId || !UID_REGEX.test(bookingId)) {
      res.status(400).json({ error: 'Valid bookingId is required.' });
      return;
    }

    const isReception = await isAuthorizedReceptionCaller(
      authResult.decoded,
      authResult.rawToken
    );
    const access = await authorizeBookingSmsCaller(
      bookingId,
      authResult.decoded,
      authResult.rawToken,
      isReception
    );
    if (!access.authorized) {
      res.status(403).json({ error: 'Not authorized to cancel this reminder.' });
      return;
    }

    const cancelled = cancelScheduled30MinReminder(bookingId);
    res.json({ ok: true, cancelled });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TOT Hospital Queue server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
