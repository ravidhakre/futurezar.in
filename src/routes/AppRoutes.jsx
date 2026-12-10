import React from 'react';
import { Route, Routes } from 'react-router-dom';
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
import NotFoundPage from '../pages/website/NotFoundPage';

import LoginPage from '../pages/auth/LoginPage';
import RegisterPage from '../pages/auth/RegisterPage';
import ForgotPasswordPage from '../pages/auth/ForgotPasswordPage';

import CandidateDashboard from '../pages/candidate/CandidateDashboard';
import VendorDashboard from '../pages/vendor/VendorDashboard';
import CorporateDashboard from '../pages/corporate/CorporateDashboard';
import ManagementDashboard from '../pages/management/ManagementDashboard';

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
        <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
        <Route path="/terms-and-conditions" element={<TermsPage />} />
      </Route>

      {/* Authentication UI (Phase 1 Frontend Demo) */}
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      </Route>

      {/* Four Role-Specific Dashboard Previews */}
      <Route path="/candidate/dashboard" element={<CandidateDashboard />} />
      <Route path="/vendor/dashboard" element={<VendorDashboard />} />
      <Route path="/corporate/dashboard" element={<CorporateDashboard />} />
      <Route path="/management/dashboard" element={<ManagementDashboard />} />

      {/* Fallback 404 */}
      <Route element={<WebsiteLayout />}>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
