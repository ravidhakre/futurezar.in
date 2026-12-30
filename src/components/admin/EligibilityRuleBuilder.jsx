import React, { useState } from 'react';
import { Info, Plus, Trash2 } from 'lucide-react';
import Button from '../common/Button';
import {
  AVAILABLE_ELIGIBILITY_FIELDS,
  ELIGIBILITY_FIELD_MAP,
  RULE_OPERATORS,
  UNAVAILABLE_ELIGIBILITY_FIELDS,
} from '../../services/assignmentEngineService';

function getOperatorsForField(fieldId) {
  const meta = ELIGIBILITY_FIELD_MAP[fieldId];
  if (!meta) return RULE_OPERATORS.filter((o) => o.types.includes('string'));
  return RULE_OPERATORS.filter((o) => o.types.includes(meta.type));
}

function createDefaultCondition() {
  return {
    id: `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    field: 'state',
    operator: 'eq',
    value: '',
  };
}

function createDefaultGroup() {
  return {
    id: `g_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    combinator: 'AND',
    conditions: [createDefaultCondition()],
  };
}

const FIELDS_BY_CATEGORY = AVAILABLE_ELIGIBILITY_FIELDS.reduce((acc, field) => {
  if (!acc[field.category]) acc[field.category] = [];
  acc[field.category].push(field);
  return acc;
}, {});

/**
 * Dynamic Multi-Group AND / OR Eligibility Rule Builder grounded in real candidate profile fields.
 */
export default function EligibilityRuleBuilder({
  title = 'Eligibility Rules',
  subtitle = '',
  value = { groupCombinator: 'AND', groups: [] },
  onChange,
  compact = false,
}) {
  const [showUnavailable, setShowUnavailable] = useState(false);

  const ruleSet = {
    groupCombinator: value?.groupCombinator === 'OR' ? 'OR' : 'AND',
    groups: Array.isArray(value?.groups) ? value.groups : [],
  };

  const emit = (next) => onChange?.(next);

  const addGroup = () => {
    emit({
      ...ruleSet,
      groups: [...ruleSet.groups, createDefaultGroup()],
    });
  };

  const removeGroup = (groupIdx) => {
    emit({
      ...ruleSet,
      groups: ruleSet.groups.filter((_, idx) => idx !== groupIdx),
    });
  };

  const updateGroupCombinator = (groupIdx, combinator) => {
    emit({
      ...ruleSet,
      groups: ruleSet.groups.map((g, idx) => (idx === groupIdx ? { ...g, combinator } : g)),
    });
  };

  const addCondition = (groupIdx) => {
    emit({
      ...ruleSet,
      groups: ruleSet.groups.map((g, idx) =>
        idx === groupIdx
          ? { ...g, conditions: [...(g.conditions || []), createDefaultCondition()] }
          : g
      ),
    });
  };

  const removeCondition = (groupIdx, condIdx) => {
    emit({
      ...ruleSet,
      groups: ruleSet.groups
        .map((g, idx) =>
          idx === groupIdx
            ? { ...g, conditions: (g.conditions || []).filter((_, ci) => ci !== condIdx) }
            : g
        )
        .filter((g) => (g.conditions || []).length > 0),
    });
  };

  const updateCondition = (groupIdx, condIdx, patch) => {
    emit({
      ...ruleSet,
      groups: ruleSet.groups.map((g, idx) => {
        if (idx !== groupIdx) return g;
        return {
          ...g,
          conditions: (g.conditions || []).map((c, ci) => {
            if (ci !== condIdx) return c;
            const merged = { ...c, ...patch };
            if (patch.field && patch.field !== c.field) {
              const validOps = getOperatorsForField(patch.field);
              merged.operator = validOps[0]?.id || 'eq';
              merged.value = '';
              delete merged.min;
              delete merged.max;
            }
            return merged;
          }),
        };
      }),
    });
  };

  return (
    <div className="space-y-3 rounded-2xl border border-[#DCE5EE] bg-[#F8FAFC] p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-bold text-[#16324F]">{title}</div>
          {subtitle && <div className="mt-0.5 text-[11px] text-[#64748B]">{subtitle}</div>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {ruleSet.groups.length > 1 && (
            <div className="inline-flex items-center gap-1 rounded-xl border border-[#E5EAF0] bg-white px-2 py-1 text-[11px]">
              <span className="font-semibold text-[#64748B]">Match groups:</span>
              <select
                aria-label="Group combinator"
                value={ruleSet.groupCombinator}
                onChange={(e) => emit({ ...ruleSet, groupCombinator: e.target.value })}
                className="font-bold text-[#0E76A8] focus:outline-none"
              >
                <option value="AND">ALL groups (AND)</option>
                <option value="OR">ANY group (OR)</option>
              </select>
            </div>
          )}
          <Button type="button" size="sm" variant="outline" onClick={addGroup}>
            <Plus className="h-3.5 w-3.5" /> Add Condition Group
          </Button>
        </div>
      </div>

      {ruleSet.groups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white px-3.5 py-4 text-center text-[11px] text-[#64748B]">
          No rules configured yet — all active, non-duplicate registered candidates will be evaluated.
          Click <strong>Add Condition Group</strong> to filter by location, language, device, verification, or QC score.
        </div>
      ) : (
        <div className="space-y-3">
          {ruleSet.groups.map((group, gIdx) => (
            <div key={group.id || gIdx} className="rounded-xl border border-[#E5EAF0] bg-white p-3">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-[#EAF7FF] px-2 py-0.5 text-[10px] font-bold text-[#0E76A8]">
                    Group {gIdx + 1}
                  </span>
                  <select
                    aria-label={`Group ${gIdx + 1} combinator`}
                    value={group.combinator || 'AND'}
                    onChange={(e) => updateGroupCombinator(gIdx, e.target.value)}
                    className="rounded-lg border border-[#E5EAF0] bg-[#F8FAFC] px-2 py-1 text-[11px] font-bold text-[#16324F]"
                  >
                    <option value="AND">Match ALL conditions (AND)</option>
                    <option value="OR">Match ANY condition (OR)</option>
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => addCondition(gIdx)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#159BD7]/30 bg-[#EAF7FF] px-2 py-1 text-[11px] font-semibold text-[#0E76A8] hover:bg-[#159BD7] hover:text-white"
                  >
                    <Plus className="h-3 w-3" /> Condition
                  </button>
                  <button
                    type="button"
                    onClick={() => removeGroup(gIdx)}
                    className="rounded-lg p-1 text-rose-600 hover:bg-rose-50"
                    title="Remove condition group"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {(group.conditions || []).map((cond, cIdx) => {
                  const fieldMeta = ELIGIBILITY_FIELD_MAP[cond.field] || AVAILABLE_ELIGIBILITY_FIELDS[0];
                  const validOps = getOperatorsForField(cond.field);
                  const isBool = fieldMeta.type === 'boolean';
                  const isBetween = cond.operator === 'between';
                  const isMultiText = ['in', 'not_in', 'includes_any', 'includes_all'].includes(cond.operator);

                  return (
                    <div
                      key={cond.id || cIdx}
                      className="grid grid-cols-1 gap-2 rounded-xl border border-slate-100 bg-[#F8FAFC]/70 p-2 sm:grid-cols-12 sm:items-center"
                    >
                      {/* Field */}
                      <select
                        aria-label="Condition field"
                        value={cond.field}
                        onChange={(e) => updateCondition(gIdx, cIdx, { field: e.target.value })}
                        className="rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#16324F] sm:col-span-4"
                      >
                        {Object.entries(FIELDS_BY_CATEGORY).map(([cat, fields]) => (
                          <optgroup key={cat} label={cat}>
                            {fields.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.label}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>

                      {/* Operator */}
                      <select
                        aria-label="Condition operator"
                        value={cond.operator}
                        onChange={(e) => updateCondition(gIdx, cIdx, { operator: e.target.value })}
                        className="rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#16324F] sm:col-span-3"
                      >
                        {validOps.map((op) => (
                          <option key={op.id} value={op.id}>
                            {op.label}
                          </option>
                        ))}
                      </select>

                      {/* Dynamic Value Control */}
                      <div className="sm:col-span-4">
                        {isBool ? (
                          <span className="inline-block px-2 text-[11px] font-medium text-[#64748B]">
                            No extra value required
                          </span>
                        ) : isBetween ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              placeholder="Min"
                              value={cond.min ?? ''}
                              onChange={(e) =>
                                updateCondition(gIdx, cIdx, {
                                  min: e.target.value,
                                  value: [e.target.value, cond.max ?? ''],
                                })
                              }
                              className="w-full rounded-lg border border-[#E5EAF0] bg-white px-2 py-1.5 text-xs text-[#16324F]"
                            />
                            <span className="text-[#64748B]">to</span>
                            <input
                              type="number"
                              placeholder="Max"
                              value={cond.max ?? ''}
                              onChange={(e) =>
                                updateCondition(gIdx, cIdx, {
                                  max: e.target.value,
                                  value: [cond.min ?? '', e.target.value],
                                })
                              }
                              className="w-full rounded-lg border border-[#E5EAF0] bg-white px-2 py-1.5 text-xs text-[#16324F]"
                            />
                          </div>
                        ) : fieldMeta.type === 'enum' && !isMultiText && Array.isArray(fieldMeta.options) ? (
                          <select
                            aria-label="Condition value"
                            value={Array.isArray(cond.value) ? cond.value[0] || '' : cond.value || ''}
                            onChange={(e) => updateCondition(gIdx, cIdx, { value: e.target.value })}
                            className="w-full rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs text-[#16324F]"
                          >
                            <option value="">Select value...</option>
                            {fieldMeta.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type={fieldMeta.type === 'number' ? 'number' : 'text'}
                            aria-label="Condition value"
                            value={Array.isArray(cond.value) ? cond.value.join(', ') : cond.value ?? ''}
                            onChange={(e) =>
                              updateCondition(gIdx, cIdx, {
                                value: isMultiText
                                  ? e.target.value
                                      .split(',')
                                      .map((v) => v.trim())
                                      .filter(Boolean)
                                  : e.target.value,
                              })
                            }
                            placeholder={
                              isMultiText
                                ? `Comma-separated (e.g., ${fieldMeta.options?.slice(0, 3).join(', ') || fieldMeta.placeholder || 'val1, val2'})`
                                : fieldMeta.placeholder || 'Enter value...'
                            }
                            className="w-full rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs text-[#16324F]"
                          />
                        )}
                      </div>

                      <div className="flex justify-end sm:col-span-1">
                        <button
                          type="button"
                          onClick={() => removeCondition(gIdx, cIdx)}
                          className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"
                          title="Remove condition"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {!compact && (
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setShowUnavailable((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#64748B] hover:text-[#16324F]"
          >
            <Info className="h-3.5 w-3.5 text-[#159BD7]" />
            {showUnavailable ? 'Hide' : 'View'} unavailable profile fields ({UNAVAILABLE_ELIGIBILITY_FIELDS.length})
          </button>
          {showUnavailable && (
            <div className="mt-2 grid grid-cols-1 gap-1.5 rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 text-[11px] text-amber-950 sm:grid-cols-2">
              {UNAVAILABLE_ELIGIBILITY_FIELDS.map((uf) => (
                <div key={uf.id}>
                  <strong>{uf.label}:</strong> {uf.unavailableReason}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
