import React, { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import ProtectedCandidateRoute from '../components/auth/ProtectedCandidateRoute';
import ProtectedRoleRoute from '../components/auth/ProtectedRoleRoute';

// Route-level code splitting: each public page, auth flow, and role portal loads on demand
const WebsiteLayout = lazy(() => import('../layouts/WebsiteLayout'));
const AuthLayout = lazy(() => import('../layouts/AuthLayout'));

const HomePage = lazy(() => import('../pages/website/HomePage'));
const AboutPage = lazy(() => import('../pages/website/AboutPage'));
const SolutionsPage = lazy(() => import('../pages/website/SolutionsPage'));
const IndustriesPage = lazy(() => import('../pages/website/IndustriesPage'));
const HowItWorksPage = lazy(() => import('../pages/website/HowItWorksPage'));
const PricingPage = lazy(() => import('../pages/website/PricingPage'));
const CareersPage = lazy(() => import('../pages/website/CareersPage'));
const CareerJobDetailPage = lazy(() => import('../pages/website/CareerJobDetailPage'));
const ContactPage = lazy(() => import('../pages/website/ContactPage'));
const CorporatePage = lazy(() => import('../pages/website/CorporatePage'));
const BecomeVendorPage = lazy(() => import('../pages/website/BecomeVendorPage'));
const PrivacyPolicyPage = lazy(() => import('../pages/website/PrivacyPolicyPage'));
const TermsPage = lazy(() => import('../pages/website/TermsPage'));
const FaqPage = lazy(() => import('../pages/website/FaqPage'));
const TrainingProjectsInfoPage = lazy(() => import('../pages/website/TrainingProjectsInfoPage'));
const DataProtectionPage = lazy(() => import('../pages/website/DataProtectionPage'));
const NotFoundPage = lazy(() => import('../pages/website/NotFoundPage'));

const LoginPage = lazy(() => import('../pages/auth/LoginPage'));
const RegisterPage = lazy(() => import('../pages/auth/RegisterPage'));
const ForgotPasswordPage = lazy(() => import('../pages/auth/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('../pages/auth/ResetPasswordPage'));
const VerifyEmailPage = lazy(() => import('../pages/auth/VerifyEmailPage'));
const StaffInviteAcceptPage = lazy(() => import('../pages/auth/StaffInviteAcceptPage'));

const CandidatePortal = lazy(() => import('../pages/candidate/CandidatePortal'));
const VendorDashboard = lazy(() => import('../pages/vendor/VendorDashboard'));
const VendorStatusPage = lazy(() => import('../pages/vendor/VendorStatusPage'));
const CorporateDashboard = lazy(() => import('../pages/corporate/CorporateDashboard'));
const CorporateStatusPage = lazy(() => import('../pages/corporate/CorporateStatusPage'));
const HrDashboard = lazy(() => import('../pages/hr/HrDashboard'));
const ManagementDashboard = lazy(() => import('../pages/management/ManagementDashboard'));
const SuperAdminDashboard = lazy(() => import('../pages/superadmin/SuperAdminDashboard'));
const TeamLeaderDashboard = lazy(() => import('../pages/staff/TeamLeaderDashboard'));
const EmployeeDashboard = lazy(() => import('../pages/staff/EmployeeDashboard'));

// Keep route list decoupled from CandidatePortal module so CandidatePortal stays lazily chunked
const CANDIDATE_PATHS = [
  '/candidate/dashboard',
  '/candidate/recording-app',
  '/candidate/tutorials',
  '/candidate/app-download',
  '/candidate/tasks',
  '/candidate/recording-tasks',
  '/candidate/reports',
  '/candidate/wallet',
  '/candidate/profile',
  '/candidate/daily-reports',
  '/candidate/weekly-reports',
  '/candidate/earnings',
  '/candidate/withdrawals',
  '/candidate/bank',
  '/candidate/kyc',
  '/candidate/agreement',
  '/candidate/training',
  '/candidate/projects',
  '/candidate/notifications',
  '/candidate/support',
];

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-[#F2F7FC] px-4">
      <div className="flex items-center gap-2.5 rounded-2xl border border-[#159BD7]/20 bg-white px-5 py-3 text-xs font-semibold text-[#16324F] shadow-sm">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#159BD7] border-t-transparent" />
        <span>Loading FutureZar workspace...</span>
      </div>
    </div>
  );
}

export default function AppRoutes() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
      {/* Public Corporate Website */}
      <Route element={<WebsiteLayout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/solutions" element={<SolutionsPage />} />
        <Route path="/industries" element={<IndustriesPage />} />
        <Route path="/how-it-works" element={<HowItWorksPage />} />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/careers" element={<CareersPage />} />
        <Route path="/careers/:slug" element={<CareerJobDetailPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/corporate" element={<CorporatePage />} />
        <Route path="/become-a-vendor" element={<BecomeVendorPage />} />
        <Route path="/training-and-projects" element={<TrainingProjectsInfoPage />} />
        <Route path="/faqs" element={<FaqPage />} />
        <Route path="/data-protection" element={<DataProtectionPage />} />
        <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
        <Route path="/terms-and-conditions" element={<TermsPage />} />
        <Route path="/terms" element={<Navigate to="/terms-and-conditions" replace />} />
      </Route>

      {/* Authentication UI */}
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/staff-invite" element={<StaffInviteAcceptPage />} />
      </Route>

      {/* Candidate Portal — All 17 Protected Routes */}
      <Route path="/candidate" element={<Navigate to="/candidate/dashboard" replace />} />
      {CANDIDATE_PATHS.map((candidatePath) => (
        <Route
          key={candidatePath}
          path={candidatePath}
          element={
            <ProtectedCandidateRoute>
              <CandidatePortal />
            </ProtectedCandidateRoute>
          }
        />
      ))}
      <Route
        path="/candidate/tasks/project/:projectId"
        element={
          <ProtectedCandidateRoute>
            <CandidatePortal />
          </ProtectedCandidateRoute>
        }
      />
      <Route
        path="/candidate/tasks/:assignmentId"
        element={
          <ProtectedCandidateRoute>
            <CandidatePortal />
          </ProtectedCandidateRoute>
        }
      />
      <Route
        path="/candidate/tasks/:assignmentId/record"
        element={
          <ProtectedCandidateRoute>
            <CandidatePortal />
          </ProtectedCandidateRoute>
        }
      />

      {/* Super Admin Root Command Center */}
      <Route path="/super-admin" element={<Navigate to="/super-admin/dashboard" replace />} />
      <Route
        path="/super-admin/dashboard"
        element={
          <ProtectedRoleRoute
            requireSuperAdminClaim
            allowedRoles={['super_admin']}
            portalLabel="Super Admin Command Center"
          >
            <SuperAdminDashboard />
          </ProtectedRoleRoute>
        }
      />
      <Route
        path="/super-admin/account/*"
        element={
          <ProtectedRoleRoute
            requireSuperAdminClaim
            allowedRoles={['super_admin']}
            portalLabel="Super Admin Account & Security"
          >
            <SuperAdminDashboard />
          </ProtectedRoleRoute>
        }
      />

      {/* Role-Protected Portals */}
      <Route path="/vendor/status" element={<VendorStatusPage />} />
      <Route path="/vendor/activate" element={<VendorStatusPage />} />
      <Route
        path="/vendor/dashboard"
        element={
          <ProtectedRoleRoute allowedRoles={['vendor', 'admin', 'super_admin']} portalLabel="Vendor Portal">
            <VendorDashboard />
          </ProtectedRoleRoute>
        }
      />
      <Route path="/corporate/status" element={<CorporateStatusPage />} />
      <Route path="/corporate/activate" element={<CorporateStatusPage />} />
      <Route
        path="/corporate/dashboard"
        element={
          <ProtectedRoleRoute allowedRoles={['corporate', 'admin', 'super_admin']} portalLabel="Corporate Portal">
            <CorporateDashboard />
          </ProtectedRoleRoute>
        }
      />
      <Route
        path="/hr/dashboard"
        element={
          <ProtectedRoleRoute
            allowedRoles={['hr', 'hr_executive', 'hr_manager', 'admin', 'super_admin']}
            portalLabel="HR Executive Portal"
          >
            <HrDashboard />
          </ProtectedRoleRoute>
        }
      />
      <Route
        path="/team-leader/dashboard"
        element={
          <ProtectedRoleRoute
            allowedRoles={['team_leader', 'admin', 'super_admin']}
            portalLabel="Team Leader Portal"
          >
            <TeamLeaderDashboard />
          </ProtectedRoleRoute>
        }
      />
      <Route
        path="/employee/dashboard"
        element={
          <ProtectedRoleRoute
            allowedRoles={[
              'employee',
              'field_executive',
              'operations_executive',
              'quality_analyst',
              'support_executive',
              'finance_executive',
              'custom_staff',
              'hr_executive',
              'hr_manager',
              'team_leader',
              'admin',
              'super_admin',
            ]}
            portalLabel="Employee Portal"
          >
            <EmployeeDashboard />
          </ProtectedRoleRoute>
        }
      />
      <Route
        path="/management/dashboard"
        element={
          <ProtectedRoleRoute
            allowedRoles={['management', 'admin', 'super_admin']}
            portalLabel="Management & Admin Portal"
          >
            <ManagementDashboard />
          </ProtectedRoleRoute>
        }
      />

      {/* Fallback 404 */}
      <Route element={<WebsiteLayout />}>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      </Routes>
    </Suspense>
  );
}
