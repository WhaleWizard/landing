import { ArrowRight, Sparkles } from 'lucide-react';
import { Link } from 'react-router';
import type { ArticleServiceLink } from '../data/articleServiceLink';

interface ArticleServiceCardProps {
  serviceLink: ArticleServiceLink;
}

/**
 * Единая аккуратная карточка-переход на релевантную услугу в конце статьи или кейса.
 * Заголовок остаётся в одну строку без обрыва на узком мобильном экране.
 */
export default function ArticleServiceCard({ serviceLink }: ArticleServiceCardProps) {
  return (
    <nav className="ww-svc-cta" aria-label="Услуга по теме">
      <Link
        to={serviceLink.href}
        className="ww-svc-cta__link"
        aria-label={serviceLink.label}
      >
        <span className="ww-svc-cta__body">
          <span className="ww-svc-cta__eyebrow">
            <Sparkles aria-hidden="true" />
            {serviceLink.eyebrow}
          </span>
          <span className="ww-svc-cta__title">{serviceLink.shortLabel}</span>
        </span>
        <span className="ww-svc-cta__action" aria-hidden="true">
          <span className="ww-svc-cta__action-label">Перейти</span>
          <ArrowRight />
        </span>
      </Link>
    </nav>
  );
}
