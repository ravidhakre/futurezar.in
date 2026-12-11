import React from 'react';
import { BrowserRouter } from 'react-router-dom';
import AppRoutes from './routes/AppRoutes';
import ScrollToTop from './components/common/ScrollToTop';
import { AuthProvider } from './context/AuthContext';
import { DemoCandidateProvider } from './context/DemoCandidateContext';

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <DemoCandidateProvider>
          <ScrollToTop />
          <AppRoutes />
        </DemoCandidateProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
