import { lazy, Suspense, useState } from 'react';
import { m } from 'motion/react';
import { Calculator, TrendingUp, ArrowRight } from 'lucide-react';
import Modal from './Modal';
import AccentTitle from './AccentTitle';

const BudgetCalculatorPopup = lazy(() => import('./BudgetCalculatorPopup'));
const RoiCalculatorPopup = lazy(() => import('./RoiCalculatorPopup'));

export default function CalculatorButtons({ book = false }: { book?: boolean }) {
  const [isBudgetModalOpen, setIsBudgetModalOpen] = useState(false);
  const [isRoiModalOpen, setIsRoiModalOpen] = useState(false);

  return (
    <>
    {book ? (
      <div className="edition" id="calculator-section">
        <section className="light lw-calc" id="calculators" aria-labelledby="lw-calc-title">
          <div className="wrap lw-calc-grid">
            <div>
              <p className="eyebrow">Калькуляторы</p>
              <h2 id="lw-calc-title">Сначала <br /><em>посчитаем</em></h2>
              <p>Сколько стоит ведение рекламы? Сколько остаётся после расходов на&nbsp;маркетинг?</p>
            </div>
            <div className="lw-tools">
              <button type="button" onClick={() => setIsBudgetModalOpen(true)} aria-haspopup="dialog">
                <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="6" y="3" width="20" height="26" rx="2"/><path d="M10 8h12M10 14h1m4 0h1m4 0h1M10 19h1m4 0h1m4 0h1M10 24h1m4 0h1m4 0h1"/></svg>
                <span><span className="lw-tool-name">Стоимость ведения</span><small>Запуск и дальнейшая работа с&nbsp;кампаниями</small></span>
                <span className="arrow" aria-hidden="true"></span>
              </button>
              <button type="button" onClick={() => setIsRoiModalOpen(true)} aria-haspopup="dialog">
                <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M4 4v23h24M8 21l6-9 5 5 9-11m-7 1 7-1-1 7"/></svg>
                <span><span className="lw-tool-name">Окупаемость рекламы</span><small>ROAS, ROMI и прибыль по вашим данным</small></span>
                <span className="arrow" aria-hidden="true"></span>
              </button>
            </div>
          </div>
        </section>
      </div>
    ) : (
    <section 
      id="calculator-section" 
      className="relative pt-6 pb-14 md:pt-8 md:pb-20 overflow-hidden"
      style={{ scrollMarginTop: '80px' }}
    >
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[800px] bg-gradient-radial from-primary/5 via-transparent to-transparent rounded-full blur-3xl pointer-events-none" />

      <div className="relative max-w-6xl mx-auto px-4 sm:px-6">
        {/* Заголовок */}
        <m.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
          className="text-center mb-10 md:mb-12"
        >
          <div className="inline-flex items-center gap-2 px-3 py-1.5 md:px-4 md:py-2 rounded-full bg-primary/10 border border-primary/20 backdrop-blur-sm mb-4">
            <Calculator className="w-4 h-4 text-primary" />
            <span className="text-xs md:text-sm text-primary-text font-semibold">Расчёты перед запуском</span>
          </div>
          <h2 className="text-2xl sm:text-3xl md:text-4xl font-bold mb-3">
            <AccentTitle prefix="Два ориентира перед запуском" accent="рекламы" />
          </h2>
          <p className="text-pretty text-sm md:text-base text-muted-foreground max-w-3xl mx-auto">
            Оцените стоимость ведения и посчитайте ROAS или ROMI по своим цифрам. Это отправная точка, а не прогноз результата.
          </p>
        </m.div>

        {/* Десктопная версия */}
        <div className="hidden md:flex items-stretch gap-0 max-w-4xl mx-auto">
          <m.button
            type="button"
            onClick={() => setIsBudgetModalOpen(true)}
            initial={{ opacity: 0, x: -30 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5, delay: 0.1 }}
            whileHover={{ scale: 1.02 }}
            className="flex-1 group relative overflow-hidden rounded-l-2xl bg-card/40 backdrop-blur-md border border-primary/20 hover:border-primary/50 transition-all duration-300 p-6 md:p-8 text-left"
          >
            <div className="absolute top-0 right-0 w-32 h-32 bg-gradient-to-bl from-primary/10 to-transparent rounded-full blur-2xl group-hover:opacity-100 opacity-0 transition-opacity" />
            <div className="relative z-10">
              <div className="w-14 h-14 rounded-xl bg-gradient-to-br from-primary/20 to-accent/20 border border-primary/30 flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
                <Calculator className="w-7 h-7 text-primary" />
              </div>
              <h3 className="text-xl md:text-2xl font-bold mb-2">Оценить стоимость ведения</h3>
              <p className="text-muted-foreground text-sm mb-4">Ориентир с учётом площадок, рекламного бюджета и целей</p>
              <div className="flex items-center gap-2 text-primary font-medium text-sm group-hover:gap-3 transition-all">
                <span>Открыть расчёт</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
              </div>
            </div>
          </m.button>

          <div className="relative w-px bg-gradient-to-b from-transparent via-primary/50 to-transparent mx-2" />

          <m.button
            type="button"
            onClick={() => setIsRoiModalOpen(true)}
            initial={{ opacity: 0, x: 30 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5, delay: 0.2 }}
            whileHover={{ scale: 1.02 }}
            className="flex-1 group relative overflow-hidden rounded-r-2xl bg-card/40 backdrop-blur-md border border-primary/20 hover:border-primary/50 transition-all duration-300 p-6 md:p-8 text-left"
          >
            <div className="absolute top-0 right-0 w-32 h-32 bg-gradient-to-bl from-accent/10 to-transparent rounded-full blur-2xl group-hover:opacity-100 opacity-0 transition-opacity" />
            <div className="relative z-10">
              <div className="w-14 h-14 rounded-xl bg-gradient-to-br from-accent/20 to-secondary/20 border border-accent/30 flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
                <TrendingUp className="w-7 h-7 text-accent" />
              </div>
              <h3 className="text-xl md:text-2xl font-bold mb-2">Посчитать ROAS и ROMI</h3>
              <p className="text-muted-foreground text-sm mb-4">Расчёт по выручке, марже и числу оплаченных заказов</p>
              <div className="flex items-center gap-2 text-primary font-medium text-sm group-hover:gap-3 transition-all">
                <span>Открыть расчёт</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
              </div>
            </div>
          </m.button>
        </div>

        {/* Мобильная версия: обе задачи сразу видны, вертикальный скролл не перехватывается. */}
        <div className="relative grid gap-3 md:hidden">
            <m.button
              type="button"
              onClick={() => setIsBudgetModalOpen(true)}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.35 }}
              whileTap={{ scale: 0.98 }}
              className="group relative w-full overflow-hidden rounded-2xl border border-primary/25 bg-card/50 p-5 text-left backdrop-blur-md transition-all duration-300 hover:border-primary/50"
            >
              <div className="flex items-start gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-gradient-to-br from-primary/20 to-accent/20">
                  <Calculator className="h-6 w-6 text-primary" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-lg font-bold">Стоимость и медиаплан</h3>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Объём работ, бюджет, площадки и рынки
                  </p>
                  <div className="mt-3 flex items-center gap-1 text-xs font-medium text-primary">
                    <span>Открыть расчёт</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </div>
                </div>
              </div>
            </m.button>

            <m.button
              type="button"
              onClick={() => setIsRoiModalOpen(true)}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.35, delay: 0.08 }}
              whileTap={{ scale: 0.98 }}
              className="group relative w-full overflow-hidden rounded-2xl border border-accent/25 bg-card/50 p-5 text-left backdrop-blur-md transition-all duration-300 hover:border-accent/50"
            >
              <div className="flex items-start gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-accent/30 bg-gradient-to-br from-accent/20 to-secondary/20">
                  <TrendingUp className="h-6 w-6 text-accent" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-lg font-bold">ROAS и полный ROMI</h3>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Выручка, маржа, все расходы и безубыточность
                  </p>
                  <div className="mt-3 flex items-center gap-1 text-xs font-medium text-primary">
                    <span>Открыть расчёт</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </div>
                </div>
              </div>
            </m.button>
        </div>
      </div>

    </section>
    )}
      <Modal
        isOpen={isBudgetModalOpen}
        onClose={() => setIsBudgetModalOpen(false)}
        title="Медиаплан и стоимость ведения"
        dialogClassName="marketing-typography"
        size="wide"
        hideFooter
        mobileFullscreen
        flushBody
      >
        <Suspense fallback={<div className="p-8 text-center text-sm text-muted-foreground">Загружаю калькулятор…</div>}>
          <BudgetCalculatorPopup onClose={() => setIsBudgetModalOpen(false)} />
        </Suspense>
      </Modal>

      <Modal
        isOpen={isRoiModalOpen}
        onClose={() => setIsRoiModalOpen(false)}
        title="ROAS, ROMI и безубыточность"
        dialogClassName="marketing-typography"
        size="wide"
        hideFooter
        mobileFullscreen
        flushBody
      >
        <Suspense fallback={<div className="p-8 text-center text-sm text-muted-foreground">Загружаю калькулятор…</div>}>
          <RoiCalculatorPopup onClose={() => setIsRoiModalOpen(false)} />
        </Suspense>
      </Modal>
    </>
  );
}
