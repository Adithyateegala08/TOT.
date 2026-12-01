# TOT (Treatment On Time) — Security Specification

## 1. Data Invariants
1. **No Self-Assigned Roles**: Patients can NEVER assign themselves `doctor` or `reception` roles. `/users/{userId}` strictly enforces `role == 'patient'` on create and immutability on update. Trusted staff roles live exclusively in `/staffRoles/{userId}`, writable only by the bootstrapped Reception Admin (`adithyateegala07@gmail.com`, verified email) or existing verified Reception staff.
2. **Strict Patient PII Isolation**: Patients can ONLY read/list `/bookings` where `resource.data.patientUid == request.auth.uid`. Even doctors read booking counts from non-PII `/doctors/{doctorId}/slots`; only Reception Desk can read/list all patient bookings and PII.
3. **Doctor Unavailability Cancellation Lock**: Patients can ONLY cancel their own booking when `get(/databases/.../doctors/{doctorId}).data.isAvailable == true`.
4. **Emergency Slot Reservation**: Slots 14 and 15 (`isEmergency == true`) can NEVER be booked by patients, and when activated by Reception, must carry `emergencyDurationMins >= 60`.
5. **Atomic Slot-Booking Synchronization**: Patient booking creation and cancellation MUST atomically update both `/bookings/{bookingId}` and `/doctors/{doctorId}/slots/{slotId}` verified via `getAfter()` / `existsAfter()`.

## 2. "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Patient creates `/users/{uid}` with `role: "reception"` or `role: "doctor"`.
2. Patient updates `/users/{uid}` changing `role` from `"patient"` to `"doctor"`.
3. Patient writes `/staffRoles/{uid}` to promote themselves to `"doctor"`.
4. Patient runs an unfiltered `list` query on `/bookings` without `where("patientUid", "==", uid)`.
5. Patient calls `get` on `/bookings/{otherPatientsBookingId}`.
6. Patient creates `/bookings/{id}` with `patientUid: "victim_uid"`.
7. Patient creates `/bookings/{id}` with an extra shadow field `isAdminApproved: true`.
8. Patient books an emergency slot (`slotNumber: 14`, `isEmergency: true`).
9. Patient books a slot when `doctor.isAvailable == false` or `doctor.bookingOpen == false`.
10. Patient cancels their own booking while `doctor.isAvailable == false`.
11. Patient updates `/doctors/{doctorId}` to set `isAvailable: true` or `estimatedWaitMins: 0`.
12. Patient updates `/bookings/{id}` with a 1MB `presenceNote` string or invalid `createdAt` timestamp.
