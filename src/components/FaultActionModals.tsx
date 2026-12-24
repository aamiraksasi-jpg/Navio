import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Clock, Plus, Send, Signal, Wrench, X, ArrowRightLeft } from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { completeFaultWork, returnFaultFromTransfer, transferFault } from '../lib/repo';
import { formatSignalDbm, normalizeSignalInput } from '../lib/signalAndWait';
import {
  formatDurationCompact,
  getActiveSession,
  getActiveTransfer,
  getFaultLifespanMs,
  getWorkDurationMs,
} from '../lib/timeTracking';
import type { Fault } from '../lib/types';
import { useLiveNow } from './LiveTimerText';
import { SignalBadge } from './SignalBadge';

interface ModalViewport {
  top: number;
  left: number;
  width: number;
  height: number;
}

function useModalViewport(open: boolean, onClose: () => void): ModalViewport | null {
  const [viewport, setViewport] = useState<ModalViewport | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const updateViewport = () => {
      const vv = window.visualViewport;
      if (vv) {
        setViewport({
          top: vv.offsetTop,
          left: vv.offsetLeft,
          width: vv.width,
          height: vv.height,
        });
      } else {
        setViewport({
          top: 0,
          left: 0,
          width: window.innerWidth,
          height: window.innerHeight,
        });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };

    updateViewport();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', updateViewport);
    vv?.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      vv?.removeEventListener('resize', updateViewport);
      vv?.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return viewport;
}

export function CompleteFaultModal({
  fault,
  onClose,
  onCompleted,
}: {
  fault: Fault | null;
  onClose: () => void;
  onCompleted: () => Promise<void>;
}) {
  const { faultTypes } = useData();
  const { lang, t, tr } = useLanguage();
  const [showExtras, setShowExtras] = useState(false);
  const [actualFaultType, setActualFaultType] = useState('');
  const [signalInput, setSignalInput] = useState('');
  const [solution, setSolution] = useState('');
  const [completionNotes, setCompletionNotes] = useState('');
  const [signalError, setSignalError] = useState('');
  const [busy, setBusy] = useState(false);

  const isRunning = Boolean(fault && getActiveSession(fault.workSessions));
  const now = useLiveNow(Boolean(fault && (isRunning || fault.status !== 'completed')));
  const viewport = useModalViewport(Boolean(fault), onClose);

  useEffect(() => {
    if (!fault) return;
    const hasExisting = Boolean(
      fault.actualFaultType ||
        typeof fault.signalDbm === 'number' ||
        fault.solution ||
        fault.completionNotes
    );
    setShowExtras(hasExisting);
    setActualFaultType(fault.actualFaultType ?? '');
    setSignalInput(typeof fault.signalDbm === 'number' ? String(fault.signalDbm) : '');
    setSolution(fault.solution ?? '');
    setCompletionNotes(fault.completionNotes ?? '');
    setSignalError('');
  }, [fault]);

  if (!fault) return null;

  const workMs = getWorkDurationMs(fault, now);
  const lifespanMs = getFaultLifespanMs({ ...fault, status: 'completed', completedAt: now }, now);
  const modalMaxHeight = viewport ? Math.max(viewport.height - 32, 240) : undefined;

  const handleConfirm = async () => {
    const parsedSignalRes = normalizeSignalInput(signalInput);
    if (!parsedSignalRes.valid) {
      setSignalError(
        tr(
          'أدخل قيمة رقمية صحيحة لقياس الإشارة (مثال: -17 أو 17)',
          'Saisissez une mesure de signal valide (ex. : -17 ou 17)'
        )
      );
      return;
    }
    const parsedSignal = parsedSignalRes.value;

    setBusy(true);
    try {
      await completeFaultWork(fault.id, {
        actualFaultType: actualFaultType.trim() || undefined,
        signalDbm: parsedSignal,
        solution: solution.trim() || undefined,
        completionNotes: completionNotes.trim() || undefined,
      });
      await onCompleted();
    } finally {
      setBusy(false);
    }
  };

  const titleLabel = tr('إكمال الإصلاح — تمت إعادة الخدمة', 'Rétablir le service');

  const content = (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      style={
        viewport
          ? {
              top: `${viewport.top}px`,
              left: `${viewport.left}px`,
              width: `${viewport.width}px`,
              height: `${viewport.height}px`,
            }
          : undefined
      }
      role="dialog"
      aria-modal="true"
      aria-label={titleLabel}
    >
      <div className="absolute inset-0 z-0 bg-black/75 backdrop-blur-sm" onClick={onClose} />
      <div
        className="relative z-10 bg-navy-850 border border-navy-600/80 rounded-3xl w-full max-w-md max-h-[85dvh] flex flex-col overflow-hidden shadow-2xl animate-scale-in"
        style={modalMaxHeight ? { maxHeight: `${modalMaxHeight}px` } : undefined}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-navy-700/80">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-gray-100">{titleLabel}</h3>
            <p className="text-[11px] text-gray-400 truncate mt-0.5">
              {fault.customerName} {fault.phone2 ? `· ${fault.phone2}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-navy-800 text-gray-400 hover:text-gray-100"
            aria-label={t.common.close}
          >
            <X size={17} />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="bg-navy-900/70 border border-navy-600/60 rounded-xl p-2.5">
              <p className="text-[10px] text-gray-500 flex items-center gap-1">
                <Clock size={11} className="text-cyan-400" />
                {tr('وقت العمل الفعلي', 'Temps de travail effectif')}
              </p>
              <p className="text-xs font-extrabold text-cyan-300 mt-1 tabular-nums">
                {workMs !== null
                  ? formatDurationCompact(workMs, true, lang)
                  : tr('لم يُبدأ المؤقت', 'Chrono non démarré')}
              </p>
            </div>
            <div className="bg-navy-900/70 border border-navy-600/60 rounded-xl p-2.5">
              <p className="text-[10px] text-gray-500 flex items-center gap-1">
                <Clock size={11} className="text-amber-400" />
                {tr('عمر العطل حتى الآن', 'Âge du dérangement')}
              </p>
              <p className="text-xs font-extrabold text-amber-300 mt-1 tabular-nums">
                {lifespanMs !== null ? formatDurationCompact(lifespanMs, false, lang) : '—'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowExtras((v) => !v)}
            className={`w-full rounded-xl px-3.5 py-2.5 border text-xs font-bold flex items-center justify-between transition-colors text-start ${
              showExtras
                ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                : 'bg-navy-800 border-navy-600/70 text-gray-300 hover:border-cyan-500/40'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <span className="w-5 h-5 rounded-md bg-cyan-500/20 text-cyan-300 flex items-center justify-center shrink-0">
                <Plus size={14} className={showExtras ? 'rotate-45 transition-transform' : 'transition-transform'} />
              </span>
              {tr(
                'إضافة معلومات نتيجة المعاينة والإصلاح (اختياري)',
                'Ajouter les résultats du diagnostic / réparation (optionnel)'
              )}
            </span>
          </button>

          {showExtras && (
            <div className="bg-navy-900/60 border border-navy-600/60 rounded-2xl p-3.5 space-y-3 animate-fade-up">
              <div>
                <label className="label flex items-center gap-1">
                  <Wrench size={12} className="text-orange-400" />
                  {tr('نوع العطل الفعلي المكتشف', 'Type de panne constaté')}
                </label>
                {faultTypes.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {faultTypes.map((ft) => (
                      <button
                        key={ft.id}
                        type="button"
                        onClick={() => setActualFaultType(ft.name)}
                        className={`text-[11px] font-bold rounded-lg px-2 py-1 border transition-colors ${
                          actualFaultType === ft.name
                            ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                            : 'bg-navy-800 border-navy-600 text-gray-400'
                        }`}
                      >
                        {ft.name}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  className="input text-xs"
                  value={actualFaultType}
                  onChange={(e) => setActualFaultType(e.target.value)}
                  placeholder={
                    fault.faultType
                      ? tr(`المسجل: ${fault.faultType}`, `Déclaré : ${fault.faultType}`)
                      : tr('مثال: كسر داخل PBO أو تلف Pigtail', 'Ex. : Fibre cassée PBO ou Pigtail')
                  }
                />
              </div>

              <div>
                <label className="label flex items-center gap-1">
                  <Signal size={12} className="text-emerald-400" />
                  {tr('قياس الإشارة', 'Mesure du signal')}
                </label>
                <div className="relative">
                  <input
                    className="input !pe-14 text-xs rtl:text-right ltr:text-left"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={signalInput}
                    onChange={(e) => {
                      setSignalInput(e.target.value);
                      setSignalError('');
                    }}
                    onBlur={() => {
                      const parsed = normalizeSignalInput(signalInput);
                      if (parsed.valid && parsed.value !== undefined && parsed.wasNegated) {
                        setSignalInput(formatSignalDbm(parsed.value));
                      }
                    }}
                    placeholder="-19.5"
                  />
                  <span className="absolute end-3 top-1/2 -translate-y-1/2 text-[11px] font-extrabold text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 rounded-md px-2 py-0.5">
                    dBm
                  </span>
                </div>
                {signalError && <p className="text-[11px] text-red-400 mt-1">{signalError}</p>}
                {(() => {
                  const preview = normalizeSignalInput(signalInput);
                  if (!preview.valid || preview.value === undefined) return null;
                  return (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <span className="text-[10px] text-gray-300">
                        {tr('القيمة المعتمدة:', 'Valeur retenue :')}{' '}
                        <strong dir="ltr" className="text-gray-100 tabular-nums">
                          {formatSignalDbm(preview.value)} dBm
                        </strong>
                      </span>
                      <SignalBadge valueOverride={preview.value} compact showDelta={false} />
                    </div>
                  );
                })()}
              </div>

              <div>
                <label className="label">{tr('الحل أو الإجراء المنفذ', 'Solution ou action effectuée')}</label>
                <textarea
                  className="input min-h-[64px] resize-none text-xs"
                  value={solution}
                  onChange={(e) => setSolution(e.target.value)}
                  placeholder={tr(
                    'مثال: إعادة لحام الليف وتبديل الـ Pigtail...',
                    'Ex. : Soudure fibre et remplacement du Pigtail...'
                  )}
                />
              </div>

              <div>
                <label className="label">{tr('ملاحظة إضافية', 'Note complémentaire')}</label>
                <textarea
                  className="input min-h-[54px] resize-none text-xs"
                  value={completionNotes}
                  onChange={(e) => setCompletionNotes(e.target.value)}
                  placeholder={tr(
                    'أي تفاصيل إضافية مفيدة للرجوع إليها لاحقاً...',
                    'Détails utiles à conserver pour la suite...'
                  )}
                />
              </div>
            </div>
          )}
        </div>

        <div className="p-4 pt-2 border-t border-navy-700/80 flex gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleConfirm}
            className="btn-primary flex-1 !bg-emerald-500 hover:!bg-emerald-400 !text-[#070d1a] font-extrabold"
          >
            <CheckCircle2 size={16} />
            {busy ? t.common.saving : tr('تأكيد تمت إعادة الخدمة', 'Confirmer : Rétabli')}
          </button>
          <button type="button" onClick={onClose} className="btn-ghost px-4">
            {t.common.cancel}
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}

const PRESET_TEAMS = ['ST', 'ACTEL'];

export function TransferFaultModal({
  fault,
  onClose,
  onTransferred,
}: {
  fault: Fault | null;
  onClose: () => void;
  onTransferred: () => Promise<void>;
}) {
  const { t, tr } = useLanguage();
  const [team, setTeam] = useState('ST');
  const [customTeam, setCustomTeam] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const viewport = useModalViewport(Boolean(fault), onClose);

  useEffect(() => {
    if (!fault) return;
    const active = getActiveTransfer(fault);
    if (active?.toTeam === 'ST') setTeam('ACTEL');
    else setTeam('ST');
    setCustomTeam('');
    setNotes('');
    setError('');
  }, [fault]);

  if (!fault) return null;

  const activeTransfer = getActiveTransfer(fault);
  const chosenTeam = team === '__custom__' ? customTeam.trim() : team;
  const modalMaxHeight = viewport ? Math.max(viewport.height - 32, 240) : undefined;

  const handleTransfer = async () => {
    if (!chosenTeam) {
      setError(tr('حدد الجهة أو الفريق المستقبل', 'Sélectionnez le service ou équipe destinataire'));
      return;
    }
    setBusy(true);
    try {
      await transferFault(fault.id, chosenTeam, notes);
      await onTransferred();
    } finally {
      setBusy(false);
    }
  };

  const modalTitle = tr('تحويل العطل إلى جهة أخرى', 'Transférer vers un autre service');

  const content = (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      style={
        viewport
          ? {
              top: `${viewport.top}px`,
              left: `${viewport.left}px`,
              width: `${viewport.width}px`,
              height: `${viewport.height}px`,
            }
          : undefined
      }
      role="dialog"
      aria-modal="true"
      aria-label={modalTitle}
    >
      <div className="absolute inset-0 z-0 bg-black/75 backdrop-blur-sm" onClick={onClose} />
      <div
        className="relative z-10 bg-navy-850 border border-navy-600/80 rounded-3xl w-full max-w-md max-h-[85dvh] flex flex-col overflow-hidden shadow-2xl animate-scale-in"
        style={modalMaxHeight ? { maxHeight: `${modalMaxHeight}px` } : undefined}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-navy-700/80">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-gray-100 flex items-center gap-2">
              <Send size={16} className="text-sky-400" />
              {modalTitle}
            </h3>
            <p className="text-[11px] text-gray-400 truncate mt-0.5">
              {fault.customerName} {fault.phone2 ? `· ${fault.phone2}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-navy-800 text-gray-400 hover:text-gray-100"
            aria-label={t.common.close}
          >
            <X size={17} />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-3">
          {activeTransfer && (
            <div className="bg-sky-500/10 border border-sky-500/30 rounded-xl p-2.5 text-[11px] text-sky-300">
              {tr(
                <>
                  العطل محوّل حالياً لدى <span className="font-extrabold">{activeTransfer.toTeam}</span>. عند تحويله لجهة جديدة سيتم إغلاق فترة الجهة السابقة تلقائياً.
                </>,
                <>
                  Le dérangement est actuellement transféré à <span className="font-extrabold">{activeTransfer.toTeam}</span>. Un nouveau transfert clôturera automatiquement le précédent.
                </>
              )}
            </div>
          )}

          <div>
            <label className="label">{tr('الجهة أو الفريق المستقبل *', 'Service ou équipe destinataire *')}</label>
            <div className="grid grid-cols-3 gap-2 mb-2">
              {PRESET_TEAMS.map((tm) => (
                <button
                  key={tm}
                  type="button"
                  onClick={() => {
                    setTeam(tm);
                    setError('');
                  }}
                  className={`py-2.5 rounded-xl text-xs font-extrabold border transition-colors ${
                    team === tm
                      ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                      : 'bg-navy-800 border-navy-600 text-gray-300'
                  }`}
                >
                  {tm}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setTeam('__custom__');
                  setError('');
                }}
                className={`py-2.5 rounded-xl text-xs font-bold border transition-colors ${
                  team === '__custom__'
                    ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                    : 'bg-navy-800 border-navy-600 text-gray-300'
                }`}
              >
                {tr('جهة أخرى', 'Autre service')}
              </button>
            </div>
            {team === '__custom__' && (
              <input
                className="input text-xs"
                value={customTeam}
                onChange={(e) => {
                  setCustomTeam(e.target.value);
                  setError('');
                }}
                placeholder={tr('اكتب اسم الجهة أو الفريق...', 'Nom du service ou équipe...')}
                autoFocus
              />
            )}
            {error && <p className="text-[11px] text-red-400 mt-1">{error}</p>}
          </div>

          <div>
            <label className="label">{tr('ملاحظات التحويل (اختياري)', 'Notes de transfert (optionnel)')}</label>
            <textarea
              className="input min-h-[70px] resize-none text-xs"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={tr(
                'سبب التحويل أو تفاصيل للجهة المستقبلة...',
                'Motif du transfert ou consignes...'
              )}
            />
          </div>

          <p className="text-[11px] text-gray-400 leading-relaxed">
            {tr(
              'سيبقى العطل مفتوحاً للمتابعة مع حفظ جميع بياناته وصوره، ويُسجّل وقت وتاريخ التحويل تلقائياً.',
              "Le dérangement reste ouvert pour suivi avec ses données et photos ; l'horodatage du transfert est enregistré automatiquement."
            )}
          </p>
        </div>

        <div className="p-4 pt-2 border-t border-navy-700/80 flex gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleTransfer}
            className="btn-primary flex-1"
          >
            <Send size={15} />
            {busy
              ? tr('جارٍ التحويل...', 'Transfert...')
              : tr(`تحويل إلى ${chosenTeam || 'الجهة'}`, `Transférer à ${chosenTeam || '...'}`)}
          </button>
          <button type="button" onClick={onClose} className="btn-ghost px-4">
            {t.common.cancel}
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}

export function ReturnTransferModal({
  fault,
  onClose,
  onReturned,
}: {
  fault: Fault | null;
  onClose: () => void;
  onReturned: () => Promise<void>;
}) {
  const { t, tr } = useLanguage();
  const [resultNotes, setResultNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const activeTransfer = fault ? getActiveTransfer(fault) : undefined;
  const viewport = useModalViewport(Boolean(fault && activeTransfer), onClose);

  useEffect(() => {
    if (fault) setResultNotes('');
  }, [fault]);

  if (!fault || !activeTransfer) return null;

  const modalMaxHeight = viewport ? Math.max(viewport.height - 32, 240) : undefined;

  const handleReturn = async () => {
    setBusy(true);
    try {
      await returnFaultFromTransfer(fault.id, resultNotes);
      await onReturned();
    } finally {
      setBusy(false);
    }
  };

  const titleLabel = tr(`متابعة / استلام من ${activeTransfer.toTeam}`, `Suivi / Retour de ${activeTransfer.toTeam}`);

  const content = (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      style={
        viewport
          ? {
              top: `${viewport.top}px`,
              left: `${viewport.left}px`,
              width: `${viewport.width}px`,
              height: `${viewport.height}px`,
            }
          : undefined
      }
      role="dialog"
      aria-modal="true"
      aria-label={titleLabel}
    >
      <div className="absolute inset-0 z-0 bg-black/75 backdrop-blur-sm" onClick={onClose} />
      <div
        className="relative z-10 bg-navy-850 border border-navy-600/80 rounded-3xl w-full max-w-md max-h-[85dvh] flex flex-col overflow-hidden shadow-2xl animate-scale-in"
        style={modalMaxHeight ? { maxHeight: `${modalMaxHeight}px` } : undefined}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-navy-700/80">
          <h3 className="text-base font-bold text-gray-100 flex items-center gap-2">
            <ArrowRightLeft size={16} className="text-cyan-400" />
            {titleLabel}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-navy-800 text-gray-400 hover:text-gray-100"
            aria-label={t.common.close}
          >
            <X size={17} />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto overscroll-contain min-h-0">
          <div>
            <label className="label">
              {tr(`نتيجة المعالجة لدى ${activeTransfer.toTeam} (اختياري)`, `Résultat du traitement chez ${activeTransfer.toTeam} (optionnel)`)}
            </label>
            <textarea
              className="input min-h-[72px] resize-none text-xs"
              value={resultNotes}
              onChange={(e) => setResultNotes(e.target.value)}
              placeholder={tr('ما الإجراء الذي تم أو سبب الإرجاع...', 'Action réalisée ou motif du retour...')}
            />
          </div>
        </div>

        <div className="p-4 pt-2 border-t border-navy-700/80 flex gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleReturn}
            className="btn-primary flex-1"
          >
            <ArrowRightLeft size={15} />
            {busy ? t.common.saving : tr('تسجيل الاستلام', 'Enregistrer le retour')}
          </button>
          <button type="button" onClick={onClose} className="btn-ghost px-4">
            {t.common.cancel}
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
