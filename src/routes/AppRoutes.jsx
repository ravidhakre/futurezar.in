import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import WebsiteLayout from '../layouts/WebsiteLayout';
import AuthLayout from '../layouts/AuthLayout';

import HomePage from '../pages/website/HomePage';
import AboutPage from '../pages/website/AboutPage';
import SolutionsPage from '../pages/website/SolutionsPage';
import IndustriesPage from '../pages/website/IndustriesPage';
import HowItWorksPage from '../pages/website/HowItWorksPage';
import CareersPage from '../pages/website/CareersPage';
import ContactPage from '../pages/website/ContactPage';
import CorporatePage from '../pages/website/CorporatePage';
import BecomeVendorPage from '../pages/website/BecomeVendorPage';
import PrivacyPolicyPage from '../pages/website/PrivacyPolicyPage';
import TermsPage from '../pages/website/TermsPage';
import FaqPage from '../pages/website/FaqPage';
import TrainingProjectsInfoPage from '../pages/website/TrainingProjectsInfoPage';
import DataProtectionPage from '../pages/website/DataProtectionPage';
import NotFoundPage from '../pages/website/NotFoundPage';

import LoginPage from '../pages/auth/LoginPage';
import RegisterPage from '../pages/auth/RegisterPage';
import ForgotPasswordPage from '../pages/auth/ForgotPasswordPage';
import ResetPasswordPage from '../pages/auth/ResetPasswordPage';
import VerifyEmailPage from '../pages/auth/VerifyEmailPage';

import CandidatePortal, { CANDIDATE_ROUTE_MAP } from '../pages/candidate/CandidatePortal';
import VendorDashboard from '../pages/vendor/VendorDashboard';
import VendorStatusPage from '../pages/vendor/VendorStatusPage';
import CorporateDashboard from '../pages/corporate/CorporateDashboard';
import CorporateStatusPage from '../pages/corporate/CorporateStatusPage';
import HrDashboard from '../pages/hr/HrDashboard';
import ManagementDashboard from '../pages/management/ManagementDashboard';
import SuperAdminDashboard from '../pages/superadmin/SuperAdminDashboard';
import TeamLeaderDashboard from '../pages/staff/TeamLeaderDashboard';
import EmployeeDashboard from '../pages/staff/EmployeeDashboard';
import ProtectedCandidateRoute from '../components/auth/ProtectedCandidateRoute';
import ProtectedRoleRoute from '../components/auth/ProtectedRoleRoute';

const CANDIDATE_PATHS = Object.keys(CANDIDATE_ROUTE_MAP);

export default function AppRoutes() {
  return (
    <Routes>
      {/* Public Corporate Website */}
      <Route element={<WebsiteLayout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/solutions" element={<SolutionsPage />} />
        <Route path="/industries" element={<IndustriesPage />} />
        <Route path="/how-it-works" element={<HowItWorksPage />} />
        <Route path="/careers" element={<CareersPage />} />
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
  );
}
