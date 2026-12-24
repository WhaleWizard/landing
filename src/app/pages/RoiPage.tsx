import CalculatorSeoGuide, { calculatorFaqSchema } from '../components/CalculatorSeoGuide';
import DeferredFooter from '../components/DeferredFooter';
import Navbar from '../components/Navbar';
import PageNav from '../components/PageNav';
import RoiCalculatorPopup from '../components/RoiCalculatorPopup';
import SEO from '../components/SEO';

export default function RoiPage() {
  return (
    <>
      <SEO
        jsonLd={calculatorFaqSchema('roi')}
        title="Калькулятор ROI, ROMI и ROAS рекламы"
        description="Калькулятор ROI, ROMI и ROAS рекламы: рассчитайте окупаемость и точку безубыточности с учётом ведения, креативов, сервисов, налогов и комиссий — по своим цифрам, а не по средним по рынку."
        url="/roi-calculator/"
      />
      <Navbar variant="content" />
      <main className="marketing-typography min-h-screen bg-background pt-24 text-foreground md:pt-28">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <PageNav
            crumbs={[
              { label: 'Главная', to: '/' },
              { label: 'Калькулятор ROI' },
            ]}
          />
        </div>
        <RoiCalculatorPopup />
        <CalculatorSeoGuide variant="roi" />
        {/* Подвал — вне серверной разметки: страница приходит готовой из HTML и
            гидратируется, а ленивый модуль внутри renderToString отдавал бы
            границу «дорисовать с клиента» и ошибку гидратации. */}
        <DeferredFooter />
      </main>
    </>
  );
}
