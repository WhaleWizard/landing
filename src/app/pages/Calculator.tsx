import BudgetCalculator from '../components/BudgetCalculator';
import CalculatorSeoGuide, { calculatorFaqSchema } from '../components/CalculatorSeoGuide';
import DeferredFooter from '../components/DeferredFooter';
import Navbar from '../components/Navbar';
import PageNav from '../components/PageNav';
import SEO from '../components/SEO';

export default function CalculatorPage() {
  return (
    <>
      <SEO
        jsonLd={calculatorFaqSchema('budget')}
        title="Калькулятор бюджета рекламы Google и Meta"
        description="Посчитайте, сколько нужно бюджета на рекламу в Instagram, Facebook и Google, сколько заявок и продаж он даст в трёх сценариях и сколько стоит ведение. По вашим цифрам, а не по средним по рынку."
        url="/calculator/"
      />
      <Navbar variant="content" />
      <main className="marketing-typography min-h-screen bg-background pt-24 text-foreground md:pt-28">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <PageNav
            crumbs={[
              { label: 'Главная', to: '/' },
              { label: 'Калькулятор бюджета' },
            ]}
          />
        </div>
        <BudgetCalculator />
        <CalculatorSeoGuide variant="budget" />
        {/* Подвал — вне серверной разметки: страница приходит готовой из HTML и
            гидратируется, а ленивый модуль внутри renderToString отдавал бы
            границу «дорисовать с клиента» и ошибку гидратации. */}
        <DeferredFooter />
      </main>
    </>
  );
}
