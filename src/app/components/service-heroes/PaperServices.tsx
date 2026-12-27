import { ArrowUpRight, Plus } from 'lucide-react';
import type { ServicesContent } from '../Services';
import { PaperLink } from './PaperElements';
import { managedBodyStyle, managedTitleStyle } from '../../utils/contentTypography';

export default function PaperServices({ content, consult }: { content: ServicesContent; consult: boolean }) {
  const { detailed } = content;
  return <section id="services" className={'pp pp-services' + (consult ? ' pp-topics' : '')}>
    <div className="pp-spread">
      <header>
        {content.badge && <p className="pp-kicker">{content.badge}</p>}
        <h2 style={managedTitleStyle(content.typography)}>{content.titlePrefix}{content.titleAccent && <> <em>{content.titleAccent}</em></>}</h2>
        {content.description && <p style={managedBodyStyle(content.typography)}>{content.description}</p>}
      </header>
      <div className="pp-entries">
        {content.cards.map(({title,description,features,icon: Icon},index) =>
          <details key={index} open={index === 0}>
            <summary>{Icon && <Icon aria-hidden="true" />}<span>{title}</span><Plus aria-hidden="true" /></summary>
            <p>{description}</p>
            <ul>{features.map((label,i) => <li key={i}>{label}</li>)}</ul>
          </details>)}
      </div>
    </div>
    <div className="pp-chapters" id="process">
      <h2>{detailed.title}</h2>
      {detailed.sections.map(({title,text},i) => <details key={i}>
        <summary><i>{String(i + 1).padStart(2,'0')}</i><span>{title.replace(/^\d+\.\s*/, '').toLocaleLowerCase('ru')}</span><Plus aria-hidden="true" /></summary>
        <p>{text}</p>
      </details>)}
      <PaperLink target="contact">{detailed.button} <ArrowUpRight /></PaperLink>
    </div>
  </section>;
}
