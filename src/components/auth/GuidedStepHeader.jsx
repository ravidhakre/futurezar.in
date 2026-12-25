import React, { useState } from 'react';
import { Check, Eye, EyeOff } from 'lucide-react';
import { evaluatePasswordStrength } from '../../lib/firebaseAuth';

/**
 * Clean, minimal guided onboarding stepper inspired by modern SaaS flows,
 * styled strictly with FutureZar's palette (white, sky blue #159BD7, orange #FF8A35, navy #16324F).
 */
export function GuidedStepHeader({
  badge,
  title,
  subtitle,
  steps = [],
  currentStep = 1,
  onStepClick,
}) {
  const total = steps.length || 1;
  const pct = Math.min(100, Math.max(0, Math.round((currentStep / total) * 100)));
  const activeStepObj = steps[currentStep - 1] || steps[0];

  return (
    <div className="border-b border-[#E5EAF0] bg-white px-5 py-6 sm:px-8 sm:py-7">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          {badge && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/25 bg-[#EAF7FF] px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#159BD7]">
              {badge}
            </span>
          )}
          <h1 className="mt-2.5 font-display text-xl font-extrabold tracking-tight text-[#16324F] sm:text-2xl">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-1 text-sm text-[#64748B]">{subtitle}</p>
          )}
        </div>

        <div className="shrink-0 self-start rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] px-3.5 py-2 text-xs font-semibold text-[#16324F] sm:self-center">
          Step <span className="text-[#159BD7]">{currentStep}</span> of {total}
          {activeStepObj?.shortTitle ? (
            <span className="text-[#64748B]"> · {activeStepObj.shortTitle}</span>
          ) : null}
        </div>
      </div>

      {/* Minimal Linear Progress Track */}
      <div className="mt-5 h-1.5 w-full overflow-hidden rounded-full bg-[#EAF7FF]" aria-hidden="true">
        <div
          className="h-full rounded-full bg-[#159BD7] transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* Desktop Interactive Step Pills */}
      <nav aria-label="Registration steps" className="mt-4 hidden gap-2 sm:grid" style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}>
        {steps.map((step, idx) => {
          const stepNum = idx + 1;
          const isCompleted = stepNum < currentStep;
          const isCurrent = stepNum === currentStep;
          const canJump = isCompleted && typeof onStepClick === 'function';

          return (
            <button
              key={step.id || stepNum}
              type="button"
              disabled={!canJump}
              onClick={() => canJump && onStepClick(stepNum)}
              className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
                isCurrent
                  ? 'border-[#159BD7] bg-[#EAF7FF]/70'
                  : isCompleted
                    ? 'border-emerald-200 bg-emerald-50/50 hover:border-emerald-300 cursor-pointer'
                    : 'border-[#E5EAF0] bg-white opacity-70 cursor-default'
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                  isCompleted
                    ? 'bg-emerald-600 text-white'
                    : isCurrent
                      ? 'bg-[#159BD7] text-white'
                      : 'border border-[#E5EAF0] bg-[#F8FAFC] text-[#64748B]'
                }`}
              >
                {isCompleted ? <Check className="h-3.5 w-3.5" /> : stepNum}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-xs font-bold text-[#16324F]">
                  {step.title}
                </span>
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

/**
 * Reusable accessible Password Input with toggleable visibility and optional live strength bar.
 */
export function PasswordField({
  id,
  label,
  value,
  onChange,
  error,
  required = true,
  placeholder = 'Minimum 8 characters',
  autoComplete = 'new-password',
  showStrength = false,
  className = '',
}) {
  const [visible, setVisible] = useState(false);
  const strength = showStrength ? evaluatePasswordStrength(value) : null;

  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-[#16324F]">
          {label} {required && <span className="text-[#FF8A35]">*</span>}
        </label>
      )}
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          className={`w-full rounded-xl border bg-white px-3.5 py-2.5 pr-11 text-sm text-[#16324F] placeholder-[#64748B]/70 transition-colors focus:outline-none focus:ring-2 ${
            error
              ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
              : 'border-[#E5EAF0] focus:border-[#159BD7] focus:ring-[#159BD7]/20'
          }`}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#64748B] transition-colors hover:bg-[#F5F8FA] hover:text-[#16324F]"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>

      {showStrength && value && strength && (
        <div className="mt-2">
          <div className="grid grid-cols-4 gap-1">
            {[1, 2, 3, 4].map((bar) => (
              <div
                key={bar}
                className={`h-1 rounded-full transition-colors ${
                  strength.score >= bar + 1 || (bar === 1 && strength.score >= 1)
                    ? strength.score >= 4
                      ? 'bg-emerald-500'
                      : strength.score === 3
                        ? 'bg-[#FF8A35]'
                        : 'bg-rose-400'
                    : 'bg-[#E5EAF0]'
                }`}
              />
            ))}
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] text-[#64748B]">
            <span>Use 8+ chars with letters &amp; numbers</span>
            <span
              className={`font-semibold ${
                strength.score >= 4
                  ? 'text-emerald-600'
                  : strength.score === 3
                    ? 'text-[#E67420]'
                    : 'text-rose-600'
              }`}
            >
              {strength.label}
            </span>
          </div>
        </div>
      )}

      {error && <p className="mt-1 text-xs font-medium text-rose-600">{error}</p>}
    </div>
  );
}

/**
 * Clean Review Section Card used in Step 4 of every registration wizard.
 */
export function ReviewSectionCard({ title, onEdit, items = [] }) {
  return (
    <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 border-b border-[#E5EAF0] pb-3">
        <h3 className="font-display text-sm font-bold text-[#16324F]">{title}</h3>
        {typeof onEdit === 'function' && (
          <button
            type="button"
            onClick={onEdit}
            className="text-xs font-semibold text-[#159BD7] hover:text-[#0F82B8] hover:underline"
          >
            Edit
          </button>
        )}
      </div>
      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2.5 text-xs sm:grid-cols-2">
        {items.map((item) => (
          <div key={item.label} className={item.fullWidth ? 'sm:col-span-2' : ''}>
            <dt className="text-[#64748B]">{item.label}</dt>
            <dd className="mt-0.5 font-semibold text-[#16324F] break-words">
              {item.value || '—'}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
