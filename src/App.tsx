import { useEffect, useState } from 'react';
import { signOut, onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  Building2,
  CalendarCheck,
  ClipboardList,
  Copy,
  Lock,
  Ticket,
} from 'lucide-react';
import { AuthModal } from './components/AuthModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FeaturesPreview } from './components/FeaturesPreview';
import { HeroSection } from './components/HeroSection';
import { HospitalManagementDashboard } from './components/HospitalManagementDashboard';
import { MyBookings } from './components/MyBookings';
import { PatientPortal } from './components/PatientPortal';
import { ReceptionDashboard } from './components/ReceptionDashboard';
import { StaffIdGate } from './components/StaffIdGate';
import { ActiveTab, TopBar } from './components/TopBar';
import {
  auth,
  BOOTSTRAP_RECEPTION_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
  testConnection,
} from './lib/firebase';
import {
  getPortalRouteParams,
  RECEPTION_ACCESS_ID,
  RECEPTION_DESK_NUMBERS,
} from './lib/portalRouting';
import { buildPreviewDoctors } from './lib/seedData';
import {
  ensureUserProfile,
  seedInitialClinicData,
  submitReceptionAccessRequest,
} from './services/hospitalService';
import {
  AllottedReception,
  Booking,
  Doctor,
  DoctorDateSlot,
  DoctorSlot,
  ManagementMember,
  ReceptionRequest,
  UserProfile,
  UserRole,
} from './types/hospital';

function HospitalQueueApp() {
  const [{ portalMode, deskId }] = useState(() => getPortalRouteParams());
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [role, setRole] = useState<UserRole>('patient');
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    if (portalMode === 'tokens') return 'bookings';
    if (portalMode === 'reception') return 'reception';
    if (portalMode === 'management') return 'management';
    return 'portal';
  });
  const [terminalUnlocked, setTerminalUnlocked] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.sessionStorage.getItem('tot_unlock_reception') === '1';
  });

  const [doctors, setDoctors] = useState<Doctor[]>(() => buildPreviewDoctors());
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('dr-aditya');
  const [slotsByDoctor, setSlotsByDoctor] = useState<Record<string, DoctorSlot[]>>({});
  const [dateSlotsByDoctor, setDateSlotsByDoctor] = useState<Record<string, DoctorDateSlot[]>>({});
  const [myBookings, setMyBookings] = useState<Booking[]>([]);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [myReceptionRequest, setMyReceptionRequest] = useState<ReceptionRequest | null>(null);
  const [hasActiveAllotment, setHasActiveAllotment] = useState(false);
  const [isAddedManagementMember, setIsAddedManagementMember] = useState(false);
  const [allottedDeskNumber, setAllottedDeskNumber] = useState<string | null>(null);
  const [activeDeskNumber, setActiveDeskNumber] = useState<string>(
    deskId || RECEPTION_ACCESS_ID
  );
  const [bookingBanner, setBookingBanner] = useState<string | null>(null);
  const [copiedUid, setCopiedUid] = useState(false);

  const isPrimaryReception = Boolean(
    user?.emailVerified &&
      user?.email?.toLowerCase() === BOOTSTRAP_RECEPTION_EMAIL.toLowerCase()
  );
  const isManagementMember = isPrimaryReception || isAddedManagementMember;
  const effectiveRole: UserRole =
    isManagementMember || hasActiveAllotment ? 'reception' : role;
  const expectedReceptionCode = isManagementMember
    ? deskId || RECEPTION_ACCESS_ID
    : allottedDeskNumber || deskId || RECEPTION_ACCESS_ID;

  useEffect(() => {
    void testConnection();
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (!currentUser) {
        setRole('patient');
        setUserProfile(null);
        setMyBookings([]);
        setMyReceptionRequest(null);
        return;
      }

      try {
        await ensureUserProfile(currentUser);
        if (
          currentUser.emailVerified &&
          currentUser.email?.toLowerCase() === BOOTSTRAP_RECEPTION_EMAIL.toLowerCase()
        ) {
          setRole('reception');
          await seedInitialClinicData();
        }
      } catch (err) {
        console.error('Initialization check:', err);
      }
    });

    return () => unsubscribe();
  }, []);

  // Real-time check for Management Desk membership, allotted Reception access & waiting list request status
  useEffect(() => {
    if (!authReady || !user) {
      setRole('patient');
      setHasActiveAllotment(false);
      setIsAddedManagementMember(false);
      setAllottedDeskNumber(null);
      setMyReceptionRequest(null);
      return;
    }

    if (isPrimaryReception) {
      setRole('reception');
      setHasActiveAllotment(false);
      setIsAddedManagementMember(false);
      setMyReceptionRequest(null);
      setAllottedDeskNumber(null);
      void seedInitialClinicData();
      return;
    }

    const mgmtPath = `managementMembers/${user.uid}`;
    const unsubMgmt = onSnapshot(
      doc(db, 'managementMembers', user.uid),
      (snap) => {
        const data = snap.exists() ? (snap.data() as ManagementMember) : null;
        const isMgmt = Boolean(
          data &&
            data.active === true &&
            user.email &&
            data.email?.toLowerCase() === user.email.toLowerCase()
        );
        setIsAddedManagementMember(isMgmt);
        if (isMgmt) {
          void seedInitialClinicData();
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, mgmtPath)
    );

    const allottedPath = `allottedReceptions/${user.uid}`;
    const unsubAllotment = onSnapshot(
      doc(db, 'allottedReceptions', user.uid),
      (snap) => {
        const data = snap.exists() ? (snap.data() as AllottedReception) : null;
        const isValidAllotment = Boolean(
          data &&
            data.active === true &&
            user.email &&
            data.email?.toLowerCase() === user.email.toLowerCase()
        );
        setHasActiveAllotment(isValidAllotment);
        if (isValidAllotment) {
          setAllottedDeskNumber(data?.deskNumber || RECEPTION_ACCESS_ID);
          void seedInitialClinicData();
        } else {
          setAllottedDeskNumber(null);
          if (typeof window !== 'undefined') {
            window.sessionStorage.removeItem('tot_unlock_reception');
          }
          setTerminalUnlocked(false);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, allottedPath)
    );

    const requestPath = `receptionRequests/${user.uid}`;
    const unsubRequest = onSnapshot(
      doc(db, 'receptionRequests', user.uid),
      (snap) => {
        setMyReceptionRequest(snap.exists() ? (snap.data() as ReceptionRequest) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, requestPath)
    );

    return () => {
      unsubMgmt();
      unsubAllotment();
      unsubRequest();
    };
  }, [authReady, user, isPrimaryReception]);

  // Listen to public non-PII doctors collection in real time (no sign-in required for Doctor View)
  useEffect(() => {
    if (!authReady) return;
    const path = 'doctors';
    const unsub = onSnapshot(
      collection(db, 'doctors'),
      (snap) => {
        if (!snap.empty) {
          const list = snap.docs.map((d) => d.data() as Doctor);
          list.sort((a, b) => a.name.localeCompare(b.name));
          setDoctors(list);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return () => unsub();
  }, [authReady]);

  const doctorIdsKey = doctors.map((d) => d.id).join(',');

  // Listen to public non-PII slots & future dateSlots for every doctor in real time so Waiting Analyzer & Portal stay synchronized
  useEffect(() => {
    if (!authReady || doctors.length === 0) return;
    const unsubs: (() => void)[] = [];
    for (const docItem of doctors) {
      const slotsPath = `doctors/${docItem.id}/slots`;
      unsubs.push(
        onSnapshot(
          collection(db, 'doctors', docItem.id, 'slots'),
          (snap) => {
            const list = snap.docs.map((d) => d.data() as DoctorSlot);
            setSlotsByDoctor((prev) => ({ ...prev, [docItem.id]: list }));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, slotsPath)
        )
      );

      const dateSlotsPath = `doctors/${docItem.id}/dateSlots`;
      unsubs.push(
        onSnapshot(
          collection(db, 'doctors', docItem.id, 'dateSlots'),
          (snap) => {
            const list = snap.docs.map((d) => d.data() as DoctorDateSlot);
            setDateSlotsByDoctor((prev) => ({ ...prev, [docItem.id]: list }));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, dateSlotsPath)
        )
      );
    }
    return () => {
      unsubs.forEach((unsub) => unsub());
    };
  }, [authReady, doctorIdsKey]);

  const selectedDoctorSlots = slotsByDoctor[selectedDoctorId] || [];
  const selectedDoctorDateSlots = dateSlotsByDoctor[selectedDoctorId] || [];

  // Listen ONLY to the signed-in patient's own bookings & profile
  useEffect(() => {
    if (!authReady || !user) return;
    const bookingsPath = 'bookings';
    const q = query(
      collection(db, 'bookings'),
      where('patientUid', '==', user.uid)
    );
    const unsubBookings = onSnapshot(
      q,
      (snap) => {
        setMyBookings(snap.docs.map((d) => d.data() as Booking));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, bookingsPath)
    );

    const userPath = `users/${user.uid}`;
    const unsubProfile = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        setUserProfile(snap.exists() ? (snap.data() as UserProfile) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, userPath)
    );

    return () => {
      unsubBookings();
      unsubProfile();
    };
  }, [authReady, user]);

  function openSignInModal() {
    setAuthError(null);
    setAuthModalOpen(true);
  }

  async function handleSignOut() {
    setAuthLoading(true);
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem('tot_unlock_reception');
      }
      setTerminalUnlocked(false);
      await signOut(auth);
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleRefreshVerification() {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    setAuthError(null);
  }

  function handleNavigateTab(nextTab: ActiveTab) {
    setActiveTab(nextTab);
    if (typeof window !== 'undefined') {
      const nextUrl = new URL(window.location.href);
      if (nextUrl.searchParams.has('portal') || window.location.pathname !== '/') {
        const portalParam =
          nextTab === 'bookings'
            ? 'tokens'
            : nextTab === 'reception'
              ? 'reception'
              : nextTab === 'management'
                ? 'management'
                : 'patient';
        nextUrl.searchParams.set('portal', portalParam);
        if (nextTab !== 'reception') {
          nextUrl.searchParams.delete('id');
        }
        window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}`);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function handleBookingSuccess(tokenNumber: string) {
    setBookingBanner(
      `Appointment confirmed! Your token number is ${tokenNumber}. Visit Reception 15 minutes before your slot to pay the OP fee and receive check-in confirmation.`
    );
    handleNavigateTab('bookings');
  }

  function scrollToPortal() {
    setActiveTab('portal');
    setTimeout(() => {
      document.getElementById('patient-portal')?.scrollIntoView({ behavior: 'smooth' });
    }, 50);
  }

  function handleCopyUid() {
    if (!user) return;
    navigator.clipboard.writeText(user.uid);
    setCopiedUid(true);
    setTimeout(() => setCopiedUid(false), 2000);
  }

  function handleUnlockTerminal(unlockedDeskId: string) {
    setActiveDeskNumber(unlockedDeskId || expectedReceptionCode);
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem('tot_unlock_reception', '1');
    }
    setTerminalUnlocked(true);
  }

  function handleAccessDeskFromManagement(targetDesk: string) {
    setActiveDeskNumber(targetDesk || RECEPTION_ACCESS_ID);
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem('tot_unlock_reception', '1');
    }
    setTerminalUnlocked(true);
    handleNavigateTab('reception');
  }

  function switchToPatientPortalUrl() {
    handleNavigateTab('portal');
  }

  const mobileTabs: {
    id: ActiveTab;
    label: string;
    icon: typeof CalendarCheck;
    visible: boolean;
  }[] = [
    {
      id: 'portal',
      label: 'Portal',
      icon: CalendarCheck,
      visible: portalMode === 'all' || portalMode === 'patient' || portalMode === 'tokens',
    },
    {
      id: 'bookings',
      label: 'My Tokens',
      icon: Ticket,
      visible: portalMode === 'all' || portalMode === 'patient' || portalMode === 'tokens',
    },
    {
      id: 'reception',
      label: 'Reception',
      icon: ClipboardList,
      visible: portalMode === 'all' || portalMode === 'reception',
    },
    {
      id: 'management',
      label: 'Management',
      icon: Building2,
      visible: portalMode === 'all' || portalMode === 'management',
    },
  ];
  const visibleMobileTabs = mobileTabs.filter((t) => t.visible);

  const userLabel = user?.email || user?.phoneNumber || (user ? 'Authenticated Patient' : null);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 pb-20 md:pb-0">
      <TopBar
        activeTab={activeTab}
        onChangeTab={handleNavigateTab}
        userLabel={userLabel}
        role={effectiveRole}
        portalMode={portalMode}
        onSignIn={openSignInModal}
        onSignOut={handleSignOut}
        authLoading={authLoading}
      />

      {authError && (
        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 mt-4">
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-800 font-medium">
            {authError}
          </div>
        </div>
      )}

      {bookingBanner && (
        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 mt-4">
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 font-medium flex items-center justify-between gap-3">
            <span>{bookingBanner}</span>
            <button
              type="button"
              onClick={() => setBookingBanner(null)}
              className="text-xs font-bold text-emerald-800 hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {activeTab === 'portal' && (
          <>
            <HeroSection
              doctors={doctors}
              isSignedIn={Boolean(user)}
              onBookClick={scrollToPortal}
              onSignInClick={openSignInModal}
              onOpenTokens={() => handleNavigateTab('bookings')}
              onExploreFeaturesClick={
                portalMode === 'all'
                  ? () => {
                      document
                        .getElementById('app-features')
                        ?.scrollIntoView({ behavior: 'smooth' });
                    }
                  : undefined
              }
            />
            {portalMode === 'all' && (
              <FeaturesPreview
                onNavigateTab={handleNavigateTab}
                onScrollToBooking={scrollToPortal}
              />
            )}
            <PatientPortal
              doctors={doctors}
              selectedDoctorId={selectedDoctorId}
              onSelectDoctor={setSelectedDoctorId}
              slots={selectedDoctorSlots}
              dateSlots={selectedDoctorDateSlots}
              slotsByDoctor={slotsByDoctor}
              isSignedIn={Boolean(user)}
              userUid={user?.uid ?? null}
              defaultName={userProfile?.displayName || user?.displayName || ''}
              defaultPhone={userProfile?.phone || user?.phoneNumber || ''}
              onRequireSignIn={openSignInModal}
              onBookingSuccess={handleBookingSuccess}
              onOpenTokens={() => handleNavigateTab('bookings')}
            />
          </>
        )}

        {activeTab === 'bookings' && (
          <MyBookings
            bookings={myBookings}
            doctors={doctors}
            isSignedIn={Boolean(user)}
            onSignIn={openSignInModal}
            onGoToPortal={scrollToPortal}
            onBookingCleared={() => setBookingBanner(null)}
          />
        )}

        {activeTab === 'reception' && (
          !user || effectiveRole !== 'reception' || !terminalUnlocked ? (
            <StaffIdGate
              title={`Reception Desk Access (100 · 101 · 102)`}
              subtitle={`Enter your allotted Reception Desk Number (100, 101, or 102) and assigned Desk Password to unlock operations.`}
              expectedId={expectedReceptionCode}
              acceptedIds={
                isManagementMember
                  ? Array.from(new Set([...RECEPTION_DESK_NUMBERS, expectedReceptionCode]))
                  : [expectedReceptionCode]
              }
              idLabel="Reception Desk Number (100 / 101 / 102)"
              placeholder={`Enter Desk Number (e.g. ${expectedReceptionCode})`}
              doctors={doctors}
              slotsByDoctor={slotsByDoctor}
              isSignedIn={Boolean(user)}
              isAuthorizedEmail={effectiveRole === 'reception'}
              isPrimaryHolder={isPrimaryReception}
              isManagementMember={isManagementMember}
              userEmail={user?.email ?? null}
              userIdentifier={userLabel}
              primaryHolderEmail={BOOTSTRAP_RECEPTION_EMAIL}
              receptionRequest={myReceptionRequest}
              onSignIn={openSignInModal}
              onUnlock={handleUnlockTerminal}
              onGoToPatientPortal={switchToPatientPortalUrl}
              onOpenTokens={() => handleNavigateTab('bookings')}
              onOpenManagementDesk={() => handleNavigateTab('management')}
              onRequestReceptionAccess={async (note, requestedDesk) => {
                if (!user) return;
                await submitReceptionAccessRequest({ user, note, requestedDesk });
              }}
              onSwitchAccount={() => {
                void handleSignOut().then(() => setAuthModalOpen(true));
              }}
            />
          ) : (
            <ReceptionDashboard
              doctors={doctors}
              slotsByDoctor={slotsByDoctor}
              currentUserEmail={user.email || ''}
              isPrimaryReception={isPrimaryReception}
              isManagementMember={isManagementMember}
              activeDeskNumber={isManagementMember ? activeDeskNumber : expectedReceptionCode}
              onSwitchDesk={
                isManagementMember ? (deskNum) => setActiveDeskNumber(deskNum) : undefined
              }
              onOpenManagementDesk={() => handleNavigateTab('management')}
              onOpenPatientPortal={() => handleNavigateTab('portal')}
              onOpenTokens={() => handleNavigateTab('bookings')}
            />
          )
        )}

        {activeTab === 'management' && (
          isManagementMember && user ? (
            <HospitalManagementDashboard
              doctors={doctors}
              slotsByDoctor={slotsByDoctor}
              currentUserEmail={user.email || BOOTSTRAP_RECEPTION_EMAIL}
              isPrimaryReception={isPrimaryReception}
              onAccessReceptionDesk={handleAccessDeskFromManagement}
              onSelectDoctorForDesk={(docId, deskNum) => {
                setSelectedDoctorId(docId);
                handleAccessDeskFromManagement(deskNum);
              }}
              onOpenPatientPortal={() => handleNavigateTab('portal')}
              onOpenTokens={() => handleNavigateTab('bookings')}
            />
          ) : (
            <section className="max-w-md mx-auto px-4 py-12">
              <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-700 flex items-center justify-center mx-auto">
                  {user ? <Lock className="w-6 h-6" /> : <Building2 className="w-6 h-6" />}
                </div>
                <h2 className="font-display text-xl font-bold text-slate-900">
                  Hospital Management Desk
                </h2>
                <p className="text-sm text-slate-600">
                  {!user ? (
                    <>
                      This desk is for{' '}
                      <strong className="font-mono-tabular text-slate-900">
                        {BOOTSTRAP_RECEPTION_EMAIL}
                      </strong>{' '}
                      and added Management Desk members to approve waiting-list mail IDs and allocate Reception Desks (100, 101, 102).
                    </>
                  ) : user.email?.toLowerCase() === BOOTSTRAP_RECEPTION_EMAIL.toLowerCase() &&
                    !user.emailVerified ? (
                    <>
                      Signed in as <strong className="text-slate-900">{user.email}</strong>. Sign in with Google as{' '}
                      <strong className="font-mono-tabular text-slate-900">
                        {BOOTSTRAP_RECEPTION_EMAIL}
                      </strong>{' '}
                      to unlock Hospital Management Desk.
                    </>
                  ) : (
                    <>
                      Signed in as <strong className="text-slate-900">{userLabel}</strong>. Ask{' '}
                      <strong className="font-mono-tabular text-slate-900">
                        {BOOTSTRAP_RECEPTION_EMAIL}
                      </strong>{' '}
                      to add your email as a Management Desk member, or open Reception Desk.
                    </>
                  )}
                </p>

                {!user ? (
                  <button
                    type="button"
                    onClick={openSignInModal}
                    className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700"
                  >
                    Sign In for Hospital Management
                  </button>
                ) : user.email?.toLowerCase() === BOOTSTRAP_RECEPTION_EMAIL.toLowerCase() &&
                  !user.emailVerified ? (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={() => void handleSignOut().then(() => setAuthModalOpen(true))}
                      className="flex-1 min-h-[42px] px-3 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                    >
                      Sign In with Google
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRefreshVerification()}
                      className="flex-1 min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
                    >
                      Refresh Status
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <button
                      type="button"
                      onClick={() => handleNavigateTab('reception')}
                      className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700"
                    >
                      Go to Reception Desk (100 · 101 · 102)
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSignOut().then(() => setAuthModalOpen(true))}
                      className="w-full min-h-[44px] px-5 py-2.5 rounded-xl border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50"
                    >
                      Switch Account
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={switchToPatientPortalUrl}
                    className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50"
                  >
                    Patient Portal
                  </button>
                  <button
                    type="button"
                    onClick={() => handleNavigateTab('bookings')}
                    className="min-h-[42px] px-3 py-2 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs font-semibold hover:bg-blue-100"
                  >
                    My Tokens
                  </button>
                </div>
              </div>
            </section>
          )
        )}
      </main>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        defaultTab="google"
        title={
          activeTab === 'management'
            ? 'Hospital Management Sign In'
            : activeTab === 'reception'
              ? 'Reception Desk Sign In'
              : 'Sign In to TOT Patient Portal'
        }
        subtitle={
          activeTab === 'management'
            ? `Sign in as ${BOOTSTRAP_RECEPTION_EMAIL} or an added Management Desk member.`
            : activeTab === 'reception'
              ? `Sign in with any Google account or registered email to apply for Reception Desks 100, 101, or 102.`
              : 'Access the Patient Page with any Google account or registered email.'
        }
      />

      <footer className="bg-white border-t border-slate-200 py-6">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-500">
          <p>
            TOT · Saraina Samayamlo Saraina Vaidyam
          </p>
          {user && (
            <div className="flex flex-wrap items-center gap-2">
              <span>
                Signed in as <strong className="text-slate-800">{userLabel}</strong> ({effectiveRole})
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={handleCopyUid}
                className="inline-flex items-center gap-1 text-blue-700 hover:underline font-mono-tabular"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedUid ? 'UID Copied' : `UID: ${user.uid.slice(0, 10)}...`}</span>
              </button>
            </div>
          )}
        </div>
      </footer>

      {/* Mobile Thumb-Zone Bottom Tab Bar (<= 15% viewport height) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div
          className="grid h-16 items-center"
          style={{ gridTemplateColumns: `repeat(${visibleMobileTabs.length}, minmax(0, 1fr))` }}
        >
          {visibleMobileTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleNavigateTab(tab.id)}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
                  isActive ? 'text-blue-700' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <HospitalQueueApp />
    </ErrorBoundary>
  );
}
