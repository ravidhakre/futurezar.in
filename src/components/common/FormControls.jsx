import React from 'react';

const baseInput =
  'w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#16324F] placeholder-[#64748B]/70 transition-colors focus:outline-none focus:ring-2';

export function FormInput({ label, error, required, id, className = '', ...props }) {
  const inputId = id || props.name;
  return (
    <div className={className}>
      {label && (
        <label htmlFor={inputId} className="mb-1.5 block text-sm font-semibold text-[#16324F]">
          {label} {required && <span className="text-[#FF8A35]">*</span>}
        </label>
      )}
      <input
        id={inputId}
        className={`${baseInput} ${
          error
            ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
            : 'border-[#E5EAF0] focus:border-[#159BD7] focus:ring-[#159BD7]/20'
        }`}
        {...props}
      />
      {error && <p className="mt-1 text-xs font-medium text-rose-600">{error}</p>}
    </div>
  );
}

export function FormSelect({ label, error, required, id, options = [], placeholder, className = '', ...props }) {
  const selectId = id || props.name;
  return (
    <div className={className}>
      {label && (
        <label htmlFor={selectId} className="mb-1.5 block text-sm font-semibold text-[#16324F]">
          {label} {required && <span className="text-[#FF8A35]">*</span>}
        </label>
      )}
      <select
        id={selectId}
        className={`${baseInput} ${
          error
            ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
            : 'border-[#E5EAF0] focus:border-[#159BD7] focus:ring-[#159BD7]/20'
        }`}
        {...props}
      >
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((opt) => {
          const val = typeof opt === 'string' ? opt : opt.value;
          const lbl = typeof opt === 'string' ? opt : opt.label;
          return (
            <option key={val} value={val}>
              {lbl}
            </option>
          );
        })}
      </select>
      {error && <p className="mt-1 text-xs font-medium text-rose-600">{error}</p>}
    </div>
  );
}

export function FormTextarea({ label, error, required, id, rows = 4, className = '', ...props }) {
  const textareaId = id || props.name;
  return (
    <div className={className}>
      {label && (
        <label htmlFor={textareaId} className="mb-1.5 block text-sm font-semibold text-[#16324F]">
          {label} {required && <span className="text-[#FF8A35]">*</span>}
        </label>
      )}
      <textarea
        id={textareaId}
        rows={rows}
        className={`${baseInput} resize-y ${
          error
            ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
            : 'border-[#E5EAF0] focus:border-[#159BD7] focus:ring-[#159BD7]/20'
        }`}
        {...props}
      />
      {error && <p className="mt-1 text-xs font-medium text-rose-600">{error}</p>}
    </div>
  );
}

export function FormCheckbox({ label, error, id, className = '', ...props }) {
  const checkId = id || props.name;
  return (
    <div className={className}>
      <label htmlFor={checkId} className="flex items-start gap-2.5 cursor-pointer select-none">
        <input
          id={checkId}
          type="checkbox"
          className="mt-0.5 h-4 w-4 rounded border-[#E5EAF0] text-[#159BD7] focus:ring-[#159BD7]"
          {...props}
        />
        <span className="text-sm text-[#64748B] leading-snug">{label}</span>
      </label>
      {error && <p className="mt-1 text-xs font-medium text-rose-600">{error}</p>}
    </div>
  );
}
