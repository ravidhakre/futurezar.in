import React from 'react';
import { BrowserRouter } from 'react-router-dom';
import AppRoutes from './routes/AppRoutes';
import ScrollToTop from './components/common/ScrollToTop';
import { AuthProvider } from './context/AuthContext';
import { CandidateLanguageProvider } from './context/CandidateLanguageContext';
import { DemoCandidateProvider } from './context/DemoCandidateContext';

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <CandidateLanguageProvider>
          <DemoCandidateProvider>
            <ScrollToTop />
            <AppRoutes />
          </DemoCandidateProvider>
        </CandidateLanguageProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
