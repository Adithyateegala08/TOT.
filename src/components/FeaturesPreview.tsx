import {
  ArrowRight,
  Building2,
  CalendarCheck,
  ClipboardList,
  ShieldAlert,
  ShieldCheck,
  Ticket,
} from 'lucide-react';
import { ActiveTab } from './TopBar';

interface FeaturesPreviewProps {
  onNavigateTab: (tab: ActiveTab) => void;
  onScrollToBooking: () => void;
}

export function FeaturesPreview({
  onNavigateTab,
  onScrollToBooking,
}: FeaturesPreviewProps) {
  const features = [
    {
      icon: CalendarCheck,
      accent: 'bg-blue-100 text-blue-700',
      category: 'Patients · Public Access',
      title: 'Patient Portal & Live Queue',
      description:
        'View real-time specialist availability, Normal vs +Emergency wait times, Today & Tomorrow appointment dates, and book 12–13 daily OPD slots without exposing other patients’ details.',
      actionLabel: 'Open Patient Portal',
      onClick: onScrollToBooking,
    },
    {
      icon: Ticket,
      accent: 'bg-sky-100 text-sky-700',
      category: 'Patients · Live Tracking',
      title: 'My Tokens & SMS Reminders',
      description:
        'Track your private token (TOT-01 to TOT-13), 15-minute Reception check-in countdown, earlier-slot movement offers, and Twilio SMS booking/turn alerts.',
      actionLabel: 'Open My Tokens',
      onClick: () => onNavigateTab('bookings'),
    },
    {
      icon: ClipboardList,
      accent: 'bg-emerald-100 text-emerald-700',
      category: 'Staff · Desks 100 / 101 / 102',
      title: 'Reception Board & Waiting List',
      description:
        'Open for any email ID to select Desk 100, 101, or 102, verify the desk password to join the Waiting List, confirm OP fee payment, and call patients in.',
      actionLabel: 'Open Reception Board',
      onClick: () => onNavigateTab('reception'),
    },
    {
      icon: Building2,
      accent: 'bg-indigo-100 text-indigo-700',
      category: 'Admin · Command Center',
      title: 'Hospital Management Desk',
      description:
        'Approve or deny Waiting List applications, allot mail IDs to Desks 100/101/102, remove reception mail IDs, change desk passwords, and add Management members.',
      actionLabel: 'Open Management Desk',
      onClick: () => onNavigateTab('management'),
    },
    {
      icon: ShieldAlert,
      accent: 'bg-amber-100 text-amber-800',
      category: 'Clinical Safety · Auto-Sync',
      title: 'Unavailability & Emergency Buffer',
      description:
        'Marking a doctor unavailable closes Today’s slots, moves prebooked Today slots to Tomorrow while shifting Tomorrow’s queue forward, and notifies both patient groups by SMS.',
      actionLabel: 'View Live Doctor Board',
      onClick: onScrollToBooking,
    },
    {
      icon: ShieldCheck,
      accent: 'bg-slate-200 text-slate-800',
      category: 'Privacy · Firestore Rules',
      title: 'Zero-Leak Privacy & Role Controls',
      description:
        'Patient names and phone numbers stay strictly private to the booking owner and authorized Reception staff, backed by hashed desk passwords and Firestore rules.',
      actionLabel: 'Check Reception Access',
      onClick: () => onNavigateTab('reception'),
    },
  ];

  return (
    <section
      id="app-features"
      className="max-w-7xl mx-auto px-4 sm:px-6 pt-8 pb-2"
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5">
        <div>
          <p className="text-xs font-semibold text-blue-700 uppercase tracking-wider mb-1">
            Interactive Feature Preview
          </p>
          <h2 className="font-display text-2xl font-bold text-slate-900">
            Everything Inside TOT — Treatment on Time
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Explore all Patient, Reception Desk (100 / 101 / 102), and Hospital Management capabilities directly from the preview.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateTab('reception')}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 transition-colors"
          >
            Reception Board
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('management')}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 transition-colors"
          >
            Management Desk
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {features.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.title}
              className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-blue-300 transition-colors"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${item.accent}`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {item.category}
                  </span>
                </div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  {item.title}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed">
                  {item.description}
                </p>
              </div>

              <button
                type="button"
                onClick={item.onClick}
                className="min-h-[38px] px-3.5 py-2 rounded-xl border border-blue-200 bg-blue-50/70 text-blue-800 text-xs font-semibold hover:bg-blue-100 inline-flex items-center justify-between gap-2 transition-colors"
              >
                <span>{item.actionLabel}</span>
                <ArrowRight className="w-3.5 h-3.5 shrink-0" />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
