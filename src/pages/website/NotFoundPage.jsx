import React from 'react';
import { ArrowLeft, Compass } from 'lucide-react';
import Button from '../../components/common/Button';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

export default function NotFoundPage() {
  useDocumentTitle('Page Not Found');
  return (
    <div className="container-fz py-24 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7]">
        <Compass className="h-7 w-7" />
      </div>
      <h1 className="mt-5 font-display text-4xl font-extrabold text-[#16324F]">404 — Page Not Found</h1>
      <p className="mx-auto mt-3 max-w-md text-sm text-[#64748B]">
        The page you requested could not be located. Return to the FutureZar homepage or open one of the demo portals.
      </p>
      <div className="mt-7 flex flex-wrap justify-center gap-3">
        <Button to="/" variant="primary">
          <ArrowLeft className="h-4 w-4" /> Back to Homepage
        </Button>
        <Button to="/management/dashboard" variant="outline">
          Preview Demo Portals
        </Button>
      </div>
    </div>
  );
}
