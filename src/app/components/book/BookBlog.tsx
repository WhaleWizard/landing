import { Link, useLocation } from 'react-router';
import { useArticles } from '../../context/ArticlesContext';
import { selectHomeArticles } from '../../utils/homeArticles';
import { withReturnTo } from '../../utils/siteNavigation';

export default function BookBlog() {
  const { articles } = useArticles();
  const location = useLocation();
  const items = selectHomeArticles(articles).slice(0, 3);
  return (
    <section className="light section lw-blog" id="blog" aria-labelledby="lw-blog-title">
      <div className="wrap">
        <div className="lw-heading">
          <h2 id="lw-blog-title">Блог</h2>
          <span>Практика рекламы и роста</span>
          <Link className="link" to="/blog/" state={withReturnTo(location)}>Все статьи <span className="arrow" /></Link>
        </div>
        <div className="lw-blog-grid">
          <Link className="lw-cover" aria-label="Читать блог Whale Wizard" to="/blog/" state={withReturnTo(location)}>
            <img loading="lazy" src="/images/ww-book-1/images/home-paper/blog-editorial-coast.webp" alt="" width="530" height="228" />
          </Link>
          <nav className="lw-articles" aria-label="Статьи из блога">
            {items.map(article => <Link key={article.slug} to={'/blog/' + article.slug} state={withReturnTo(location)}>
              <span>{article.title}</span><span className="arrow" aria-hidden="true" />
            </Link>)}
          </nav>
        </div>
      </div>
    </section>
  );
}
