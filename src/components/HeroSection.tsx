import { ArrowRight, Building2, Ticket } from 'lucide-react';
import heroBannerImg from '../assets/images/hospital_clinic_banner_1795790121778.jpg';
import { Doctor } from '../types/hospital';
import { TotLogo } from './TotLogo';

interface HeroSectionProps {
  doctors: Doctor[];
  isSignedIn: boolean;
  onBookClick: () => void;
  onSignInClick: () => void;
  onExploreFeaturesClick?: () => void;
  onOpenTokens?: () => void;
}

export function HeroSection({
  doctors,
  isSignedIn,
  onBookClick,
  onSignInClick,
  onExploreFeaturesClick,
  onOpenTokens,
}: HeroSectionProps) {
  const availableDoctors = doctors.filter((d) => d.isAvailable).length;

  return (
    <section className="bg-gradient-to-br from-blue-950 via-blue-800 to-sky-700 text-white">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center">
            <div className="flex flex-wrap items-center gap-4 mb-4">
              <TotLogo size="lg" variant="light" />
              <p className="text-sm sm:text-base font-semibold text-sky-100">
                Saraina Samayamlo Saraina Vaidyam
              </p>
            </div>
            <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-tight leading-tight text-balance mb-4">
              Predictable OPD tokens and live wait times on every phone.
            </h1>
            <p className="text-sm sm:text-base text-blue-100 leading-relaxed max-w-2xl mb-6">
              Check real-time doctor availability, reserve one of 12–13 daily consultation slots, and confirm your arrival 15 minutes before your turn. Patient details stay strictly private to you and Reception.
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={isSignedIn ? onBookClick : onSignInClick}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white text-blue-900 hover:bg-blue-50 font-semibold text-sm inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors shadow-sm"
              >
                <span>{isSignedIn ? 'Book Appointment' : 'Sign In to Book Appointment'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              {onOpenTokens && (
                <button
                  type="button"
                  onClick={onOpenTokens}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl border border-white/30 bg-white/10 text-white hover:bg-white/20 font-semibold text-xs sm:text-sm inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Ticket className="w-4 h-4" />
                  <span>My Tokens</span>
                </button>
              )}
              {onExploreFeaturesClick && (
                <button
                  type="button"
                  onClick={onExploreFeaturesClick}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl border border-white/30 bg-white/10 text-white hover:bg-white/20 font-semibold text-xs sm:text-sm inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
                >
                  <span>Explore App Features</span>
                </button>
              )}
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="relative h-56 sm:h-64 lg:h-full min-h-[240px] rounded-2xl overflow-hidden bg-blue-900/60 border border-white/15">
              <img
                src={heroBannerImg}
                alt="TOT modern hospital reception and waiting lounge"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-blue-950/75 via-blue-950/20 to-transparent flex flex-col justify-end p-5 pointer-events-none">
                <div className="flex items-center gap-2 text-xs text-sky-200 mb-1">
                  <Building2 className="w-4 h-4" />
                  <span>Multi-Specialist Outpatient Queue</span>
                </div>
                <p className="text-sm font-semibold text-white">
                  Dr. Aditya & Specialist OPD Wing
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Full-width 4-column clinic KPI strip */}
        <div className="mt-8 pt-6 border-t border-white/15 grid grid-cols-2 lg:grid-cols-4 gap-6">
          <div>
            <p className="text-xs text-sky-200 mb-1">Specialists Active</p>
            <p className="font-mono-tabular text-xl sm:text-2xl font-semibold text-white">
              {availableDoctors} / {doctors.length} Available
            </p>
          </div>
          <div>
            <p className="text-xs text-sky-200 mb-1">Regular OPD Capacity</p>
            <p className="font-mono-tabular text-xl sm:text-2xl font-semibold text-white">
              12–13 Slots / Doctor
            </p>
          </div>
          <div>
            <p className="text-xs text-sky-200 mb-1">Emergency Buffer</p>
            <p className="font-mono-tabular text-xl sm:text-2xl font-semibold text-white">
              2 Slots · 60+ min
            </p>
          </div>
          <div>
            <p className="text-xs text-sky-200 mb-1">Reception Check-In</p>
            <p className="font-mono-tabular text-xl sm:text-2xl font-semibold text-white">
              15 min Prior
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
